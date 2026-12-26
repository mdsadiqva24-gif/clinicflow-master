import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express, { type RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { UnauthorizedError } from '../lib/errors';
import { createRequireActiveLicence } from '../middleware/licenceGuard';
import {
  generateLicenceKeyPair,
  signLicencePayload,
} from '../lib/licenceCrypto';
import type { AuditEventInput } from '../lib/audit';
import type {
  AppointmentDoc,
  ClinicLicenceDoc,
  ClinicProfileDoc,
  DoctorDoc,
  ServiceDoc,
  UserDoc,
  UserRole,
  WebsiteContentDoc,
} from '../types/firestore';
import { createLicenceRouter, type LicenceStore } from './licence';
import { createAdminRouter, type AdminStore } from './admin';
import { createAppointmentsRouter } from './appointments';
import type { BookingService } from '../services/bookingService';

const TEST_VENDOR_KEY = 'test-vendor-key-high-entropy-9f8e7d6c';
const FIXED_NOW = Date.parse('2026-12-26T10:00:00.000Z');

function makeUser(role: UserRole, uid = `uid_${role}`): UserDoc {
  return {
    uid,
    name: `User ${role}`,
    phone: '9876543210',
    role,
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeInMemoryLicenceStore(initial: ClinicLicenceDoc | null = null) {
  let current: ClinicLicenceDoc | null = initial ? { ...initial } : null;
  const store: LicenceStore = {
    async getLicence() {
      return current ? { ...current } : null;
    },
    async applyVerifiedLicence({ verifyAndBuild }) {
      const result = verifyAndBuild(current ? { ...current } : null);
      current = { ...result.doc };
      return result;
    },
  };
  return {
    store,
    getCurrent: () => current,
  };
}

function makeAuthByHeader(usersByToken: Record<string, UserDoc>): RequestHandler {
  return (req, _res, next) => {
    const header = req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const user = usersByToken[token];
    if (!user) {
      next(new UnauthorizedError('AUTH_REQUIRED', 'Authentication required.'));
      return;
    }
    req.authUser = user;
    next();
  };
}

async function withApp(app: express.Express, run: (baseUrl: string) => Promise<void>) {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('POST /api/v1/licence/vendor/apply rejects missing/wrong x-vendor-key and blocks all clinic user roles', async () => {
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();
  const mem = makeInMemoryLicenceStore();
  const auditLogs: AuditEventInput[] = [];

  const usersByToken: Record<string, UserDoc> = {
    owner: makeUser('owner'),
    doctor: makeUser('doctor'),
    nurse: makeUser('nurse'),
    helper: makeUser('helper'),
    patient: makeUser('patient'),
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/licence',
    createLicenceRouter({
      authMiddleware: makeAuthByHeader(usersByToken),
      store: mem.store,
      logAudit: async (entry) => {
        auditLogs.push(entry);
      },
      getVendorKey: () => TEST_VENDOR_KEY,
      getPublicKeyPem: () => publicKeyPem,
      getExpectedClinicId: () => 'clinic-test-01',
      now: () => FIXED_NOW,
    })
  );
  app.use(errorHandler);

  const signed = signLicencePayload(
    {
      clinicId: 'clinic-test-01',
      status: 'active',
      issuedAt: '2026-12-26T09:00:00.000Z',
      licenceExpiresAt: '2027-12-26T09:00:00.000Z',
      planName: 'Annual Clinic',
      revision: 1,
    },
    privateKeyPem
  );

  await withApp(app, async (base) => {
    // Missing x-vendor-key -> 401
    const missingKeyRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(signed),
    });
    assert.equal(missingKeyRes.status, 401);

    // Wrong x-vendor-key -> 403
    const wrongKeyRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': 'wrong-vendor-key-value-000000',
      },
      body: JSON.stringify(signed),
    });
    assert.equal(wrongKeyRes.status, 403);

    // Clinic owner, doctor, nurse, helper, patient attempting to call vendor endpoint with Bearer tokens -> blocked (401)
    for (const roleToken of ['owner', 'doctor', 'nurse', 'helper', 'patient']) {
      const roleRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${roleToken}`,
        },
        body: JSON.stringify(signed),
      });
      assert.equal(
        roleRes.status,
        401,
        `Expected ${roleToken} to be blocked from /vendor/apply`
      );
    }

    assert.equal(mem.getCurrent(), null);
    assert.equal(auditLogs.length, 0);
  });
});

test('POST /api/v1/licence/vendor/apply verifies Ed25519 signature, rejects stale revision replay with 409, and logs audit', async () => {
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();
  const wrongPair = generateLicenceKeyPair();
  const mem = makeInMemoryLicenceStore();
  const auditLogs: AuditEventInput[] = [];

  const usersByToken: Record<string, UserDoc> = {
    owner: makeUser('owner'),
    doctor: makeUser('doctor'),
    nurse: makeUser('nurse'),
    patient: makeUser('patient'),
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/licence',
    createLicenceRouter({
      authMiddleware: makeAuthByHeader(usersByToken),
      store: mem.store,
      logAudit: async (entry) => {
        auditLogs.push(entry);
      },
      getVendorKey: () => TEST_VENDOR_KEY,
      getPublicKeyPem: () => publicKeyPem,
      getExpectedClinicId: () => 'clinic-test-01',
      now: () => FIXED_NOW,
    })
  );
  app.use(errorHandler);

  const rev1 = signLicencePayload(
    {
      clinicId: 'clinic-test-01',
      status: 'active',
      issuedAt: '2026-12-26T09:00:00.000Z',
      licenceExpiresAt: '2027-12-26T09:00:00.000Z',
      planName: 'Annual Clinic',
      revision: 1,
    },
    privateKeyPem
  );

  const rev2 = signLicencePayload(
    {
      clinicId: 'clinic-test-01',
      status: 'suspended',
      issuedAt: '2026-12-26T09:30:00.000Z',
      licenceExpiresAt: '2027-12-26T09:00:00.000Z',
      planName: 'Annual Clinic',
      revision: 2,
    },
    privateKeyPem
  );

  const wrongKeySigned = signLicencePayload(
    {
      clinicId: 'clinic-test-01',
      status: 'active',
      issuedAt: '2026-12-26T09:45:00.000Z',
      licenceExpiresAt: null,
      revision: 3,
    },
    wrongPair.privateKeyPem
  );

  await withApp(app, async (base) => {
    // 1. Apply rev 1 (active)
    const r1 = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(rev1),
    });
    assert.equal(r1.status, 200);
    const r1Body = (await r1.json()) as {
      applied: boolean;
      licence: Record<string, unknown>;
    };
    assert.equal(r1Body.applied, true);
    assert.equal(r1Body.licence.status, 'active');
    assert.equal(r1Body.licence.inRestrictedMode, false);
    assert.equal(r1Body.licence.revision, 1);

    // 2. Owner GET /status returns clean read-only view without trial fields or signature
    const statusRes = await fetch(`${base}/api/v1/licence/status`, {
      headers: { Authorization: 'Bearer owner' },
    });
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(statusBody).sort(), [
      'inRestrictedMode',
      'licenceExpiresAt',
      'planName',
      'revision',
      'status',
    ]);
    assert.equal(statusBody.status, 'active');
    assert.equal(statusBody.inRestrictedMode, false);
    assert.equal(statusBody.revision, 1);
    assert.equal('trialExpiresAt' in statusBody, false);
    assert.equal('daysRemaining' in statusBody, false);
    assert.equal('signature' in statusBody, false);

    // Patient & nurse cannot read /status
    const nurseStatusRes = await fetch(`${base}/api/v1/licence/status`, {
      headers: { Authorization: 'Bearer nurse' },
    });
    assert.equal(nurseStatusRes.status, 403);
    const patientStatusRes = await fetch(`${base}/api/v1/licence/status`, {
      headers: { Authorization: 'Bearer patient' },
    });
    assert.equal(patientStatusRes.status, 403);

    // 3. Apply rev 2 (suspended)
    const r2 = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(rev2),
    });
    assert.equal(r2.status, 200);
    assert.equal(mem.getCurrent()?.status, 'suspended');
    assert.equal(mem.getCurrent()?.revision, 2);

    // 4. Replay of older rev 1 -> 409 Conflict
    const replayOlder = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(rev1),
    });
    assert.equal(replayOlder.status, 409);
    const replayOlderBody = (await replayOlder.json()) as {
      error: { code: string };
    };
    assert.equal(replayOlderBody.error.code, 'LICENCE_STALE_REVISION');
    assert.equal(mem.getCurrent()?.status, 'suspended');

    // 5. Replay of same rev 2 -> 409 Conflict
    const replaySame = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(rev2),
    });
    assert.equal(replaySame.status, 409);

    // 6. Wrong signing key -> 403
    const badKeyRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(wrongKeySigned),
    });
    assert.equal(badKeyRes.status, 403);

    // 7. Tampered payload with valid rev 2 signature -> 403
    const tamperedRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify({
        payload: { ...rev2.payload, status: 'active', revision: 3 },
        signature: rev2.signature,
      }),
    });
    assert.equal(tamperedRes.status, 403);

    // Verify immutable audit logs captured only the 2 valid transitions without secrets
    assert.equal(auditLogs.length, 2);
    assert.equal(auditLogs[0].action, 'licence.updated');
    assert.equal(auditLogs[0].actorUid, 'vendor');
    assert.equal(auditLogs[1].metadata?.newStatus, 'suspended');
    assert.equal(auditLogs[1].metadata?.previousStatus, 'active');
    assert.equal('signature' in (auditLogs[1].metadata ?? {}), false);
  });
});

test('restricted mode keeps owner overview & CSV export working while blocking bookings; activation lifts restrictions without data loss', async () => {
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();
  const mem = makeInMemoryLicenceStore();

  const existingAppointment: AppointmentDoc = {
    apptId: 'appt_existing_1',
    patientId: 'uid_patient',
    patientName: 'Asha Patel',
    patientPhone: '9876543210',
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-26',
    startTime: '11:00',
    startMinute: 660,
    endMinute: 690,
    durationMinutes: 30,
    source: 'online',
    status: 'confirmed',
    createdByUid: 'uid_patient',
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-25T10:00:00.000Z',
  };

  const appointments = new Map<string, AppointmentDoc>([
    [existingAppointment.apptId, existingAppointment],
  ]);
  const doctors = new Map<string, DoctorDoc>([
    [
      'doc_1',
      {
        doctorId: 'doc_1',
        name: 'Dr. Kavita Rao',
        speciality: 'General Medicine',
        qualifications: 'MBBS',
        consultationDurationMinutes: 30,
        active: true,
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
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  ]);
  const services = new Map<string, ServiceDoc>([
    [
      'svc_1',
      {
        serviceId: 'svc_1',
        name: 'Consultation',
        durationMinutes: 30,
        doctorIds: ['doc_1'],
        visible: true,
        displayOrder: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  ]);

  const adminStore: AdminStore = {
    async listAppointments() {
      return Array.from(appointments.values());
    },
    async getAppointment(id) {
      return appointments.get(id) ?? null;
    },
    async updateAppointmentStatus(id, nextStatus) {
      const curr = appointments.get(id)!;
      const updated = { ...curr, status: nextStatus };
      appointments.set(id, updated);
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
      return [makeUser('owner'), makeUser('patient')];
    },
    async getUser() {
      return null;
    },
    async saveUser(u) {
      return u;
    },
    async getProfile(): Promise<ClinicProfileDoc | null> {
      return null;
    },
    async saveProfile(doc) {
      return doc;
    },
    async syncScheduleBookingSettings() {},
    async listWebsiteContent(): Promise<WebsiteContentDoc[]> {
      return [];
    },
    async replaceWebsiteContent() {},
    async getTimezone() {
      return 'Asia/Kolkata';
    },
  };

  const bookingService: BookingService = {
    async createAppointmentAtomic(input) {
      const appt: AppointmentDoc = {
        apptId: `appt_${appointments.size + 1}`,
        patientId: input.patientId ?? input.actor.uid,
        patientName: input.patientName ?? input.actor.name,
        doctorId: input.doctorId,
        serviceId: input.serviceId,
        date: input.date,
        startTime: input.startTime,
        startMinute: 720,
        endMinute: 750,
        durationMinutes: 30,
        source: 'online',
        status: 'confirmed',
        createdByUid: input.actor.uid,
        createdAt: new Date(FIXED_NOW).toISOString(),
        updatedAt: new Date(FIXED_NOW).toISOString(),
      };
      appointments.set(appt.apptId, appt);
      return { appointment: appt, replayed: false };
    },
    async cancelAppointmentAtomic() {
      throw new Error('unused');
    },
    async rescheduleAppointmentAtomic() {
      throw new Error('unused');
    },
  };

  const authMw = makeAuthByHeader({
    owner: makeUser('owner'),
    patient: makeUser('patient'),
  });

  const liveLicenceGuard = createRequireActiveLicence({
    fetchLicence: () => mem.store.getLicence(),
    now: () => FIXED_NOW,
  });

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/licence',
    createLicenceRouter({
      authMiddleware: authMw,
      store: mem.store,
      logAudit: async () => {},
      getVendorKey: () => TEST_VENDOR_KEY,
      getPublicKeyPem: () => publicKeyPem,
      getExpectedClinicId: () => 'clinic-live-01',
      now: () => FIXED_NOW,
    })
  );
  app.use(
    '/api/v1/admin',
    createAdminRouter({
      authMiddleware: authMw,
      store: adminStore,
      auditLog: async () => 'audit_1',
    })
  );
  app.use(
    '/api/v1/appointments',
    createAppointmentsRouter({
      authMiddleware: authMw,
      licenceMiddleware: liveLicenceGuard,
      bookingService,
    })
  );
  app.use(errorHandler);

  await withApp(app, async (base) => {
    // Apply suspended licence (rev 1)
    const suspendPayload = signLicencePayload(
      {
        clinicId: 'clinic-live-01',
        status: 'suspended',
        issuedAt: '2026-12-26T09:00:00.000Z',
        licenceExpiresAt: null,
        planName: 'Clinic Standard',
        revision: 1,
      },
      privateKeyPem
    );
    const suspendRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(suspendPayload),
    });
    assert.equal(suspendRes.status, 200);

    // Owner overview STILL succeeds (200)
    const ovRes = await fetch(`${base}/api/v1/admin/overview`, {
      headers: { Authorization: 'Bearer owner' },
    });
    assert.equal(ovRes.status, 200);

    // Owner CSV export STILL succeeds (200) and contains existing appointment
    const csvRes = await fetch(`${base}/api/v1/admin/export/appointments`, {
      headers: { Authorization: 'Bearer owner' },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('appt_existing_1'));
    assert.ok(csvText.includes('Asha Patel'));

    // Patient booking is BLOCKED with 403 LICENCE_SUSPENDED
    const blockedRes = await fetch(`${base}/api/v1/appointments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer patient',
      },
      body: JSON.stringify({
        doctorId: 'doc_1',
        serviceId: 'svc_1',
        date: '2026-12-28',
        startTime: '12:00',
        idempotencyKey: 'idem_suspended_1',
      }),
    });
    assert.equal(blockedRes.status, 403);
    const blockedBody = (await blockedRes.json()) as { error: { code: string } };
    assert.equal(blockedBody.error.code, 'LICENCE_SUSPENDED');

    // Apply expired licence (rev 2) -> overview & CSV still work, booking blocked with 403 LICENCE_EXPIRED
    const expiredPayload = signLicencePayload(
      {
        clinicId: 'clinic-live-01',
        status: 'expired',
        issuedAt: '2026-12-26T09:15:00.000Z',
        licenceExpiresAt: '2026-12-26T09:15:00.000Z',
        planName: 'Clinic Standard',
        revision: 2,
      },
      privateKeyPem
    );
    const expiredApplyRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(expiredPayload),
    });
    assert.equal(expiredApplyRes.status, 200);

    const ovExpiredRes = await fetch(`${base}/api/v1/admin/overview`, {
      headers: { Authorization: 'Bearer owner' },
    });
    assert.equal(ovExpiredRes.status, 200);

    const blockedExpiredRes = await fetch(`${base}/api/v1/appointments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer patient',
      },
      body: JSON.stringify({
        doctorId: 'doc_1',
        serviceId: 'svc_1',
        date: '2026-12-28',
        startTime: '12:00',
        idempotencyKey: 'idem_expired_1',
      }),
    });
    assert.equal(blockedExpiredRes.status, 403);
    const blockedExpiredBody = (await blockedExpiredRes.json()) as {
      error: { code: string };
    };
    assert.equal(blockedExpiredBody.error.code, 'LICENCE_EXPIRED');

    // Vendor activates licence (rev 3) -> restrictions lift immediately, zero data deleted
    const activatePayload = signLicencePayload(
      {
        clinicId: 'clinic-live-01',
        status: 'active',
        issuedAt: '2026-12-26T09:30:00.000Z',
        licenceExpiresAt: '2027-12-26T09:30:00.000Z',
        planName: 'Clinic Annual',
        revision: 3,
      },
      privateKeyPem
    );
    const activateRes = await fetch(`${base}/api/v1/licence/vendor/apply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-vendor-key': TEST_VENDOR_KEY,
      },
      body: JSON.stringify(activatePayload),
    });
    assert.equal(activateRes.status, 200);

    // Booking now succeeds immediately (201)
    const bookingRes = await fetch(`${base}/api/v1/appointments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer patient',
      },
      body: JSON.stringify({
        doctorId: 'doc_1',
        serviceId: 'svc_1',
        date: '2026-12-28',
        startTime: '12:00',
        idempotencyKey: 'idem_active_1',
      }),
    });
    assert.equal(bookingRes.status, 201);

    // Existing appointment was never deleted; total is now 2
    assert.equal(appointments.has('appt_existing_1'), true);
    assert.equal(appointments.size, 2);
  });
});
