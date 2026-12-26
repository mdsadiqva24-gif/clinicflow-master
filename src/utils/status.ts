import type { AppointmentStatus, LicenceStatus, UserRole } from '../types';

export interface StatusMeta {
  label: string;
  className: string;
  dotColor: string;
}

export const APPOINTMENT_STATUS_META: Record<AppointmentStatus, StatusMeta> = {
  pending: {
    label: 'Pending',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
    dotColor: 'bg-amber-500',
  },
  confirmed: {
    label: 'Confirmed',
    className: 'bg-teal-50 text-teal-800 border-teal-200',
    dotColor: 'bg-teal-600',
  },
  arrived: {
    label: 'Arrived',
    className: 'bg-sky-50 text-sky-800 border-sky-200',
    dotColor: 'bg-sky-600',
  },
  completed: {
    label: 'Completed',
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    dotColor: 'bg-emerald-600',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
    dotColor: 'bg-slate-400',
  },
  no_show: {
    label: 'No Show',
    className: 'bg-rose-50 text-rose-800 border-rose-200',
    dotColor: 'bg-rose-500',
  },
};

export const LICENCE_STATUS_LABELS: Record<LicenceStatus, string> = {
  pending_activation: 'Pending Activation',
  trial: 'Trial',
  active: 'Active',
  expired: 'Expired',
  suspended: 'Suspended',
};

export function getAppointmentStatusMeta(status: AppointmentStatus): StatusMeta {
  return APPOINTMENT_STATUS_META[status];
}

export function canAccessRoles(
  userRole: UserRole | undefined,
  allowedRoles: readonly UserRole[]
): boolean {
  if (!userRole) return false;
  return allowedRoles.includes(userRole);
}

export function getDefaultRouteForRole(role: UserRole): string {
  switch (role) {
    case 'owner':
    case 'doctor':
      return '/admin';
    case 'nurse':
    case 'helper':
      return '/staff';
    case 'patient':
      return '/patient';
  }
}

export function getRoleLabel(role: UserRole): string {
  switch (role) {
    case 'owner':
      return 'Clinic Owner';
    case 'doctor':
      return 'Doctor';
    case 'nurse':
      return 'Nurse';
    case 'helper':
      return 'Front Desk / Helper';
    case 'patient':
      return 'Patient';
  }
}
