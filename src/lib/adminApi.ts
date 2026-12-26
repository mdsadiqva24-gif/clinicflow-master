import type { AppointmentStatus } from '../types';
import type {
  AdminAppointmentView,
  AdminClinicProfile,
  AdminDoctorInput,
  AdminDoctorView,
  AdminNotificationLogsResponse,
  AdminNotificationsConfigResponse,
  AdminNotificationTemplate,
  AdminOverviewResponse,
  AdminPatientSummary,
  AdminScheduleConfig,
  AdminServiceInput,
  AdminServiceView,
  AdminStaffView,
  AdminWebsitePayload,
  AdminWebsiteSection,
  AdminWebsiteTheme,
  StaffPermission,
} from '../types/admin';
import { getFirebaseClientAuth } from './firebase';
import { apiRequest } from './api';

export interface WalkInAppointmentInput {
  doctorId: string;
  serviceId: string;
  date: string;
  startTime: string;
  idempotencyKey: string;
  patientName: string;
  patientPhone?: string;
  notes?: string;
}

export const adminApi = {
  getOverview: () =>
    apiRequest<AdminOverviewResponse>('/admin/overview', { requireAuth: true }),

  getAppointments: (filters?: {
    date?: string;
    doctorId?: string;
    status?: string;
    q?: string;
  }) => {
    const params = new URLSearchParams();
    if (filters?.date) params.set('date', filters.date);
    if (filters?.doctorId) params.set('doctorId', filters.doctorId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.q) params.set('q', filters.q);
    const qs = params.toString();
    return apiRequest<{ appointments: AdminAppointmentView[] }>(
      `/admin/appointments${qs ? `?${qs}` : ''}`,
      { requireAuth: true }
    );
  },

  updateAppointmentStatus: (
    apptId: string,
    status: AppointmentStatus,
    reason?: string
  ) =>
    apiRequest<{ appointment: AdminAppointmentView }>(
      `/admin/appointments/${encodeURIComponent(apptId)}/status`,
      {
        method: 'PATCH',
        body: reason ? { status, reason } : { status },
        requireAuth: true,
      }
    ),

  createWalkInAppointment: (input: WalkInAppointmentInput) =>
    apiRequest<{ appointment: { apptId: string }; replayed: boolean }>(
      '/appointments',
      {
        method: 'POST',
        body: input,
        requireAuth: true,
      }
    ),

  getDoctors: () =>
    apiRequest<{ doctors: AdminDoctorView[] }>('/admin/doctors', {
      requireAuth: true,
    }),

  createDoctor: (input: AdminDoctorInput) =>
    apiRequest<{ doctor: AdminDoctorView }>('/admin/doctors', {
      method: 'POST',
      body: input,
      requireAuth: true,
    }),

  updateDoctor: (doctorId: string, input: Partial<AdminDoctorInput>) =>
    apiRequest<{ doctor: AdminDoctorView }>(
      `/admin/doctors/${encodeURIComponent(doctorId)}`,
      { method: 'PATCH', body: input, requireAuth: true }
    ),

  deleteDoctor: (doctorId: string, hard = false) =>
    apiRequest<{ ok: boolean; doctorId: string }>(
      `/admin/doctors/${encodeURIComponent(doctorId)}${hard ? '?hard=true' : ''}`,
      { method: 'DELETE', requireAuth: true }
    ),

  getServices: () =>
    apiRequest<{ services: AdminServiceView[] }>('/admin/services', {
      requireAuth: true,
    }),

  createService: (input: AdminServiceInput) =>
    apiRequest<{ service: AdminServiceView }>('/admin/services', {
      method: 'POST',
      body: input,
      requireAuth: true,
    }),

  updateService: (serviceId: string, input: Partial<AdminServiceInput>) =>
    apiRequest<{ service: AdminServiceView }>(
      `/admin/services/${encodeURIComponent(serviceId)}`,
      { method: 'PATCH', body: input, requireAuth: true }
    ),

  deleteService: (serviceId: string) =>
    apiRequest<{ ok: boolean; serviceId: string }>(
      `/admin/services/${encodeURIComponent(serviceId)}`,
      { method: 'DELETE', requireAuth: true }
    ),

  getStaff: () =>
    apiRequest<{ staff: AdminStaffView[] }>('/admin/staff', {
      requireAuth: true,
    }),

  inviteStaff: (input: {
    name: string;
    email?: string;
    phone?: string;
    role: 'nurse' | 'helper';
    permissions: StaffPermission[];
  }) =>
    apiRequest<{ staffMember: AdminStaffView }>('/admin/staff', {
      method: 'POST',
      body: input,
      requireAuth: true,
    }),

  updateStaff: (
    staffId: string,
    input: {
      name?: string;
      role?: 'nurse' | 'helper';
      permissions?: StaffPermission[];
      active?: boolean;
    }
  ) =>
    apiRequest<{ staffMember: AdminStaffView }>(
      `/admin/staff/${encodeURIComponent(staffId)}`,
      { method: 'PATCH', body: input, requireAuth: true }
    ),

  getPatients: (q?: string) => {
    const qs = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    return apiRequest<{ patients: AdminPatientSummary[] }>(
      `/admin/patients${qs}`,
      { requireAuth: true }
    );
  },

  getProfile: () =>
    apiRequest<{ profile: AdminClinicProfile }>('/admin/profile', {
      requireAuth: true,
    }),

  updateProfile: (input: Partial<AdminClinicProfile>) =>
    apiRequest<{ profile: AdminClinicProfile }>('/admin/profile', {
      method: 'PUT',
      body: input,
      requireAuth: true,
    }),

  getSchedule: () =>
    apiRequest<{ schedule: AdminScheduleConfig | null }>('/admin/schedule', {
      requireAuth: true,
    }),

  updateSchedule: (input: Omit<AdminScheduleConfig, 'updatedAt'>) =>
    apiRequest<{ schedule: AdminScheduleConfig }>('/admin/schedule', {
      method: 'PUT',
      body: input,
      requireAuth: true,
    }),

  getWebsite: () =>
    apiRequest<AdminWebsitePayload>('/admin/website', { requireAuth: true }),

  saveWebsite: (input: {
    sections: AdminWebsiteSection[];
    theme: AdminWebsiteTheme | null;
    publish: boolean;
  }) =>
    apiRequest<AdminWebsitePayload & { published: boolean }>('/admin/website', {
      method: 'PUT',
      body: input,
      requireAuth: true,
    }),

  getNotificationsConfig: () =>
    apiRequest<AdminNotificationsConfigResponse>('/admin/notifications/config', {
      requireAuth: true,
    }),

  saveNotificationTemplates: (
    templates: Array<Omit<AdminNotificationTemplate, 'updatedAt'>>
  ) =>
    apiRequest<{ templates: AdminNotificationTemplate[] }>(
      '/admin/notifications/templates',
      {
        method: 'PUT',
        body: { templates },
        requireAuth: true,
      }
    ),

  getNotificationLogs: (limit = 25, offset = 0) =>
    apiRequest<AdminNotificationLogsResponse>(
      `/admin/notifications/logs?limit=${encodeURIComponent(String(limit))}&offset=${encodeURIComponent(String(offset))}`,
      { requireAuth: true }
    ),

  async downloadAppointmentsCsv(): Promise<void> {
    const auth = getFirebaseClientAuth();
    const token = auth?.currentUser ? await auth.currentUser.getIdToken() : null;
    const response = await fetch('/api/v1/admin/export/appointments', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      throw new Error(`Export failed with status ${response.status}.`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'appointments.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
