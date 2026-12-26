import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import { createApiApp } from '../app';
import type { AuditEventInput } from '../lib/audit';
import { errorHandler } from './errorHandler';
import { createSecurityHeadersMiddleware } from './securityHeaders';
import { createPatientRouter } from '../routes/patient';
import { createAdminRouter } from '../routes/admin';
import { createLicenceRouter } from '../routes/licence';
import type { AppointmentDoc, UserDoc, UserRole } from '../types/firestore';

async function withServer<T>(
  app: express.Express,
  fn: (baseUrl: string) => Promise<T>
): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function fakeAuthAs(role: UserRole, uid = `${role}-uid-1`): RequestHandler {
  return (req, _res, next) => {
    req.authUser = {
      uid,
      role,
      name: `${role} Test User`,
      phone: '+919876543210',
      email: `${role}@example.test`,
      active: true,
      permissions: [],
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    next();
  };
}

test('API responses include strict HTTP security headers and omit X-Powered-By', async () => {
  const app = createApiApp();

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(
      res.headers.get('referrer-policy'),
      'strict-origin-when-cross-origin'
    );

    const permissionsPolicy = res.headers.get('permissions-policy') ?? '';
    assert.match(permissionsPolicy, /camera=\(\)/);
    assert.match(permissionsPolicy, /microphone=\(\)/);
    assert.match(permissionsPolicy, /geolocation=\(\)/);

    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
  });
});

test('Production HTML security headers enforce HSTS, X-Frame-Options DENY, and safe CSP', async () => {
  const app = express();
  app.use(createSecurityHeadersMiddleware({ isProduction: true }));
  app.get('/', (_req, res) => {
    res.type('text/html').status(200).send('<!doctype html><html></html>');
  });

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.match(
      res.headers.get('strict-transport-security') ?? '',
      /max-age=31536000/
    );

    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /fonts\.googleapis\.com/);
    assert.match(csp, /fonts\.gstatic\.com/);
    assert.match(csp, /maps\.google\.com/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe-eval/);
  });
});

test('Sliding-window rate limiter enforces 429 + Retry-After and recovers after window expiry', async () => {
  let currentTime = Date.UTC(2026, 5, 1, 10, 0, 0);
  const app = createApiApp({
    generalApiRateLimit: { maxRequests: 3, windowMs: 60_000 },
    now: () => currentTime,
  });

  await withServer(app, async (baseUrl) => {
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-ratelimit-limit'), '3');
    }

    const blocked = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('x-ratelimit-remaining'), '0');
    const retryAfter = Number(blocked.headers.get('retry-after'));
    assert.ok(Number.isFinite(retryAfter) && retryAfter >= 1);
    const body = (await blocked.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'RATE_LIMIT_EXCEEDED');

    // Advance past the 60s window
    currentTime += 61_000;
    const recovered = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(recovered.status, 200);
  });
});

test('Booking creation route enforces dedicated stricter rate limit', async () => {
  const currentTime = Date.UTC(2026, 5, 1, 10, 0, 0);
  const app = createApiApp({
    generalApiRateLimit: { maxRequests: 50, windowMs: 60_000 },
    bookingCreateRateLimit: { maxRequests: 2, windowMs: 60_000 },
    now: () => currentTime,
  });

  await withServer(app, async (baseUrl) => {
    // First 2 requests pass rate limit (and fail downstream at auth -> 401/503)
    const r1 = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.notEqual(r1.status, 429);

    const r2 = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.notEqual(r2.status, 429);

    // 3rd request is blocked immediately by booking rate limiter
    const r3 = await fetch(`${baseUrl}/api/v1/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(r3.status, 429);
    const body = (await r3.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'RATE_LIMIT_EXCEEDED');
  });
});

test('Oversized JSON body returns clean 413 PAYLOAD_TOO_LARGE without stack trace', async () => {
  const app = createApiApp({ jsonBodyLimit: '1kb' });

  await withServer(app, async (baseUrl) => {
    const oversizedPayload = JSON.stringify({
      phone: '+919876543210',
      padding: 'x'.repeat(4096),
    });

    const res = await fetch(`${baseUrl}/api/v1/patient/otp-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversizedPayload,
    });

    assert.equal(res.status, 413);
    const text = await res.text();
    assert.doesNotMatch(text, /at\s+\w+\s+\(/);
    const parsed = JSON.parse(text) as { error: { code: string; message: string } };
    assert.equal(parsed.error.code, 'PAYLOAD_TOO_LARGE');
  });
});

test('Production errorHandler strips stack traces and internal error messages', async () => {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';

  try {
    const app = express();
    app.get('/boom', (_req, _res, next) => {
      const secretErr = new Error(
        'FATAL_DB_SECRET_LEAK: postgres://user:topsecret@internal-host/db'
      );
      next(secretErr);
    });
    app.use(errorHandler);

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/boom`);
      assert.equal(res.status, 500);
      const raw = await res.text();
      assert.doesNotMatch(raw, /FATAL_DB_SECRET_LEAK/);
      assert.doesNotMatch(raw, /topsecret/);
      assert.doesNotMatch(raw, /hardening\.test\.ts/);

      const parsed = JSON.parse(raw) as { error: { code: string; message: string } };
      assert.equal(parsed.error.code, 'INTERNAL_SERVER_ERROR');
      assert.equal(
        parsed.error.message,
        'An unexpected server error occurred.'
      );
    });
  } finally {
    process.env.NODE_ENV = previousEnv;
  }
});

test('DELETE /api/v1/patient/account anonymizes only calling patient appointments, deletes profile, and logs audit', async () => {
  const users = new Map<string, UserDoc>([
    [
      'patient-a',
      {
        uid: 'patient-a',
        role: 'patient',
        name: 'Aarav Sharma',
        phone: '+919876543210',
        email: 'aarav@example.test',
        active: true,
        permissions: [],
        consentAcceptedAt: '2026-05-01T08:00:00.000Z',
        createdAt: '2026-05-01T08:00:00.000Z',
        updatedAt: '2026-05-01T08:00:00.000Z',
      },
    ],
    [
      'patient-b',
      {
        uid: 'patient-b',
        role: 'patient',
        name: 'Meera Nair',
        phone: '+919811112222',
        email: 'meera@example.test',
        active: true,
        permissions: [],
        consentAcceptedAt: '2026-05-02T08:00:00.000Z',
        createdAt: '2026-05-02T08:00:00.000Z',
        updatedAt: '2026-05-02T08:00:00.000Z',
      },
    ],
  ]);

  const appointments: AppointmentDoc[] = [
    {
      apptId: 'appt-1',
      doctorId: 'doc-1',
      serviceId: 'srv-1',
      patientId: 'patient-a',
      patientName: 'Aarav Sharma',
      patientPhone: '+919876543210',
      date: '2026-06-15',
      startTime: '10:00',
      startMinute: 600,
      endMinute: 620,
      durationMinutes: 20,
      status: 'confirmed',
      source: 'online',
      notes: 'Mild headache for two days',
      createdByUid: 'patient-a',
      createdAt: '2026-06-01T09:00:00.000Z',
      updatedAt: '2026-06-01T09:00:00.000Z',
    },
    {
      apptId: 'appt-2',
      doctorId: 'doc-1',
      serviceId: 'srv-1',
      patientId: 'patient-a',
      patientName: 'Aarav Sharma',
      patientPhone: '+919876543210',
      date: '2026-05-10',
      startTime: '11:00',
      startMinute: 660,
      endMinute: 680,
      durationMinutes: 20,
      status: 'completed',
      source: 'online',
      notes: 'Follow-up visit',
      createdByUid: 'patient-a',
      createdAt: '2026-05-01T09:00:00.000Z',
      updatedAt: '2026-05-10T11:30:00.000Z',
    },
    {
      apptId: 'appt-other',
      doctorId: 'doc-1',
      serviceId: 'srv-1',
      patientId: 'patient-b',
      patientName: 'Meera Nair',
      patientPhone: '+919811112222',
      date: '2026-06-15',
      startTime: '10:30',
      startMinute: 630,
      endMinute: 650,
      durationMinutes: 20,
      status: 'confirmed',
      source: 'online',
      notes: 'Annual checkup',
      createdByUid: 'patient-b',
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-06-01T10:00:00.000Z',
    },
  ];

  const auditEvents: AuditEventInput[] = [];

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/patient',
    createPatientRouter({
      authMiddleware: fakeAuthAs('patient', 'patient-a'),
      deleteAndAnonymizeAccount: async (uid) => {
        let anonymizedAppointments = 0;
        for (const appt of appointments) {
          if (appt.patientId === uid) {
            appt.patientId = `anonymized_${uid}`;
            appt.patientName = 'Deleted Patient';
            delete appt.patientPhone;
            delete appt.notes;
            anonymizedAppointments += 1;
          }
        }
        const profileDeleted = users.delete(uid);
        return { anonymizedAppointments, profileDeleted };
      },
      auditLog: async (event) => {
        auditEvents.push(event);
        return 'audit-1';
      },
    })
  );
  app.use(errorHandler);

  await withServer(app, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/patient/account`, {
      method: 'DELETE',
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = (await res.json()) as {
      deleted: boolean;
      anonymizedAppointments: number;
    };
    assert.equal(body.deleted, true);
    assert.equal(body.anonymizedAppointments, 2);

    // Calling patient profile deleted; other patient untouched
    assert.equal(users.has('patient-a'), false);
    assert.equal(users.has('patient-b'), true);

    // Calling patient's appointments anonymized while schedule slot fields remain intact
    const appt1 = appointments.find((a) => a.apptId === 'appt-1')!;
    assert.equal(appt1.patientName, 'Deleted Patient');
    assert.equal(appt1.patientPhone, undefined);
    assert.equal(appt1.notes, undefined);
    assert.notEqual(appt1.patientId, 'patient-a');
    assert.equal(appt1.date, '2026-06-15');
    assert.equal(appt1.startTime, '10:00');
    assert.equal(appt1.doctorId, 'doc-1');
    assert.equal(appt1.status, 'confirmed');

    // Other patient's appointment untouched
    const other = appointments.find((a) => a.apptId === 'appt-other')!;
    assert.equal(other.patientId, 'patient-b');
    assert.equal(other.patientName, 'Meera Nair');
    assert.equal(other.patientPhone, '+919811112222');
    assert.equal(other.notes, 'Annual checkup');

    // Audit event recorded without raw PII
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].action, 'patient.account_deleted');
    assert.equal(auditEvents[0].actorUid, 'patient-a');
    const serializedAudit = JSON.stringify(auditEvents[0]);
    assert.doesNotMatch(serializedAudit, /Aarav Sharma/);
    assert.doesNotMatch(serializedAudit, /9876543210/);
    assert.doesNotMatch(serializedAudit, /aarav@example\.test/);
  });
});

test('DELETE /api/v1/patient/account rejects non-patient roles with 403', async () => {
  for (const role of ['nurse', 'helper', 'owner', 'doctor'] as UserRole[]) {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/patient',
      createPatientRouter({
        authMiddleware: fakeAuthAs(role),
        deleteAndAnonymizeAccount: async () => {
          throw new Error('Should not be invoked for non-patient roles');
        },
      })
    );
    app.use(errorHandler);

    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/patient/account`, {
        method: 'DELETE',
      });
      assert.equal(res.status, 403, `Expected 403 for role ${role}`);
    });
  }
});

test('Least-privilege RBAC blocks patient, nurse, and helper from admin and vendor routes', async () => {
  for (const role of ['patient', 'nurse', 'helper'] as UserRole[]) {
    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/admin',
      createAdminRouter({
        authMiddleware: fakeAuthAs(role),
      })
    );
    app.use(
      '/api/v1/licence',
      createLicenceRouter({
        authMiddleware: fakeAuthAs(role),
        getVendorKey: () => 'vendor-secret-key-for-test-only',
        getPublicKeyPem: () => '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----',
      })
    );
    app.use(errorHandler);

    await withServer(app, async (baseUrl) => {
      const overviewRes = await fetch(`${baseUrl}/api/v1/admin/overview`);
      assert.equal(overviewRes.status, 403, `Admin overview must block ${role}`);

      const notifRes = await fetch(
        `${baseUrl}/api/v1/admin/notifications/config`
      );
      assert.equal(
        notifRes.status,
        403,
        `Admin notification config must block ${role}`
      );

      const vendorMissingKeyRes = await fetch(
        `${baseUrl}/api/v1/licence/vendor/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      );
      assert.equal(
        vendorMissingKeyRes.status,
        401,
        `Vendor licence apply must require x-vendor-key for ${role}`
      );

      const vendorWrongKeyRes = await fetch(
        `${baseUrl}/api/v1/licence/vendor/apply`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-vendor-key': 'wrong-key',
          },
          body: JSON.stringify({}),
        }
      );
      assert.equal(
        vendorWrongKeyRes.status,
        403,
        `Vendor licence apply must reject invalid key for ${role}`
      );
    });
  }
});
