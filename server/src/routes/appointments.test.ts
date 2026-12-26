import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { ForbiddenError } from '../lib/errors';
import { createRequireActiveLicence } from '../middleware/licenceGuard';
import type { AppointmentDoc, ClinicLicenceDoc, UserDoc } from '../types/firestore';
import { createBookingService } from '../services/bookingService';
import type { BookingService } from '../services/bookingService';
import { createAppointmentsRouter } from './appointments';
import type { AppointmentsRouterDependencies } from './appointments';

function makeUser(role: UserDoc['role'], uid = `uid_${role}`): UserDoc {
  return {
    uid,
    name: `Test ${role}`,
    phone: '9876543210',
    role,
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeFakeAppointment(overrides: Partial<AppointmentDoc> = {}): AppointmentDoc {
  return {
    apptId: 'appt_1',
    patientId: 'uid_patient',
    patientName: 'Test patient',
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-28',
    startTime: '10:00',
    startMinute: 600,
    endMinute: 630,
    durationMinutes: 30,
    source: 'online',
    status: 'confirmed',
    createdByUid: 'uid_patient',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  };
}

async function withServer(
  deps: AppointmentsRouterDependencies,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/appointments', createAppointmentsRouter(deps));
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await run(`http://127.0.0.1:${port}/api/v1/appointments`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('expired and suspended licences block POST / and POST /:id/reschedule with 403', async () => {
  const authAsPatient: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser('patient');
    next();
  };

  for (const status of ['expired', 'suspended'] as const) {
    const licenceDoc: ClinicLicenceDoc = {
      status,
      trialStartedAt: null,
      trialExpiresAt: null,
      licenceExpiresAt: '2025-01-01T00:00:00.000Z',
      planName: 'Starter',
      signature: 'sig',
      revision: 1,
    };
    const licenceGuard = createRequireActiveLicence({
      fetchLicence: async () => licenceDoc,
      now: () => Date.parse('2026-12-27T00:00:00.000Z'),
    });

    const unusedService: BookingService = {
      async createAppointmentAtomic() {
        throw new Error('should not be called when licence invalid');
      },
      async cancelAppointmentAtomic() {
        throw new Error('should not be called');
      },
      async rescheduleAppointmentAtomic() {
        throw new Error('should not be called when licence invalid');
      },
    };

    await withServer(
      {
        authMiddleware: authAsPatient,
        licenceMiddleware: licenceGuard,
        bookingService: unusedService,
      },
      async (base) => {
        const createRes = await fetch(`${base}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            doctorId: 'doc_1',
            serviceId: 'svc_1',
            date: '2026-12-28',
            startTime: '10:00',
            idempotencyKey: 'idem_licence_test',
          }),
        });
        assert.equal(createRes.status, 403, `Expected 403 on POST / for ${status}`);

        const reschedRes = await fetch(`${base}/appt_1/reschedule`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: '2026-12-29',
            startTime: '11:00',
          }),
        });
        assert.equal(
          reschedRes.status,
          403,
          `Expected 403 on POST /:id/reschedule for ${status}`
        );
      }
    );
  }
});

test('POST / returns 201 on create, 200 on idempotent replay, and enforces Zod validation', async () => {
  const authAsPatient: RequestHandler = (req, _res, next) => {
    req.authUser = makeUser('patient');
    next();
  };
  const allowLicence: RequestHandler = (_req, _res, next) => next();

  let callCount = 0;
  const fakeService: BookingService = {
    async createAppointmentAtomic(input) {
      callCount += 1;
      assert.equal(input.source, 'online');
      return {
        appointment: makeFakeAppointment({ doctorId: input.doctorId }),
        replayed: callCount > 1,
      };
    },
    async cancelAppointmentAtomic() {
      return makeFakeAppointment({ status: 'cancelled' });
    },
    async rescheduleAppointmentAtomic() {
      throw new ForbiddenError('FORBIDDEN_APPOINTMENT_ACCESS', 'Forbidden');
    },
  };

  await withServer(
    {
      authMiddleware: authAsPatient,
      licenceMiddleware: allowLicence,
      bookingService: fakeService,
    },
    async (base) => {
      // Missing idempotencyKey -> 400
      const badRes = await fetch(`${base}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doctorId: 'doc_1',
          serviceId: 'svc_1',
          date: '2026-12-28',
          startTime: '10:00',
        }),
      });
      assert.equal(badRes.status, 400);

      // Valid creation -> 201
      const createRes = await fetch(`${base}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          doctorId: 'doc_1',
          serviceId: 'svc_1',
          date: '2026-12-28',
          startTime: '10:00',
          idempotencyKey: 'idem_route_ok_1',
        }),
      });
      assert.equal(createRes.status, 201);
      const createdBody = (await createRes.json()) as { replayed: boolean };
      assert.equal(createdBody.replayed, false);

      // Replay with header Idempotency-Key -> 200
      const replayRes = await fetch(`${base}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'idem_route_ok_1',
        },
        body: JSON.stringify({
          doctorId: 'doc_1',
          serviceId: 'svc_1',
          date: '2026-12-28',
          startTime: '10:00',
        }),
      });
      assert.equal(replayRes.status, 200);
      const replayBody = (await replayRes.json()) as { replayed: boolean };
      assert.equal(replayBody.replayed, true);

      // Rescheduling another patient's booking -> 403
      const forbiddenRes = await fetch(`${base}/other_appt/reschedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date: '2026-12-29',
          startTime: '10:00',
        }),
      });
      assert.equal(forbiddenRes.status, 403);
    }
  );
});

// Keep reference used for type integrity
assert.equal(typeof createBookingService, 'function');
