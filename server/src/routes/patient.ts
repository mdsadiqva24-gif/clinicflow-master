import crypto from 'node:crypto';
import { Router } from 'express';
import type { RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { env } from '../config/env';
import { isTerminalStatus } from '../lib/appointmentState';
import { logAuditEvent } from '../lib/audit';
import type { AuditEventInput } from '../lib/audit';
import {
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
} from '../lib/errors';
import { getAdminFirestore, getCollections } from '../lib/firebase';
import {
  getCurrentDateTimeInTimezone,
  minutesToTimeString,
} from '../lib/scheduling';
import { requireRole, verifyAuth } from '../middleware/auth';
import type {
  AppointmentDoc,
  AppointmentStatus,
  DoctorDoc,
  FirestoreDateValue,
  ServiceDoc,
  UserDoc,
} from '../types/firestore';

const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;
const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;

export function normalizePhoneNumber(raw: string): string {
  return raw.replace(/[\s\-()]/g, '');
}

export function isValidPatientPhone(raw: string): boolean {
  const normalized = normalizePhoneNumber(raw);
  return INDIAN_PHONE_REGEX.test(normalized) || E164_PHONE_REGEX.test(normalized);
}

export const updatePatientProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Enter your full name (at least 2 characters).')
      .max(80, 'Name must be 80 characters or fewer.')
      .optional(),
    phone: z
      .string()
      .trim()
      .transform(normalizePhoneNumber)
      .refine(
        (value) => INDIAN_PHONE_REGEX.test(value) || E164_PHONE_REGEX.test(value),
        'Enter a valid 10-digit Indian mobile number or international format (e.g. +919876543210).'
      )
      .optional(),
    email: z
      .union([
        z.literal(''),
        z.string().trim().email('Enter a valid email address.').max(120),
      ])
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.phone !== undefined ||
      data.email !== undefined,
    { message: 'Provide at least one profile field to update (name, phone, or email).' }
  );

export const otpCheckSchema = z
  .object({
    phone: z
      .string()
      .trim()
      .transform(normalizePhoneNumber)
      .refine(
        (value) => INDIAN_PHONE_REGEX.test(value) || E164_PHONE_REGEX.test(value),
        'Enter a valid 10-digit Indian mobile number or international format.'
      ),
  })
  .strict();

export interface PatientProfileResponse {
  uid: string;
  name: string;
  phone: string | null;
  email: string | null;
  consentAcceptedAt: string | null;
  updatedAt: string | null;
}

export interface PatientAppointmentItem {
  apptId: string;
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
  status: AppointmentStatus;
  source: 'online' | 'walk_in';
  notes?: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PatientAppointmentsResponse {
  upcoming: PatientAppointmentItem[];
  history: PatientAppointmentItem[];
  timezone: string;
}

export function serializeDateValue(
  value: FirestoreDateValue | null | undefined
): string | null {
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

export function toPatientProfileResponse(doc: UserDoc): PatientProfileResponse {
  return {
    uid: doc.uid,
    name: doc.name,
    phone: doc.phone ?? null,
    email: doc.email ?? null,
    consentAcceptedAt: serializeDateValue(doc.consentAcceptedAt),
    updatedAt: serializeDateValue(doc.updatedAt),
  };
}

interface RateBucket {
  timestamps: number[];
}

export interface SlidingWindowLimiterOptions {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
}

export class SlidingWindowLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;

  constructor(options: SlidingWindowLimiterOptions) {
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? (() => Date.now());
  }

  public check(key: string): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    const currentTime = this.now();
    const cutoff = currentTime - this.windowMs;
    const existing = this.buckets.get(key);
    const active = existing ? existing.timestamps.filter((ts) => ts > cutoff) : [];

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - currentTime) / 1000)
      );
      this.buckets.set(key, { timestamps: active });
      return { allowed: false, retryAfterSeconds, remaining: 0 };
    }

    active.push(currentTime);
    this.buckets.set(key, { timestamps: active });
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxRequests - active.length),
    };
  }

  public reset(): void {
    this.buckets.clear();
  }
}

export interface DeletePatientAccountResult {
  anonymizedAppointments: number;
  profileDeleted: boolean;
}

export interface PatientRouterDependencies {
  authMiddleware?: RequestHandler;
  fetchUserDoc?: (uid: string) => Promise<UserDoc | null>;
  updateUserProfile?: (
    uid: string,
    patch: { name?: string; phone?: string; email?: string | null }
  ) => Promise<UserDoc>;
  fetchAppointmentsByPatient?: (uid: string) => Promise<AppointmentDoc[]>;
  fetchDoctorsMap?: (
    doctorIds: string[]
  ) => Promise<Record<string, Pick<DoctorDoc, 'doctorId' | 'name'>>>;
  fetchServicesMap?: (
    serviceIds: string[]
  ) => Promise<Record<string, Pick<ServiceDoc, 'serviceId' | 'name'>>>;
  fetchTimezone?: () => Promise<string>;
  deleteAndAnonymizeAccount?: (uid: string) => Promise<DeletePatientAccountResult>;
  auditLog?: (input: AuditEventInput) => Promise<string>;
  now?: () => number;
}

const DEFAULT_OTP_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_IP_OTP_LIMIT = 5;
const DEFAULT_PHONE_OTP_LIMIT = 3;

function hashKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 24);
}

export function createPatientRouter(
  deps: PatientRouterDependencies = {}
): Router & { resetRateLimits: () => void } {
  const router = Router() as Router & { resetRateLimits: () => void };
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const now = deps.now ?? (() => Date.now());

  const ipOtpLimiter = new SlidingWindowLimiter({
    maxRequests: DEFAULT_IP_OTP_LIMIT,
    windowMs: DEFAULT_OTP_WINDOW_MS,
    now,
  });
  const phoneOtpLimiter = new SlidingWindowLimiter({
    maxRequests: DEFAULT_PHONE_OTP_LIMIT,
    windowMs: DEFAULT_OTP_WINDOW_MS,
    now,
  });

  router.resetRateLimits = () => {
    ipOtpLimiter.reset();
    phoneOtpLimiter.reset();
  };

  const fetchUserDoc =
    deps.fetchUserDoc ??
    (async (uid: string) => {
      const snap = await getCollections().users.doc(uid).get();
      return snap.exists ? snap.data() ?? null : null;
    });

  const updateUserProfile =
    deps.updateUserProfile ??
    (async (
      uid: string,
      patch: { name?: string; phone?: string; email?: string | null }
    ): Promise<UserDoc> => {
      const ref = getCollections().users.doc(uid);
      const updateData: Record<string, unknown> = {
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (patch.name !== undefined) {
        updateData.name = patch.name;
      }
      if (patch.phone !== undefined) {
        updateData.phone = patch.phone;
      }
      if (patch.email === null) {
        updateData.email = FieldValue.delete();
      } else if (patch.email !== undefined) {
        updateData.email = patch.email;
      }

      await ref.update(updateData);
      const refreshed = await ref.get();
      if (!refreshed.exists || !refreshed.data()) {
        throw new NotFoundError(
          'USER_PROFILE_NOT_FOUND',
          'Patient profile could not be found.'
        );
      }
      return refreshed.data()!;
    });

  const fetchAppointmentsByPatient =
    deps.fetchAppointmentsByPatient ??
    (async (uid: string): Promise<AppointmentDoc[]> => {
      const snap = await getCollections()
        .appointments.where('patientId', '==', uid)
        .limit(100)
        .get();
      return snap.docs.map((doc) => doc.data());
    });

  const fetchDoctorsMap =
    deps.fetchDoctorsMap ??
    (async (
      doctorIds: string[]
    ): Promise<Record<string, Pick<DoctorDoc, 'doctorId' | 'name'>>> => {
      const map: Record<string, Pick<DoctorDoc, 'doctorId' | 'name'>> = {};
      if (doctorIds.length === 0) return map;
      const cols = getCollections();
      const snaps = await Promise.all(
        doctorIds.map((id) => cols.doctors.doc(id).get())
      );
      for (const snap of snaps) {
        if (snap.exists) {
          const data = snap.data();
          if (data) {
            map[data.doctorId || snap.id] = {
              doctorId: data.doctorId || snap.id,
              name: data.name,
            };
          }
        }
      }
      return map;
    });

  const fetchServicesMap =
    deps.fetchServicesMap ??
    (async (
      serviceIds: string[]
    ): Promise<Record<string, Pick<ServiceDoc, 'serviceId' | 'name'>>> => {
      const map: Record<string, Pick<ServiceDoc, 'serviceId' | 'name'>> = {};
      if (serviceIds.length === 0) return map;
      const cols = getCollections();
      const snaps = await Promise.all(
        serviceIds.map((id) => cols.services.doc(id).get())
      );
      for (const snap of snaps) {
        if (snap.exists) {
          const data = snap.data();
          if (data) {
            map[data.serviceId || snap.id] = {
              serviceId: data.serviceId || snap.id,
              name: data.name,
            };
          }
        }
      }
      return map;
    });

  const fetchTimezone =
    deps.fetchTimezone ??
    (async (): Promise<string> => {
      try {
        const snap = await getCollections().clinicScheduleDoc.get();
        const tz = snap.exists ? snap.data()?.timezone : undefined;
        return typeof tz === 'string' && tz.trim().length > 0
          ? tz.trim()
          : env.CLINIC_TIMEZONE;
      } catch {
        return env.CLINIC_TIMEZONE;
      }
    });

  const deleteAndAnonymizeAccount =
    deps.deleteAndAnonymizeAccount ??
    (async (uid: string): Promise<DeletePatientAccountResult> => {
      const db = getAdminFirestore();
      const cols = getCollections(db);
      const anonymizedPatientId = `anonymized_${hashKey(uid)}`;
      const BATCH_LIMIT = 400;
      const MAX_BATCHES = 50;

      let anonymizedAppointments = 0;
      for (let iteration = 0; iteration < MAX_BATCHES; iteration += 1) {
        const snap = await cols.appointments
          .where('patientId', '==', uid)
          .limit(BATCH_LIMIT)
          .get();

        if (snap.empty) {
          break;
        }

        const batch = db.batch();
        for (const doc of snap.docs) {
          batch.update(doc.ref as FirebaseFirestore.DocumentReference, {
            patientId: anonymizedPatientId,
            patientName: 'Deleted Patient',
            patientPhone: FieldValue.delete(),
            notes: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        await batch.commit();
        anonymizedAppointments += snap.docs.length;

        if (snap.docs.length < BATCH_LIMIT) {
          break;
        }
      }

      const userRef = cols.users.doc(uid);
      const userSnap = await userRef.get();
      const profileDeleted = userSnap.exists;
      if (profileDeleted) {
        await userRef.delete();
      }

      return {
        anonymizedAppointments,
        profileDeleted,
      };
    });

  const auditLog = deps.auditLog ?? logAuditEvent;

  /**
   * Unauthenticated abuse-protection pre-check before the client initiates
   * Firebase Phone Auth OTP delivery. Never logs or stores raw phone numbers.
   */
  router.post('/otp-check', (req, res, next) => {
    try {
      const parsed = otpCheckSchema.parse(req.body);
      const ipKey = `ip:${hashKey(req.ip || req.socket.remoteAddress || 'unknown')}`;
      const phoneKey = `phone:${hashKey(parsed.phone)}`;

      const ipCheck = ipOtpLimiter.check(ipKey);
      if (!ipCheck.allowed) {
        res.setHeader('Retry-After', String(ipCheck.retryAfterSeconds));
        throw new TooManyRequestsError(
          'OTP_RATE_LIMITED_IP',
          'Too many OTP requests from this network. Please wait before trying again.',
          ipCheck.retryAfterSeconds
        );
      }

      const phoneCheck = phoneOtpLimiter.check(phoneKey);
      if (!phoneCheck.allowed) {
        res.setHeader('Retry-After', String(phoneCheck.retryAfterSeconds));
        throw new TooManyRequestsError(
          'OTP_RATE_LIMITED_PHONE',
          'Too many OTP requests for this phone number. Please wait before trying again.',
          phoneCheck.retryAfterSeconds
        );
      }

      res.status(200).json({
        allowed: true,
        remainingAttempts: Math.min(ipCheck.remaining, phoneCheck.remaining),
        windowSeconds: Math.floor(DEFAULT_OTP_WINDOW_MS / 1000),
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Returns the authenticated patient's minimal contact & consent profile.
   */
  router.get('/profile', authMiddleware, requireRole('patient'), async (req, res, next) => {
    try {
      const authUser = req.authUser;
      if (!authUser) {
        throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
      }

      const doc = (await fetchUserDoc(authUser.uid)) ?? authUser;
      res.status(200).json({
        profile: toPatientProfileResponse(doc),
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Updates only allowed minimal contact fields (name, phone, email).
   * Strictly rejects unknown fields (role, active, uid, licence, permissions).
   */
  router.patch('/profile', authMiddleware, requireRole('patient'), async (req, res, next) => {
    try {
      const authUser = req.authUser;
      if (!authUser) {
        throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
      }

      const parsed = updatePatientProfileSchema.parse(req.body);
      const patch: { name?: string; phone?: string; email?: string | null } = {};
      const updatedFields: string[] = [];

      if (parsed.name !== undefined) {
        patch.name = parsed.name;
        updatedFields.push('name');
      }
      if (parsed.phone !== undefined) {
        patch.phone = parsed.phone;
        updatedFields.push('phone');
      }
      if (parsed.email !== undefined) {
        patch.email = parsed.email === '' ? null : parsed.email;
        updatedFields.push('email');
      }

      const updatedDoc = await updateUserProfile(authUser.uid, patch);

      await auditLog({
        actorUid: authUser.uid,
        actorRole: 'patient',
        action: 'patient.profile_updated',
        entityType: 'user',
        entityId: authUser.uid,
        metadata: {
          updatedFields: updatedFields.join(','),
          fieldCount: updatedFields.length,
        },
      });

      res.status(200).json({
        profile: toPatientProfileResponse(updatedDoc),
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Returns ONLY the authenticated patient's appointments, split into
   * chronological upcoming and reverse-chronological history lists.
   * Never exposes other patients' bookings or internal concurrency metadata.
   */
  router.get(
    '/appointments',
    authMiddleware,
    requireRole('patient'),
    async (req, res, next) => {
      try {
        const authUser = req.authUser;
        if (!authUser) {
          throw new UnauthorizedError(
            'UNAUTHENTICATED',
            'Authentication is required.'
          );
        }

        const [rawAppointments, timezone] = await Promise.all([
          fetchAppointmentsByPatient(authUser.uid),
          fetchTimezone(),
        ]);

        // Defense-in-depth: strictly enforce ownership filtering
        const ownAppointments = rawAppointments.filter(
          (appt) => appt.patientId === authUser.uid
        );

        const uniqueDoctorIds = Array.from(
          new Set(ownAppointments.map((a) => a.doctorId).filter(Boolean))
        );
        const uniqueServiceIds = Array.from(
          new Set(ownAppointments.map((a) => a.serviceId).filter(Boolean))
        );

        const [doctorsMap, servicesMap] = await Promise.all([
          fetchDoctorsMap(uniqueDoctorIds),
          fetchServicesMap(uniqueServiceIds),
        ]);

        const currentTz = getCurrentDateTimeInTimezone(new Date(now()), timezone);

        const toItem = (appt: AppointmentDoc): PatientAppointmentItem => {
          const endMinute =
            typeof appt.endMinute === 'number'
              ? appt.endMinute
              : appt.startMinute + appt.durationMinutes;
          const item: PatientAppointmentItem = {
            apptId: appt.apptId,
            doctorId: appt.doctorId,
            doctorName: doctorsMap[appt.doctorId]?.name ?? 'Doctor',
            serviceId: appt.serviceId,
            serviceName: servicesMap[appt.serviceId]?.name ?? 'Consultation',
            date: appt.date,
            startTime: appt.startTime,
            endTime:
              endMinute < 1440 ? minutesToTimeString(endMinute) : '24:00',
            startMinute: appt.startMinute,
            endMinute,
            durationMinutes: appt.durationMinutes,
            status: appt.status,
            source: appt.source,
            createdAt: serializeDateValue(appt.createdAt),
            updatedAt: serializeDateValue(appt.updatedAt),
          };
          if (typeof appt.notes === 'string' && appt.notes.trim().length > 0) {
            item.notes = appt.notes.trim();
          }
          return item;
        };

        const upcoming: PatientAppointmentItem[] = [];
        const history: PatientAppointmentItem[] = [];

        for (const appt of ownAppointments) {
          const item = toItem(appt);
          const isPastDate = item.date < currentTz.date;
          const isPastToday =
            item.date === currentTz.date &&
            item.status !== 'arrived' &&
            item.endMinute <= currentTz.minuteOfDay;

          if (isTerminalStatus(item.status) || isPastDate || isPastToday) {
            history.push(item);
          } else {
            upcoming.push(item);
          }
        }

        const compareAsc = (a: PatientAppointmentItem, b: PatientAppointmentItem) =>
          a.date !== b.date
            ? a.date.localeCompare(b.date)
            : a.startMinute - b.startMinute;

        upcoming.sort(compareAsc);
        history.sort((a, b) => compareAsc(b, a));

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          upcoming,
          history,
          timezone,
        } satisfies PatientAppointmentsResponse);
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * Self-service DPDP account deletion & PII anonymization.
   * Anonymizes personal contact fields on the patient's appointments while
   * preserving clinic schedule/slot history, deletes users/{uid}, and records
   * an audit event without storing raw PII.
   */
  router.delete(
    '/account',
    authMiddleware,
    requireRole('patient'),
    async (req, res, next) => {
      try {
        const authUser = req.authUser;
        if (!authUser) {
          throw new UnauthorizedError(
            'UNAUTHENTICATED',
            'Authentication is required.'
          );
        }

        const result = await deleteAndAnonymizeAccount(authUser.uid);

        await auditLog({
          actorUid: authUser.uid,
          actorRole: 'patient',
          action: 'patient.account_deleted',
          entityType: 'user',
          entityId: authUser.uid,
          metadata: {
            anonymizedAppointments: result.anonymizedAppointments,
            profileDeleted: result.profileDeleted,
          },
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          deleted: true,
          anonymizedAppointments: result.anonymizedAppointments,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export const patientRouter = createPatientRouter();
