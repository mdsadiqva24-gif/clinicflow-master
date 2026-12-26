import { Router } from 'express';
import type { RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { env } from '../config/env';
import { logAuditEvent } from '../lib/audit';
import type { AuditEventInput } from '../lib/audit';
import { UnauthorizedError } from '../lib/errors';
import { getCollections, isFirebaseAdminConfigured } from '../lib/firebase';
import { logger } from '../lib/logger';
import {
  generateAvailableSlots,
  getCurrentDateTimeInTimezone,
  isValidDateString,
  isValidTimeString,
  normalizeClinicScheduleDoc,
  parseTimeToMinutes,
} from '../lib/scheduling';
import type { GeneratedSlot } from '../lib/scheduling';
import { requireRole, verifyAuth } from '../middleware/auth';
import type {
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  DoctorScheduleOverride,
  ServiceDoc,
  TimeWindow,
  WeekdayKey,
} from '../types/firestore';
import {
  describeFirestoreUnavailableReason,
  isFirestoreUnavailableError,
} from './public';

const weekdayEnum = z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);

const timeStringSchema = z
  .string()
  .trim()
  .refine(isValidTimeString, 'Time must be in valid HH:MM format (00:00–23:59).');

const dateStringSchema = z
  .string()
  .trim()
  .refine(isValidDateString, 'Date must be a valid calendar date in YYYY-MM-DD format.');

const scheduleBreakSchema = z
  .object({
    startTime: timeStringSchema,
    endTime: timeStringSchema,
    label: z.string().trim().max(60).optional(),
  })
  .strict()
  .refine(
    (b) => parseTimeToMinutes(b.startTime) < parseTimeToMinutes(b.endTime),
    'Break startTime must be earlier than endTime.'
  );

export const adminScheduleSchema = z
  .object({
    timezone: z
      .string()
      .trim()
      .min(1)
      .refine((tz) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'timezone must be a valid IANA timezone (e.g. Asia/Kolkata).')
      .default(env.CLINIC_TIMEZONE),
    workingDays: z
      .array(weekdayEnum)
      .min(1, 'Select at least one working day.')
      .max(7)
      .transform((days) => Array.from(new Set(days))),
    openTime: timeStringSchema,
    closeTime: timeStringSchema,
    breaks: z.array(scheduleBreakSchema).max(10).default([]),
    holidays: z
      .array(dateStringSchema)
      .max(120)
      .default([])
      .transform((dates) => Array.from(new Set(dates)).sort()),
    defaultSlotDurationMin: z
      .number()
      .int('defaultSlotDurationMin must be a whole number.')
      .min(5, 'Minimum slot duration is 5 minutes.')
      .max(240, 'Maximum slot duration is 240 minutes.'),
    bufferMin: z
      .number()
      .int('bufferMin must be a whole number.')
      .min(0, 'bufferMin cannot be negative.')
      .max(120, 'Maximum buffer time is 120 minutes.')
      .default(0),
    maxAdvanceDays: z
      .number()
      .int('maxAdvanceDays must be a whole number.')
      .min(0, 'maxAdvanceDays cannot be negative.')
      .max(365, 'maxAdvanceDays cannot exceed 365 days.')
      .default(30),
    dailyBookingLimit: z
      .number()
      .int('dailyBookingLimit must be a whole number.')
      .min(1, 'dailyBookingLimit must be at least 1 when set.')
      .max(500, 'dailyBookingLimit cannot exceed 500.')
      .nullable()
      .optional(),
    minNoticeMinutes: z
      .number()
      .int('minNoticeMinutes must be a whole number.')
      .min(0, 'minNoticeMinutes cannot be negative.')
      .max(10_080)
      .default(0),
  })
  .strict()
  .superRefine((data, ctx) => {
    const openMin = parseTimeToMinutes(data.openTime);
    const closeMin = parseTimeToMinutes(data.closeTime);
    if (openMin >= closeMin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['closeTime'],
        message: 'closeTime must be later than openTime.',
      });
      return;
    }

    data.breaks.forEach((brk, index) => {
      const bStart = parseTimeToMinutes(brk.startTime);
      const bEnd = parseTimeToMinutes(brk.endTime);
      if (bStart < openMin || bEnd > closeMin) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['breaks', index],
          message: 'Each break interval must lie completely within openTime and closeTime.',
        });
      }
    });
  });

export type AdminScheduleInput = z.infer<typeof adminScheduleSchema>;

export const availabilityQuerySchema = z.object({
  doctorId: z.string().trim().min(1, 'doctorId is required.').max(128),
  serviceId: z.string().trim().min(1, 'serviceId is required.').max(128),
  date: dateStringSchema,
});

export interface PublicAvailabilityResponse {
  date: string;
  timezone: string;
  configured: boolean;
  doctorId?: string;
  serviceId?: string;
  serviceDurationMinutes?: number;
  slots: GeneratedSlot[];
}

export interface ScheduleRouterDependencies {
  isConfigured?: () => boolean;
  fetchClinicSchedule?: () => Promise<ClinicScheduleDoc | null>;
  saveClinicSchedule?: (doc: ClinicScheduleDoc) => Promise<ClinicScheduleDoc>;
  fetchDoctor?: (doctorId: string) => Promise<DoctorDoc | null>;
  fetchService?: (serviceId: string) => Promise<ServiceDoc | null>;
  fetchDoctorDaySchedule?: (
    doctorId: string,
    date: string
  ) => Promise<DoctorDayScheduleDoc | null>;
  authMiddleware?: RequestHandler;
  auditLog?: (input: AuditEventInput) => Promise<string>;
  now?: () => Date;
  unavailableCooldownMs?: number;
}

const ALL_WEEKDAYS: WeekdayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function buildWeeklyHoursFromSchedule(
  input: AdminScheduleInput
): Record<WeekdayKey, TimeWindow[]> {
  const openMin = parseTimeToMinutes(input.openTime);
  const closeMin = parseTimeToMinutes(input.closeTime);
  const workingSet = new Set<WeekdayKey>(input.workingDays);

  const sortedBreaks = input.breaks
    .map((b) => ({
      startMinute: parseTimeToMinutes(b.startTime),
      endMinute: parseTimeToMinutes(b.endTime),
    }))
    .sort((a, b) => a.startMinute - b.startMinute);

  const dayWindows: TimeWindow[] = [];
  let cursor = openMin;
  for (const brk of sortedBreaks) {
    if (brk.startMinute > cursor) {
      dayWindows.push({ startMinute: cursor, endMinute: brk.startMinute });
    }
    cursor = Math.max(cursor, brk.endMinute);
  }
  if (cursor < closeMin) {
    dayWindows.push({ startMinute: cursor, endMinute: closeMin });
  }

  const weeklyHours = {} as Record<WeekdayKey, TimeWindow[]>;
  for (const day of ALL_WEEKDAYS) {
    weeklyHours[day] = workingSet.has(day) ? dayWindows : [];
  }
  return weeklyHours;
}

function serializeScheduleResponse(doc: ClinicScheduleDoc | null) {
  if (!doc) return null;
  const normalized = normalizeClinicScheduleDoc(doc);
  if (!normalized) return null;
  const updatedAtRaw = doc.updatedAt;
  let updatedAt: string | null = null;
  if (typeof updatedAtRaw === 'string') {
    updatedAt = updatedAtRaw;
  } else if (updatedAtRaw instanceof Date) {
    updatedAt = updatedAtRaw.toISOString();
  } else if (
    updatedAtRaw &&
    typeof (updatedAtRaw as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      updatedAt = (updatedAtRaw as { toDate: () => Date }).toDate().toISOString();
    } catch {
      updatedAt = null;
    }
  }
  return {
    ...normalized,
    updatedAt,
  };
}

function buildEffectiveDoctorOverride(
  doctor: DoctorDoc
): DoctorScheduleOverride | null {
  const baseOverride = doctor.scheduleOverride ?? null;
  const leaveDates = Array.isArray(doctor.leaveDates) ? doctor.leaveDates : [];
  const mergedHolidays = Array.from(
    new Set([...(baseOverride?.holidays ?? []), ...leaveDates])
  );

  if (!baseOverride && mergedHolidays.length === 0) {
    return null;
  }

  return {
    ...(baseOverride ?? {}),
    ...(mergedHolidays.length > 0 ? { holidays: mergedHolidays } : {}),
  };
}

const DEFAULT_UNAVAILABLE_COOLDOWN_MS = 300_000;

export function createPublicAvailabilityRouter(
  deps: ScheduleRouterDependencies = {}
): Router {
  const router = Router();
  const isConfigured = deps.isConfigured ?? isFirebaseAdminConfigured;
  const now = deps.now ?? (() => new Date());
  const unavailableCooldownMs =
    deps.unavailableCooldownMs ?? DEFAULT_UNAVAILABLE_COOLDOWN_MS;
  let unavailableUntil = 0;

  const fetchClinicSchedule =
    deps.fetchClinicSchedule ??
    (async () => {
      const snap = await getCollections().clinicScheduleDoc.get();
      return snap.exists ? snap.data() ?? null : null;
    });
  const fetchDoctor =
    deps.fetchDoctor ??
    (async (doctorId: string) => {
      const snap = await getCollections().doctors.doc(doctorId).get();
      return snap.exists ? snap.data() ?? null : null;
    });
  const fetchService =
    deps.fetchService ??
    (async (serviceId: string) => {
      const snap = await getCollections().services.doc(serviceId).get();
      return snap.exists ? snap.data() ?? null : null;
    });
  const fetchDoctorDaySchedule =
    deps.fetchDoctorDaySchedule ??
    (async (doctorId: string, date: string) => {
      const snap = await getCollections()
        .doctorDaySchedules.doc(`${doctorId}_${date}`)
        .get();
      return snap.exists ? snap.data() ?? null : null;
    });

  router.get('/availability', async (req, res, next) => {
    try {
      const query = availabilityQuerySchema.parse(req.query);
      const currentTimeMs = now().getTime();

      const emptyResponse: PublicAvailabilityResponse = {
        date: query.date,
        timezone: env.CLINIC_TIMEZONE,
        configured: false,
        slots: [],
      };

      if (!isConfigured() || currentTimeMs < unavailableUntil) {
        res.status(200).json(emptyResponse);
        return;
      }

      try {
        const [scheduleDoc, doctorDoc, serviceDoc, dayScheduleDoc] =
          await Promise.all([
            fetchClinicSchedule(),
            fetchDoctor(query.doctorId),
            fetchService(query.serviceId),
            fetchDoctorDaySchedule(query.doctorId, query.date),
          ]);

        const normalizedSchedule = normalizeClinicScheduleDoc(scheduleDoc);
        if (
          !normalizedSchedule ||
          !doctorDoc ||
          doctorDoc.active !== true ||
          !serviceDoc ||
          serviceDoc.visible !== true ||
          serviceDoc.active === false
        ) {
          res.status(200).json({
            date: query.date,
            timezone: normalizedSchedule?.timezone ?? env.CLINIC_TIMEZONE,
            configured: false,
            slots: [],
          } satisfies PublicAvailabilityResponse);
          return;
        }

        const timezone = normalizedSchedule.timezone || env.CLINIC_TIMEZONE;
        const serviceDurationMinutes =
          serviceDoc.durationMinutes > 0
            ? serviceDoc.durationMinutes
            : normalizedSchedule.defaultSlotDurationMin;
        const currentDateTimeInClinicTz = getCurrentDateTimeInTimezone(
          now(),
          timezone
        );
        const doctorOverride = buildEffectiveDoctorOverride(doctorDoc);

        const slots = generateAvailableSlots({
          date: query.date,
          clinicSchedule: normalizedSchedule,
          doctorScheduleOverride: doctorOverride,
          serviceDurationMinutes,
          reservedIntervals: dayScheduleDoc?.reservedIntervals ?? [],
          currentDateTimeInClinicTz,
        });

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          date: query.date,
          timezone,
          configured: true,
          doctorId: doctorDoc.doctorId,
          serviceId: serviceDoc.serviceId,
          serviceDurationMinutes,
          slots,
        } satisfies PublicAvailabilityResponse);
      } catch (err) {
        if (isFirestoreUnavailableError(err)) {
          const alreadyUnavailable = currentTimeMs < unavailableUntil;
          unavailableUntil = currentTimeMs + unavailableCooldownMs;
          if (!alreadyUnavailable) {
            logger.info('availability_firestore_unavailable', {
              cooldownMs: unavailableCooldownMs,
              reason: describeFirestoreUnavailableReason(err),
            });
          }
        } else {
          logger.warn('availability_read_fallback', {
            error: err instanceof Error ? err.message : 'unknown_error',
          });
        }
        res.status(200).json(emptyResponse);
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export function createAdminScheduleRouter(
  deps: ScheduleRouterDependencies = {}
): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const auditLog = deps.auditLog ?? logAuditEvent;

  const fetchClinicSchedule =
    deps.fetchClinicSchedule ??
    (async () => {
      const snap = await getCollections().clinicScheduleDoc.get();
      return snap.exists ? snap.data() ?? null : null;
    });

  const saveClinicSchedule =
    deps.saveClinicSchedule ??
    (async (doc: ClinicScheduleDoc): Promise<ClinicScheduleDoc> => {
      const ref = getCollections().clinicScheduleDoc;
      await ref.set(
        {
          ...doc,
          updatedAt: FieldValue.serverTimestamp(),
        } as unknown as ClinicScheduleDoc,
        { merge: false }
      );
      const saved = await ref.get();
      return saved.data() ?? doc;
    });

  router.get(
    '/schedule',
    authMiddleware,
    requireRole('owner', 'doctor'),
    async (_req, res, next) => {
      try {
        const doc = await fetchClinicSchedule();
        res.status(200).json({ schedule: serializeScheduleResponse(doc) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.put(
    '/schedule',
    authMiddleware,
    requireRole('owner', 'doctor'),
    async (req, res, next) => {
      try {
        const authUser = req.authUser;
        if (!authUser) {
          throw new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.');
        }

        const parsed = adminScheduleSchema.parse(req.body);
        const scheduleDoc: ClinicScheduleDoc = {
          timezone: parsed.timezone,
          slotDurationMinutes: parsed.defaultSlotDurationMin,
          maxAdvanceBookingDays: parsed.maxAdvanceDays,
          minNoticeMinutes: parsed.minNoticeMinutes,
          weeklyHours: buildWeeklyHoursFromSchedule(parsed),
          closedDates: parsed.holidays,
          workingDays: parsed.workingDays,
          openTime: parsed.openTime,
          closeTime: parsed.closeTime,
          breaks: parsed.breaks,
          holidays: parsed.holidays,
          defaultSlotDurationMin: parsed.defaultSlotDurationMin,
          bufferMin: parsed.bufferMin,
          maxAdvanceDays: parsed.maxAdvanceDays,
          dailyBookingLimit: parsed.dailyBookingLimit ?? null,
          updatedAt: new Date().toISOString(),
        };

        const savedDoc = await saveClinicSchedule(scheduleDoc);

        await auditLog({
          actorUid: authUser.uid,
          actorRole: authUser.role,
          action: 'clinic.schedule_updated',
          entityType: 'clinicSettings',
          entityId: 'schedule',
          metadata: {
            timezone: parsed.timezone,
            workingDayCount: parsed.workingDays.length,
            breakCount: parsed.breaks.length,
            holidayCount: parsed.holidays.length,
            defaultSlotDurationMin: parsed.defaultSlotDurationMin,
            bufferMin: parsed.bufferMin,
            maxAdvanceDays: parsed.maxAdvanceDays,
            dailyBookingLimit: parsed.dailyBookingLimit ?? null,
          },
        });

        res.status(200).json({ schedule: serializeScheduleResponse(savedDoc) });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export const publicAvailabilityRouter = createPublicAvailabilityRouter();
export const adminScheduleRouter = createAdminScheduleRouter();
