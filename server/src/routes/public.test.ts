import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { createPublicRouter, isFirestoreUnavailableError } from './public';
import type { PublicDataDependencies } from './public';

async function withServer(
  deps: PublicDataDependencies,
  run: (baseUrl: string) => Promise<void>
) {
  const app = express();
  const router = createPublicRouter(deps);
  app.use('/api/v1/public', router);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    await run(`http://127.0.0.1:${port}/api/v1/public`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('public routes return 200 with empty payloads when Firebase is unconfigured', async () => {
  const deps: PublicDataDependencies = {
    isConfigured: () => false,
    fetchSiteRaw: async () => {
      throw new Error('should not be called');
    },
    fetchDoctorsRaw: async () => {
      throw new Error('should not be called');
    },
    fetchServicesRaw: async () => {
      throw new Error('should not be called');
    },
  };

  await withServer(deps, async (base) => {
    const siteRes = await fetch(`${base}/site`);
    assert.equal(siteRes.status, 200);
    assert.deepEqual(await siteRes.json(), {
      profile: null,
      sections: [],
      theme: null,
    });
    assert.ok(siteRes.headers.get('etag'));
    assert.ok(siteRes.headers.get('cache-control')?.includes('max-age=30'));

    const doctorsRes = await fetch(`${base}/doctors`);
    assert.equal(doctorsRes.status, 200);
    assert.deepEqual(await doctorsRes.json(), { doctors: [] });

    const servicesRes = await fetch(`${base}/services`);
    assert.equal(servicesRes.status, 200);
    assert.deepEqual(await servicesRes.json(), { services: [] });
  });
});

test('public routes return 200 with empty payloads when Firestore has no published data', async () => {
  const deps: PublicDataDependencies = {
    isConfigured: () => true,
    fetchSiteRaw: async () => ({ profile: null, contentDocs: [] }),
    fetchDoctorsRaw: async () => [],
    fetchServicesRaw: async () => [],
  };

  await withServer(deps, async (base) => {
    const siteRes = await fetch(`${base}/site`);
    assert.equal(siteRes.status, 200);
    assert.deepEqual(await siteRes.json(), {
      profile: null,
      sections: [],
      theme: null,
    });

    const etag = siteRes.headers.get('etag')!;
    const notModifiedRes = await fetch(`${base}/site`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notModifiedRes.status, 304);
  });
});

test('public routes expose only public fields and gracefully handle read errors', async () => {
  const deps: PublicDataDependencies = {
    isConfigured: () => true,
    fetchSiteRaw: async () => {
      throw new Error('simulated transient read error');
    },
    fetchDoctorsRaw: async () => [
      {
        doctorId: 'doc_active',
        userUid: 'secret_uid',
        name: 'Test Physician',
        speciality: 'General Medicine',
        qualifications: 'MBBS',
        experienceYears: 8,
        active: true,
        consultationDurationMinutes: 15,
        weeklyAvailability: {
          mon: [],
          tue: [],
          wed: [],
          thu: [],
          fri: [],
          sat: [],
          sun: [],
        },
        leaveDates: ['2026-12-25'],
        displayOrder: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        doctorId: 'doc_hidden',
        name: 'Inactive Physician',
        speciality: 'Hidden',
        qualifications: 'MBBS',
        active: false,
        consultationDurationMinutes: 15,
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
        displayOrder: 2,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    fetchServicesRaw: async () => [
      {
        serviceId: 'svc_visible',
        name: 'Consultation',
        durationMinutes: 20,
        feeInr: 500,
        doctorIds: ['doc_active'],
        visible: true,
        active: true,
        displayOrder: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        serviceId: 'svc_hidden',
        name: 'Hidden Service',
        durationMinutes: 15,
        doctorIds: [],
        visible: false,
        displayOrder: 2,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
  };

  await withServer(deps, async (base) => {
    // Transient error falls back cleanly to HTTP 200 empty state (never 500)
    const siteRes = await fetch(`${base}/site`);
    assert.equal(siteRes.status, 200);
    assert.deepEqual(await siteRes.json(), {
      profile: null,
      sections: [],
      theme: null,
    });

    const doctorsRes = await fetch(`${base}/doctors`);
    assert.equal(doctorsRes.status, 200);
    const doctorsJson = (await doctorsRes.json()) as {
      doctors: Array<Record<string, unknown>>;
    };
    assert.equal(doctorsJson.doctors.length, 1);
    assert.equal(doctorsJson.doctors[0].doctorId, 'doc_active');
    assert.equal(doctorsJson.doctors[0].specialization, 'General Medicine');
    assert.equal('userUid' in doctorsJson.doctors[0], false);
    assert.equal('leaveDates' in doctorsJson.doctors[0], false);

    const servicesRes = await fetch(`${base}/services`);
    assert.equal(servicesRes.status, 200);
    const servicesJson = (await servicesRes.json()) as {
      services: Array<Record<string, unknown>>;
    };
    assert.equal(servicesJson.services.length, 1);
    assert.equal(servicesJson.services[0].feeDisplay, '₹500');
    assert.equal('doctorIds' in servicesJson.services[0], false);
  });
});

test('transient read error fallback is cached and avoids hammering Firestore', async () => {
  let siteCalls = 0;
  let currentTime = 1_000;
  const logs: Array<{ level: string; message: string }> = [];

  const deps: PublicDataDependencies = {
    isConfigured: () => true,
    now: () => currentTime,
    transientFallbackTtlMs: 5_000,
    onLog: (level, message) => logs.push({ level, message }),
    fetchSiteRaw: async () => {
      siteCalls += 1;
      throw new Error('temporary network blip');
    },
    fetchDoctorsRaw: async () => [],
    fetchServicesRaw: async () => [],
  };

  await withServer(deps, async (base) => {
    const first = await fetch(`${base}/site`);
    assert.equal(first.status, 200);
    assert.equal(siteCalls, 1);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].level, 'warn');

    // Within cooldown: cached empty fallback, no retry, no extra log
    currentTime = 4_000;
    const second = await fetch(`${base}/site`);
    assert.equal(second.status, 200);
    assert.equal(siteCalls, 1);
    assert.equal(logs.length, 1);

    // After cooldown expires: retries once
    currentTime = 6_500;
    const third = await fetch(`${base}/site`);
    assert.equal(third.status, 200);
    assert.equal(siteCalls, 2);
    assert.equal(logs.length, 2);
  });
});

test('Firestore API-disabled error shares cooldown across endpoints and deduplicates logs', async () => {
  const apiDisabledError = Object.assign(
    new Error(
      '7 PERMISSION_DENIED: Cloud Firestore API has not been used in project clinicflow-master-dev before or it is disabled.'
    ),
    { code: 7 }
  );

  assert.equal(isFirestoreUnavailableError(apiDisabledError), true);
  assert.equal(isFirestoreUnavailableError(new Error('random transient error')), false);

  let siteCalls = 0;
  let doctorsCalls = 0;
  let servicesCalls = 0;
  let currentTime = 10_000;
  const logs: Array<{ level: string; message: string; meta: Record<string, unknown> }> = [];

  const deps: PublicDataDependencies = {
    isConfigured: () => true,
    now: () => currentTime,
    unavailableCooldownMs: 60_000,
    onLog: (level, message, meta) => logs.push({ level, message, meta }),
    fetchSiteRaw: async () => {
      siteCalls += 1;
      throw apiDisabledError;
    },
    fetchDoctorsRaw: async () => {
      doctorsCalls += 1;
      throw apiDisabledError;
    },
    fetchServicesRaw: async () => {
      servicesCalls += 1;
      throw apiDisabledError;
    },
  };

  await withServer(deps, async (base) => {
    const siteRes = await fetch(`${base}/site`);
    assert.equal(siteRes.status, 200);
    assert.deepEqual(await siteRes.json(), {
      profile: null,
      sections: [],
      theme: null,
    });

    // Other endpoints short-circuit during shared cooldown without hitting Firestore
    const doctorsRes = await fetch(`${base}/doctors`);
    assert.equal(doctorsRes.status, 200);
    assert.deepEqual(await doctorsRes.json(), { doctors: [] });

    const servicesRes = await fetch(`${base}/services`);
    assert.equal(servicesRes.status, 200);
    assert.deepEqual(await servicesRes.json(), { services: [] });

    assert.equal(siteCalls, 1);
    assert.equal(doctorsCalls, 0);
    assert.equal(servicesCalls, 0);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].level, 'info');
    assert.equal(logs[0].message, 'public_firestore_unavailable');

    // Parallel requests during cooldown also stay silent and cached
    currentTime = 30_000;
    const parallelRes = await Promise.all([
      fetch(`${base}/site`),
      fetch(`${base}/doctors`),
      fetch(`${base}/services`),
    ]);
    assert.ok(parallelRes.every((r) => r.status === 200));
    assert.equal(siteCalls, 1);
    assert.equal(logs.length, 1);

    // After cooldown expires, a probe retries Firestore and logs only once even under parallel load
    currentTime = 75_000;
    const afterCooldown = await Promise.all([
      fetch(`${base}/site`),
      fetch(`${base}/doctors`),
      fetch(`${base}/services`),
    ]);
    assert.ok(afterCooldown.every((r) => r.status === 200));
    const totalCallsAfterCooldown = siteCalls + doctorsCalls + servicesCalls;
    assert.ok(totalCallsAfterCooldown >= 2 && totalCallsAfterCooldown <= 4);
    assert.equal(logs.length, 2);
  });
});

