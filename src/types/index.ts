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

export interface AuthUser {
  uid: string;
  name: string;
  email?: string;
  phone?: string;
  role: UserRole;
  active: boolean;
  permissions?: string[];
}

export interface PatientProfile {
  uid: string;
  name: string;
  phone: string | null;
  email: string | null;
  consentAcceptedAt: string | null;
  updatedAt: string | null;
}

export interface LicenceStatusView {
  status: 'active' | 'suspended' | 'expired' | 'pending_activation';
  licenceExpiresAt: string | null;
  planName: string | null;
  inRestrictedMode: boolean;
  revision: number | null;
}

export type SlotUnavailableReason = 'booked' | 'daily_limit_reached';

export interface AvailabilitySlot {
  startTime: string;
  endTime: string;
  startMinute: number;
  endMinute: number;
  available: boolean;
  reason?: SlotUnavailableReason;
}

export interface AvailabilityResponse {
  date: string;
  timezone: string;
  configured: boolean;
  doctorId?: string;
  serviceId?: string;
  serviceDurationMinutes?: number;
  slots: AvailabilitySlot[];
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

export interface CreateAppointmentInput {
  doctorId: string;
  serviceId: string;
  date: string;
  startTime: string;
  idempotencyKey: string;
  notes?: string;
}

export interface AppointmentMutationRecord {
  apptId: string;
  doctorId: string;
  serviceId: string;
  date: string;
  startTime: string;
  startMinute: number;
  endMinute: number;
  durationMinutes: number;
  status: AppointmentStatus;
  source: 'online' | 'walk_in';
  notes?: string;
}

export interface CreateAppointmentResponse {
  appointment: AppointmentMutationRecord;
  replayed: boolean;
}

export interface RescheduleAppointmentInput {
  date: string;
  startTime: string;
  doctorId?: string;
}
