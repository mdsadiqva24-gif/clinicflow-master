import type { AppointmentStatus } from '../types/firestore';
import { ConflictError } from './errors';

export const ALLOWED_STATUS_TRANSITIONS: Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['arrived', 'cancelled', 'no_show'],
  arrived: ['completed'],
  completed: [],
  cancelled: [],
  no_show: [],
};

export const TERMINAL_APPOINTMENT_STATUSES: ReadonlySet<AppointmentStatus> =
  new Set<AppointmentStatus>(['completed', 'cancelled', 'no_show']);

export function isTerminalStatus(status: AppointmentStatus): boolean {
  return TERMINAL_APPOINTMENT_STATUSES.has(status);
}

export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus
): boolean {
  const allowed = ALLOWED_STATUS_TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

export function assertValidTransition(
  from: AppointmentStatus,
  to: AppointmentStatus
): void {
  if (!canTransition(from, to)) {
    throw new ConflictError(
      'INVALID_STATUS_TRANSITION',
      `Cannot transition appointment status from "${from}" to "${to}".`
    );
  }
}
