import { Router } from 'express';
import type { RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { env } from '../config/env';
import { assertValidTransition, isTerminalStatus } from '../lib/appointmentState';
import { logAuditEvent } from '../lib/audit';
import type { AuditEventInput } from '../lib/audit';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../lib/errors';
import { getCollections } from '../lib/firebase';
import {
  getCurrentDateTimeInTimezone,
  minutesToTimeString,
} from '../lib/scheduling';
import { requireRole, verifyAuth } from '../middleware/auth';
import { createBookingService } from '../services/bookingService';
import type { BookingService } from '../services/bookingService';
import {
  defaultNotificationService,
  type NotificationService,
} from '../services/notifications';
import type {
  AppointmentDoc,
  AppointmentStatus,
  ReservedInterval,
  StaffPermission,
  UserDoc,
} from '../types/firestore';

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

const statusPatchSchema = z
  .object({
    status: z.enum(['confirmed', 'arrived', 'completed', 'cancelled', 'no_show']),
  })
  .strict();

function requiredPermissionForStatus(
  status: Exclude<AppointmentStatus, 'pending'>
): StaffPermission | null {
  if (status === 'arrived') return 'mark_arrived';
  if (status === 'completed') return 'mark_completed';
  if (status === 'no_show') return 'mark_no_show';
  if (status === 'cancelled') return 'cancel_appointment';
  return null; // 'confirmed' restricted to owner/doctor
}

function hasStaffStatusPermission(
  actor: UserDoc,
  targetStatus: Exclude<AppointmentStatus, 'pending'>
): boolean {
  if (actor.role === 'owner' || actor.role === 'doctor') {
    return true;
  }
  const required = requiredPermissionForStatus(targetStatus);
  if (!required) return false;
  return Array.isArray(actor.permissions) && actor.permissions.includes(required);
}

function toMinimalStaffItem(
  appt: AppointmentDoc,
  doctorMap: Map<string, string>,
  serviceMap: Map<string, string>
): StaffAppointmentItem {
  const endMinute =
    typeof appt.endMinute === 'number'
      ? appt.endMinute
      : appt.startMinute + appt.durationMinutes;
  return {
    id: appt.apptId,
    date: appt.date,
    startTime: appt.startTime,
    endTime: endMinute < 1440 ? minutesToTimeString(endMinute) : '24:00',
    patientName: appt.patientName,
    patientPhone: appt.patientPhone ?? null,
    doctorName: doctorMap.get(appt.doctorId) ?? 'Doctor',
    serviceName: serviceMap.get(appt.serviceId) ?? 'Consultation',
    status: appt.status,
  };
}

export interface StaffStore {
  listAppointments(): Promise<AppointmentDoc[]>;
  updateAppointmentStatus(
    apptId: string,
    nextStatus: AppointmentStatus
  ): Promise<AppointmentDoc>;
  getDoctorsMap(): Promise<Map<string, string>>;
  getServicesMap(): Promise<Map<string, string>>;
  getTimezone(): Promise<string>;
}

function createFirestoreStaffStore(): StaffStore {
  return {
    async listAppointments() {
      const snap = await getCollections().appointments.limit(300).get();
      return snap.docs.map((d) => d.data());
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
    async getDoctorsMap() {
      const snap = await getCollections().doctors.limit(50).get();
      const map = new Map<string, string>();
      for (const doc of snap.docs) {
        const data = doc.data();
        map.set(data.doctorId || doc.id, data.name);
      }
      return map;
    },
    async getServicesMap() {
      const snap = await getCollections().services.limit(100).get();
      const map = new Map<string, string>();
      for (const doc of snap.docs) {
        const data = doc.data();
        map.set(data.serviceId || doc.id, data.name);
      }
      return map;
    },
    async getTimezone() {
      try {
        const snap = await getCollections().clinicScheduleDoc.get();
        const tz = snap.exists ? snap.data()?.timezone : undefined;
        if (typeof tz === 'string' && tz.trim().length > 0) return tz.trim();
      } catch {
        // Fallback below
      }
      return env.CLINIC_TIMEZONE;
    },
  };
}

export interface StaffRouterDependencies {
  authMiddleware?: RequestHandler;
  store?: StaffStore;
  bookingService?: Pick<BookingService, 'cancelAppointmentAtomic'>;
  auditLog?: (input: AuditEventInput) => Promise<string>;
  notifications?: Pick<NotificationService, 'triggerAppointmentEventAsync'> | null;
  now?: () => Date;
}

export function createStaffRouter(deps: StaffRouterDependencies = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const store = deps.store ?? createFirestoreStaffStore();
  const bookingService = deps.bookingService ?? createBookingService();
  const auditLog = deps.auditLog ?? logAuditEvent;
  const notifications =
    deps.notifications !== undefined
      ? deps.notifications
      : deps.store
        ? null
        : defaultNotificationService;
  const now = deps.now ?? (() => new Date());

  const ensureActiveAccount: RequestHandler = (req, _res, next) => {
    const actor = req.authUser;
    if (!actor) {
      next(new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.'));
      return;
    }
    if (actor.active === false) {
      next(
        new ForbiddenError(
          'ACCOUNT_DEACTIVATED',
          'Your staff account has been deactivated. Please contact the clinic owner.'
        )
      );
      return;
    }
    next();
  };

  router.use(
    authMiddleware,
    ensureActiveAccount,
    requireRole('nurse', 'helper', 'owner', 'doctor')
  );

  /**
   * Minimal front-desk queue view.
   * Never exposes patient email, internal IDs, notes, or concurrency metadata.
   */
  router.get('/appointments', async (req, res, next) => {
    try {
      const rawScope =
        typeof req.query.scope === 'string' ? req.query.scope.trim().toLowerCase() : 'today';
      const scope: 'today' | 'upcoming' = rawScope === 'upcoming' ? 'upcoming' : 'today';
      const q =
        typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

      const [appointments, doctorMap, serviceMap, timezone] = await Promise.all([
        store.listAppointments(),
        store.getDoctorsMap(),
        store.getServicesMap(),
        store.getTimezone(),
      ]);

      const { date: todayDate } = getCurrentDateTimeInTimezone(now(), timezone);

      let filtered = appointments.filter((appt) =>
        scope === 'today'
          ? appt.date === todayDate
          : appt.date > todayDate && !isTerminalStatus(appt.status)
      );

      filtered.sort((a, b) =>
        a.date !== b.date
          ? a.date.localeCompare(b.date)
          : a.startMinute - b.startMinute
      );

      let items = filtered.map((a) => toMinimalStaffItem(a, doctorMap, serviceMap));
      if (q) {
        items = items.filter(
          (item) =>
            item.patientName.toLowerCase().includes(q) ||
            (item.patientPhone ?? '').toLowerCase().includes(q)
        );
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        appointments: items,
        scope,
        date: todayDate,
        timezone,
      } satisfies StaffAppointmentsResponse);
    } catch (err) {
      next(err);
    }
  });

  /**
   * Permission-gated status update for front-desk staff.
   * Validates granular permission AND state machine transitions.
   */
  router.patch('/appointments/:id/status', async (req, res, next) => {
    try {
      const actor = req.authUser!;
      const apptId = String(req.params.id ?? '').trim();
      const parsed = statusPatchSchema.parse(req.body);

      if (!hasStaffStatusPermission(actor, parsed.status)) {
        throw new ForbiddenError(
          'INSUFFICIENT_PERMISSION',
          `You do not have permission to mark an appointment as "${parsed.status}".`
        );
      }

      const updated =
        parsed.status === 'cancelled'
          ? await bookingService.cancelAppointmentAtomic({
              actor,
              appointmentId: apptId,
            })
          : await store.updateAppointmentStatus(apptId, parsed.status);

      await auditLog({
        actorUid: actor.uid,
        actorRole: actor.role,
        action: `staff.appointment_status_${parsed.status}`,
        entityType: 'appointment',
        entityId: apptId,
        metadata: {
          newStatus: parsed.status,
        },
      });

      const [doctorMap, serviceMap] = await Promise.all([
        store.getDoctorsMap(),
        store.getServicesMap(),
      ]);

      if (notifications && (parsed.status === 'confirmed' || parsed.status === 'completed')) {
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
        appointment: toMinimalStaffItem(updated, doctorMap, serviceMap),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export const staffRouter = createStaffRouter();
