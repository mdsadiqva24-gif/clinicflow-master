import { Router } from 'express';
import type { RequestHandler } from 'express';
import { z } from 'zod';
import { UnauthorizedError } from '../lib/errors';
import { isValidDateString, isValidTimeString } from '../lib/scheduling';
import { verifyAuth } from '../middleware/auth';
import { requireActiveLicence } from '../middleware/licenceGuard';
import { createBookingService } from '../services/bookingService';
import type { BookingService } from '../services/bookingService';

const dateStringSchema = z
  .string()
  .trim()
  .refine(isValidDateString, 'Date must be a valid YYYY-MM-DD calendar date.');

const timeStringSchema = z
  .string()
  .trim()
  .refine(isValidTimeString, 'Time must be in HH:MM format (00:00–23:59).');

export const createAppointmentSchema = z
  .object({
    doctorId: z.string().trim().min(1, 'doctorId is required.').max(128),
    serviceId: z.string().trim().min(1, 'serviceId is required.').max(128),
    date: dateStringSchema,
    startTime: timeStringSchema,
    idempotencyKey: z
      .string()
      .trim()
      .min(8, 'idempotencyKey must be at least 8 characters.')
      .max(128, 'idempotencyKey must be 128 characters or fewer.')
      .regex(
        /^[a-zA-Z0-9_-]+$/,
        'idempotencyKey may only contain letters, digits, underscores, and hyphens.'
      ),
    notes: z.string().trim().max(500).optional(),
    // Walk-in fields are honored only for owner/doctor actors
    patientId: z.string().trim().min(1).max(128).optional(),
    patientName: z.string().trim().min(2).max(80).optional(),
    patientPhone: z
      .string()
      .trim()
      .regex(/^(?:[6-9]\d{9}|\+[1-9]\d{6,14})$/, 'Enter a valid mobile number.')
      .optional(),
  })
  .strict();

export const cancelAppointmentSchema = z
  .object({
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

export const rescheduleAppointmentSchema = z
  .object({
    date: dateStringSchema,
    startTime: timeStringSchema,
    doctorId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export interface AppointmentsRouterDependencies {
  authMiddleware?: RequestHandler;
  licenceMiddleware?: RequestHandler;
  bookingService?: BookingService;
}

export function createAppointmentsRouter(
  deps: AppointmentsRouterDependencies = {}
): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const licenceMiddleware = deps.licenceMiddleware ?? requireActiveLicence;
  const bookingService = deps.bookingService ?? createBookingService();

  /**
   * Creates an appointment atomically (first-come, first-served).
   * Patients always create online bookings for themselves; owners/doctors
   * create walk-in appointments.
   */
  router.post('/', authMiddleware, licenceMiddleware, async (req, res, next) => {
    try {
      const actor = req.authUser;
      if (!actor) {
        throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
      }

      const headerKey = req.header('idempotency-key');
      const rawBody =
        req.body && typeof req.body === 'object' ? { ...req.body } : {};
      if (!('idempotencyKey' in rawBody) && headerKey) {
        (rawBody as Record<string, unknown>).idempotencyKey = headerKey.trim();
      }

      const parsed = createAppointmentSchema.parse(rawBody);
      const isPrivileged = actor.role === 'owner' || actor.role === 'doctor';
      const source = isPrivileged ? 'walk_in' : 'online';

      const result = await bookingService.createAppointmentAtomic({
        actor,
        idempotencyKey: parsed.idempotencyKey,
        doctorId: parsed.doctorId,
        serviceId: parsed.serviceId,
        date: parsed.date,
        startTime: parsed.startTime,
        source,
        notes: parsed.notes,
        ...(isPrivileged
          ? {
              patientId: parsed.patientId,
              patientName: parsed.patientName,
              patientPhone: parsed.patientPhone,
            }
          : {}),
      });

      res.status(result.replayed ? 200 : 201).json({
        appointment: result.appointment,
        replayed: result.replayed,
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Cancels an appointment atomically and immediately releases the reserved slot.
   */
  router.post('/:id/cancel', authMiddleware, async (req, res, next) => {
    try {
      const actor = req.authUser;
      if (!actor) {
        throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
      }

      const appointmentId = String(req.params.id ?? '').trim();
      const parsed = cancelAppointmentSchema.parse(req.body ?? {});

      const cancelled = await bookingService.cancelAppointmentAtomic({
        actor,
        appointmentId,
        reason: parsed.reason,
      });

      res.status(200).json({ appointment: cancelled });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Reschedules an appointment atomically inside a single transaction.
   * Aborts with 409 and preserves original booking if target slot is unavailable.
   */
  router.post(
    '/:id/reschedule',
    authMiddleware,
    licenceMiddleware,
    async (req, res, next) => {
      try {
        const actor = req.authUser;
        if (!actor) {
          throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
        }

        const appointmentId = String(req.params.id ?? '').trim();
        const parsed = rescheduleAppointmentSchema.parse(req.body ?? {});

        const rescheduled = await bookingService.rescheduleAppointmentAtomic({
          actor,
          appointmentId,
          newDate: parsed.date,
          newStartTime: parsed.startTime,
          newDoctorId: parsed.doctorId,
        });

        res.status(200).json({ appointment: rescheduled });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export const appointmentsRouter = createAppointmentsRouter();
