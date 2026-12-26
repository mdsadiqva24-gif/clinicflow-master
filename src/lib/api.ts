import type {
  AppointmentMutationRecord,
  AuthUser,
  AvailabilityResponse,
  CreateAppointmentInput,
  CreateAppointmentResponse,
  LicenceStatusView,
  PatientAppointmentsResponse,
  PatientProfile,
  RescheduleAppointmentInput,
} from '../types';
import type {
  PublicDoctorsResponse,
  PublicServicesResponse,
  PublicSiteResponse,
} from '../types/public';
import { getFirebaseClientAuth } from './firebase';

export class ApiError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  requireAuth?: boolean;
  idTokenOverride?: string;
}

async function getBearerToken(override?: string): Promise<string | null> {
  if (override) return override;
  const auth = getFirebaseClientAuth();
  if (!auth?.currentUser) return null;
  return auth.currentUser.getIdToken();
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { body, requireAuth = false, idTokenOverride, headers, ...rest } = options;
  const requestHeaders = new Headers(headers);
  if (body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }

  const token = await getBearerToken(idTokenOverride);
  if (token) {
    requestHeaders.set('Authorization', `Bearer ${token}`);
  } else if (requireAuth) {
    throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in to continue.');
  }

  const response = await fetch(`/api/v1${path}`, {
    ...rest,
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const isJson = (response.headers.get('content-type') ?? '').includes(
    'application/json'
  );
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const errorObj = payload?.error;
    throw new ApiError(
      response.status,
      typeof errorObj?.code === 'string' ? errorObj.code : 'REQUEST_FAILED',
      typeof errorObj?.message === 'string'
        ? errorObj.message
        : `Request failed with status ${response.status}.`,
      errorObj?.details
    );
  }

  return payload as T;
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  timezone: string;
  firebaseConfigured: boolean;
  timestamp: string;
}

export interface RegisterPatientInput {
  name: string;
  phone: string;
  email?: string;
  consentAccepted: true;
}

export interface UpdatePatientProfileInput {
  name?: string;
  phone?: string;
  email?: string;
}

export interface OtpCheckResponse {
  allowed: boolean;
  remainingAttempts: number;
  windowSeconds: number;
}

export const api = {
  health: () => apiRequest<HealthResponse>('/health'),
  getMe: (idTokenOverride?: string) =>
    apiRequest<{ user: AuthUser }>('/auth/me', {
      requireAuth: true,
      idTokenOverride,
    }),
  registerPatient: (input: RegisterPatientInput, idTokenOverride?: string) =>
    apiRequest<{ user: AuthUser }>('/auth/register-patient', {
      method: 'POST',
      body: input,
      requireAuth: true,
      idTokenOverride,
    }),
  getPatientProfile: () =>
    apiRequest<{ profile: PatientProfile }>('/patient/profile', {
      requireAuth: true,
    }),
  updatePatientProfile: (input: UpdatePatientProfileInput) =>
    apiRequest<{ profile: PatientProfile }>('/patient/profile', {
      method: 'PATCH',
      body: input,
      requireAuth: true,
    }),
  deletePatientAccount: () =>
    apiRequest<{ deleted: boolean; anonymizedAppointments: number }>(
      '/patient/account',
      {
        method: 'DELETE',
        requireAuth: true,
      }
    ),
  checkPhoneOtpRateLimit: (phone: string) =>
    apiRequest<OtpCheckResponse>('/patient/otp-check', {
      method: 'POST',
      body: { phone },
    }),
  getLicenceStatus: () =>
    apiRequest<LicenceStatusView>('/licence/status', { requireAuth: true }),
  getPublicSite: (signal?: AbortSignal) =>
    apiRequest<PublicSiteResponse>('/public/site', { signal }),
  getPublicDoctors: (signal?: AbortSignal) =>
    apiRequest<PublicDoctorsResponse>('/public/doctors', { signal }),
  getPublicServices: (signal?: AbortSignal) =>
    apiRequest<PublicServicesResponse>('/public/services', { signal }),
  getAvailability: (
    params: { doctorId: string; serviceId: string; date: string },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams({
      doctorId: params.doctorId,
      serviceId: params.serviceId,
      date: params.date,
    });
    return apiRequest<AvailabilityResponse>(
      `/public/availability?${query.toString()}`,
      { signal }
    );
  },
  getPatientAppointments: (signal?: AbortSignal) =>
    apiRequest<PatientAppointmentsResponse>('/patient/appointments', {
      requireAuth: true,
      signal,
    }),
  createAppointment: (input: CreateAppointmentInput) =>
    apiRequest<CreateAppointmentResponse>('/appointments', {
      method: 'POST',
      body: input,
      requireAuth: true,
    }),
  cancelAppointment: (apptId: string, reason?: string) =>
    apiRequest<{ appointment: AppointmentMutationRecord }>(
      `/appointments/${encodeURIComponent(apptId)}/cancel`,
      {
        method: 'POST',
        body: reason ? { reason } : {},
        requireAuth: true,
      }
    ),
  rescheduleAppointment: (
    apptId: string,
    input: RescheduleAppointmentInput
  ) =>
    apiRequest<{ appointment: AppointmentMutationRecord }>(
      `/appointments/${encodeURIComponent(apptId)}/reschedule`,
      {
        method: 'POST',
        body: input,
        requireAuth: true,
      }
    ),
};
