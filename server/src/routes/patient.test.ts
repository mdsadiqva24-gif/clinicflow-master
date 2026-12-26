import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { UnauthorizedError } from '../lib/errors';
import type { AuditEventInput } from '../lib/audit';
import type { AppointmentDoc, UserDoc } from '../types/firestore';
import { createPatientRouter } from './patient';
import type { PatientRouterDependencies } from './patient';

function makeUser(overrides: Partial<UserDoc> = {}): UserDoc {
  return {
    uid: 'patient_uid_1',
    name: 'Test Patient',
    phone: '9876543210',
    email: 'patient@example.com',
    role: 'patient',
    active: true,
    permissions: [],
    consentAccepted: true,
    consentAcceptedAt: '2026-12-20T10:00:00.000Z',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

async function withServer(
  deps: PatientRouterDependencies,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/patient', createPatientRouter(deps));
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await run(`http://127.0.0.1:${port}/api/v1/patient`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('GET and PATCH /api/v1/patient/profile require authentication', async () => {
  const unauthenticated: RequestHandler = (_req, _res, next) => {
    next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Authorization required.'));
  };

  await withServer({ authMiddleware: unauthenticated }, async (base) => {
    const getRes = await fetch(`${base}/profile`);
    assert.equal(getRes.status, 401);

    const patchRes = await fetch(`${base}/profile`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'New Name' }),
    });
    assert.equal(patchRes.status, 401);
  });
});

test('GET and PATCH /api/v1/patient/profile reject non-patient roles', async () => {
  const roles: Array<UserDoc['role']> = ['owner', 'doctor', 'nurse', 'helper'];

  for (const role of roles) {
    const authAsRole: RequestHandler = (req, _res, next) => {
      req.authUser = makeUser({ uid: `uid_${role}`, role });
      next();
    };

    await withServer({ authMiddleware: authAsRole }, async (base) => {
      const getRes = await fetch(`${base}/profile`);
      assert.equal(getRes.status, 403, `Expected 403 on GET for role ${role}`);

      const patchRes = await fetch(`${base}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Updated' }),
      });
      assert.equal(patchRes.status, 403, `Expected 403 on PATCH for role ${role}`);
    });
  }
});

test('GET /api/v1/patient/profile returns only minimal profile fields', async () => {
  const userDoc = makeUser({ permissions: ['view_patients'] });
  const authAsPatient: RequestHandler = (req, _res, next) => {
    req.authUser = userDoc;
    next();
  };

  await withServer(
    {
      authMiddleware: authAsPatient,
      fetchUserDoc: async () => userDoc,
    },
    async (base) => {
      const res = await fetch(`${base}/profile`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { profile: Record<string, unknown> };
      assert.deepEqual(Object.keys(body.profile).sort(), [
        'consentAcceptedAt',
        'email',
        'name',
        'phone',
        'uid',
        'updatedAt',
      ]);
      assert.equal(body.profile.uid, userDoc.uid);
      assert.equal(body.profile.name, userDoc.name);
      assert.equal(body.profile.phone, userDoc.phone);
      assert.equal(body.profile.email, userDoc.email);
      assert.equal(body.profile.consentAcceptedAt, userDoc.consentAcceptedAt);
    }
  );
});

test('PATCH /api/v1/patient/profile updates allowed fields and writes redacted audit log', async () => {
  let storedDoc = makeUser();
  const auditEvents: AuditEventInput[] = [];
  const authAsPatient: RequestHandler = (req, _res, next) => {
    req.authUser = storedDoc;
    next();
  };

  await withServer(
    {
      authMiddleware: authAsPatient,
      fetchUserDoc: async () => storedDoc,
      updateUserProfile: async (_uid, patch) => {
        storedDoc = {
          ...storedDoc,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
          ...(patch.email === null
            ? { email: undefined }
            : patch.email !== undefined
              ? { email: patch.email }
              : {}),
          updatedAt: '2026-12-26T09:00:00.000Z',
        };
        return storedDoc;
      },
      auditLog: async (input) => {
        auditEvents.push(input);
        return 'audit_1';
      },
    },
    async (base) => {
      const res = await fetch(`${base}/profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Updated Patient',
          phone: '+91 98765-43211',
          email: '',
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as { profile: Record<string, unknown> };
      assert.equal(body.profile.name, 'Updated Patient');
      assert.equal(body.profile.phone, '+919876543211');
      assert.equal(body.profile.email, null);

      assert.equal(auditEvents.length, 1);
      assert.equal(auditEvents[0].action, 'patient.profile_updated');
      assert.equal(auditEvents[0].entityId, storedDoc.uid);
      assert.equal(auditEvents[0].metadata?.updatedFields, 'name,phone,email');
      // Raw phone/email must not appear in audit metadata
      assert.equal(
        JSON.stringify(auditEvents[0].metadata).includes('9876543211'),
        false
      );
    }
  );
});

test('PATCH /api/v1/patient/profile blocks mass assignment and invalid input', async () => {
  let updateCalled = false;
  const authAsPatient: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser();
    next();
  };

  await withServer(
    {
      authMiddleware: authAsPatient,
      updateUserProfile: async () => {
        updateCalled = true;
        return makeUser();
      },
      auditLog: async () => 'audit_unused',
    },
    async (base) => {
      const escalationPayloads = [
        { role: 'owner' },
        { name: 'Valid Name', active: false },
        { name: 'Valid Name', uid: 'other_uid' },
        { name: 'Valid Name', licence: { status: 'active' } },
        { name: 'Valid Name', permissions: ['manage_settings'] },
      ];

      for (const payload of escalationPayloads) {
        const res = await fetch(`${base}/profile`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(
          res.status,
          400,
          `Expected 400 mass-assignment rejection for ${JSON.stringify(payload)}`
        );
      }

      const invalidPayloads = [
        {},
        { phone: '12345' },
        { phone: 'not-a-phone' },
        { email: 'bad-email' },
        { name: 'A' },
      ];

      for (const payload of invalidPayloads) {
        const res = await fetch(`${base}/profile`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(
          res.status,
          400,
          `Expected 400 validation error for ${JSON.stringify(payload)}`
        );
      }

      assert.equal(updateCalled, false);
    }
  );
});

test('POST /api/v1/patient/otp-check enforces per-phone rate limit with Retry-After', async () => {
  let currentTime = 1_000_000;

  await withServer({ now: () => currentTime }, async (base) => {
    for (let i = 0; i < 3; i += 1) {
      const okRes = await fetch(`${base}/otp-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+919876543210' }),
      });
      assert.equal(okRes.status, 200);
    }

    const limitedRes = await fetch(`${base}/otp-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '+919876543210' }),
    });
    assert.equal(limitedRes.status, 429);
    assert.ok(Number(limitedRes.headers.get('retry-after')) > 0);
    const body = (await limitedRes.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'OTP_RATE_LIMITED_PHONE');
  });
});

function makeAppointment(overrides: Partial<AppointmentDoc> = {}): AppointmentDoc {
  return {
    apptId: 'appt_1',
    patientId: 'patient_uid_1',
    patientName: 'Test Patient',
    patientPhone: '9876543210',
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-27',
    startTime: '10:00',
    startMinute: 600,
    endMinute: 630,
    durationMinutes: 30,
    source: 'online',
    status: 'confirmed',
    createdByUid: 'patient_uid_1',
    createdAt: '2026-12-26T05:00:00.000Z',
    updatedAt: '2026-12-26T05:00:00.000Z',
    ...overrides,
  };
}

test('GET /api/v1/patient/appointments requires patient authentication and rejects staff roles', async () => {
  const unauthenticated: RequestHandler = (_req, _res, next) => {
    next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Authorization required.'));
  };

  await withServer({ authMiddleware: unauthenticated }, async (base) => {
    const res = await fetch(`${base}/appointments`);
    assert.equal(res.status, 401);
  });

  const roles: Array<UserDoc['role']> = ['owner', 'doctor', 'nurse', 'helper'];
  for (const role of roles) {
    const authAsRole: RequestHandler = (req, _res, next) => {
      req.authUser = makeUser({ uid: `uid_${role}`, role });
      next();
    };
    await withServer({ authMiddleware: authAsRole }, async (base) => {
      const res = await fetch(`${base}/appointments`);
      assert.equal(res.status, 403, `Expected 403 on GET /appointments for role ${role}`);
    });
  }
});

test('GET /api/v1/patient/appointments returns only calling patient bookings split into upcoming and history', async () => {
  const patientUser = makeUser({ uid: 'patient_A' });
  const authAsPatient: RequestHandler = (req, _res, next) => {
    req.authUser = patientUser;
    next();
  };

  // Fixed now: 2026-12-26T06:00:00Z = 2026-12-26 11:30 IST (minute 690)
  const fixedNowMs = Date.parse('2026-12-26T06:00:00.000Z');

  const records: AppointmentDoc[] = [
    // Other patient's booking — must NEVER be returned
    makeAppointment({
      apptId: 'appt_other_patient',
      patientId: 'patient_B',
      date: '2026-12-27',
      startTime: '09:00',
      startMinute: 540,
      endMinute: 570,
    }),
    // Future confirmed later
    makeAppointment({
      apptId: 'appt_up_2',
      patientId: 'patient_A',
      date: '2026-12-28',
      startTime: '11:00',
      startMinute: 660,
      endMinute: 690,
      status: 'pending',
    }),
    // Future confirmed earlier (today afternoon, after 11:30 IST)
    makeAppointment({
      apptId: 'appt_up_1',
      patientId: 'patient_A',
      date: '2026-12-26',
      startTime: '14:00',
      startMinute: 840,
      endMinute: 870,
      status: 'confirmed',
    }),
    // Today arrived earlier (still active until completed)
    makeAppointment({
      apptId: 'appt_up_arrived',
      patientId: 'patient_A',
      date: '2026-12-26',
      startTime: '11:00',
      startMinute: 660,
      endMinute: 690,
      status: 'arrived',
    }),
    // Future date but terminal cancelled -> MUST go to history
    makeAppointment({
      apptId: 'appt_hist_cancelled_future',
      patientId: 'patient_A',
      date: '2026-12-29',
      startTime: '10:00',
      startMinute: 600,
      endMinute: 630,
      status: 'cancelled',
    }),
    // Today earlier and finished (10:00-10:30 <= 11:30) -> MUST go to history
    makeAppointment({
      apptId: 'appt_hist_past_today',
      patientId: 'patient_A',
      date: '2026-12-26',
      startTime: '10:00',
      startMinute: 600,
      endMinute: 630,
      status: 'confirmed',
    }),
    // Earlier completed visit
    makeAppointment({
      apptId: 'appt_hist_completed',
      patientId: 'patient_A',
      date: '2026-12-20',
      startTime: '09:30',
      startMinute: 570,
      endMinute: 600,
      status: 'completed',
    }),
  ];

  await withServer(
    {
      authMiddleware: authAsPatient,
      now: () => fixedNowMs,
      fetchTimezone: async () => 'Asia/Kolkata',
      fetchAppointmentsByPatient: async () => records,
      fetchDoctorsMap: async () => ({
        doc_1: { doctorId: 'doc_1', name: 'Doctor One' },
      }),
      fetchServicesMap: async () => ({
        svc_1: { serviceId: 'svc_1', name: 'General Checkup' },
      }),
    },
    async (base) => {
      const res = await fetch(`${base}/appointments`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');

      const body = (await res.json()) as {
        upcoming: Array<Record<string, unknown>>;
        history: Array<Record<string, unknown>>;
        timezone: string;
      };

      assert.equal(body.timezone, 'Asia/Kolkata');

      // Upcoming sorted ascending (soonest first)
      assert.deepEqual(
        body.upcoming.map((a) => a.apptId),
        ['appt_up_arrived', 'appt_up_1', 'appt_up_2']
      );

      // History sorted descending (most recent first)
      assert.deepEqual(
        body.history.map((a) => a.apptId),
        [
          'appt_hist_cancelled_future',
          'appt_hist_past_today',
          'appt_hist_completed',
        ]
      );

      // Ensure enrichment works and no internal metadata or other patient fields leak
      const first = body.upcoming[0];
      assert.equal(first.doctorName, 'Doctor One');
      assert.equal(first.serviceName, 'General Checkup');
      assert.equal(first.endTime, '11:30');
      assert.equal('createdByUid' in first, false);
      assert.equal('patientId' in first, false);
      assert.equal('version' in first, false);
      assert.equal('reservedIntervals' in first, false);

      const serialized = JSON.stringify(body);
      assert.equal(serialized.includes('appt_other_patient'), false);
      assert.equal(serialized.includes('patient_B'), false);
    }
  );
});
