import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response, NextFunction } from 'express';
import {
  createVerifyAuth,
  extractBearerToken,
  requirePermission,
  requireRole,
} from './auth';
import {
  createRequireActiveLicence,
  evaluateLicence,
} from './licenceGuard';
import { parseEnv } from '../config/env';
import type { ClinicLicenceDoc, UserDoc } from '../types/firestore';
import { AppError } from '../lib/errors';

function makeMockReq(overrides: Partial<Request> = {}): Request {
  const headers = new Map<string, string>();
  if (overrides.headers) {
    for (const [k, v] of Object.entries(overrides.headers)) {
      if (typeof v === 'string') headers.set(k.toLowerCase(), v);
    }
  }
  return {
    header(name: string) {
      return headers.get(name.toLowerCase());
    },
    ...overrides,
  } as Request;
}

async function runMiddleware(
  mw: (req: Request, res: Response, next: NextFunction) => unknown,
  req: Request
): Promise<unknown> {
  return new Promise((resolve) => {
    const res = {} as Response;
    const next: NextFunction = (err?: unknown) => resolve(err ?? null);
    Promise.resolve(mw(req, res, next)).catch((err) => resolve(err));
  });
}

const sampleUser = (overrides: Partial<UserDoc> = {}): UserDoc => ({
  uid: 'uid_staff_1',
  name: 'Staff Member',
  role: 'nurse',
  active: true,
  permissions: ['mark_arrived'],
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

const DAY_MS = 86_400_000;
const NOW = Date.parse('2026-06-10T06:00:00.000Z');

test('extractBearerToken parses valid Bearer header and rejects malformed ones', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(extractBearerToken('bearer token123'), 'token123');
  assert.equal(extractBearerToken('Basic abc123'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('verifyAuth accepts active user and attaches authoritative user doc', async () => {
  const user = sampleUser({ uid: 'u1', role: 'doctor', active: true });
  const mw = createVerifyAuth({
    verifyIdToken: async () => ({ uid: 'u1', email: 'doc@clinic.test' }),
    fetchUserDoc: async (uid) => (uid === 'u1' ? user : null),
  });

  const req = makeMockReq({ headers: { authorization: 'Bearer valid-token' } });
  const err = await runMiddleware(mw, req);

  assert.equal(err, null);
  assert.equal(req.authUser?.uid, 'u1');
  assert.equal(req.authUser?.role, 'doctor');
});

test('verifyAuth immediately revokes inactive user (active: false)', async () => {
  const revoked = sampleUser({ uid: 'u2', role: 'nurse', active: false });
  const mw = createVerifyAuth({
    verifyIdToken: async () => ({ uid: 'u2' }),
    fetchUserDoc: async () => revoked,
  });

  const req = makeMockReq({ headers: { authorization: 'Bearer valid-token' } });
  const err = await runMiddleware(mw, req);

  assert.ok(err instanceof AppError);
  assert.equal(err.statusCode, 403);
  assert.equal(err.code, 'ACCOUNT_REVOKED');
});

test('verifyAuth rejects missing user profile and missing bearer header', async () => {
  const mw = createVerifyAuth({
    verifyIdToken: async () => ({ uid: 'ghost' }),
    fetchUserDoc: async () => null,
  });

  const noHeaderErr = await runMiddleware(mw, makeMockReq());
  assert.ok(noHeaderErr instanceof AppError);
  assert.equal(noHeaderErr.statusCode, 401);

  const missingDocErr = await runMiddleware(
    mw,
    makeMockReq({ headers: { authorization: 'Bearer valid' } })
  );
  assert.ok(missingDocErr instanceof AppError);
  assert.equal(missingDocErr.statusCode, 401);
  assert.equal(missingDocErr.code, 'USER_PROFILE_NOT_FOUND');
});

test('requireRole allows authorized roles and blocks unauthorized or inactive roles', async () => {
  const ownerOnly = requireRole('owner', 'doctor');

  assert.equal(
    await runMiddleware(ownerOnly, makeMockReq({ authUser: sampleUser({ role: 'owner' }) })),
    null
  );
  assert.equal(
    await runMiddleware(ownerOnly, makeMockReq({ authUser: sampleUser({ role: 'doctor' }) })),
    null
  );

  const patientErr = await runMiddleware(
    ownerOnly,
    makeMockReq({ authUser: sampleUser({ role: 'patient' }) })
  );
  assert.ok(patientErr instanceof AppError);
  assert.equal(patientErr.statusCode, 403);
  assert.equal(patientErr.code, 'INSUFFICIENT_ROLE');

  const inactiveOwnerErr = await runMiddleware(
    ownerOnly,
    makeMockReq({ authUser: sampleUser({ role: 'owner', active: false }) })
  );
  assert.ok(inactiveOwnerErr instanceof AppError);
  assert.equal(inactiveOwnerErr.statusCode, 403);
  assert.equal(inactiveOwnerErr.code, 'ACCOUNT_REVOKED');
});

test('requirePermission checks granular staff permission and grants owner override', async () => {
  const markArrived = requirePermission('mark_arrived');
  const createWalkIn = requirePermission('create_walk_in');

  assert.equal(
    await runMiddleware(
      markArrived,
      makeMockReq({ authUser: sampleUser({ role: 'nurse', permissions: ['mark_arrived'] }) })
    ),
    null
  );

  const deniedErr = await runMiddleware(
    createWalkIn,
    makeMockReq({ authUser: sampleUser({ role: 'helper', permissions: ['mark_arrived'] }) })
  );
  assert.ok(deniedErr instanceof AppError);
  assert.equal(deniedErr.statusCode, 403);
  assert.equal(deniedErr.code, 'INSUFFICIENT_PERMISSION');

  assert.equal(
    await runMiddleware(
      createWalkIn,
      makeMockReq({ authUser: sampleUser({ role: 'owner', permissions: [] }) })
    ),
    null
  );
});

test('evaluateLicence handles active trial, expired trial, paid active, suspended, and missing licence', () => {
  // Missing doc fails closed
  const missing = evaluateLicence(null, NOW);
  assert.equal(missing.allowed, false);
  assert.equal(missing.errorCode, 'LICENCE_PENDING_ACTIVATION');

  // Active 10-day trial (3.2 days left -> rounds up to 4)
  const trialActive: ClinicLicenceDoc = {
    status: 'trial',
    trialStartedAt: new Date(NOW - 7 * DAY_MS).toISOString(),
    trialExpiresAt: new Date(NOW + 3 * DAY_MS + 3600_000).toISOString(),
    licenceExpiresAt: null,
    planName: 'trial_10d',
    signature: 'sig',
    revision: 1,
  };
  const trialOk = evaluateLicence(trialActive, NOW);
  assert.equal(trialOk.allowed, true);
  assert.equal(trialOk.effectiveStatus, 'trial');
  assert.equal(trialOk.daysRemaining, 4);

  // Expired trial
  const trialExpired: ClinicLicenceDoc = {
    ...trialActive,
    trialExpiresAt: new Date(NOW - 1000).toISOString(),
  };
  const trialBad = evaluateLicence(trialExpired, NOW);
  assert.equal(trialBad.allowed, false);
  assert.equal(trialBad.effectiveStatus, 'expired');
  assert.equal(trialBad.errorCode, 'LICENCE_EXPIRED');

  // Paid active licence
  const paidActive: ClinicLicenceDoc = {
    status: 'active',
    trialStartedAt: null,
    trialExpiresAt: null,
    licenceExpiresAt: new Date(NOW + 180 * DAY_MS).toISOString(),
    planName: 'annual',
    signature: 'sig',
    revision: 2,
  };
  const paidOk = evaluateLicence(paidActive, NOW);
  assert.equal(paidOk.allowed, true);
  assert.equal(paidOk.effectiveStatus, 'active');
  assert.equal(paidOk.daysRemaining, 180);

  // Paid active but past expiry
  const paidExpired: ClinicLicenceDoc = {
    ...paidActive,
    licenceExpiresAt: new Date(NOW).toISOString(),
  };
  const paidBad = evaluateLicence(paidExpired, NOW);
  assert.equal(paidBad.allowed, false);
  assert.equal(paidBad.errorCode, 'LICENCE_EXPIRED');

  // Suspended licence
  const suspended: ClinicLicenceDoc = {
    ...paidActive,
    status: 'suspended',
  };
  const suspendedRes = evaluateLicence(suspended, NOW);
  assert.equal(suspendedRes.allowed, false);
  assert.equal(suspendedRes.effectiveStatus, 'suspended');
  assert.equal(suspendedRes.errorCode, 'LICENCE_SUSPENDED');
});

test('requireActiveLicence middleware returns 403 LICENCE_EXPIRED and LICENCE_SUSPENDED', async () => {
  const expiredMw = createRequireActiveLicence({
    now: () => NOW,
    fetchLicence: async () => ({
      status: 'trial',
      trialStartedAt: new Date(NOW - 12 * DAY_MS).toISOString(),
      trialExpiresAt: new Date(NOW - 2 * DAY_MS).toISOString(),
      licenceExpiresAt: null,
      planName: 'trial_10d',
      signature: 'sig',
      revision: 1,
    }),
  });
  const expiredErr = await runMiddleware(expiredMw, makeMockReq());
  assert.ok(expiredErr instanceof AppError);
  assert.equal(expiredErr.statusCode, 403);
  assert.equal(expiredErr.code, 'LICENCE_EXPIRED');

  const suspendedMw = createRequireActiveLicence({
    now: () => NOW,
    fetchLicence: async () => ({
      status: 'suspended',
      trialStartedAt: null,
      trialExpiresAt: null,
      licenceExpiresAt: new Date(NOW + 30 * DAY_MS).toISOString(),
      planName: 'annual',
      signature: 'sig',
      revision: 3,
    }),
  });
  const suspendedErr = await runMiddleware(suspendedMw, makeMockReq());
  assert.ok(suspendedErr instanceof AppError);
  assert.equal(suspendedErr.statusCode, 403);
  assert.equal(suspendedErr.code, 'LICENCE_SUSPENDED');

  const activeMw = createRequireActiveLicence({
    now: () => NOW,
    fetchLicence: async () => ({
      status: 'active',
      trialStartedAt: null,
      trialExpiresAt: null,
      licenceExpiresAt: new Date(NOW + 30 * DAY_MS).toISOString(),
      planName: 'annual',
      signature: 'sig',
      revision: 3,
    }),
  });
  assert.equal(await runMiddleware(activeMw, makeMockReq()), null);
});

test('parseEnv defaults CLINIC_TIMEZONE to Asia/Kolkata and validates timezone strings', () => {
  const parsed = parseEnv({});
  assert.equal(parsed.CLINIC_TIMEZONE, 'Asia/Kolkata');
  assert.equal(parsed.PORT, 3000);

  assert.throws(() => parseEnv({ CLINIC_TIMEZONE: 'Mars/Phobos' }));
});
