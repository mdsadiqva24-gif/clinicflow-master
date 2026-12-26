import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { UnauthorizedError } from '../lib/errors';
import { assertValidTransition } from '../lib/appointmentState';
import type { AuditEventInput } from '../lib/audit';
import type {
  AppointmentDoc,
  ClinicProfileDoc,
  DoctorDoc,
  ServiceDoc,
  UserDoc,
  WebsiteContentDoc,
} from '../types/firestore';
import { createAdminRouter, neutralizeCsvCell } from './admin';
import type { AdminRouterDependencies, AdminStore } from './admin';

function makeUser(overrides: Partial<UserDoc> = {}): UserDoc {
  return {
    uid: 'owner_1',
    name: 'Clinic Owner',
    role: 'owner',
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeMemoryStore() {
  const appointments = new Map<string, AppointmentDoc>();
  const doctors = new Map<string, DoctorDoc>();
  const services = new Map<string, ServiceDoc>();
  const users = new Map<string, UserDoc>();
  let profile: ClinicProfileDoc | null = null;
  let websiteContent: WebsiteContentDoc[] = [];

  const store: AdminStore = {
    async listAppointments() {
      return Array.from(appointments.values());
    },
    async getAppointment(apptId) {
      return appointments.get(apptId) ?? null;
    },
    async updateAppointmentStatus(apptId, nextStatus) {
      const existing = appointments.get(apptId);
      if (!existing) throw new Error('not found');
      assertValidTransition(existing.status, nextStatus);
      const updated: AppointmentDoc = { ...existing, status: nextStatus };
      appointments.set(apptId, updated);
      return updated;
    },
    async listDoctors() {
      return Array.from(doctors.values());
    },
    async getDoctor(id) {
      return doctors.get(id) ?? null;
    },
    async saveDoctor(doc) {
      doctors.set(doc.doctorId, doc);
      return doc;
    },
    async deleteDoctor(id) {
      doctors.delete(id);
    },
    async listServices() {
      return Array.from(services.values());
    },
    async getService(id) {
      return services.get(id) ?? null;
    },
    async saveService(doc) {
      services.set(doc.serviceId, doc);
      return doc;
    },
    async deleteService(id) {
      services.delete(id);
    },
    async listUsers() {
      return Array.from(users.values());
    },
    async getUser(uid) {
      return users.get(uid) ?? null;
    },
    async saveUser(doc) {
      users.set(doc.uid, doc);
      return doc;
    },
    async getProfile() {
      return profile;
    },
    async saveProfile(doc) {
      profile = doc;
      return doc;
    },
    async syncScheduleBookingSettings() {
      // no-op in memory
    },
    async listWebsiteContent() {
      return websiteContent;
    },
    async replaceWebsiteContent(docs) {
      websiteContent = docs;
    },
    async getTimezone() {
      return 'Asia/Kolkata';
    },
  };

  return { store, appointments, doctors, services, users, getWebsite: () => websiteContent };
}

async function withServer(
  deps: AdminRouterDependencies,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin', createAdminRouter(deps));
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await run(`http://127.0.0.1:${port}/api/v1/admin`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('admin routes reject unauthenticated (401) and non-owner/doctor roles (403)', async () => {
  const unauth: RequestHandler = (_req, _res, next) => {
    next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Auth required.'));
  };

  await withServer({ authMiddleware: unauth }, async (base) => {
    const res = await fetch(`${base}/overview`);
    assert.equal(res.status, 401);
  });

  const deniedRoles: Array<UserDoc['role']> = ['patient', 'nurse', 'helper'];
  for (const role of deniedRoles) {
    const authAs: RequestHandler = (req, _res, next) => {
      req.authUser = makeUser({ uid: `u_${role}`, role });
      next();
    };
    await withServer({ authMiddleware: authAs, store: makeMemoryStore().store }, async (base) => {
      const res = await fetch(`${base}/overview`);
      assert.equal(res.status, 403, `Expected 403 for role ${role}`);
    });
  }
});

test('GET /api/v1/admin/overview returns all zero counts cleanly when DB is empty', async () => {
  const mem = makeMemoryStore();
  const authOwner: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ role: 'owner' });
    next();
  };

  await withServer({ authMiddleware: authOwner, store: mem.store }, async (base) => {
    const res = await fetch(`${base}/overview`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      today: Record<string, number>;
      upcomingCount: number;
      totalPatients: number;
      activeDoctors: number;
      activeStaff: number;
    };
    assert.deepEqual(body.today, {
      pending: 0,
      confirmed: 0,
      arrived: 0,
      completed: 0,
      cancelled: 0,
      no_show: 0,
      total: 0,
    });
    assert.equal(body.upcomingCount, 0);
    assert.equal(body.totalPatients, 0);
    assert.equal(body.activeDoctors, 0);
    assert.equal(body.activeStaff, 0);
  });
});

test('PATCH /api/v1/admin/appointments/:id/status enforces state machine and delegates cancel atomically', async () => {
  const mem = makeMemoryStore();
  let atomicCancelCalled = false;
  const auditEvents: AuditEventInput[] = [];

  mem.appointments.set('appt_1', {
    apptId: 'appt_1',
    patientId: 'p1',
    patientName: 'Test Patient',
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-27',
    startTime: '10:00',
    startMinute: 600,
    endMinute: 630,
    durationMinutes: 30,
    source: 'online',
    status: 'pending',
    createdByUid: 'p1',
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
  });

  const authOwner: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ role: 'owner' });
    next();
  };

  await withServer(
    {
      authMiddleware: authOwner,
      store: mem.store,
      auditLog: async (e) => {
        auditEvents.push(e);
        return 'a1';
      },
      bookingService: {
        async cancelAppointmentAtomic({ appointmentId }) {
          atomicCancelCalled = true;
          const appt = mem.appointments.get(appointmentId)!;
          const cancelled = { ...appt, status: 'cancelled' as const };
          mem.appointments.set(appointmentId, cancelled);
          return cancelled;
        },
      },
    },
    async (base) => {
      // Invalid transition: pending -> completed must fail with 409
      const badRes = await fetch(`${base}/appointments/appt_1/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed' }),
      });
      assert.equal(badRes.status, 409);

      // Valid cancel must call cancelAppointmentAtomic
      const cancelRes = await fetch(`${base}/appointments/appt_1/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', reason: 'Doctor unavailable' }),
      });
      assert.equal(cancelRes.status, 200);
      assert.equal(atomicCancelCalled, true);
      assert.equal(auditEvents.at(-1)?.action, 'appointment.status_cancelled');
    }
  );
});

test('PATCH /api/v1/admin/staff/:id toggles active: false and records audit log', async () => {
  const mem = makeMemoryStore();
  const auditEvents: AuditEventInput[] = [];
  mem.users.set('staff_1', {
    uid: 'staff_1',
    name: 'Front Desk Nurse',
    phone: '9876543210',
    role: 'nurse',
    active: true,
    permissions: ['mark_arrived'],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });

  const authOwner: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ role: 'owner' });
    next();
  };

  await withServer(
    {
      authMiddleware: authOwner,
      store: mem.store,
      auditLog: async (e) => {
        auditEvents.push(e);
        return 'a2';
      },
    },
    async (base) => {
      const res = await fetch(`${base}/staff/staff_1`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: false }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { staffMember: { active: boolean } };
      assert.equal(body.staffMember.active, false);
      assert.equal(mem.users.get('staff_1')?.active, false);
      assert.equal(auditEvents.at(-1)?.action, 'staff.deactivated');
    }
  );
});

test('PUT /api/v1/admin/website rejects unsafe HTML/script/URLs and publishes valid structured sections', async () => {
  const mem = makeMemoryStore();
  let cacheInvalidated = false;
  const authOwner: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ role: 'owner' });
    next();
  };

  await withServer(
    {
      authMiddleware: authOwner,
      store: mem.store,
      invalidatePublicCache: () => {
        cacheInvalidated = true;
      },
      auditLog: async () => 'a3',
    },
    async (base) => {
      const unsafeScriptRes = await fetch(`${base}/website`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sections: [
            {
              id: 'home',
              type: 'hero',
              title: '<script>alert(1)</script>',
              order: 0,
              published: true,
            },
          ],
          publish: true,
        }),
      });
      assert.equal(unsafeScriptRes.status, 400);

      const unsafeUrlRes = await fetch(`${base}/website`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sections: [
            {
              id: 'home',
              type: 'hero',
              title: 'Safe Heading',
              imageUrl: 'javascript:alert(1)',
              order: 0,
              published: true,
            },
          ],
          publish: true,
        }),
      });
      assert.equal(unsafeUrlRes.status, 400);

      const okRes = await fetch(`${base}/website`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sections: [
            {
              id: 'home',
              type: 'hero',
              title: 'Trusted Neighbourhood Clinic',
              subtitle: 'Book appointments online in under 2 minutes',
              imageUrl: 'https://example.com/clinic.jpg',
              order: 0,
              published: true,
            },
          ],
          theme: {
            primaryColor: '#0F766E',
            primaryHoverColor: '#0D9488',
            fontFamily: 'Inter',
          },
          publish: true,
        }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(cacheInvalidated, true);
      assert.equal(mem.getWebsite().length, 1);
    }
  );
});

test('GET /api/v1/admin/export/appointments neutralizes CSV formula injection prefixes', async () => {
  assert.equal(neutralizeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(neutralizeCsvCell('+cmd'), "'+cmd");
  assert.equal(neutralizeCsvCell('-1+2'), "'-1+2");
  assert.equal(neutralizeCsvCell('@HYPERLINK'), "'@HYPERLINK");

  const mem = makeMemoryStore();
  mem.appointments.set('appt_csv', {
    apptId: 'appt_csv',
    patientId: 'p1',
    patientName: '=CMD|calc!A0',
    patientPhone: '+919876543210',
    doctorId: 'd1',
    serviceId: 's1',
    date: '2026-12-27',
    startTime: '10:00',
    startMinute: 600,
    endMinute: 615,
    durationMinutes: 15,
    source: 'online',
    status: 'confirmed',
    notes: '@malicious',
    createdByUid: 'p1',
    createdAt: '2026-12-26T00:00:00.000Z',
    updatedAt: '2026-12-26T00:00:00.000Z',
  });

  const authOwner: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser({ role: 'owner' });
    next();
  };

  await withServer(
    {
      authMiddleware: authOwner,
      store: mem.store,
      auditLog: async () => 'a4',
    },
    async (base) => {
      const res = await fetch(`${base}/export/appointments`);
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-type')?.includes('text/csv'));
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      const csv = await res.text();
      assert.ok(csv.includes("'=CMD|calc!A0"));
      assert.ok(csv.includes("'+919876543210"));
      assert.ok(csv.includes("'@malicious"));
    }
  );
});
