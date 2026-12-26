import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { UnauthorizedError } from '../lib/errors';
import type { AuditEventInput } from '../lib/audit';
import type {
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  ServiceDoc,
  UserDoc,
} from '../types/firestore';
import {
  createAdminScheduleRouter,
  createPublicAvailabilityRouter,
} from './schedule';
import type { ScheduleRouterDependencies } from './schedule';

function makeUser(role: UserDoc['role']): UserDoc {
  return {
    uid: `uid_${role}`,
    name: `Test ${role}`,
    role,
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeScheduleDoc(): ClinicScheduleDoc {
  return {
    timezone: 'Asia/Kolkata',
    slotDurationMinutes: 30,
    maxAdvanceBookingDays: 30,
    minNoticeMinutes: 0,
    weeklyHours: {
      mon: [{ startMinute: 600, endMinute: 780 }, { startMinute: 840, endMinute: 1020 }],
      tue: [{ startMinute: 600, endMinute: 780 }, { startMinute: 840, endMinute: 1020 }],
      wed: [],
      thu: [],
      fri: [],
      sat: [],
      sun: [],
    },
    closedDates: [],
    workingDays: ['mon', 'tue'],
    openTime: '10:00',
    closeTime: '17:00',
    breaks: [{ startTime: '13:00', endTime: '14:00' }],
    holidays: [],
    defaultSlotDurationMin: 30,
    bufferMin: 0,
    maxAdvanceDays: 30,
    dailyBookingLimit: null,
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeDoctor(): DoctorDoc {
  return {
    doctorId: 'doc_1',
    name: 'Test Physician',
    speciality: 'General Medicine',
    qualifications: 'MBBS',
    active: true,
    consultationDurationMinutes: 30,
    weeklyAvailability: {
      mon: [],
      tue: [],
      wed: [],
      thu: [],
      fri: [],
      sat: [],
      sun: [],
    },
    leaveDates: [],
    displayOrder: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeService(): ServiceDoc {
  return {
    serviceId: 'svc_1',
    name: 'Consultation',
    durationMinutes: 30,
    doctorIds: ['doc_1'],
    visible: true,
    active: true,
    displayOrder: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

async function withServer(
  deps: ScheduleRouterDependencies,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/public', createPublicAvailabilityRouter(deps));
  app.use('/api/v1/admin', createAdminScheduleRouter(deps));
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await run(`http://127.0.0.1:${port}/api/v1`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('GET /api/v1/public/availability returns 200 unconfigured cleanly when unconfigured or empty', async () => {
  await withServer(
    {
      isConfigured: () => false,
    },
    async (base) => {
      const res = await fetch(
        `${base}/public/availability?doctorId=doc_1&serviceId=svc_1&date=2026-12-28`
      );
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        date: '2026-12-28',
        timezone: 'Asia/Kolkata',
        configured: false,
        slots: [],
      });
    }
  );

  await withServer(
    {
      isConfigured: () => true,
      fetchClinicSchedule: async () => null,
      fetchDoctor: async () => null,
      fetchService: async () => null,
      fetchDoctorDaySchedule: async () => null,
    },
    async (base) => {
      const res = await fetch(
        `${base}/public/availability?doctorId=doc_1&serviceId=svc_1&date=2026-12-28`
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as { configured: boolean; slots: unknown[] };
      assert.equal(body.configured, false);
      assert.deepEqual(body.slots, []);
    }
  );
});

test('GET /api/v1/public/availability computes live slots and marks reserved intervals', async () => {
  const daySchedule: DoctorDayScheduleDoc = {
    id: 'doc_1_2026-12-28',
    doctorId: 'doc_1',
    date: '2026-12-28',
    version: 1,
    reservedIntervals: [
      { apptId: 'appt_1', startMinute: 600, endMinute: 630, status: 'confirmed' },
    ],
    updatedAt: '2026-12-27T00:00:00.000Z',
  };

  await withServer(
    {
      isConfigured: () => true,
      now: () => new Date('2026-12-27T04:30:00.000Z'), // 10:00 IST on Sun
      fetchClinicSchedule: async () => makeScheduleDoc(),
      fetchDoctor: async () => makeDoctor(),
      fetchService: async () => makeService(),
      fetchDoctorDaySchedule: async () => daySchedule,
    },
    async (base) => {
      const res = await fetch(
        `${base}/public/availability?doctorId=doc_1&serviceId=svc_1&date=2026-12-28`
      );
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        configured: boolean;
        slots: Array<{ startTime: string; available: boolean; reason?: string }>;
      };
      assert.equal(body.configured, true);
      assert.equal(body.slots.length, 12);
      assert.equal(body.slots[0].startTime, '10:00');
      assert.equal(body.slots[0].available, false);
      assert.equal(body.slots[0].reason, 'booked');
      assert.equal(body.slots[1].startTime, '10:30');
      assert.equal(body.slots[1].available, true);
    }
  );
});

test('PUT /api/v1/admin/schedule rejects unauthenticated (401) and non-owner/doctor roles (403)', async () => {
  const unauth: RequestHandler = (_req, _res, next) => {
    next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Auth required.'));
  };

  await withServer({ authMiddleware: unauth }, async (base) => {
    const res = await fetch(`${base}/admin/schedule`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 401);
  });

  for (const role of ['patient', 'nurse', 'helper'] as const) {
    const authAs: RequestHandler = (req, _res, next) => {
      req.authUser = makeUser(role);
      next();
    };
    await withServer({ authMiddleware: authAs }, async (base) => {
      const res = await fetch(`${base}/admin/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(res.status, 403, `Expected 403 for role ${role}`);
    });
  }
});

test('PUT /api/v1/admin/schedule validates times/breaks/duration and writes audit log on success', async () => {
  const auditEvents: AuditEventInput[] = [];
  let savedDoc: ClinicScheduleDoc | null = null;
  const authAsOwner: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser('owner');
    next();
  };

  await withServer(
    {
      authMiddleware: authAsOwner,
      fetchClinicSchedule: async () => savedDoc,
      saveClinicSchedule: async (doc) => {
        savedDoc = doc;
        return doc;
      },
      auditLog: async (input) => {
        auditEvents.push(input);
        return 'audit_sched_1';
      },
    },
    async (base) => {
      // Invalid: openTime >= closeTime
      const badHours = await fetch(`${base}/admin/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workingDays: ['mon'],
          openTime: '17:00',
          closeTime: '10:00',
          defaultSlotDurationMin: 30,
        }),
      });
      assert.equal(badHours.status, 400);

      // Invalid: break outside working hours
      const badBreak = await fetch(`${base}/admin/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workingDays: ['mon'],
          openTime: '10:00',
          closeTime: '17:00',
          breaks: [{ startTime: '08:00', endTime: '09:00' }],
          defaultSlotDurationMin: 30,
        }),
      });
      assert.equal(badBreak.status, 400);

      // Invalid: slot duration < 5 min
      const badDuration = await fetch(`${base}/admin/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workingDays: ['mon'],
          openTime: '10:00',
          closeTime: '17:00',
          defaultSlotDurationMin: 2,
        }),
      });
      assert.equal(badDuration.status, 400);

      // Valid schedule save
      const okRes = await fetch(`${base}/admin/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
          openTime: '10:00',
          closeTime: '17:00',
          breaks: [{ startTime: '13:00', endTime: '14:00', label: 'Lunch' }],
          holidays: ['2026-12-25'],
          defaultSlotDurationMin: 30,
          bufferMin: 5,
          maxAdvanceDays: 30,
          dailyBookingLimit: 20,
        }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].action, 'clinic.schedule_updated');
      assert.equal(savedDoc !== null, true);

      const getRes = await fetch(`${base}/admin/schedule`);
      assert.equal(getRes.status, 200);
      const getBody = (await getRes.json()) as {
        schedule: { openTime: string; bufferMin: number; dailyBookingLimit: number };
      };
      assert.equal(getBody.schedule.openTime, '10:00');
      assert.equal(getBody.schedule.bufferMin, 5);
      assert.equal(getBody.schedule.dailyBookingLimit, 20);
    }
  );
});
