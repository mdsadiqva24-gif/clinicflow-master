import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { UnauthorizedError } from '../lib/errors';
import { assertValidTransition } from '../lib/appointmentState';
import type { AuditEventInput } from '../lib/audit';
import type { AppointmentDoc, UserDoc } from '../types/firestore';
import { createAdminRouter } from './admin';
import { createStaffRouter } from './staff';
import type { StaffRouterDependencies, StaffStore } from './staff';

function makeUser(overrides: Partial<UserDoc> = {}): UserDoc {
  return {
    uid: 'staff_1',
    name: 'Front Desk Staff',
    role: 'nurse',
    active: true,
    permissions: ['mark_arrived'],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeAppointment(overrides: Partial<AppointmentDoc> = {}): AppointmentDoc {
  return {
    apptId: 'appt_1',
    patientId: 'patient_secret_uid',
    patientName: 'Asha Patient',
    patientPhone: '+919876543210',
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-26',
    startTime: '14:00',
    startMinute: 840,
    endMinute: 870,
    durationMinutes: 30,
    source: 'online',
    status: 'confirmed',
    notes: 'internal sensitive note',
    createdByUid: 'patient_secret_uid',
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
    ...overrides,
  };
}

function makeMemoryStore(initial: AppointmentDoc[] = []) {
  const appointments = new Map<string, AppointmentDoc>(
    initial.map((a) => [a.apptId, a])
  );
  const store: StaffStore = {
    async listAppointments() {
      return Array.from(appointments.values());
    },
    async updateAppointmentStatus(apptId, nextStatus) {
      const existing = appointments.get(apptId);
      if (!existing) throw new Error('not found');
      assertValidTransition(existing.status, nextStatus);
      const updated: AppointmentDoc = { ...existing, status: nextStatus };
      appointments.set(apptId, updated);
      return updated;
    },
    async getDoctorsMap() {
      return new Map([['doc_1', 'Doctor One']]);
    },
    async getServicesMap() {
      return new Map([['svc_1', 'General Checkup']]);
    },
    async getTimezone() {
      return 'Asia/Kolkata';
    },
  };
  return { store, appointments };
}

async function withServer(
  deps: StaffRouterDependencies,
  run: (baseUrl: string, rootUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/staff', createStaffRouter(deps));
  app.use(
    '/api/v1/admin',
    createAdminRouter({ authMiddleware: deps.authMiddleware })
  );
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await run(
      `http://127.0.0.1:${port}/api/v1/staff`,
      `http://127.0.0.1:${port}/api/v1`
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('staff routes reject unauthenticated (401), patients (403), and deactivated staff (403)', async () => {
  const unauth: RequestHandler = (_req, _res, next) => {
    next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Auth required.'));
  };
  await withServer({ authMiddleware: unauth }, async (base) => {
    const res = await fetch(`${base}/appointments`);
    assert.equal(res.status, 401);
  });

  const authPatient: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ uid: 'p1', role: 'patient', permissions: [] });
    next();
  };
  await withServer(
    { authMiddleware: authPatient, store: makeMemoryStore().store },
    async (base) => {
      const res = await fetch(`${base}/appointments`);
      assert.equal(res.status, 403);
    }
  );

  const authDeactivated: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({
      uid: 's_off',
      role: 'nurse',
      active: false,
      permissions: ['mark_arrived'],
    });
    next();
  };
  await withServer(
    { authMiddleware: authDeactivated, store: makeMemoryStore().store },
    async (base) => {
      const res = await fetch(`${base}/appointments`);
      assert.equal(res.status, 403);
    }
  );
});

test('nurse and helper are strictly blocked (403) from /api/v1/admin/* endpoints', async () => {
  for (const role of ['nurse', 'helper'] as const) {
    const authStaff: RequestHandler = (req, _res, next) => {
      req.authUser = makeUser({ uid: `u_${role}`, role });
      next();
    };
    await withServer(
      { authMiddleware: authStaff, store: makeMemoryStore().store },
      async (_base, root) => {
        const res = await fetch(`${root}/admin/overview`);
        assert.equal(res.status, 403, `Expected 403 on /admin/overview for ${role}`);
      }
    );
  }
});

test('GET /api/v1/staff/appointments returns ONLY minimal allowed fields without email or internal metadata', async () => {
  // 2026-12-26T06:00:00Z = 2026-12-26 11:30 IST
  const fixedNow = new Date('2026-12-26T06:00:00.000Z');
  const mem = makeMemoryStore([
    makeAppointment({ apptId: 'appt_today', date: '2026-12-26' }),
    makeAppointment({ apptId: 'appt_tomorrow', date: '2026-12-27' }),
  ]);

  const authNurse: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ role: 'nurse', permissions: ['mark_arrived'] });
    next();
  };

  await withServer(
    { authMiddleware: authNurse, store: mem.store, now: () => fixedNow },
    async (base) => {
      const res = await fetch(`${base}/appointments?scope=today`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = (await res.json()) as {
        appointments: Array<Record<string, unknown>>;
      };

      assert.equal(body.appointments.length, 1);
      const item = body.appointments[0];
      assert.deepEqual(Object.keys(item).sort(), [
        'date',
        'doctorName',
        'endTime',
        'id',
        'patientName',
        'patientPhone',
        'serviceName',
        'startTime',
        'status',
      ]);
      assert.equal(item.id, 'appt_today');
      assert.equal('notes' in item, false);
      assert.equal('patientId' in item, false);
      assert.equal('patientEmail' in item, false);
      assert.equal('createdByUid' in item, false);

      const upRes = await fetch(`${base}/appointments?scope=upcoming`);
      const upBody = (await upRes.json()) as {
        appointments: Array<{ id: string }>;
      };
      assert.deepEqual(
        upBody.appointments.map((a) => a.id),
        ['appt_tomorrow']
      );
    }
  );
});

test('PATCH /api/v1/staff/appointments/:id/status enforces granular permissions and state machine transitions', async () => {
  const mem = makeMemoryStore([
    makeAppointment({ apptId: 'appt_1', status: 'confirmed' }),
    makeAppointment({ apptId: 'appt_2', status: 'pending' }),
  ]);
  const auditEvents: AuditEventInput[] = [];

  // Helper WITHOUT mark_completed gets 403 trying to mark completed
  const authHelper: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({
      uid: 'helper_1',
      role: 'helper',
      permissions: ['mark_arrived'],
    });
    next();
  };
  await withServer(
    {
      authMiddleware: authHelper,
      store: mem.store,
      auditLog: async (e) => {
        auditEvents.push(e);
        return 'audit_1';
      },
    },
    async (base) => {
      const denied = await fetch(`${base}/appointments/appt_1/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      });
      assert.equal(denied.status, 403);
    }
  );

  // Nurse WITH mark_arrived succeeds marking confirmed -> arrived
  const authNurse: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({
      uid: 'nurse_1',
      role: 'nurse',
      permissions: ['mark_arrived', 'mark_completed'],
    });
    next();
  };
  await withServer(
    {
      authMiddleware: authNurse,
      store: mem.store,
      auditLog: async (e) => {
        auditEvents.push(e);
        return 'audit_2';
      },
    },
    async (base) => {
      const ok = await fetch(`${base}/appointments/appt_1/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'arrived' }),
      });
      assert.equal(ok.status, 200);
      assert.equal(mem.appointments.get('appt_1')?.status, 'arrived');
      assert.equal(auditEvents.at(-1)?.action, 'staff.appointment_status_arrived');

      // Invalid transition: pending -> completed must return 409
      const invalid = await fetch(`${base}/appointments/appt_2/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      });
      assert.equal(invalid.status, 409);
    }
  );
});
