import type { AppointmentStatus } from './index';

export type WeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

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

export type WebsiteSectionType =
  | 'hero'
  | 'welcome'
  | 'about'
  | 'doctors_preview'
  | 'services_preview'
  | 'gallery'
  | 'contact_cta';

export interface ScheduleBreak {
  startTime: string;
  endTime: string;
  label?: string;
}

export interface DoctorScheduleOverride {
  workingDays?: WeekdayKey[];
  openTime?: string;
  closeTime?: string;
  breaks?: ScheduleBreak[];
  holidays?: string[];
  bufferMin?: number;
  dailyBookingLimit?: number | null;
}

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

export interface AdminDoctorView {
  doctorId: string;
  name: string;
  specialization: string;
  qualifications: string;
  experienceYears: number | null;
  registrationNumber: string | null;
  bio: string | null;
  photoUrl: string | null;
  consultationDurationMinutes: number;
  active: boolean;
  scheduleOverride: DoctorScheduleOverride | null;
  displayOrder: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminDoctorInput {
  name: string;
  specialization: string;
  qualifications?: string;
  experienceYears?: number;
  registrationNumber?: string;
  bio?: string;
  photoUrl?: string;
  consultationDurationMinutes?: number;
  active?: boolean;
  scheduleOverride?: DoctorScheduleOverride | null;
  displayOrder?: number;
}

export interface AdminServiceView {
  serviceId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  durationMinutes: number;
  feeDisplay: string | null;
  feeInr: number | null;
  doctorIds: string[];
  visible: boolean;
  active: boolean;
  displayOrder: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminServiceInput {
  name: string;
  description?: string;
  imageUrl?: string;
  durationMinutes: number;
  feeDisplay?: string;
  visible?: boolean;
  active?: boolean;
  displayOrder?: number;
}

export interface AdminStaffView {
  uid: string;
  name: string;
  phone: string | null;
  email: string | null;
  role: 'nurse' | 'helper';
  permissions: StaffPermission[];
  active: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminPatientSummary {
  uid: string;
  name: string;
  phone: string | null;
  email: string | null;
  totalBookings: number;
  lastVisitDate: string | null;
}

export interface AdminClinicProfile {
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
  setupStep: number;
  setupCompleted: boolean;
  bookingMode: 'manual' | 'auto';
  cancelGraceHours: number;
  updatedAt?: string | null;
}

export interface AdminScheduleConfig {
  timezone: string;
  workingDays: WeekdayKey[];
  openTime: string;
  closeTime: string;
  breaks: ScheduleBreak[];
  holidays: string[];
  defaultSlotDurationMin: number;
  bufferMin: number;
  maxAdvanceDays: number;
  dailyBookingLimit: number | null;
  minNoticeMinutes: number;
  updatedAt?: string | null;
}

export interface AdminGalleryItem {
  url: string;
  caption?: string;
  order: number;
}

export interface AdminWebsiteSection {
  id: string;
  type: WebsiteSectionType;
  title: string;
  subtitle?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  imageUrl?: string;
  galleryItems?: AdminGalleryItem[];
  order: number;
  published: boolean;
}

export interface AdminWebsiteTheme {
  primaryColor?: string;
  primaryHoverColor?: string;
  fontFamily?: string;
}

export interface AdminWebsitePayload {
  sections: AdminWebsiteSection[];
  theme: AdminWebsiteTheme | null;
}

export type AdminNotificationEvent =
  | 'booking_created'
  | 'booking_confirmed'
  | 'booking_cancelled'
  | 'booking_rescheduled'
  | 'reminder_24h'
  | 'appointment_completed';

export type AdminNotificationChannel = 'whatsapp' | 'sms' | 'email';

export type AdminNotificationDeliveryStatus =
  | 'sent'
  | 'failed'
  | 'skipped_unconfigured';

export interface AdminChannelStatus {
  channel: AdminNotificationChannel;
  configured: boolean;
  provider: string | null;
}

export interface AdminNotificationTemplate {
  eventId: AdminNotificationEvent;
  enabled: boolean;
  channels: {
    whatsapp: boolean;
    sms: boolean;
    email: boolean;
  };
  subject: string;
  bodyTemplate: string;
  updatedAt: string | null;
}

export interface AdminNotificationsConfigResponse {
  channels: AdminChannelStatus[];
  templates: AdminNotificationTemplate[];
  placeholders: string[];
}

export interface AdminNotificationLogItem {
  logId: string;
  eventId: AdminNotificationEvent;
  channel: AdminNotificationChannel;
  recipientMasked: string;
  appointmentId: string | null;
  status: AdminNotificationDeliveryStatus;
  providerSummary: string;
  errorCode: string | null;
  createdAt: string | null;
}

export interface AdminNotificationLogsResponse {
  logs: AdminNotificationLogItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}
