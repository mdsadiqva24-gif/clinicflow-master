import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateAvailableSlots,
  getCurrentDateTimeInTimezone,
  getWeekdayKey,
  hasIntervalOverlap,
  isValidDateString,
  parseTimeToMinutes,
} from './scheduling';
import type { ClinicScheduleInput } from './scheduling';

const BASE_SCHEDULE: ClinicScheduleInput = {
  timezone: 'Asia/Kolkata',
  workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
  openTime: '10:00',
  closeTime: '17:00',
  breaks: [{ startTime: '13:00', endTime: '14:00', label: 'Lunch' }],
  holidays: ['2026-12-25'],
  defaultSlotDurationMin: 30,
  bufferMin: 0,
  maxAdvanceDays: 30,
  dailyBookingLimit: null,
  minNoticeMinutes: 0,
};

test('timezone and interval helpers work accurately', () => {
  assert.equal(hasIntervalOverlap(600, 630, 615, 645), true);
  assert.equal(hasIntervalOverlap(600, 630, 630, 660), false); // adjacent
  assert.equal(hasIntervalOverlap(630, 660, 600, 630), false); // adjacent reverse
  assert.equal(hasIntervalOverlap(600, 645, 615, 630), true); // contained

  assert.equal(isValidDateString('2026-12-28'), true);
  assert.equal(isValidDateString('2026-02-30'), false);
  assert.equal(isValidDateString('2026-13-01'), false);

  assert.equal(parseTimeToMinutes('10:30'), 630);
  assert.equal(getWeekdayKey('2026-12-28'), 'mon');
  assert.equal(getWeekdayKey('2026-12-27'), 'sun');

  // 2026-12-28T05:15:00Z == 10:45 IST (Asia/Kolkata, UTC+5:30)
  const ist = getCurrentDateTimeInTimezone(
    new Date('2026-12-28T05:15:00.000Z'),
    'Asia/Kolkata'
  );
  assert.equal(ist.date, '2026-12-28');
  assert.equal(ist.time, '10:45');
  assert.equal(ist.minuteOfDay, 645);
});

test('normal working day generates 30-min slots excluding lunch break', () => {
  const slots = generateAvailableSlots({
    date: '2026-12-28', // Monday
    clinicSchedule: BASE_SCHEDULE,
    serviceDurationMinutes: 30,
    reservedIntervals: [],
    currentDateTimeInClinicTz: { date: '2026-12-27', minuteOfDay: 600, time: '10:00' },
  });

  // 10:00-13:00 (6 slots) + 14:00-17:00 (6 slots) = 12 slots
  assert.equal(slots.length, 12);
  assert.equal(slots[0].startTime, '10:00');
  assert.equal(slots[0].endTime, '10:30');
  assert.equal(slots[5].startTime, '12:30');
  assert.equal(slots[5].endTime, '13:00');
  assert.equal(slots[6].startTime, '14:00');
  assert.equal(slots[6].endTime, '14:30');
  assert.equal(slots[11].startTime, '16:30');
  assert.equal(slots[11].endTime, '17:00');
  assert.ok(slots.every((s) => s.available === true && !s.reason));
});

test('variable service durations detect overlap against 10:00-10:45 reserved block', () => {
  const reserved = [
    { startMinute: 600, endMinute: 645, status: 'confirmed' as const, apptId: 'a1' },
  ];

  // 45-min service: only 10:00-10:45 overlaps (10:45-11:30 is adjacent and free)
  const slots45 = generateAvailableSlots({
    date: '2026-12-28',
    clinicSchedule: BASE_SCHEDULE,
    serviceDurationMinutes: 45,
    reservedIntervals: reserved,
    currentDateTimeInClinicTz: { date: '2026-12-27', minuteOfDay: 600, time: '10:00' },
  });
  assert.equal(slots45[0].startTime, '10:00');
  assert.equal(slots45[0].endTime, '10:45');
  assert.equal(slots45[0].available, false);
  assert.equal(slots45[0].reason, 'booked');
  assert.equal(slots45[1].startTime, '10:45');
  assert.equal(slots45[1].endTime, '11:30');
  assert.equal(slots45[1].available, true);

  // 15-min service: 10:00, 10:15, 10:30 overlap; 10:45 is free
  const slots15 = generateAvailableSlots({
    date: '2026-12-28',
    clinicSchedule: BASE_SCHEDULE,
    serviceDurationMinutes: 15,
    reservedIntervals: reserved,
    currentDateTimeInClinicTz: { date: '2026-12-27', minuteOfDay: 600, time: '10:00' },
  });
  assert.equal(slots15[0].available, false);
  assert.equal(slots15[1].available, false);
  assert.equal(slots15[2].available, false);
  assert.equal(slots15[2].startTime, '10:30');
  assert.equal(slots15[3].startTime, '10:45');
  assert.equal(slots15[3].available, true);

  // Cancelled reservation does not block slots
  const slotsWithCancelled = generateAvailableSlots({
    date: '2026-12-28',
    clinicSchedule: BASE_SCHEDULE,
    serviceDurationMinutes: 45,
    reservedIntervals: [{ startMinute: 600, endMinute: 645, status: 'cancelled' }],
    currentDateTimeInClinicTz: { date: '2026-12-27', minuteOfDay: 600, time: '10:00' },
  });
  assert.equal(slotsWithCancelled[0].available, true);
});

test('holidays, non-working days, past dates, and beyond maxAdvanceDays return empty slots', () => {
  const now = { date: '2026-12-20', minuteOfDay: 600, time: '10:00' };

  // Holiday
  assert.deepEqual(
    generateAvailableSlots({
      date: '2026-12-25',
      clinicSchedule: BASE_SCHEDULE,
      currentDateTimeInClinicTz: now,
    }),
    []
  );

  // Non-working day (Sunday)
  assert.deepEqual(
    generateAvailableSlots({
      date: '2026-12-27',
      clinicSchedule: BASE_SCHEDULE,
      currentDateTimeInClinicTz: now,
    }),
    []
  );

  // Past date
  assert.deepEqual(
    generateAvailableSlots({
      date: '2026-12-19',
      clinicSchedule: BASE_SCHEDULE,
      currentDateTimeInClinicTz: now,
    }),
    []
  );

  // Beyond maxAdvanceDays (30 days from 2026-12-20 -> 2027-01-20 is 31 days)
  assert.deepEqual(
    generateAvailableSlots({
      date: '2027-01-20',
      clinicSchedule: BASE_SCHEDULE,
      currentDateTimeInClinicTz: now,
    }),
    []
  );
});

test('past slots on today date are excluded in Asia/Kolkata timezone', () => {
  // 2026-12-28T06:45:00Z == 12:15 IST
  const currentIst = getCurrentDateTimeInTimezone(
    new Date('2026-12-28T06:45:00.000Z'),
    'Asia/Kolkata'
  );

  const slots = generateAvailableSlots({
    date: '2026-12-28',
    clinicSchedule: BASE_SCHEDULE,
    serviceDurationMinutes: 30,
    currentDateTimeInClinicTz: currentIst,
  });

  // 10:00..12:00 excluded; first remaining slot is 12:30
  assert.equal(slots[0].startTime, '12:30');
  assert.equal(slots[0].endTime, '13:00');
  assert.equal(slots[1].startTime, '14:00');
  assert.equal(slots.length, 7);
});

test('daily booking limit marks remaining unbooked slots unavailable', () => {
  const slots = generateAvailableSlots({
    date: '2026-12-28',
    clinicSchedule: { ...BASE_SCHEDULE, dailyBookingLimit: 2 },
    serviceDurationMinutes: 30,
    reservedIntervals: [
      { startMinute: 600, endMinute: 630, status: 'confirmed' },
      { startMinute: 630, endMinute: 660, status: 'pending' },
    ],
    currentDateTimeInClinicTz: { date: '2026-12-27', minuteOfDay: 600, time: '10:00' },
  });

  assert.equal(slots[0].available, false);
  assert.equal(slots[0].reason, 'booked');
  assert.equal(slots[1].available, false);
  assert.equal(slots[1].reason, 'booked');
  assert.equal(slots[2].available, false);
  assert.equal(slots[2].reason, 'daily_limit_reached');
  assert.ok(slots.every((s) => s.available === false));
});

test('doctor schedule override takes precedence over clinic default', () => {
  // Clinic is closed on Sunday, open 10:00-17:00 with lunch break.
  // Doctor overrides to work Sunday 09:00-11:00 with no breaks.
  const slots = generateAvailableSlots({
    date: '2026-12-27', // Sunday
    clinicSchedule: BASE_SCHEDULE,
    doctorScheduleOverride: {
      workingDays: ['sun'],
      openTime: '09:00',
      closeTime: '11:00',
      breaks: [],
    },
    serviceDurationMinutes: 30,
    currentDateTimeInClinicTz: { date: '2026-12-26', minuteOfDay: 600, time: '10:00' },
  });

  assert.equal(slots.length, 4);
  assert.equal(slots[0].startTime, '09:00');
  assert.equal(slots[3].startTime, '10:30');
  assert.equal(slots[3].endTime, '11:00');
});

test('buffer time adds spacing between consecutive slots', () => {
  const slots = generateAvailableSlots({
    date: '2026-12-28',
    clinicSchedule: {
      ...BASE_SCHEDULE,
      openTime: '10:00',
      closeTime: '12:00',
      breaks: [],
      bufferMin: 10,
    },
    serviceDurationMinutes: 30,
    currentDateTimeInClinicTz: { date: '2026-12-27', minuteOfDay: 600, time: '10:00' },
  });

  // 10:00-10:30, 10:40-11:10, 11:20-11:50 (next would be 12:00-12:30 > 12:00)
  assert.equal(slots.length, 3);
  assert.deepEqual(
    slots.map((s) => `${s.startTime}-${s.endTime}`),
    ['10:00-10:30', '10:40-11:10', '11:20-11:50']
  );
});
