import crypto from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { sanitizeAuditMetadata } from '../lib/audit';
import type { AuditEventInput } from '../lib/audit';
import { assertValidTransition } from '../lib/appointmentState';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../lib/errors';
import { getAdminFirestore, getCollections } from '../lib/firebase';
import {
  generateAvailableSlots,
  getCurrentDateTimeInTimezone,
  hasIntervalOverlap,
  isValidDateString,
  isValidTimeString,
  normalizeClinicScheduleDoc,
  parseTimeToMinutes,
} from '../lib/scheduling';
import { evaluateLicence } from '../middleware/licenceGuard';
import {
  defaultNotificationService,
  type NotificationService,
} from './notifications';
import type {
  AppointmentDoc,
  AppointmentStatus,
  ClinicLicenceDoc,
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  DoctorScheduleOverride,
  IdempotencyKeyDoc,
  ReservedInterval,
  ServiceDoc,
  UserDoc,
} from '../types/firestore';

export const SLOT_TAKEN_MESSAGE =
  'Sorry! This time slot was just booked. Please choose another available time.';

const INACTIVE_INTERVAL_STATUSES = new Set<AppointmentStatus>([
  'cancelled',
  'no_show',
]);

const RESCHEDULABLE_STATUSES = new Set<AppointmentStatus>([
  'pending',
  'confirmed',
]);

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface BookingTransaction {
  getLicence(): Promise<ClinicLicenceDoc | null>;
  getIdempotencyKey(key: string): Promise<IdempotencyKeyDoc | null>;
  getClinicSchedule(): Promise<ClinicScheduleDoc | null>;
  getDoctor(doctorId: string): Promise<DoctorDoc | null>;
  getService(serviceId: string): Promise<ServiceDoc | null>;
  getAppointment(apptId: string): Promise<AppointmentDoc | null>;
  getDoctorDaySchedule(
    doctorId: string,
    date: string
  ): Promise<DoctorDayScheduleDoc | null>;
  setDoctorDaySchedule(doc: DoctorDayScheduleDoc): void;
  setAppointment(doc: AppointmentDoc): void;
  setIdempotencyKey(doc: IdempotencyKeyDoc): void;
  addAuditLog(input: AuditEventInput): void;
}

export interface BookingStore {
  runTransaction<T>(fn: (tx: BookingTransaction) => Promise<T>): Promise<T>;
  generateId(): string;
  now(): Date;
}

export function createFirestoreBookingStore(
  dbProvider: () => Firestore = getAdminFirestore
): BookingStore {
  return {
    runTransaction<T>(fn: (tx: BookingTransaction) => Promise<T>): Promise<T> {
      const db = dbProvider();
      const cols = getCollections(db);
      return db.runTransaction(async (fsTx) => {
        const txAdapter: BookingTransaction = {
          async getLicence() {
            const snap = await fsTx.get(cols.clinicLicenceDoc);
            return snap.exists ? snap.data() ?? null : null;
          },
          async getIdempotencyKey(key: string) {
            const snap = await fsTx.get(cols.idempotencyKeys.doc(key));
            return snap.exists ? snap.data() ?? null : null;
          },
          async getClinicSchedule() {
            const snap = await fsTx.get(cols.clinicScheduleDoc);
            return snap.exists ? snap.data() ?? null : null;
          },
          async getDoctor(doctorId: string) {
            const snap = await fsTx.get(cols.doctors.doc(doctorId));
            return snap.exists ? snap.data() ?? null : null;
          },
          async getService(serviceId: string) {
            const snap = await fsTx.get(cols.services.doc(serviceId));
            return snap.exists ? snap.data() ?? null : null;
          },
          async getAppointment(apptId: string) {
            const snap = await fsTx.get(cols.appointments.doc(apptId));
            return snap.exists ? snap.data() ?? null : null;
          },
          async getDoctorDaySchedule(doctorId: string, date: string) {
            const snap = await fsTx.get(
              cols.doctorDaySchedules.doc(`${doctorId}_${date}`)
            );
            return snap.exists ? snap.data() ?? null : null;
          },
          setDoctorDaySchedule(doc: DoctorDayScheduleDoc) {
            fsTx.set(cols.doctorDaySchedules.doc(doc.id), doc);
          },
          setAppointment(doc: AppointmentDoc) {
            fsTx.set(cols.appointments.doc(doc.apptId), doc);
          },
          setIdempotencyKey(doc: IdempotencyKeyDoc) {
            fsTx.set(cols.idempotencyKeys.doc(doc.key), doc);
          },
          addAuditLog(input: AuditEventInput) {
            const ref = cols.auditLogs.doc();
            fsTx.set(ref, {
              logId: ref.id,
              actorUid: input.actorUid,
              actorRole: input.actorRole,
              action: input.action,
              entityType: input.entityType,
              entityId: input.entityId,
              metadata: sanitizeAuditMetadata(input.metadata),
              createdAt: new Date().toISOString(),
            });
          },
        };

        return fn(txAdapter);
      });
    },
    generateId() {
      return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    },
    now() {
      return new Date();
    },
  };
}

export interface CreateAppointmentInput {
  actor: UserDoc;
  idempotencyKey: string;
  doctorId: string;
  serviceId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  source: 'online' | 'walk_in';
  patientId?: string;
  patientName?: string;
  patientPhone?: string;
  notes?: string;
}

export interface CreateAppointmentResult {
  appointment: AppointmentDoc;
  replayed: boolean;
}

export interface CancelAppointmentInput {
  actor: UserDoc;
  appointmentId: string;
  reason?: string;
}

export interface RescheduleAppointmentInput {
  actor: UserDoc;
  appointmentId: string;
  newDate: string;
  newStartTime: string;
  newDoctorId?: string;
}

function buildEffectiveDoctorOverride(
  doctor: DoctorDoc
): DoctorScheduleOverride | null {
  const base = doctor.scheduleOverride ?? null;
  const leaveDates = Array.isArray(doctor.leaveDates) ? doctor.leaveDates : [];
  const mergedHolidays = Array.from(
    new Set([...(base?.holidays ?? []), ...leaveDates])
  );
  if (!base && mergedHolidays.length === 0) return null;
  return {
    ...(base ?? {}),
    ...(mergedHolidays.length > 0 ? { holidays: mergedHolidays } : {}),
  };
}

function computeBookingRequestHash(payload: {
  actorUid: string;
  patientId: string;
  doctorId: string;
  serviceId: string;
  date: string;
  startTime: string;
  source: 'online' | 'walk_in';
}): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');
}

function isOwnerOrDoctor(actor: UserDoc): boolean {
  return actor.role === 'owner' || actor.role === 'doctor';
}

function computeHoursUntilAppointment(
  apptDate: string,
  apptStartMinute: number,
  currentDateTime: { date: string; minuteOfDay: number }
): number {
  const [ay, am, ad] = apptDate.split('-').map(Number);
  const [cy, cm, cd] = currentDateTime.date.split('-').map(Number);
  const apptUtcDays = Date.UTC(ay, am - 1, ad) / 86_400_000;
  const curUtcDays = Date.UTC(cy, cm - 1, cd) / 86_400_000;
  const diffMinutes = (apptUtcDays - curUtcDays) * 1440 + (apptStartMinute - currentDateTime.minuteOfDay);
  return diffMinutes / 60;
}

function validateAndComputeSlotInterval(params: {
  date: string;
  startTime: string;
  scheduleDoc: ClinicScheduleDoc | null;
  doctor: DoctorDoc | null;
  service: ServiceDoc | null;
  reservedIntervals: ReservedInterval[];
  now: Date;
}): { startMinute: number; endMinute: number; durationMinutes: number; timezone: string } {
  const { date, startTime, scheduleDoc, doctor, service, reservedIntervals, now } = params;

  if (!isValidDateString(date) || !isValidTimeString(startTime)) {
    throw new ConflictError(
      'INVALID_SLOT_SPECIFICATION',
      'Invalid appointment date or start time.'
    );
  }

  const normalizedSchedule = normalizeClinicScheduleDoc(scheduleDoc);
  if (!normalizedSchedule) {
    throw new ConflictError(
      'SCHEDULE_NOT_CONFIGURED',
      'Clinic schedule is not configured yet.'
    );
  }

  if (!doctor || doctor.active !== true) {
    throw new NotFoundError(
      'DOCTOR_UNAVAILABLE',
      'Selected doctor is not available for booking.'
    );
  }

  if (!service || service.visible !== true || service.active === false) {
    throw new NotFoundError(
      'SERVICE_UNAVAILABLE',
      'Selected service is not available for booking.'
    );
  }

  const durationMinutes =
    service.durationMinutes > 0
      ? service.durationMinutes
      : normalizedSchedule.defaultSlotDurationMin;
  const startMinute = parseTimeToMinutes(startTime);
  const endMinute = startMinute + durationMinutes;
  const timezone = normalizedSchedule.timezone || 'Asia/Kolkata';
  const currentDateTimeInClinicTz = getCurrentDateTimeInTimezone(now, timezone);

  // Defense-in-depth overlap check against all active reserved intervals FIRST
  // so variable-duration overlapping requests always get the exact 409 message
  const activeIntervals = reservedIntervals.filter(
    (interval) =>
      interval.startMinute < interval.endMinute &&
      !INACTIVE_INTERVAL_STATUSES.has(interval.status)
  );
  const hasOverlap = activeIntervals.some((interval) =>
    hasIntervalOverlap(startMinute, endMinute, interval.startMinute, interval.endMinute)
  );
  if (hasOverlap) {
    throw new ConflictError('SLOT_ALREADY_BOOKED', SLOT_TAKEN_MESSAGE);
  }

  const doctorOverride = buildEffectiveDoctorOverride(doctor);
  const candidateSlots = generateAvailableSlots({
    date,
    clinicSchedule: normalizedSchedule,
    doctorScheduleOverride: doctorOverride,
    serviceDurationMinutes: durationMinutes,
    reservedIntervals: activeIntervals,
    currentDateTimeInClinicTz,
  });

  const matchingSlot = candidateSlots.find(
    (slot) => slot.startMinute === startMinute && slot.endMinute === endMinute
  );

  if (!matchingSlot) {
    throw new ConflictError(
      'SLOT_UNAVAILABLE',
      'Selected time slot is outside available clinic hours or cannot be booked.'
    );
  }

  if (!matchingSlot.available) {
    if (matchingSlot.reason === 'booked') {
      throw new ConflictError('SLOT_ALREADY_BOOKED', SLOT_TAKEN_MESSAGE);
    }
    throw new ConflictError(
      'DAILY_BOOKING_LIMIT_REACHED',
      'The daily booking limit has been reached for this date. Please choose another date.'
    );
  }

  return { startMinute, endMinute, durationMinutes, timezone };
}

function assertActiveLicenceInTx(licence: ClinicLicenceDoc | null, nowMs: number): void {
  const evaluation = evaluateLicence(licence, nowMs);
  if (!evaluation.allowed) {
    throw new ForbiddenError(
      evaluation.errorCode ?? 'LICENCE_EXPIRED',
      evaluation.message ?? 'Clinic licence is not active.'
    );
  }
}

export interface BookingServiceOptions {
  notifications?: Pick<NotificationService, 'triggerAppointmentEventAsync'> | null;
}

export function createBookingService(
  customStore?: BookingStore,
  options?: BookingServiceOptions
) {
  const store = customStore ?? createFirestoreBookingStore();
  const notifications =
    options?.notifications !== undefined
      ? options.notifications
      : customStore
        ? null
        : defaultNotificationService;

  return {
    async createAppointmentAtomic(
      input: CreateAppointmentInput
    ): Promise<CreateAppointmentResult> {
      const { actor } = input;
      const isWalkIn = input.source === 'walk_in';

      if (isWalkIn && !isOwnerOrDoctor(actor)) {
        throw new ForbiddenError(
          'INSUFFICIENT_ROLE',
          'Only clinic owners or doctors can create walk-in appointments.'
        );
      }

      const resolvedPatientId = isWalkIn
        ? (input.patientId?.trim() || `walkin_${store.generateId()}`)
        : actor.uid;
      const resolvedPatientName = isWalkIn
        ? (input.patientName?.trim() || 'Walk-in Patient')
        : actor.name;
      const resolvedPatientPhone = isWalkIn
        ? input.patientPhone?.trim()
        : actor.phone;

      const requestHash = computeBookingRequestHash({
        actorUid: actor.uid,
        patientId: resolvedPatientId,
        doctorId: input.doctorId,
        serviceId: input.serviceId,
        date: input.date,
        startTime: input.startTime,
        source: input.source,
      });

      const result = await store.runTransaction(async (tx) => {
        const now = store.now();
        const nowMs = now.getTime();
        const nowIso = now.toISOString();

        // Reads before any writes (required by Firestore transactions)
        const [
          licence,
          existingIdempotency,
          scheduleDoc,
          doctor,
          service,
          daySchedule,
        ] = await Promise.all([
          tx.getLicence(),
          tx.getIdempotencyKey(input.idempotencyKey),
          tx.getClinicSchedule(),
          tx.getDoctor(input.doctorId),
          tx.getService(input.serviceId),
          tx.getDoctorDaySchedule(input.doctorId, input.date),
        ]);

        assertActiveLicenceInTx(licence, nowMs);

        if (existingIdempotency) {
          if (
            existingIdempotency.requestHash &&
            existingIdempotency.requestHash !== requestHash
          ) {
            throw new ConflictError(
              'IDEMPOTENCY_KEY_REUSED',
              'This idempotency key was already used for a different booking request.'
            );
          }
          if (existingIdempotency.responseRefId) {
            const cachedAppt = await tx.getAppointment(
              existingIdempotency.responseRefId
            );
            if (cachedAppt) {
              return { appointment: cachedAppt, replayed: true };
            }
          }
        }

        const existingIntervals = daySchedule?.reservedIntervals ?? [];
        const { startMinute, endMinute, durationMinutes } =
          validateAndComputeSlotInterval({
            date: input.date,
            startTime: input.startTime,
            scheduleDoc,
            doctor,
            service,
            reservedIntervals: existingIntervals,
            now,
          });

        const bookingMode = scheduleDoc?.bookingMode ?? 'manual';
        const initialStatus: AppointmentStatus =
          bookingMode === 'auto' ? 'confirmed' : 'pending';

        const apptId = store.generateId();
        const dayDocId = `${input.doctorId}_${input.date}`;
        const nextVersion = (daySchedule?.version ?? 0) + 1;

        const newInterval: ReservedInterval = {
          apptId,
          startMinute,
          endMinute,
          status: initialStatus,
        };

        const appointment: AppointmentDoc = {
          apptId,
          patientId: resolvedPatientId,
          patientName: resolvedPatientName,
          ...(resolvedPatientPhone ? { patientPhone: resolvedPatientPhone } : {}),
          doctorId: input.doctorId,
          serviceId: input.serviceId,
          date: input.date,
          startTime: input.startTime,
          startMinute,
          endMinute,
          durationMinutes,
          source: input.source,
          status: initialStatus,
          ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
          createdByUid: actor.uid,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.setDoctorDaySchedule({
          id: dayDocId,
          doctorId: input.doctorId,
          date: input.date,
          version: nextVersion,
          reservedIntervals: [...existingIntervals, newInterval],
          updatedAt: nowIso,
        });

        tx.setAppointment(appointment);

        tx.setIdempotencyKey({
          key: input.idempotencyKey,
          actorUid: actor.uid,
          route: 'POST /api/v1/appointments',
          requestHash,
          statusCode: 201,
          responseRefId: apptId,
          createdAt: nowIso,
          expiresAt: new Date(nowMs + IDEMPOTENCY_TTL_MS).toISOString(),
        });

        tx.addAuditLog({
          actorUid: actor.uid,
          actorRole: actor.role,
          action: 'appointment.created',
          entityType: 'appointment',
          entityId: apptId,
          metadata: {
            doctorId: input.doctorId,
            serviceId: input.serviceId,
            date: input.date,
            startTime: input.startTime,
            status: initialStatus,
            source: input.source,
            guardVersion: nextVersion,
          },
        });

        return { appointment, replayed: false };
      });

      if (!result.replayed && notifications) {
        notifications.triggerAppointmentEventAsync({
          event:
            result.appointment.status === 'confirmed'
              ? 'booking_confirmed'
              : 'booking_created',
          appointment: result.appointment,
          context: {
            patientEmail: actor.role === 'patient' ? actor.email ?? null : null,
            patientPhone: result.appointment.patientPhone ?? actor.phone ?? null,
          },
        });
      }

      return result;
    },

    async cancelAppointmentAtomic(
      input: CancelAppointmentInput
    ): Promise<AppointmentDoc> {
      const { actor, appointmentId, reason } = input;

      const cancelled = await store.runTransaction(async (tx) => {
        const now = store.now();
        const nowIso = now.toISOString();

        const [appointment, scheduleDoc] = await Promise.all([
          tx.getAppointment(appointmentId),
          tx.getClinicSchedule(),
        ]);

        if (!appointment) {
          throw new NotFoundError(
            'APPOINTMENT_NOT_FOUND',
            'Appointment could not be found.'
          );
        }

        const privileged = isOwnerOrDoctor(actor);
        if (!privileged && appointment.patientId !== actor.uid) {
          throw new ForbiddenError(
            'FORBIDDEN_APPOINTMENT_ACCESS',
            'You do not have permission to cancel this appointment.'
          );
        }

        assertValidTransition(appointment.status, 'cancelled');

        if (!privileged) {
          const graceHours = scheduleDoc?.cancelGraceHours;
          if (typeof graceHours === 'number' && graceHours > 0) {
            const timezone = scheduleDoc?.timezone || 'Asia/Kolkata';
            const currentDt = getCurrentDateTimeInTimezone(now, timezone);
            const hoursRemaining = computeHoursUntilAppointment(
              appointment.date,
              appointment.startMinute,
              currentDt
            );
            if (hoursRemaining < graceHours) {
              throw new ForbiddenError(
                'CANCEL_GRACE_EXPIRED',
                `Online cancellation closes ${graceHours} hour(s) before the appointment. Please contact the clinic.`
              );
            }
          }
        }

        const daySchedule = await tx.getDoctorDaySchedule(
          appointment.doctorId,
          appointment.date
        );
        const dayDocId = `${appointment.doctorId}_${appointment.date}`;
        const updatedIntervals = (daySchedule?.reservedIntervals ?? []).filter(
          (interval) => interval.apptId !== appointment.apptId
        );
        const nextVersion = (daySchedule?.version ?? 0) + 1;

        const cancelledAppointment: AppointmentDoc = {
          ...appointment,
          status: 'cancelled',
          updatedAt: nowIso,
        };

        tx.setDoctorDaySchedule({
          id: dayDocId,
          doctorId: appointment.doctorId,
          date: appointment.date,
          version: nextVersion,
          reservedIntervals: updatedIntervals,
          updatedAt: nowIso,
        });

        tx.setAppointment(cancelledAppointment);

        tx.addAuditLog({
          actorUid: actor.uid,
          actorRole: actor.role,
          action: 'appointment.cancelled',
          entityType: 'appointment',
          entityId: appointment.apptId,
          metadata: {
            doctorId: appointment.doctorId,
            date: appointment.date,
            startTime: appointment.startTime,
            previousStatus: appointment.status,
            reason: reason?.trim() ? reason.trim().slice(0, 200) : null,
            guardVersion: nextVersion,
          },
        });

        return cancelledAppointment;
      });

      if (notifications) {
        notifications.triggerAppointmentEventAsync({
          event: 'booking_cancelled',
          appointment: cancelled,
          context: {
            patientEmail: actor.uid === cancelled.patientId ? actor.email ?? null : null,
            patientPhone: cancelled.patientPhone ?? null,
          },
        });
      }

      return cancelled;
    },

    async rescheduleAppointmentAtomic(
      input: RescheduleAppointmentInput
    ): Promise<AppointmentDoc> {
      const { actor, appointmentId, newDate, newStartTime } = input;

      const rescheduled = await store.runTransaction(async (tx) => {
        const now = store.now();
        const nowMs = now.getTime();
        const nowIso = now.toISOString();

        const [licence, appointment, scheduleDoc] = await Promise.all([
          tx.getLicence(),
          tx.getAppointment(appointmentId),
          tx.getClinicSchedule(),
        ]);

        assertActiveLicenceInTx(licence, nowMs);

        if (!appointment) {
          throw new NotFoundError(
            'APPOINTMENT_NOT_FOUND',
            'Appointment could not be found.'
          );
        }

        const privileged = isOwnerOrDoctor(actor);
        if (!privileged && appointment.patientId !== actor.uid) {
          throw new ForbiddenError(
            'FORBIDDEN_APPOINTMENT_ACCESS',
            'You do not have permission to reschedule this appointment.'
          );
        }

        if (!RESCHEDULABLE_STATUSES.has(appointment.status)) {
          throw new ConflictError(
            'CANNOT_RESCHEDULE_STATUS',
            `Appointments in "${appointment.status}" status cannot be rescheduled.`
          );
        }

        const targetDoctorId = input.newDoctorId?.trim() || appointment.doctorId;
        const sameDayDoc =
          targetDoctorId === appointment.doctorId && newDate === appointment.date;

        const [targetDoctor, service, oldDaySchedule, targetDayScheduleRaw] =
          await Promise.all([
            tx.getDoctor(targetDoctorId),
            tx.getService(appointment.serviceId),
            tx.getDoctorDaySchedule(appointment.doctorId, appointment.date),
            sameDayDoc
              ? Promise.resolve(null)
              : tx.getDoctorDaySchedule(targetDoctorId, newDate),
          ]);

        const targetDaySchedule = sameDayDoc
          ? oldDaySchedule
          : targetDayScheduleRaw;

        const targetIntervalsWithoutSelf = (
          targetDaySchedule?.reservedIntervals ?? []
        ).filter((interval) => interval.apptId !== appointment.apptId);

        const { startMinute: newStartMinute, endMinute: newEndMinute, durationMinutes } =
          validateAndComputeSlotInterval({
            date: newDate,
            startTime: newStartTime,
            scheduleDoc,
            doctor: targetDoctor,
            service,
            reservedIntervals: targetIntervalsWithoutSelf,
            now,
          });

        const newInterval: ReservedInterval = {
          apptId: appointment.apptId,
          startMinute: newStartMinute,
          endMinute: newEndMinute,
          status: appointment.status,
        };

        if (sameDayDoc) {
          const nextVersion = (oldDaySchedule?.version ?? 0) + 1;
          tx.setDoctorDaySchedule({
            id: `${targetDoctorId}_${newDate}`,
            doctorId: targetDoctorId,
            date: newDate,
            version: nextVersion,
            reservedIntervals: [...targetIntervalsWithoutSelf, newInterval],
            updatedAt: nowIso,
          });
        } else {
          // Release old interval and reserve new interval atomically in one transaction
          const oldRemaining = (oldDaySchedule?.reservedIntervals ?? []).filter(
            (interval) => interval.apptId !== appointment.apptId
          );
          tx.setDoctorDaySchedule({
            id: `${appointment.doctorId}_${appointment.date}`,
            doctorId: appointment.doctorId,
            date: appointment.date,
            version: (oldDaySchedule?.version ?? 0) + 1,
            reservedIntervals: oldRemaining,
            updatedAt: nowIso,
          });
          tx.setDoctorDaySchedule({
            id: `${targetDoctorId}_${newDate}`,
            doctorId: targetDoctorId,
            date: newDate,
            version: (targetDaySchedule?.version ?? 0) + 1,
            reservedIntervals: [...targetIntervalsWithoutSelf, newInterval],
            updatedAt: nowIso,
          });
        }

        const updatedAppointment: AppointmentDoc = {
          ...appointment,
          doctorId: targetDoctorId,
          date: newDate,
          startTime: newStartTime,
          startMinute: newStartMinute,
          endMinute: newEndMinute,
          durationMinutes,
          updatedAt: nowIso,
        };

        tx.setAppointment(updatedAppointment);

        tx.addAuditLog({
          actorUid: actor.uid,
          actorRole: actor.role,
          action: 'appointment.rescheduled',
          entityType: 'appointment',
          entityId: appointment.apptId,
          metadata: {
            oldDoctorId: appointment.doctorId,
            oldDate: appointment.date,
            oldStartTime: appointment.startTime,
            newDoctorId: targetDoctorId,
            newDate,
            newStartTime,
          },
        });

        return updatedAppointment;
      });

      if (notifications) {
        notifications.triggerAppointmentEventAsync({
          event: 'booking_rescheduled',
          appointment: rescheduled,
          context: {
            patientEmail: actor.uid === rescheduled.patientId ? actor.email ?? null : null,
            patientPhone: rescheduled.patientPhone ?? null,
          },
        });
      }

      return rescheduled;
    },
  };
}

export type BookingService = ReturnType<typeof createBookingService>;
