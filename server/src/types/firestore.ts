import type { Timestamp } from 'firebase-admin/firestore';

export type UserRole = 'owner' | 'doctor' | 'nurse' | 'helper' | 'patient';

export type AppointmentStatus =
  | 'pending'
  | 'confirmed'
  | 'arrived'
  | 'completed'
  | 'cancelled'
  | 'no_show';

export type LicenceStatus =
  | 'pending_activation'
  | 'trial'
  | 'active'
  | 'expired'
  | 'suspended';

export type StaffPermission =
  | 'mark_arrived'
  | 'mark_completed'
  | 'mark_no_show'
  | 'create_walk_in'
  | 'cancel_appointment'
  | 'view_patients'
  | 'manage_schedule'
  | 'manage_services'
  | 'manage_doctors'
  | 'manage_staff'
  | 'manage_content'
  | 'manage_settings';

export type FirestoreDateValue = Timestamp | Date | string;

/** clinicSettings/profile */
export interface ClinicProfileDoc {
  name: string;
  tagline?: string;
  about?: string;
  mission?: string;
  registrationNumber?: string;
  phone?: string;
  whatsappPhone?: string;
  email?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  timezone: string;
  logoUrl?: string;
  mapEmbedUrl?: string;
  timingsSummary?: string;
  setupStep?: number;
  setupCompleted?: boolean;
  bookingMode?: 'manual' | 'auto';
  cancelGraceHours?: number;
  updatedAt: FirestoreDateValue;
}

export interface TimeWindow {
  startMinute: number; // 0–1439
  endMinute: number; // 1–1440
}

export type WeekdayKey =
  | 'mon'
  | 'tue'
  | 'wed'
  | 'thu'
  | 'fri'
  | 'sat'
  | 'sun';

export interface ScheduleBreak {
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  label?: string;
}

export interface DoctorScheduleOverride {
  workingDays?: WeekdayKey[];
  openTime?: string; // HH:MM
  closeTime?: string; // HH:MM
  breaks?: ScheduleBreak[];
  holidays?: string[]; // YYYY-MM-DD
  bufferMin?: number;
  dailyBookingLimit?: number | null;
}

/** clinicSettings/schedule */
export interface ClinicScheduleDoc {
  timezone: string;
  slotDurationMinutes: number;
  maxAdvanceBookingDays: number;
  minNoticeMinutes: number;
  weeklyHours: Record<WeekdayKey, TimeWindow[]>;
  closedDates: string[]; // YYYY-MM-DD
  // Phase 5 structured scheduling fields
  workingDays?: WeekdayKey[];
  openTime?: string; // HH:MM
  closeTime?: string; // HH:MM
  breaks?: ScheduleBreak[];
  holidays?: string[]; // YYYY-MM-DD
  defaultSlotDurationMin?: number;
  bufferMin?: number;
  maxAdvanceDays?: number;
  dailyBookingLimit?: number | null;
  // Phase 6 booking engine settings
  bookingMode?: 'manual' | 'auto';
  cancelGraceHours?: number;
  updatedAt: FirestoreDateValue;
}

/** clinicLicence/current */
export interface ClinicLicenceDoc {
  clinicId?: string;
  status: LicenceStatus;
  trialStartedAt: FirestoreDateValue | null;
  trialExpiresAt: FirestoreDateValue | null;
  licenceExpiresAt: FirestoreDateValue | null;
  planName: string;
  signature: string;
  revision: number;
  issuedAt?: FirestoreDateValue;
  updatedAt?: FirestoreDateValue;
}

/** users/{uid} */
export interface UserDoc {
  uid: string;
  name: string;
  phone?: string;
  email?: string;
  role: UserRole;
  active: boolean;
  permissions: StaffPermission[];
  consentAccepted?: boolean;
  consentAcceptedAt?: FirestoreDateValue;
  createdAt: FirestoreDateValue;
  updatedAt: FirestoreDateValue;
}

/** doctors/{doctorId} */
export interface DoctorDoc {
  doctorId: string;
  userUid?: string;
  name: string;
  speciality: string;
  specialization?: string;
  qualifications: string;
  experienceYears?: number;
  registrationNumber?: string;
  bio?: string;
  photoUrl?: string;
  consultationDurationMinutes: number;
  active: boolean;
  weeklyAvailability: Record<WeekdayKey, TimeWindow[]>;
  leaveDates: string[];
  scheduleOverride?: DoctorScheduleOverride | null;
  displayOrder: number;
  createdAt: FirestoreDateValue;
  updatedAt: FirestoreDateValue;
}

/** services/{serviceId} */
export interface ServiceDoc {
  serviceId: string;
  name: string;
  description?: string;
  imageUrl?: string;
  durationMinutes: number;
  feeInr?: number; // Informational in-clinic fee only (no online payments in v1)
  feeDisplay?: string;
  doctorIds: string[];
  visible: boolean;
  active?: boolean;
  displayOrder: number;
  createdAt: FirestoreDateValue;
  updatedAt: FirestoreDateValue;
}

/** appointments/{apptId} */
export interface AppointmentDoc {
  apptId: string;
  patientId: string;
  patientName: string;
  patientPhone?: string;
  doctorId: string;
  serviceId: string;
  date: string; // YYYY-MM-DD in clinic timezone
  startTime: string; // HH:mm
  startMinute: number; // 0–1439
  endMinute: number; // 1–1440
  durationMinutes: number;
  source: 'online' | 'walk_in';
  status: AppointmentStatus;
  notes?: string;
  createdByUid: string;
  createdAt: FirestoreDateValue;
  updatedAt: FirestoreDateValue;
}

export interface ReservedInterval {
  apptId: string;
  startMinute: number;
  endMinute: number;
  status: AppointmentStatus;
}

/** doctorDaySchedules/{doctorId}_{date} */
export interface DoctorDayScheduleDoc {
  id: string; // `${doctorId}_${date}`
  doctorId: string;
  date: string; // YYYY-MM-DD
  version: number;
  reservedIntervals: ReservedInterval[];
  updatedAt: FirestoreDateValue;
}

/** idempotencyKeys/{key} */
export interface IdempotencyKeyDoc {
  key: string;
  actorUid: string;
  route: string;
  requestHash?: string;
  statusCode: number;
  responseRefId?: string;
  createdAt: FirestoreDateValue;
  expiresAt: FirestoreDateValue;
}

/** websiteContent/{pageId} */
export interface WebsiteContentDoc {
  pageId: string;
  type?:
    | 'hero'
    | 'welcome'
    | 'about'
    | 'doctors_preview'
    | 'services_preview'
    | 'gallery'
    | 'contact_cta';
  title: string;
  subtitle?: string;
  summary?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  imageUrl?: string;
  order?: number;
  theme?: {
    primaryColor?: string;
    primaryHoverColor?: string;
    fontFamily?: string;
  };
  sections: Array<{
    heading: string;
    body: string;
    order: number;
  }>;
  galleryItems?: Array<{
    url: string;
    caption?: string;
    order: number;
  }>;
  published: boolean;
  updatedByUid: string;
  updatedAt: FirestoreDateValue;
}

export type NotificationEvent =
  | 'booking_created'
  | 'booking_confirmed'
  | 'booking_cancelled'
  | 'booking_rescheduled'
  | 'reminder_24h'
  | 'appointment_completed';

export type NotificationChannel = 'whatsapp' | 'sms' | 'email';

export type NotificationDeliveryStatus = 'sent' | 'failed' | 'skipped_unconfigured';

/** notificationTemplates/{eventId} */
export interface NotificationTemplateDoc {
  eventId: NotificationEvent;
  channel?: NotificationChannel;
  channels: {
    whatsapp: boolean;
    sms: boolean;
    email: boolean;
  };
  enabled: boolean;
  subject?: string;
  bodyTemplate: string;
  updatedAt: FirestoreDateValue;
}

/** notificationLogs/{logId} */
export interface NotificationLogDoc {
  logId: string;
  eventId: NotificationEvent;
  channel: NotificationChannel;
  recipientHash: string;
  recipientMasked: string;
  appointmentId?: string;
  status: NotificationDeliveryStatus;
  providerSummary: string;
  errorCode?: string;
  createdAt: FirestoreDateValue;
}

/** auditLogs/{logId} (append-only) */
export interface AuditLogDoc {
  logId: string;
  actorUid: string;
  actorRole: UserRole | 'system';
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, string | number | boolean | null>;
  createdAt: FirestoreDateValue;
}
