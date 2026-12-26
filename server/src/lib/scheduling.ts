import type {
  AppointmentStatus,
  ClinicScheduleDoc,
  DoctorScheduleOverride,
  ScheduleBreak,
  WeekdayKey,
} from '../types/firestore';

export const DEFAULT_CLINIC_TIMEZONE = 'Asia/Kolkata';

const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_REGEX = /^(\d{2}):(\d{2})$/;

const WEEKDAY_KEYS: readonly WeekdayKey[] = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
];

const INACTIVE_RESERVATION_STATUSES = new Set<AppointmentStatus>([
  'cancelled',
  'no_show',
]);

export interface ClinicDateTime {
  date: string; // YYYY-MM-DD
  minuteOfDay: number; // 0–1439
  time: string; // HH:MM
}

export interface ClinicScheduleInput {
  timezone?: string;
  workingDays: WeekdayKey[];
  openTime: string; // HH:MM
  closeTime: string; // HH:MM
  breaks?: ScheduleBreak[];
  holidays?: string[];
  defaultSlotDurationMin: number;
  bufferMin?: number;
  maxAdvanceDays: number;
  dailyBookingLimit?: number | null;
  minNoticeMinutes?: number;
}

export interface ReservedIntervalInput {
  startMinute: number;
  endMinute: number;
  status?: AppointmentStatus;
  apptId?: string;
}

export type SlotUnavailableReason = 'booked' | 'daily_limit_reached';

export interface GeneratedSlot {
  startTime: string;
  endTime: string;
  startMinute: number;
  endMinute: number;
  available: boolean;
  reason?: SlotUnavailableReason;
}

export interface GenerateAvailableSlotsParams {
  date: string;
  clinicSchedule: ClinicScheduleInput;
  doctorScheduleOverride?: DoctorScheduleOverride | null;
  serviceDurationMinutes?: number;
  reservedIntervals?: ReservedIntervalInput[];
  currentDateTimeInClinicTz: ClinicDateTime;
}

/**
 * Strict half-open interval overlap check: [aStart, aEnd) vs [bStart, bEnd).
 * Adjacent intervals (e.g. 10:00-10:30 and 10:30-11:00) do NOT overlap.
 */
export function hasIntervalOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function isValidDateString(value: string): boolean {
  const match = DATE_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export function parseTimeToMinutes(timeStr: string): number {
  const match = TIME_REGEX.exec(timeStr);
  if (!match) {
    throw new Error(`Invalid time format "${timeStr}". Expected HH:MM.`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Time out of range "${timeStr}". Expected 00:00–23:59.`);
  }
  return hours * 60 + minutes;
}

export function isValidTimeString(timeStr: string): boolean {
  try {
    parseTimeToMinutes(timeStr);
    return true;
  } catch {
    return false;
  }
}

export function minutesToTimeString(totalMinutes: number): string {
  const clamped = Math.max(0, Math.floor(totalMinutes));
  const hours = Math.floor(clamped / 60);
  const minutes = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function getWeekdayKey(dateStr: string): WeekdayKey {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid date "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return WEEKDAY_KEYS[utcDay];
}

export function diffCalendarDays(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = fromDateStr.split('-').map(Number);
  const [ty, tm, td] = toDateStr.split('-').map(Number);
  const fromMs = Date.UTC(fy, fm - 1, fd);
  const toMs = Date.UTC(ty, tm - 1, td);
  return Math.round((toMs - fromMs) / 86_400_000);
}

/**
 * Returns the current calendar date (YYYY-MM-DD) and integer minute of day
 * (0–1439) in the specified IANA clinic timezone (default Asia/Kolkata).
 */
export function getCurrentDateTimeInTimezone(
  now: Date = new Date(),
  timeZone: string = DEFAULT_CLINIC_TIMEZONE
): ClinicDateTime {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const lookup = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? '00';

  const year = lookup('year');
  const month = lookup('month');
  const day = lookup('day');
  // Some runtimes emit "24" for midnight under hour12: false
  const rawHour = Number(lookup('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(lookup('minute'));

  const minuteOfDay = hour * 60 + minute;
  return {
    date: `${year}-${month}-${day}`,
    minuteOfDay,
    time: minutesToTimeString(minuteOfDay),
  };
}

/**
 * Adapts a stored ClinicScheduleDoc (supporting both Phase 5 structured fields
 * and Phase 2 weeklyHours fallback) into ClinicScheduleInput.
 */
export function normalizeClinicScheduleDoc(
  doc: ClinicScheduleDoc | null | undefined
): ClinicScheduleInput | null {
  if (!doc) return null;

  if (
    Array.isArray(doc.workingDays) &&
    typeof doc.openTime === 'string' &&
    typeof doc.closeTime === 'string'
  ) {
    return {
      timezone: doc.timezone || DEFAULT_CLINIC_TIMEZONE,
      workingDays: doc.workingDays,
      openTime: doc.openTime,
      closeTime: doc.closeTime,
      breaks: doc.breaks ?? [],
      holidays: doc.holidays ?? doc.closedDates ?? [],
      defaultSlotDurationMin:
        doc.defaultSlotDurationMin ?? doc.slotDurationMinutes ?? 15,
      bufferMin: doc.bufferMin ?? 0,
      maxAdvanceDays: doc.maxAdvanceDays ?? doc.maxAdvanceBookingDays ?? 30,
      dailyBookingLimit: doc.dailyBookingLimit ?? null,
      minNoticeMinutes: doc.minNoticeMinutes ?? 0,
    };
  }

  // Fallback derivation if only Phase 2 weeklyHours were saved
  const workingDays: WeekdayKey[] = [];
  let minStart = Infinity;
  let maxEnd = -Infinity;
  const allKeys: WeekdayKey[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  for (const key of allKeys) {
    const windows = doc.weeklyHours?.[key] ?? [];
    if (windows.length > 0) {
      workingDays.push(key);
      for (const w of windows) {
        if (w.startMinute < minStart) minStart = w.startMinute;
        if (w.endMinute > maxEnd) maxEnd = w.endMinute;
      }
    }
  }

  if (workingDays.length === 0 || !Number.isFinite(minStart) || !Number.isFinite(maxEnd)) {
    return null;
  }

  return {
    timezone: doc.timezone || DEFAULT_CLINIC_TIMEZONE,
    workingDays,
    openTime: minutesToTimeString(minStart),
    closeTime: minutesToTimeString(Math.min(maxEnd, 1439)),
    breaks: [],
    holidays: doc.closedDates ?? [],
    defaultSlotDurationMin: doc.slotDurationMinutes || 15,
    bufferMin: doc.bufferMin ?? 0,
    maxAdvanceDays: doc.maxAdvanceBookingDays ?? 30,
    dailyBookingLimit: doc.dailyBookingLimit ?? null,
    minNoticeMinutes: doc.minNoticeMinutes ?? 0,
  };
}

/**
 * Pure dynamic slot generation engine.
 * Never mutates inputs and has zero I/O side effects.
 */
export function generateAvailableSlots(
  params: GenerateAvailableSlotsParams
): GeneratedSlot[] {
  const {
    date,
    clinicSchedule,
    doctorScheduleOverride,
    reservedIntervals = [],
    currentDateTimeInClinicTz,
  } = params;

  if (!isValidDateString(date) || !isValidDateString(currentDateTimeInClinicTz.date)) {
    return [];
  }

  const dayOffset = diffCalendarDays(currentDateTimeInClinicTz.date, date);
  const maxAdvanceDays =
    typeof clinicSchedule.maxAdvanceDays === 'number'
      ? clinicSchedule.maxAdvanceDays
      : 30;

  // Reject dates in the past or beyond maxAdvanceDays
  if (dayOffset < 0 || dayOffset > maxAdvanceDays) {
    return [];
  }

  const holidaySet = new Set<string>([
    ...(clinicSchedule.holidays ?? []),
    ...(doctorScheduleOverride?.holidays ?? []),
  ]);
  if (holidaySet.has(date)) {
    return [];
  }

  const effectiveWorkingDays =
    doctorScheduleOverride?.workingDays ?? clinicSchedule.workingDays;
  const weekday = getWeekdayKey(date);
  if (!effectiveWorkingDays.includes(weekday)) {
    return [];
  }

  const openTime = doctorScheduleOverride?.openTime ?? clinicSchedule.openTime;
  const closeTime = doctorScheduleOverride?.closeTime ?? clinicSchedule.closeTime;
  if (!isValidTimeString(openTime) || !isValidTimeString(closeTime)) {
    return [];
  }

  const openMinute = parseTimeToMinutes(openTime);
  const closeMinute = parseTimeToMinutes(closeTime);
  if (openMinute >= closeMinute) {
    return [];
  }

  const durationMinutes =
    params.serviceDurationMinutes ?? clinicSchedule.defaultSlotDurationMin;
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return [];
  }

  const bufferMin = Math.max(
    0,
    doctorScheduleOverride?.bufferMin ?? clinicSchedule.bufferMin ?? 0
  );
  const minNoticeMinutes = Math.max(0, clinicSchedule.minNoticeMinutes ?? 0);
  const stepMinutes = durationMinutes + bufferMin;

  const effectiveBreaksRaw =
    doctorScheduleOverride?.breaks !== undefined
      ? doctorScheduleOverride.breaks
      : (clinicSchedule.breaks ?? []);

  const breakIntervals = effectiveBreaksRaw
    .filter((b) => isValidTimeString(b.startTime) && isValidTimeString(b.endTime))
    .map((b) => ({
      startMinute: parseTimeToMinutes(b.startTime),
      endMinute: parseTimeToMinutes(b.endTime),
    }))
    .filter((b) => b.startMinute < b.endMinute)
    .sort((a, b) => a.startMinute - b.startMinute);

  const activeReserved = reservedIntervals.filter(
    (interval) =>
      interval.startMinute < interval.endMinute &&
      (!interval.status || !INACTIVE_RESERVATION_STATUSES.has(interval.status))
  );

  const dailyBookingLimit =
    doctorScheduleOverride?.dailyBookingLimit !== undefined
      ? doctorScheduleOverride.dailyBookingLimit
      : clinicSchedule.dailyBookingLimit;

  const limitReached =
    typeof dailyBookingLimit === 'number' &&
    dailyBookingLimit >= 0 &&
    activeReserved.length >= dailyBookingLimit;

  const isToday = dayOffset === 0;
  const earliestAllowedStart = isToday
    ? currentDateTimeInClinicTz.minuteOfDay + minNoticeMinutes
    : -1;

  const slots: GeneratedSlot[] = [];
  let cursor = openMinute;

  while (cursor + durationMinutes <= closeMinute) {
    const slotStart = cursor;
    const slotEnd = cursor + durationMinutes;

    const overlappingBreak = breakIntervals.find((brk) =>
      hasIntervalOverlap(slotStart, slotEnd, brk.startMinute, brk.endMinute)
    );
    if (overlappingBreak) {
      // Jump directly to end of break so post-break slots start cleanly
      cursor = Math.max(cursor + 1, overlappingBreak.endMinute);
      continue;
    }

    if (!isToday || slotStart >= earliestAllowedStart) {
      const overlapsBooking = activeReserved.some((booking) =>
        hasIntervalOverlap(
          slotStart,
          slotEnd,
          booking.startMinute,
          booking.endMinute
        )
      );

      if (overlapsBooking) {
        slots.push({
          startTime: minutesToTimeString(slotStart),
          endTime: minutesToTimeString(slotEnd),
          startMinute: slotStart,
          endMinute: slotEnd,
          available: false,
          reason: 'booked',
        });
      } else if (limitReached) {
        slots.push({
          startTime: minutesToTimeString(slotStart),
          endTime: minutesToTimeString(slotEnd),
          startMinute: slotStart,
          endMinute: slotEnd,
          available: false,
          reason: 'daily_limit_reached',
        });
      } else {
        slots.push({
          startTime: minutesToTimeString(slotStart),
          endTime: minutesToTimeString(slotEnd),
          startMinute: slotStart,
          endMinute: slotEnd,
          available: true,
        });
      }
    }

    cursor += stepMinutes;
  }

  return slots;
}
