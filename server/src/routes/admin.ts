import crypto from 'node:crypto';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { env } from '../config/env';
import { assertValidTransition } from '../lib/appointmentState';
import { logAuditEvent } from '../lib/audit';
import type { AuditEventInput } from '../lib/audit';
import {
  AppError,
  NotFoundError,
  UnauthorizedError,
} from '../lib/errors';
import { getCollections } from '../lib/firebase';
import {
  getCurrentDateTimeInTimezone,
  isValidDateString,
  isValidTimeString,
  minutesToTimeString,
  parseTimeToMinutes,
} from '../lib/scheduling';
import { requireRole, verifyAuth } from '../middleware/auth';
import { createBookingService } from '../services/bookingService';
import type { BookingService } from '../services/bookingService';
import {
  createInMemoryNotificationStore,
  createNotificationService,
  defaultNotificationService,
  NOTIFICATION_EVENTS,
  NOTIFICATION_PLACEHOLDERS,
  type NotificationService,
} from '../services/notifications';
import type {
  AppointmentDoc,
  AppointmentStatus,
  ClinicProfileDoc,
  DoctorDoc,
  DoctorScheduleOverride,
  FirestoreDateValue,
  ReservedInterval,
  ServiceDoc,
  StaffPermission,
  TimeWindow,
  UserDoc,
  WebsiteContentDoc,
  WeekdayKey,
} from '../types/firestore';
import { publicRouter } from './public';

// ---------------------------------------------------------------------------
// Security & validation helpers (strictly zero raw HTML/script/unsafe URLs)
// ---------------------------------------------------------------------------

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;
const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
const ALLOWED_MAP_HOSTS = new Set([
  'www.google.com',
  'maps.google.com',
  'www.openstreetmap.org',
]);

export const ALLOWED_FONT_FAMILIES = new Set([
  'Inter',
  'Plus Jakarta Sans',
  'DM Sans',
  'Manrope',
  'Public Sans',
]);

export const ALLOWED_SECTION_TYPES = [
  'hero',
  'welcome',
  'about',
  'doctors_preview',
  'services_preview',
  'gallery',
  'contact_cta',
] as const;

export const ALLOWED_STAFF_PERMISSIONS: StaffPermission[] = [
  'mark_arrived',
  'mark_completed',
  'mark_no_show',
  'create_walk_in',
  'cancel_appointment',
  'view_patients',
  'manage_schedule',
  'manage_services',
  'manage_doctors',
  'manage_staff',
  'manage_content',
  'manage_settings',
];

const UNSAFE_HTML_PATTERN =
  /<\s*\/?\s*(?:script|iframe|object|embed|style|svg|img|link|meta|form|input|button|textarea|select|a|div|span|p|br|h[1-6]|html|body|head)\b|on[a-z]+\s*=|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;

export function containsRawHtmlOrScript(value: string): boolean {
  return UNSAFE_HTML_PATTERN.test(value);
}

export function isSafeHttpsOrRelativeUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return !containsRawHtmlOrScript(trimmed);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSafeMapEmbedUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_MAP_HOSTS.has(host)) return false;
    if (host === 'www.google.com' || host === 'maps.google.com') {
      return (
        parsed.pathname.startsWith('/maps/embed') ||
        (parsed.pathname.startsWith('/maps') &&
          parsed.searchParams.get('output') === 'embed')
      );
    }
    if (host === 'www.openstreetmap.org') {
      return parsed.pathname.startsWith('/export/embed.html');
    }
    return false;
  } catch {
    return false;
  }
}

export function neutralizeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(str);
  const guarded = needsFormulaGuard ? `'${str}` : str;
  if (/[",\n\r]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }
  return guarded;
}

export interface AdminAppointmentView {
  apptId: string;
  patientId: string;
  patientName: string;
  patientPhone: string | null;
  doctorId: string;
  doctorName: string;
  serviceId: string;
  serviceName: string;
  date: string;
  startTime: string;
  endTime: string;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  source: 'online' | 'walk_in';
  status: AppointmentStatus;
  notes?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export function buildAppointmentsCsv(rows: AdminAppointmentView[]): string {
  const header = [
    'Appointment ID',
    'Date',
    'Start Time',
    'End Time',
    'Duration (min)',
    'Status',
    'Source',
    'Patient Name',
    'Patient Phone',
    'Doctor',
    'Service',
    'Notes',
  ];
  const lines = [header.map(neutralizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.apptId,
        row.date,
        row.startTime,
        row.endTime,
        row.durationMinutes,
        row.status,
        row.source,
        row.patientName,
        row.patientPhone ?? '',
        row.doctorName,
        row.serviceName,
        row.notes ?? '',
      ]
        .map(neutralizeCsvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

function safeText(max: number, min = 0) {
  let schema = z.string().trim().max(max);
  if (min > 0) {
    schema = schema.min(min);
  }
  return schema.refine(
    (v) => !containsRawHtmlOrScript(v),
    'Raw HTML, scripts, and unsafe links are not allowed.'
  );
}

const optionalSafeUrlSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .max(600)
      .refine(
        isSafeHttpsOrRelativeUrl,
        'URL must be a valid https:// link or relative /path.'
      ),
  ])
  .optional();

const optionalMapEmbedUrlSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .max(1000)
      .refine(
        isSafeMapEmbedUrl,
        'Map embed URL must be an HTTPS Google Maps or OpenStreetMap embed URL.'
      ),
  ])
  .optional();

const optionalPhoneSchema = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .transform((s) => s.replace(/[\s\-()]/g, ''))
      .refine(
        (v) => INDIAN_PHONE_REGEX.test(v) || E164_PHONE_REGEX.test(v),
        'Enter a valid 10-digit Indian mobile number or international +code format.'
      ),
  ])
  .optional();

const weekdayEnum = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const appointmentStatusEnum = z.enum([
  'pending',
  'confirmed',
  'arrived',
  'completed',
  'cancelled',
  'no_show',
]);
const staffPermissionEnum = z.enum([
  'mark_arrived',
  'mark_completed',
  'mark_no_show',
  'create_walk_in',
  'cancel_appointment',
  'view_patients',
  'manage_schedule',
  'manage_services',
  'manage_doctors',
  'manage_staff',
  'manage_content',
  'manage_settings',
]);

const scheduleBreakSchema = z
  .object({
    startTime: z.string().trim().refine(isValidTimeString, 'Invalid HH:MM time.'),
    endTime: z.string().trim().refine(isValidTimeString, 'Invalid HH:MM time.'),
    label: safeText(60).optional(),
  })
  .strict()
  .refine(
    (b) => parseTimeToMinutes(b.startTime) < parseTimeToMinutes(b.endTime),
    'Break start must be earlier than end.'
  );

const doctorScheduleOverrideSchema = z
  .object({
    workingDays: z.array(weekdayEnum).max(7).optional(),
    openTime: z
      .string()
      .trim()
      .refine(isValidTimeString, 'Invalid HH:MM time.')
      .optional(),
    closeTime: z
      .string()
      .trim()
      .refine(isValidTimeString, 'Invalid HH:MM time.')
      .optional(),
    breaks: z.array(scheduleBreakSchema).max(10).optional(),
    holidays: z
      .array(z.string().trim().refine(isValidDateString, 'Invalid YYYY-MM-DD date.'))
      .max(120)
      .optional(),
    bufferMin: z.number().int().min(0).max(120).optional(),
    dailyBookingLimit: z.number().int().min(1).max(500).nullable().optional(),
  })
  .strict()
  .nullable()
  .optional();

const statusPatchSchema = z
  .object({
    status: appointmentStatusEnum,
    reason: safeText(200).optional(),
  })
  .strict();

const createDoctorSchema = z
  .object({
    name: safeText(80, 2),
    specialization: safeText(80, 2),
    qualifications: safeText(120).default(''),
    experienceYears: z.number().int().min(0).max(70).optional(),
    registrationNumber: safeText(60).optional(),
    bio: safeText(800).optional(),
    photoUrl: optionalSafeUrlSchema,
    consultationDurationMinutes: z.number().int().min(5).max(240).default(15),
    active: z.boolean().default(true),
    scheduleOverride: doctorScheduleOverrideSchema,
    displayOrder: z.number().int().min(0).max(100).default(0),
  })
  .strict();

const updateDoctorSchema = createDoctorSchema.partial().strict();

const createServiceSchema = z
  .object({
    name: safeText(100, 2),
    description: safeText(500).optional(),
    imageUrl: optionalSafeUrlSchema,
    durationMinutes: z.number().int().min(5).max(240).default(15),
    feeDisplay: safeText(40).optional(),
    feeInr: z.number().finite().min(0).max(1_000_000).optional(),
    doctorIds: z.array(z.string().trim().min(1).max(128)).max(20).default([]),
    visible: z.boolean().default(true),
    active: z.boolean().default(true),
    displayOrder: z.number().int().min(0).max(200).default(0),
  })
  .strict();

const updateServiceSchema = createServiceSchema.partial().strict();

const createStaffSchema = z
  .object({
    name: safeText(80, 2),
    email: z
      .union([z.literal(''), z.string().trim().email().max(120)])
      .optional(),
    phone: optionalPhoneSchema,
    role: z.enum(['nurse', 'helper']),
    permissions: z.array(staffPermissionEnum).max(12).default(['mark_arrived']),
    active: z.boolean().default(true),
  })
  .strict()
  .refine(
    (s) => Boolean((s.email && s.email.length > 0) || (s.phone && s.phone.length > 0)),
    { message: 'Provide either an email address or mobile number to invite staff.' }
  );

const updateStaffSchema = z
  .object({
    name: safeText(80, 2).optional(),
    role: z.enum(['nurse', 'helper']).optional(),
    permissions: z.array(staffPermissionEnum).max(12).optional(),
    active: z.boolean().optional(),
  })
  .strict();

const clinicProfileSchema = z
  .object({
    name: safeText(120, 1).optional(),
    tagline: safeText(160).optional(),
    about: safeText(1500).optional(),
    mission: safeText(800).optional(),
    registrationNumber: safeText(80).optional(),
    phone: optionalPhoneSchema,
    whatsappPhone: optionalPhoneSchema,
    email: z
      .union([z.literal(''), z.string().trim().email().max(120)])
      .optional(),
    addressLine1: safeText(160).optional(),
    addressLine2: safeText(160).optional(),
    city: safeText(80).optional(),
    state: safeText(80).optional(),
    pincode: z
      .union([z.literal(''), z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit pincode.')])
      .optional(),
    timezone: z
      .string()
      .trim()
      .refine((tz) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Must be a valid IANA timezone.')
      .optional(),
    logoUrl: optionalSafeUrlSchema,
    mapEmbedUrl: optionalMapEmbedUrlSchema,
    timingsSummary: safeText(200).optional(),
    setupStep: z.number().int().min(1).max(7).optional(),
    setupCompleted: z.boolean().optional(),
    bookingMode: z.enum(['manual', 'auto']).optional(),
    cancelGraceHours: z.number().int().min(0).max(168).optional(),
  })
  .strict();

const galleryItemSchema = z
  .object({
    url: z
      .string()
      .trim()
      .min(1)
      .max(600)
      .refine(
        isSafeHttpsOrRelativeUrl,
        'Gallery image URL must be a valid https:// link or relative /path.'
      ),
    caption: safeText(160).optional(),
    order: z.number().int().min(0).max(200).default(0),
  })
  .strict();

const websiteSectionSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9_-]+$/, 'Section id may only contain letters, digits, _ and -.'),
    type: z.enum(ALLOWED_SECTION_TYPES),
    title: safeText(160, 1),
    subtitle: safeText(240).optional(),
    body: safeText(2500).optional(),
    ctaLabel: safeText(60).optional(),
    ctaHref: optionalSafeUrlSchema,
    imageUrl: optionalSafeUrlSchema,
    galleryItems: z.array(galleryItemSchema).max(30).optional(),
    order: z.number().int().min(0).max(100).default(0),
    published: z.boolean().default(true),
  })
  .strict();

const websiteThemeSchema = z
  .object({
    primaryColor: z
      .string()
      .trim()
      .regex(HEX_COLOR_REGEX, 'Primary color must be a valid 6-digit hex code (e.g. #0F766E).')
      .optional(),
    primaryHoverColor: z
      .string()
      .trim()
      .regex(HEX_COLOR_REGEX, 'Hover color must be a valid 6-digit hex code.')
      .optional(),
    fontFamily: z
      .string()
      .trim()
      .refine(
        (f) => ALLOWED_FONT_FAMILIES.has(f),
        'Selected font family is not in the allowed allowlist.'
      )
      .optional(),
  })
  .strict()
  .nullable()
  .optional();

const updateWebsiteSchema = z
  .object({
    sections: z.array(websiteSectionSchema).max(30),
    theme: websiteThemeSchema,
    publish: z.boolean().default(false),
  })
  .strict();

// ---------------------------------------------------------------------------
// Serialization & Data Store Abstraction
// ---------------------------------------------------------------------------

function serializeDate(value: FirestoreDateValue | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof (value as { toDate?: unknown }).toDate === 'function') {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

const EMPTY_WEEKLY: Record<WeekdayKey, TimeWindow[]> = {
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  sat: [],
  sun: [],
};

export interface AdminOverviewResponse {
  todayDate: string;
  timezone: string;
  today: {
    pending: number;
    confirmed: number;
    arrived: number;
    completed: number;
    cancelled: number;
    no_show: number;
    total: number;
  };
  upcomingCount: number;
  totalPatients: number;
  activeDoctors: number;
  activeStaff: number;
}

export interface AdminPatientSummary {
  uid: string;
  name: string;
  phone: string | null;
  email: string | null;
  totalBookings: number;
  lastVisitDate: string | null;
}

export interface AdminWebsiteSectionView {
  id: string;
  type: (typeof ALLOWED_SECTION_TYPES)[number];
  title: string;
  subtitle?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  imageUrl?: string;
  galleryItems?: Array<{ url: string; caption?: string; order: number }>;
  order: number;
  published: boolean;
}

export interface AdminWebsitePayload {
  sections: AdminWebsiteSectionView[];
  theme: {
    primaryColor?: string;
    primaryHoverColor?: string;
    fontFamily?: string;
  } | null;
}

export interface AdminStore {
  listAppointments(): Promise<AppointmentDoc[]>;
  getAppointment(apptId: string): Promise<AppointmentDoc | null>;
  updateAppointmentStatus(
    apptId: string,
    nextStatus: AppointmentStatus
  ): Promise<AppointmentDoc>;
  listDoctors(): Promise<DoctorDoc[]>;
  getDoctor(doctorId: string): Promise<DoctorDoc | null>;
  saveDoctor(doc: DoctorDoc): Promise<DoctorDoc>;
  deleteDoctor(doctorId: string): Promise<void>;
  listServices(): Promise<ServiceDoc[]>;
  getService(serviceId: string): Promise<ServiceDoc | null>;
  saveService(doc: ServiceDoc): Promise<ServiceDoc>;
  deleteService(serviceId: string): Promise<void>;
  listUsers(): Promise<UserDoc[]>;
  getUser(uid: string): Promise<UserDoc | null>;
  saveUser(doc: UserDoc): Promise<UserDoc>;
  getProfile(): Promise<ClinicProfileDoc | null>;
  saveProfile(doc: ClinicProfileDoc): Promise<ClinicProfileDoc>;
  syncScheduleBookingSettings(patch: {
    bookingMode?: 'manual' | 'auto';
    cancelGraceHours?: number;
  }): Promise<void>;
  listWebsiteContent(): Promise<WebsiteContentDoc[]>;
  replaceWebsiteContent(docs: WebsiteContentDoc[]): Promise<void>;
  getTimezone(): Promise<string>;
}

function createFirestoreAdminStore(): AdminStore {
  return {
    async listAppointments() {
      const snap = await getCollections().appointments.limit(500).get();
      return snap.docs.map((d) => d.data());
    },
    async getAppointment(apptId) {
      const snap = await getCollections().appointments.doc(apptId).get();
      return snap.exists ? snap.data() ?? null : null;
    },
    async updateAppointmentStatus(apptId, nextStatus) {
      const cols = getCollections();
      const db = cols.appointments.firestore;
      return db.runTransaction(async (tx) => {
        const apptRef = cols.appointments.doc(apptId);
        const apptSnap = await tx.get(apptRef);
        if (!apptSnap.exists || !apptSnap.data()) {
          throw new NotFoundError('APPOINTMENT_NOT_FOUND', 'Appointment not found.');
        }
        const appt = apptSnap.data()!;
        assertValidTransition(appt.status, nextStatus);

        const dayRef = cols.doctorDaySchedules.doc(`${appt.doctorId}_${appt.date}`);
        const daySnap = await tx.get(dayRef);
        const nowIso = new Date().toISOString();

        const updated: AppointmentDoc = {
          ...appt,
          status: nextStatus,
          updatedAt: nowIso,
        };
        tx.set(apptRef, {
          ...updated,
          updatedAt: FieldValue.serverTimestamp(),
        } as unknown as AppointmentDoc);

        if (daySnap.exists && daySnap.data()) {
          const day = daySnap.data()!;
          const nextIntervals: ReservedInterval[] = (day.reservedIntervals ?? []).map(
            (interval) =>
              interval.apptId === apptId
                ? { ...interval, status: nextStatus }
                : interval
          );
          tx.set(dayRef, {
            ...day,
            version: (day.version ?? 0) + 1,
            reservedIntervals: nextIntervals,
            updatedAt: FieldValue.serverTimestamp(),
          } as unknown as typeof day);
        }

        return updated;
      });
    },
    async listDoctors() {
      const snap = await getCollections().doctors.limit(50).get();
      return snap.docs.map((d) => d.data());
    },
    async getDoctor(doctorId) {
      const snap = await getCollections().doctors.doc(doctorId).get();
      return snap.exists ? snap.data() ?? null : null;
    },
    async saveDoctor(doc) {
      const ref = getCollections().doctors.doc(doc.doctorId);
      await ref.set(doc, { merge: false });
      return doc;
    },
    async deleteDoctor(doctorId) {
      await getCollections().doctors.doc(doctorId).delete();
    },
    async listServices() {
      const snap = await getCollections().services.limit(100).get();
      return snap.docs.map((d) => d.data());
    },
    async getService(serviceId) {
      const snap = await getCollections().services.doc(serviceId).get();
      return snap.exists ? snap.data() ?? null : null;
    },
    async saveService(doc) {
      const ref = getCollections().services.doc(doc.serviceId);
      await ref.set(doc, { merge: false });
      return doc;
    },
    async deleteService(serviceId) {
      await getCollections().services.doc(serviceId).delete();
    },
    async listUsers() {
      const snap = await getCollections().users.limit(500).get();
      return snap.docs.map((d) => d.data());
    },
    async getUser(uid) {
      const snap = await getCollections().users.doc(uid).get();
      return snap.exists ? snap.data() ?? null : null;
    },
    async saveUser(doc) {
      await getCollections().users.doc(doc.uid).set(doc, { merge: false });
      return doc;
    },
    async getProfile() {
      const snap = await getCollections().clinicProfileDoc.get();
      return snap.exists ? snap.data() ?? null : null;
    },
    async saveProfile(doc) {
      await getCollections().clinicProfileDoc.set(doc, { merge: false });
      return doc;
    },
    async syncScheduleBookingSettings(patch) {
      const ref = getCollections().clinicScheduleDoc;
      const snap = await ref.get();
      if (!snap.exists) return;
      const update: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (patch.bookingMode !== undefined) {
        update.bookingMode = patch.bookingMode;
      }
      if (patch.cancelGraceHours !== undefined) {
        update.cancelGraceHours = patch.cancelGraceHours;
      }
      await ref.set(update as Record<string, never>, { merge: true });
    },
    async listWebsiteContent() {
      const snap = await getCollections().websiteContent.limit(50).get();
      return snap.docs.map((d) => d.data());
    },
    async replaceWebsiteContent(docs) {
      const cols = getCollections();
      const db = cols.websiteContent.firestore;
      const existing = await cols.websiteContent.limit(50).get();
      const incomingIds = new Set(docs.map((d) => d.pageId));
      const batch = db.batch();
      for (const snap of existing.docs) {
        if (!incomingIds.has(snap.id)) {
          batch.delete(snap.ref);
        }
      }
      for (const doc of docs) {
        batch.set(cols.websiteContent.doc(doc.pageId), doc, { merge: false });
      }
      await batch.commit();
    },
    async getTimezone() {
      try {
        const snap = await getCollections().clinicScheduleDoc.get();
        const tz = snap.exists ? snap.data()?.timezone : undefined;
        if (typeof tz === 'string' && tz.trim().length > 0) return tz.trim();
        const prof = await getCollections().clinicProfileDoc.get();
        const profTz = prof.exists ? prof.data()?.timezone : undefined;
        if (typeof profTz === 'string' && profTz.trim().length > 0) {
          return profTz.trim();
        }
      } catch {
        // Fallback below
      }
      return env.CLINIC_TIMEZONE;
    },
  };
}

export interface AdminRouterDependencies {
  authMiddleware?: RequestHandler;
  store?: AdminStore;
  bookingService?: Pick<BookingService, 'cancelAppointmentAtomic'>;
  notifications?: NotificationService;
  auditLog?: (input: AuditEventInput) => Promise<string>;
  invalidatePublicCache?: () => void;
  now?: () => Date;
  generateId?: (prefix: string) => string;
}

function defaultGenerateId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function toWebsiteView(docs: WebsiteContentDoc[]): AdminWebsitePayload {
  let theme: AdminWebsitePayload['theme'] = null;
  const sections: AdminWebsiteSectionView[] = [];

  for (const doc of docs) {
    if (doc.theme && !theme) {
      theme = {
        ...(doc.theme.primaryColor ? { primaryColor: doc.theme.primaryColor } : {}),
        ...(doc.theme.primaryHoverColor
          ? { primaryHoverColor: doc.theme.primaryHoverColor }
          : {}),
        ...(doc.theme.fontFamily ? { fontFamily: doc.theme.fontFamily } : {}),
      };
    }

    const validType =
      doc.type && (ALLOWED_SECTION_TYPES as readonly string[]).includes(doc.type)
        ? doc.type
        : doc.pageId === 'gallery'
          ? 'gallery'
          : doc.pageId === 'about'
            ? 'about'
            : 'hero';

    sections.push({
      id: doc.pageId,
      type: validType,
      title: doc.title,
      ...(doc.subtitle ? { subtitle: doc.subtitle } : {}),
      ...(doc.body ? { body: doc.body } : {}),
      ...(doc.ctaLabel ? { ctaLabel: doc.ctaLabel } : {}),
      ...(doc.ctaHref ? { ctaHref: doc.ctaHref } : {}),
      ...(doc.imageUrl ? { imageUrl: doc.imageUrl } : {}),
      ...(Array.isArray(doc.galleryItems)
        ? {
            galleryItems: doc.galleryItems
              .slice()
              .sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
          }
        : {}),
      order: typeof doc.order === 'number' ? doc.order : 0,
      published: Boolean(doc.published),
    });
  }

  sections.sort((a, b) => a.order - b.order);
  return { sections, theme };
}

function enrichAppointment(
  appt: AppointmentDoc,
  doctorMap: Map<string, string>,
  serviceMap: Map<string, string>
): AdminAppointmentView {
  const endMinute =
    typeof appt.endMinute === 'number'
      ? appt.endMinute
      : appt.startMinute + appt.durationMinutes;
  return {
    apptId: appt.apptId,
    patientId: appt.patientId,
    patientName: appt.patientName,
    patientPhone: appt.patientPhone ?? null,
    doctorId: appt.doctorId,
    doctorName: doctorMap.get(appt.doctorId) ?? 'Doctor',
    serviceId: appt.serviceId,
    serviceName: serviceMap.get(appt.serviceId) ?? 'Consultation',
    date: appt.date,
    startTime: appt.startTime,
    endTime: endMinute < 1440 ? minutesToTimeString(endMinute) : '24:00',
    startMinute: appt.startMinute,
    endMinute,
    durationMinutes: appt.durationMinutes,
    source: appt.source,
    status: appt.status,
    ...(appt.notes ? { notes: appt.notes } : {}),
    createdAt: serializeDate(appt.createdAt),
    updatedAt: serializeDate(appt.updatedAt),
  };
}

function serializeDoctor(doc: DoctorDoc) {
  return {
    doctorId: doc.doctorId,
    name: doc.name,
    specialization: doc.specialization ?? doc.speciality ?? '',
    qualifications: doc.qualifications ?? '',
    experienceYears: doc.experienceYears ?? null,
    registrationNumber: doc.registrationNumber ?? null,
    bio: doc.bio ?? null,
    photoUrl: doc.photoUrl ?? null,
    consultationDurationMinutes: doc.consultationDurationMinutes,
    active: doc.active,
    scheduleOverride: doc.scheduleOverride ?? null,
    displayOrder: doc.displayOrder ?? 0,
    createdAt: serializeDate(doc.createdAt),
    updatedAt: serializeDate(doc.updatedAt),
  };
}

function serializeService(doc: ServiceDoc) {
  return {
    serviceId: doc.serviceId,
    name: doc.name,
    description: doc.description ?? null,
    imageUrl: doc.imageUrl ?? null,
    durationMinutes: doc.durationMinutes,
    feeDisplay:
      doc.feeDisplay ??
      (typeof doc.feeInr === 'number' ? `₹${Math.round(doc.feeInr)}` : null),
    feeInr: doc.feeInr ?? null,
    doctorIds: Array.isArray(doc.doctorIds) ? doc.doctorIds : [],
    visible: doc.visible,
    active: doc.active !== false,
    displayOrder: doc.displayOrder ?? 0,
    createdAt: serializeDate(doc.createdAt),
    updatedAt: serializeDate(doc.updatedAt),
  };
}

function serializeStaff(doc: UserDoc) {
  return {
    uid: doc.uid,
    name: doc.name,
    phone: doc.phone ?? null,
    email: doc.email ?? null,
    role: doc.role,
    permissions: Array.isArray(doc.permissions) ? doc.permissions : [],
    active: doc.active,
    createdAt: serializeDate(doc.createdAt),
    updatedAt: serializeDate(doc.updatedAt),
  };
}

function serializeProfile(doc: ClinicProfileDoc | null, defaultTz: string) {
  if (!doc) {
    return {
      name: '',
      timezone: defaultTz,
      setupStep: 1,
      setupCompleted: false,
      bookingMode: 'manual' as const,
      cancelGraceHours: 2,
    };
  }
  return {
    name: doc.name ?? '',
    tagline: doc.tagline ?? '',
    about: doc.about ?? '',
    mission: doc.mission ?? '',
    registrationNumber: doc.registrationNumber ?? '',
    phone: doc.phone ?? '',
    whatsappPhone: doc.whatsappPhone ?? '',
    email: doc.email ?? '',
    addressLine1: doc.addressLine1 ?? '',
    addressLine2: doc.addressLine2 ?? '',
    city: doc.city ?? '',
    state: doc.state ?? '',
    pincode: doc.pincode ?? '',
    timezone: doc.timezone || defaultTz,
    logoUrl: doc.logoUrl ?? '',
    mapEmbedUrl: doc.mapEmbedUrl ?? '',
    timingsSummary: doc.timingsSummary ?? '',
    setupStep: typeof doc.setupStep === 'number' ? doc.setupStep : 1,
    setupCompleted: Boolean(doc.setupCompleted),
    bookingMode: doc.bookingMode === 'auto' ? 'auto' : 'manual',
    cancelGraceHours:
      typeof doc.cancelGraceHours === 'number' ? doc.cancelGraceHours : 2,
    updatedAt: serializeDate(doc.updatedAt),
  };
}

// ---------------------------------------------------------------------------
// Router factory
// ---------------------------------------------------------------------------

export function createAdminRouter(deps: AdminRouterDependencies = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const store = deps.store ?? createFirestoreAdminStore();
  const bookingService = deps.bookingService ?? createBookingService();
  const notifications =
    deps.notifications ??
    (deps.store
      ? createNotificationService({ store: createInMemoryNotificationStore() })
      : defaultNotificationService);
  const auditLog = deps.auditLog ?? logAuditEvent;
  const invalidatePublicCache =
    deps.invalidatePublicCache ?? (() => publicRouter.clearCache());
  const now = deps.now ?? (() => new Date());
  const generateId = deps.generateId ?? defaultGenerateId;

  // All /api/v1/admin/* routes require owner or doctor authentication
  router.use(authMiddleware, requireRole('owner', 'doctor'));

  const requireActor = (req: Parameters<RequestHandler>[0]): UserDoc => {
    if (!req.authUser) {
      throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
    }
    return req.authUser;
  };

  // ---- Overview (always accessible even when trial/licence expired) ----
  router.get('/overview', async (_req, res, next) => {
    try {
      const [appointments, doctors, users, timezone] = await Promise.all([
        store.listAppointments(),
        store.listDoctors(),
        store.listUsers(),
        store.getTimezone(),
      ]);

      const { date: todayDate } = getCurrentDateTimeInTimezone(now(), timezone);
      const todayCounts = {
        pending: 0,
        confirmed: 0,
        arrived: 0,
        completed: 0,
        cancelled: 0,
        no_show: 0,
        total: 0,
      };
      let upcomingCount = 0;

      for (const appt of appointments) {
        if (appt.date === todayDate) {
          todayCounts[appt.status] += 1;
          todayCounts.total += 1;
        }
        if (
          appt.date >= todayDate &&
          (appt.status === 'pending' ||
            appt.status === 'confirmed' ||
            appt.status === 'arrived')
        ) {
          upcomingCount += 1;
        }
      }

      const activeDoctors = doctors.filter((d) => d.active === true).length;
      const activeStaff = users.filter(
        (u) => (u.role === 'nurse' || u.role === 'helper') && u.active === true
      ).length;
      const totalPatients = users.filter((u) => u.role === 'patient').length;

      res.status(200).json({
        todayDate,
        timezone,
        today: todayCounts,
        upcomingCount,
        totalPatients,
        activeDoctors,
        activeStaff,
      } satisfies AdminOverviewResponse);
    } catch (err) {
      next(err);
    }
  });

  // ---- Appointments list + status transitions ----
  router.get('/appointments', async (req, res, next) => {
    try {
      const dateFilter =
        typeof req.query.date === 'string' && req.query.date.trim()
          ? req.query.date.trim()
          : '';
      const doctorFilter =
        typeof req.query.doctorId === 'string' && req.query.doctorId.trim()
          ? req.query.doctorId.trim()
          : '';
      const statusFilter =
        typeof req.query.status === 'string' && req.query.status.trim()
          ? req.query.status.trim()
          : '';
      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

      const [appointments, doctors, services] = await Promise.all([
        store.listAppointments(),
        store.listDoctors(),
        store.listServices(),
      ]);

      const doctorMap = new Map(doctors.map((d) => [d.doctorId, d.name]));
      const serviceMap = new Map(services.map((s) => [s.serviceId, s.name]));

      let items = appointments.map((a) => enrichAppointment(a, doctorMap, serviceMap));
      if (dateFilter) items = items.filter((a) => a.date === dateFilter);
      if (doctorFilter) items = items.filter((a) => a.doctorId === doctorFilter);
      if (statusFilter) items = items.filter((a) => a.status === statusFilter);
      if (q) {
        items = items.filter(
          (a) =>
            a.patientName.toLowerCase().includes(q) ||
            (a.patientPhone ?? '').toLowerCase().includes(q) ||
            a.doctorName.toLowerCase().includes(q) ||
            a.serviceName.toLowerCase().includes(q) ||
            a.apptId.toLowerCase().includes(q)
        );
      }

      items.sort((a, b) =>
        a.date !== b.date
          ? b.date.localeCompare(a.date)
          : a.startMinute - b.startMinute
      );

      res.status(200).json({ appointments: items });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/appointments/:id/status', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const apptId = String(req.params.id ?? '').trim();
      const parsed = statusPatchSchema.parse(req.body);

      const updated =
        parsed.status === 'cancelled'
          ? await bookingService.cancelAppointmentAtomic({
              actor,
              appointmentId: apptId,
              reason: parsed.reason,
            })
          : await store.updateAppointmentStatus(apptId, parsed.status);

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: `appointment.status_${parsed.status}`,
        entityType: 'appointment',
        entityId: apptId,
        metadata: {
          newStatus: parsed.status,
          hasReason: Boolean(parsed.reason),
        },
      });

      const [doctors, services] = await Promise.all([
        store.listDoctors(),
        store.listServices(),
      ]);
      const doctorMap = new Map(doctors.map((d) => [d.doctorId, d.name]));
      const serviceMap = new Map(services.map((s) => [s.serviceId, s.name]));

      if (parsed.status === 'confirmed' || parsed.status === 'completed') {
        notifications.triggerAppointmentEventAsync({
          event:
            parsed.status === 'confirmed'
              ? 'booking_confirmed'
              : 'appointment_completed',
          appointment: updated,
          context: {
            doctorName: doctorMap.get(updated.doctorId) ?? null,
            serviceName: serviceMap.get(updated.serviceId) ?? null,
            patientPhone: updated.patientPhone ?? null,
          },
        });
      }

      res.status(200).json({
        appointment: enrichAppointment(updated, doctorMap, serviceMap),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- Safe CSV export (formula-injection neutralized) ----
  router.get('/export/appointments', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const [appointments, doctors, services] = await Promise.all([
        store.listAppointments(),
        store.listDoctors(),
        store.listServices(),
      ]);
      const doctorMap = new Map(doctors.map((d) => [d.doctorId, d.name]));
      const serviceMap = new Map(services.map((s) => [s.serviceId, s.name]));
      const enriched = appointments
        .map((a) => enrichAppointment(a, doctorMap, serviceMap))
        .sort((a, b) =>
          a.date !== b.date
            ? b.date.localeCompare(a.date)
            : a.startMinute - b.startMinute
        );

      const csv = buildAppointmentsCsv(enriched);

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'appointments.exported_csv',
        entityType: 'appointment',
        entityId: 'export',
        metadata: { rowCount: enriched.length },
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="appointments.csv"'
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  // ---- Doctors CRUD ----
  router.get('/doctors', async (_req, res, next) => {
    try {
      const docs = await store.listDoctors();
      docs.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
      res.status(200).json({ doctors: docs.map(serializeDoctor) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/doctors', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const parsed = createDoctorSchema.parse(req.body);
      const doctorId = generateId('doc');
      const timestamp = now().toISOString();

      const doc: DoctorDoc = {
        doctorId,
        name: parsed.name,
        speciality: parsed.specialization,
        specialization: parsed.specialization,
        qualifications: parsed.qualifications,
        ...(parsed.experienceYears !== undefined
          ? { experienceYears: parsed.experienceYears }
          : {}),
        ...(parsed.registrationNumber
          ? { registrationNumber: parsed.registrationNumber }
          : {}),
        ...(parsed.bio ? { bio: parsed.bio } : {}),
        ...(parsed.photoUrl ? { photoUrl: parsed.photoUrl } : {}),
        consultationDurationMinutes: parsed.consultationDurationMinutes,
        active: parsed.active,
        weeklyAvailability: EMPTY_WEEKLY,
        leaveDates: parsed.scheduleOverride?.holidays ?? [],
        scheduleOverride: (parsed.scheduleOverride ?? null) as DoctorScheduleOverride | null,
        displayOrder: parsed.displayOrder,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await store.saveDoctor(doc);
      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'doctor.created',
        entityType: 'doctor',
        entityId: doctorId,
        metadata: { active: doc.active },
      });

      res.status(201).json({ doctor: serializeDoctor(doc) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/doctors/:id', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const doctorId = String(req.params.id ?? '').trim();
      const existing = await store.getDoctor(doctorId);
      if (!existing) {
        throw new NotFoundError('DOCTOR_NOT_FOUND', 'Doctor not found.');
      }

      const parsed = updateDoctorSchema.parse(req.body);
      const updated: DoctorDoc = {
        ...existing,
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.specialization !== undefined
          ? {
              speciality: parsed.specialization,
              specialization: parsed.specialization,
            }
          : {}),
        ...(parsed.qualifications !== undefined
          ? { qualifications: parsed.qualifications }
          : {}),
        ...(parsed.experienceYears !== undefined
          ? { experienceYears: parsed.experienceYears }
          : {}),
        ...(parsed.registrationNumber !== undefined
          ? { registrationNumber: parsed.registrationNumber || undefined }
          : {}),
        ...(parsed.bio !== undefined ? { bio: parsed.bio || undefined } : {}),
        ...(parsed.photoUrl !== undefined
          ? { photoUrl: parsed.photoUrl || undefined }
          : {}),
        ...(parsed.consultationDurationMinutes !== undefined
          ? { consultationDurationMinutes: parsed.consultationDurationMinutes }
          : {}),
        ...(parsed.active !== undefined ? { active: parsed.active } : {}),
        ...(parsed.displayOrder !== undefined
          ? { displayOrder: parsed.displayOrder }
          : {}),
        ...(parsed.scheduleOverride !== undefined
          ? {
              scheduleOverride: parsed.scheduleOverride as DoctorScheduleOverride | null,
              leaveDates: parsed.scheduleOverride?.holidays ?? [],
            }
          : {}),
        updatedAt: now().toISOString(),
      };

      await store.saveDoctor(updated);
      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'doctor.updated',
        entityType: 'doctor',
        entityId: doctorId,
        metadata: { active: updated.active },
      });

      res.status(200).json({ doctor: serializeDoctor(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/doctors/:id', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const doctorId = String(req.params.id ?? '').trim();
      const existing = await store.getDoctor(doctorId);
      if (!existing) {
        throw new NotFoundError('DOCTOR_NOT_FOUND', 'Doctor not found.');
      }

      const hardDelete = req.query.hard === 'true';
      if (hardDelete) {
        await store.deleteDoctor(doctorId);
      } else {
        await store.saveDoctor({
          ...existing,
          active: false,
          updatedAt: now().toISOString(),
        });
      }
      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: hardDelete ? 'doctor.deleted' : 'doctor.deactivated',
        entityType: 'doctor',
        entityId: doctorId,
        metadata: { hardDelete },
      });

      res.status(200).json({ ok: true, doctorId, deactivated: !hardDelete });
    } catch (err) {
      next(err);
    }
  });

  // ---- Services CRUD ----
  router.get('/services', async (_req, res, next) => {
    try {
      const docs = await store.listServices();
      docs.sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
      res.status(200).json({ services: docs.map(serializeService) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/services', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const parsed = createServiceSchema.parse(req.body);
      const serviceId = generateId('svc');
      const timestamp = now().toISOString();

      const doc: ServiceDoc = {
        serviceId,
        name: parsed.name,
        ...(parsed.description ? { description: parsed.description } : {}),
        ...(parsed.imageUrl ? { imageUrl: parsed.imageUrl } : {}),
        durationMinutes: parsed.durationMinutes,
        ...(parsed.feeDisplay ? { feeDisplay: parsed.feeDisplay } : {}),
        ...(parsed.feeInr !== undefined ? { feeInr: parsed.feeInr } : {}),
        doctorIds: parsed.doctorIds,
        visible: parsed.visible,
        active: parsed.active,
        displayOrder: parsed.displayOrder,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await store.saveService(doc);
      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'service.created',
        entityType: 'service',
        entityId: serviceId,
        metadata: { visible: doc.visible, active: doc.active !== false },
      });

      res.status(201).json({ service: serializeService(doc) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/services/:id', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const serviceId = String(req.params.id ?? '').trim();
      const existing = await store.getService(serviceId);
      if (!existing) {
        throw new NotFoundError('SERVICE_NOT_FOUND', 'Service not found.');
      }

      const parsed = updateServiceSchema.parse(req.body);
      const updated: ServiceDoc = {
        ...existing,
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.description !== undefined
          ? { description: parsed.description || undefined }
          : {}),
        ...(parsed.imageUrl !== undefined
          ? { imageUrl: parsed.imageUrl || undefined }
          : {}),
        ...(parsed.durationMinutes !== undefined
          ? { durationMinutes: parsed.durationMinutes }
          : {}),
        ...(parsed.feeDisplay !== undefined
          ? { feeDisplay: parsed.feeDisplay || undefined }
          : {}),
        ...(parsed.feeInr !== undefined ? { feeInr: parsed.feeInr } : {}),
        ...(parsed.doctorIds !== undefined ? { doctorIds: parsed.doctorIds } : {}),
        ...(parsed.visible !== undefined ? { visible: parsed.visible } : {}),
        ...(parsed.active !== undefined ? { active: parsed.active } : {}),
        ...(parsed.displayOrder !== undefined
          ? { displayOrder: parsed.displayOrder }
          : {}),
        updatedAt: now().toISOString(),
      };

      await store.saveService(updated);
      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'service.updated',
        entityType: 'service',
        entityId: serviceId,
        metadata: { visible: updated.visible, active: updated.active !== false },
      });

      res.status(200).json({ service: serializeService(updated) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/services/:id', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const serviceId = String(req.params.id ?? '').trim();
      const existing = await store.getService(serviceId);
      if (!existing) {
        throw new NotFoundError('SERVICE_NOT_FOUND', 'Service not found.');
      }

      await store.deleteService(serviceId);
      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'service.deleted',
        entityType: 'service',
        entityId: serviceId,
        metadata: {},
      });

      res.status(200).json({ ok: true, serviceId });
    } catch (err) {
      next(err);
    }
  });

  // ---- Staff Management (nurse / helper only) ----
  router.get('/staff', async (_req, res, next) => {
    try {
      const users = await store.listUsers();
      const staff = users
        .filter((u) => u.role === 'nurse' || u.role === 'helper')
        .sort((a, b) => a.name.localeCompare(b.name));
      res.status(200).json({ staff: staff.map(serializeStaff) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/staff', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const parsed = createStaffSchema.parse(req.body);
      const uid = generateId('staff');
      const timestamp = now().toISOString();

      const doc: UserDoc = {
        uid,
        name: parsed.name,
        ...(parsed.phone ? { phone: parsed.phone } : {}),
        ...(parsed.email ? { email: parsed.email } : {}),
        role: parsed.role,
        active: parsed.active,
        permissions: Array.from(new Set(parsed.permissions)),
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      await store.saveUser(doc);

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'staff.invited',
        entityType: 'user',
        entityId: uid,
        metadata: {
          staffRole: doc.role,
          active: doc.active,
          permissionCount: doc.permissions.length,
        },
      });

      res.status(201).json({ staffMember: serializeStaff(doc) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/staff/:id', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const staffId = String(req.params.id ?? '').trim();
      const existing = await store.getUser(staffId);
      if (!existing || (existing.role !== 'nurse' && existing.role !== 'helper')) {
        throw new NotFoundError('STAFF_NOT_FOUND', 'Staff member not found.');
      }

      const parsed = updateStaffSchema.parse(req.body);
      const updated: UserDoc = {
        ...existing,
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.role !== undefined ? { role: parsed.role } : {}),
        ...(parsed.permissions !== undefined
          ? { permissions: Array.from(new Set(parsed.permissions)) }
          : {}),
        ...(parsed.active !== undefined ? { active: parsed.active } : {}),
        updatedAt: now().toISOString(),
      };

      await store.saveUser(updated);

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action:
          parsed.active === false
            ? 'staff.deactivated'
            : parsed.active === true && !existing.active
              ? 'staff.reactivated'
              : 'staff.updated',
        entityType: 'user',
        entityId: staffId,
        metadata: {
          staffRole: updated.role,
          active: updated.active,
          permissionCount: updated.permissions.length,
        },
      });

      res.status(200).json({ staffMember: serializeStaff(updated) });
    } catch (err) {
      next(err);
    }
  });

  // ---- Minimal Patients Directory (no medical records) ----
  router.get('/patients', async (req, res, next) => {
    try {
      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const [users, appointments] = await Promise.all([
        store.listUsers(),
        store.listAppointments(),
      ]);

      const stats = new Map<string, { count: number; lastDate: string | null }>();
      for (const appt of appointments) {
        const current = stats.get(appt.patientId) ?? { count: 0, lastDate: null };
        current.count += 1;
        if (!current.lastDate || appt.date > current.lastDate) {
          current.lastDate = appt.date;
        }
        stats.set(appt.patientId, current);
      }

      let patients: AdminPatientSummary[] = users
        .filter((u) => u.role === 'patient')
        .map((u) => {
          const stat = stats.get(u.uid);
          return {
            uid: u.uid,
            name: u.name,
            phone: u.phone ?? null,
            email: u.email ?? null,
            totalBookings: stat?.count ?? 0,
            lastVisitDate: stat?.lastDate ?? null,
          };
        });

      if (q) {
        patients = patients.filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.phone ?? '').toLowerCase().includes(q) ||
            (p.email ?? '').toLowerCase().includes(q)
        );
      }

      patients.sort((a, b) => a.name.localeCompare(b.name));
      res.status(200).json({ patients });
    } catch (err) {
      next(err);
    }
  });

  // ---- Clinic Profile & Setup Wizard ----
  router.get('/profile', async (_req, res, next) => {
    try {
      const [profile, timezone] = await Promise.all([
        store.getProfile(),
        store.getTimezone(),
      ]);
      res.status(200).json({ profile: serializeProfile(profile, timezone) });
    } catch (err) {
      next(err);
    }
  });

  router.put('/profile', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const parsed = clinicProfileSchema.parse(req.body);
      const existing = await store.getProfile();
      const defaultTz = await store.getTimezone();

      const updated: ClinicProfileDoc = {
        name: parsed.name ?? existing?.name ?? '',
        timezone: parsed.timezone ?? existing?.timezone ?? defaultTz,
        ...(parsed.tagline !== undefined
          ? { tagline: parsed.tagline || undefined }
          : existing?.tagline
            ? { tagline: existing.tagline }
            : {}),
        ...(parsed.about !== undefined
          ? { about: parsed.about || undefined }
          : existing?.about
            ? { about: existing.about }
            : {}),
        ...(parsed.mission !== undefined
          ? { mission: parsed.mission || undefined }
          : existing?.mission
            ? { mission: existing.mission }
            : {}),
        ...(parsed.registrationNumber !== undefined
          ? { registrationNumber: parsed.registrationNumber || undefined }
          : existing?.registrationNumber
            ? { registrationNumber: existing.registrationNumber }
            : {}),
        ...(parsed.phone !== undefined
          ? { phone: parsed.phone || undefined }
          : existing?.phone
            ? { phone: existing.phone }
            : {}),
        ...(parsed.whatsappPhone !== undefined
          ? { whatsappPhone: parsed.whatsappPhone || undefined }
          : existing?.whatsappPhone
            ? { whatsappPhone: existing.whatsappPhone }
            : {}),
        ...(parsed.email !== undefined
          ? { email: parsed.email || undefined }
          : existing?.email
            ? { email: existing.email }
            : {}),
        ...(parsed.addressLine1 !== undefined
          ? { addressLine1: parsed.addressLine1 || undefined }
          : existing?.addressLine1
            ? { addressLine1: existing.addressLine1 }
            : {}),
        ...(parsed.addressLine2 !== undefined
          ? { addressLine2: parsed.addressLine2 || undefined }
          : existing?.addressLine2
            ? { addressLine2: existing.addressLine2 }
            : {}),
        ...(parsed.city !== undefined
          ? { city: parsed.city || undefined }
          : existing?.city
            ? { city: existing.city }
            : {}),
        ...(parsed.state !== undefined
          ? { state: parsed.state || undefined }
          : existing?.state
            ? { state: existing.state }
            : {}),
        ...(parsed.pincode !== undefined
          ? { pincode: parsed.pincode || undefined }
          : existing?.pincode
            ? { pincode: existing.pincode }
            : {}),
        ...(parsed.logoUrl !== undefined
          ? { logoUrl: parsed.logoUrl || undefined }
          : existing?.logoUrl
            ? { logoUrl: existing.logoUrl }
            : {}),
        ...(parsed.mapEmbedUrl !== undefined
          ? { mapEmbedUrl: parsed.mapEmbedUrl || undefined }
          : existing?.mapEmbedUrl
            ? { mapEmbedUrl: existing.mapEmbedUrl }
            : {}),
        ...(parsed.timingsSummary !== undefined
          ? { timingsSummary: parsed.timingsSummary || undefined }
          : existing?.timingsSummary
            ? { timingsSummary: existing.timingsSummary }
            : {}),
        setupStep: parsed.setupStep ?? existing?.setupStep ?? 1,
        setupCompleted: parsed.setupCompleted ?? existing?.setupCompleted ?? false,
        bookingMode: parsed.bookingMode ?? existing?.bookingMode ?? 'manual',
        cancelGraceHours:
          parsed.cancelGraceHours ?? existing?.cancelGraceHours ?? 2,
        updatedAt: now().toISOString(),
      };

      await store.saveProfile(updated);

      if (
        parsed.bookingMode !== undefined ||
        parsed.cancelGraceHours !== undefined
      ) {
        await store.syncScheduleBookingSettings({
          bookingMode: updated.bookingMode,
          cancelGraceHours: updated.cancelGraceHours,
        });
      }

      invalidatePublicCache();

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'clinic.profile_updated',
        entityType: 'clinicSettings',
        entityId: 'profile',
        metadata: {
          setupStep: updated.setupStep ?? 1,
          setupCompleted: Boolean(updated.setupCompleted),
          bookingMode: updated.bookingMode ?? 'manual',
        },
      });

      res.status(200).json({ profile: serializeProfile(updated, defaultTz) });
    } catch (err) {
      next(err);
    }
  });

  // ---- Safe Website Editor (Structured CMS — zero raw HTML/scripts) ----
  router.get('/website', async (_req, res, next) => {
    try {
      const docs = await store.listWebsiteContent();
      res.status(200).json(toWebsiteView(docs));
    } catch (err) {
      next(err);
    }
  });

  router.put('/website', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const parsed = updateWebsiteSchema.parse(req.body);
      const timestamp = now().toISOString();

      // Ensure unique section ids
      const seenIds = new Set<string>();
      for (const section of parsed.sections) {
        if (seenIds.has(section.id)) {
          throw new AppError(
            400,
            'DUPLICATE_SECTION_ID',
            `Duplicate section id "${section.id}".`
          );
        }
        seenIds.add(section.id);
      }

      const docs: WebsiteContentDoc[] = parsed.sections.map((section, idx) => ({
        pageId: section.id,
        type: section.type,
        title: section.title,
        ...(section.subtitle ? { subtitle: section.subtitle } : {}),
        ...(section.body ? { body: section.body } : {}),
        ...(section.ctaLabel ? { ctaLabel: section.ctaLabel } : {}),
        ...(section.ctaHref ? { ctaHref: section.ctaHref } : {}),
        ...(section.imageUrl ? { imageUrl: section.imageUrl } : {}),
        ...(section.galleryItems && section.galleryItems.length > 0
          ? { galleryItems: section.galleryItems }
          : {}),
        order: typeof section.order === 'number' ? section.order : idx,
        ...(idx === 0 && parsed.theme ? { theme: parsed.theme } : {}),
        sections: [],
        published: parsed.publish ? section.published : false,
        updatedByUid: actor.uid,
        updatedAt: timestamp,
      }));

      await store.replaceWebsiteContent(docs);
      if (parsed.publish) {
        invalidatePublicCache();
      }

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: parsed.publish ? 'website.published' : 'website.draft_saved',
        entityType: 'websiteContent',
        entityId: 'site',
        metadata: {
          sectionCount: docs.length,
          published: parsed.publish,
        },
      });

      res.status(200).json({
        ...toWebsiteView(docs),
        published: parsed.publish,
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- Pluggable Notification Preferences & Honest Delivery Logs ----

  const notificationTemplateItemSchema = z
    .object({
      eventId: z.enum([
        'booking_created',
        'booking_confirmed',
        'booking_cancelled',
        'booking_rescheduled',
        'reminder_24h',
        'appointment_completed',
      ]),
      enabled: z.boolean(),
      channels: z.object({
        whatsapp: z.boolean(),
        sms: z.boolean(),
        email: z.boolean(),
      }),
      subject: z
        .string()
        .trim()
        .max(200)
        .refine(
          (val) => !/<script|javascript:|<[^>]+>/i.test(val),
          'Template subject must be plain text without HTML or scripts.'
        )
        .optional(),
      bodyTemplate: z
        .string()
        .trim()
        .min(5, 'Template message must be at least 5 characters.')
        .max(1500, 'Template message must be at most 1500 characters.')
        .refine(
          (val) => !/<script|javascript:|<[^>]+>/i.test(val),
          'Template body must be plain text without HTML or scripts.'
        ),
    })
    .strict();

  const updateNotificationTemplatesSchema = z
    .object({
      templates: z.array(notificationTemplateItemSchema).min(1).max(NOTIFICATION_EVENTS.length),
    })
    .strict();

  router.get('/notifications/config', async (_req, res, next) => {
    try {
      const templates = await notifications.listTemplates();
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        channels: notifications.getChannelStatuses(),
        templates,
        placeholders: [...NOTIFICATION_PLACEHOLDERS],
      });
    } catch (err) {
      next(err);
    }
  });

  router.put('/notifications/templates', async (req, res, next) => {
    try {
      const actor = requireActor(req);
      const parsed = updateNotificationTemplatesSchema.parse(req.body);

      const seen = new Set<string>();
      for (const item of parsed.templates) {
        if (seen.has(item.eventId)) {
          throw new AppError(
            400,
            'DUPLICATE_NOTIFICATION_EVENT',
            `Duplicate template event "${item.eventId}".`
          );
        }
        seen.add(item.eventId);
      }

      const templates = await notifications.saveTemplates(parsed.templates);

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: 'notifications.templates_updated',
        entityType: 'notificationTemplates',
        entityId: 'clinic',
        metadata: {
          templateCount: parsed.templates.length,
        },
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ templates });
    } catch (err) {
      next(err);
    }
  });

  router.get('/notifications/logs', async (req, res, next) => {
    try {
      const rawLimit = Number(req.query.limit ?? 25);
      const rawOffset = Number(req.query.offset ?? 0);
      const limit = Number.isFinite(rawLimit) ? rawLimit : 25;
      const offset = Number.isFinite(rawOffset) ? rawOffset : 0;

      const result = await notifications.listLogs(limit, offset);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export const adminRouter = createAdminRouter();
