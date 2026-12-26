import type { AppointmentStatus } from '../types';
import { apiRequest } from './api';

export interface StaffAppointmentItem {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  patientName: string;
  patientPhone: string | null;
  doctorName: string;
  serviceName: string;
  status: AppointmentStatus;
}

export interface StaffAppointmentsResponse {
  appointments: StaffAppointmentItem[];
  scope: 'today' | 'upcoming';
  date: string;
  timezone: string;
}

export const staffApi = {
  getAppointments: (
    scope: 'today' | 'upcoming',
    q?: string,
    signal?: AbortSignal
  ) => {
    const params = new URLSearchParams({ scope });
    if (q && q.trim()) params.set('q', q.trim());
    return apiRequest<StaffAppointmentsResponse>(
      `/staff/appointments?${params.toString()}`,
      { requireAuth: true, signal }
    );
  },

  updateStatus: (apptId: string, status: 'arrived' | 'completed') =>
    apiRequest<{ appointment: StaffAppointmentItem }>(
      `/staff/appointments/${encodeURIComponent(apptId)}/status`,
      {
        method: 'PATCH',
        body: { status },
        requireAuth: true,
      }
    ),
};
