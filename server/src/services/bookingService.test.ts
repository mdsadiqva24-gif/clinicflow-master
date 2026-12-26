import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertValidTransition,
  canTransition,
} from '../lib/appointmentState';
import { ConflictError, ForbiddenError } from '../lib/errors';
import type { AuditEventInput } from '../lib/audit';
import type {
  AppointmentDoc,
  ClinicLicenceDoc,
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  IdempotencyKeyDoc,
  ServiceDoc,
  UserDoc,
} from '../types/firestore';
import {
  createBookingService,
  SLOT_TAKEN_MESSAGE,
} from './bookingService';
import type { BookingStore, BookingTransaction } from './bookingService';

/**
 * In-memory transactional store simulating real Firestore optimistic locking:
 * - Tracks per-document commit versions
 * - Records read set versions during each transaction attempt
 * - Yields before commit so concurrent Promise.all transactions genuinely race
 * - Automatically retries conflicted transactions against fresh committed state
 */
class OptimisticMemoryBookingStore implements BookingStore {
  public licence: ClinicLicenceDoc | null = null;
  public schedule: ClinicScheduleDoc | null = null;
  public doctors = new Map<string, DoctorDoc>();
  public services = new Map<string, ServiceDoc>();
  public appointments = new Map<string, AppointmentDoc>();
  public daySchedules = new Map<string, DoctorDayScheduleDoc>();
  public idempotencyKeys = new Map<string, IdempotencyKeyDoc>();
  public auditLogs: AuditEventInput[] = [];
  public retries = 0;

  private versions = new Map<string, number>();
  private idSeq = 0;
  private currentNow = new Date('2026-12-27T04:30:00.000Z'); // 10:00 IST Sun

  private getVersion(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  private bumpVersion(key: string): void {
    this.versions.set(key, this.getVersion(key) + 1);
  }

  public setNow(date: Date): void {
    this.currentNow = date;
  }

  public now(): Date {
    return this.currentNow;
  }

  public generateId(): string {
    this.idSeq += 1;
    return `appt_${this.idSeq}`;
  }

  public async runTransaction<T>(
    fn: (tx: BookingTransaction) => Promise<T>
  ): Promise<T> {
    const maxAttempts = 8;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const readVersions = new Map<string, number>();
      const pendingDaySchedules: DoctorDayScheduleDoc[] = [];
      const pendingAppointments: AppointmentDoc[] = [];
      const pendingIdempotency: IdempotencyKeyDoc[] = [];
      const pendingAudits: AuditEventInput[] = [];

      const recordRead = (key: string) => {
        if (!readVersions.has(key)) {
          readVersions.set(key, this.getVersion(key));
        }
      };

      const clone = <V>(val: V): V =>
        val === null || val === undefined ? val : structuredClone(val);

      const self = this;
      const tx: BookingTransaction = {
        async getLicence() {
          recordRead('licence');
          return clone(self.licence);
        },
        async getIdempotencyKey(key: string) {
          recordRead(`idem:${key}`);
          return clone(self.idempotencyKeys.get(key) ?? null);
        },
        async getClinicSchedule() {
          recordRead('schedule');
          return clone(self.schedule);
        },
        async getDoctor(doctorId: string) {
          recordRead(`doctor:${doctorId}`);
          return clone(self.doctors.get(doctorId) ?? null);
        },
        async getService(serviceId: string) {
          recordRead(`service:${serviceId}`);
          return clone(self.services.get(serviceId) ?? null);
        },
        async getAppointment(apptId: string) {
          recordRead(`appt:${apptId}`);
          return clone(self.appointments.get(apptId) ?? null);
        },
        async getDoctorDaySchedule(doctorId: string, date: string) {
          const id = `${doctorId}_${date}`;
          recordRead(`day:${id}`);
          return clone(self.daySchedules.get(id) ?? null);
        },
        setDoctorDaySchedule(doc: DoctorDayScheduleDoc) {
          pendingDaySchedules.push(structuredClone(doc));
        },
        setAppointment(doc: AppointmentDoc) {
          pendingAppointments.push(structuredClone(doc));
        },
        setIdempotencyKey(doc: IdempotencyKeyDoc) {
          pendingIdempotency.push(structuredClone(doc));
        },
        addAuditLog(input: AuditEventInput) {
          pendingAudits.push(structuredClone(input));
        },
      };

      const result = await fn(tx);

      // Yield to force genuine interleaving between concurrent Promise.all transactions
      await new Promise((resolve) => setImmediate(resolve));

      let conflicted = false;
      for (const [key, versionAtRead] of readVersions.entries()) {
        if (this.getVersion(key) !== versionAtRead) {
          conflicted = true;
          break;
        }
      }

      if (conflicted) {
        this.retries += 1;
        continue;
      }

      // Atomic commit
      for (const doc of pendingDaySchedules) {
        this.daySchedules.set(doc.id, doc);
        this.bumpVersion(`day:${doc.id}`);
      }
      for (const doc of pendingAppointments) {
        this.appointments.set(doc.apptId, doc);
        this.bumpVersion(`appt:${doc.apptId}`);
      }
      for (const doc of pendingIdempotency) {
        this.idempotencyKeys.set(doc.key, doc);
        this.bumpVersion(`idem:${doc.key}`);
      }
      for (const audit of pendingAudits) {
        this.auditLogs.push(audit);
      }

      return result;
    }

    throw new Error('Transaction exceeded max optimistic retry attempts.');
  }
}

function makePatient(uid: string): UserDoc {
  return {
    uid,
    name: `Patient ${uid}`,
    phone: '9876543210',
    role: 'patient',
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeOwner(): UserDoc {
  return {
    uid: 'owner_1',
    name: 'Clinic Owner',
    role: 'owner',
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function seedStore(bookingMode: 'manual' | 'auto' = 'auto'): OptimisticMemoryBookingStore {
  const store = new OptimisticMemoryBookingStore();
  store.licence = {
    status: 'active',
    trialStartedAt: null,
    trialExpiresAt: null,
    licenceExpiresAt: '2027-12-31T00:00:00.000Z',
    planName: 'Pro',
    signature: 'sig_valid',
    revision: 1,
  };
  store.schedule = {
    timezone: 'Asia/Kolkata',
    slotDurationMinutes: 30,
    maxAdvanceBookingDays: 30,
    minNoticeMinutes: 0,
    weeklyHours: {
      mon: [],
      tue: [],
      wed: [],
      thu: [],
      fri: [],
      sat: [],
      sun: [],
    },
    closedDates: [],
    workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    openTime: '10:00',
    closeTime: '17:00',
    breaks: [{ startTime: '13:00', endTime: '14:00' }],
    holidays: [],
    defaultSlotDurationMin: 30,
    bufferMin: 0,
    maxAdvanceDays: 30,
    dailyBookingLimit: null,
    bookingMode,
    cancelGraceHours: 2,
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  store.doctors.set('doc_1', {
    doctorId: 'doc_1',
    name: 'Doctor One',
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
  });
  store.services.set('svc_30', {
    serviceId: 'svc_30',
    name: 'Standard Consult',
    durationMinutes: 30,
    doctorIds: ['doc_1'],
    visible: true,
    active: true,
    displayOrder: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  store.services.set('svc_45', {
    serviceId: 'svc_45',
    name: 'Extended Consult',
    durationMinutes: 45,
    doctorIds: ['doc_1'],
    visible: true,
    active: true,
    displayOrder: 2,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  });
  return store;
}

test('appointment state machine allows valid transitions and rejects invalid/terminal ones', () => {
  assert.equal(canTransition('pending', 'confirmed'), true);
  assert.equal(canTransition('pending', 'cancelled'), true);
  assert.equal(canTransition('pending', 'completed'), false);
  assert.equal(canTransition('confirmed', 'arrived'), true);
  assert.equal(canTransition('confirmed', 'cancelled'), true);
  assert.equal(canTransition('confirmed', 'no_show'), true);
  assert.equal(canTransition('arrived', 'completed'), true);
  assert.equal(canTransition('arrived', 'cancelled'), false);

  for (const terminal of ['completed', 'cancelled', 'no_show'] as const) {
    assert.equal(canTransition(terminal, 'confirmed'), false);
    assert.equal(canTransition(terminal, 'cancelled'), false);
    assert.throws(() => assertValidTransition(terminal, 'confirmed'), ConflictError);
  }
});

test('CONCURRENCY: two patients booking the EXACT same slot simultaneously -> 1 succeeds, 1 gets 409', async () => {
  const store = seedStore('auto');
  const service = createBookingService(store);

  const results = await Promise.allSettled([
    service.createAppointmentAtomic({
      actor: makePatient('pat_a'),
      idempotencyKey: 'idem_same_slot_a',
      doctorId: 'doc_1',
      serviceId: 'svc_30',
      date: '2026-12-28',
      startTime: '10:00',
      source: 'online',
    }),
    service.createAppointmentAtomic({
      actor: makePatient('pat_b'),
      idempotencyKey: 'idem_same_slot_b',
      doctorId: 'doc_1',
      serviceId: 'svc_30',
      date: '2026-12-28',
      startTime: '10:00',
      source: 'online',
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(store.retries >= 1, 'Expected optimistic retry under simultaneous contention');
  assert.equal(store.appointments.size, 1);
  assert.equal(store.daySchedules.get('doc_1_2026-12-28')?.reservedIntervals.length, 1);

  const err = (rejected[0] as PromiseRejectedResult).reason;
  assert.ok(err instanceof ConflictError);
  assert.equal(err.statusCode, 409);
  assert.equal(err.message, SLOT_TAKEN_MESSAGE);
});

test('CONCURRENCY: two patients booking overlapping variable-duration slots (10:00-10:45 vs 10:30-11:00) -> ONLY 1 succeeds', async () => {
  const store = seedStore('auto');
  const service = createBookingService(store);

  const results = await Promise.allSettled([
    service.createAppointmentAtomic({
      actor: makePatient('pat_a'),
      idempotencyKey: 'idem_overlap_45',
      doctorId: 'doc_1',
      serviceId: 'svc_45',
      date: '2026-12-28',
      startTime: '10:00',
      source: 'online',
    }),
    service.createAppointmentAtomic({
      actor: makePatient('pat_b'),
      idempotencyKey: 'idem_overlap_30',
      doctorId: 'doc_1',
      serviceId: 'svc_30',
      date: '2026-12-28',
      startTime: '10:30',
      source: 'online',
    }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(store.appointments.size, 1);

  const err = (rejected[0] as PromiseRejectedResult).reason;
  assert.ok(err instanceof ConflictError);
  assert.equal(err.statusCode, 409);
  assert.equal(err.message, SLOT_TAKEN_MESSAGE);
});

test('CONCURRENCY: multiple patients booking DIFFERENT slots simultaneously -> ALL succeed', async () => {
  const store = seedStore('auto');
  const service = createBookingService(store);

  const times = ['10:00', '10:30', '11:00', '11:30'];
  const results = await Promise.all(
    times.map((startTime, idx) =>
      service.createAppointmentAtomic({
        actor: makePatient(`pat_${idx}`),
        idempotencyKey: `idem_diff_${idx}`,
        doctorId: 'doc_1',
        serviceId: 'svc_30',
        date: '2026-12-28',
        startTime,
        source: 'online',
      })
    )
  );

  assert.equal(results.length, 4);
  assert.equal(store.appointments.size, 4);
  assert.equal(store.daySchedules.get('doc_1_2026-12-28')?.reservedIntervals.length, 4);
  assert.equal(store.daySchedules.get('doc_1_2026-12-28')?.version, 4);
});

test('idempotencyKey returns original appointment with zero duplicate records', async () => {
  const store = seedStore('auto');
  const service = createBookingService(store);
  const patient = makePatient('pat_idem');

  const first = await service.createAppointmentAtomic({
    actor: patient,
    idempotencyKey: 'idem_repeat_key_1',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'online',
  });
  assert.equal(first.replayed, false);

  const replay = await service.createAppointmentAtomic({
    actor: patient,
    idempotencyKey: 'idem_repeat_key_1',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'online',
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.appointment.apptId, first.appointment.apptId);
  assert.equal(store.appointments.size, 1);

  // Reusing same key for a different slot fails with 409
  await assert.rejects(
    () =>
      service.createAppointmentAtomic({
        actor: patient,
        idempotencyKey: 'idem_repeat_key_1',
        doctorId: 'doc_1',
        serviceId: 'svc_30',
        date: '2026-12-28',
        startTime: '10:30',
        source: 'online',
      }),
    ConflictError
  );
});

test('pending (manual approval) appointment reserves slot and blocks second booking', async () => {
  const store = seedStore('manual');
  const service = createBookingService(store);

  const created = await service.createAppointmentAtomic({
    actor: makePatient('pat_1'),
    idempotencyKey: 'idem_manual_1',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'online',
  });
  assert.equal(created.appointment.status, 'pending');

  await assert.rejects(
    () =>
      service.createAppointmentAtomic({
        actor: makePatient('pat_2'),
        idempotencyKey: 'idem_manual_2',
        doctorId: 'doc_1',
        serviceId: 'svc_30',
        date: '2026-12-28',
        startTime: '10:00',
        source: 'online',
      }),
    (err: unknown) => {
      assert.ok(err instanceof ConflictError);
      assert.equal(err.message, SLOT_TAKEN_MESSAGE);
      return true;
    }
  );
});

test('cancelling a future appointment releases the slot so another patient can immediately book it', async () => {
  const store = seedStore('auto');
  const service = createBookingService(store);
  const patA = makePatient('pat_a');
  const patB = makePatient('pat_b');

  const booked = await service.createAppointmentAtomic({
    actor: patA,
    idempotencyKey: 'idem_cancel_1',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'online',
  });

  // Another patient cannot cancel Pat A's appointment
  await assert.rejects(
    () =>
      service.cancelAppointmentAtomic({
        actor: patB,
        appointmentId: booked.appointment.apptId,
      }),
    ForbiddenError
  );

  const cancelled = await service.cancelAppointmentAtomic({
    actor: patA,
    appointmentId: booked.appointment.apptId,
    reason: 'Schedule changed',
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(store.daySchedules.get('doc_1_2026-12-28')?.reservedIntervals.length, 0);

  // Immediately rebookable by Pat B
  const rebooked = await service.createAppointmentAtomic({
    actor: patB,
    idempotencyKey: 'idem_cancel_rebook',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'online',
  });
  assert.equal(rebooked.appointment.patientId, 'pat_b');
});

test('rescheduling to an unavailable slot returns 409 and leaves original appointment completely untouched', async () => {
  const store = seedStore('auto');
  const service = createBookingService(store);
  const patA = makePatient('pat_a');
  const patB = makePatient('pat_b');

  const apptA = await service.createAppointmentAtomic({
    actor: patA,
    idempotencyKey: 'idem_resched_a',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'online',
  });
  await service.createAppointmentAtomic({
    actor: patB,
    idempotencyKey: 'idem_resched_b',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '11:00',
    source: 'online',
  });

  // Fail moving A onto B's occupied 11:00 slot
  await assert.rejects(
    () =>
      service.rescheduleAppointmentAtomic({
        actor: patA,
        appointmentId: apptA.appointment.apptId,
        newDate: '2026-12-28',
        newStartTime: '11:00',
      }),
    (err: unknown) => {
      assert.ok(err instanceof ConflictError);
      assert.equal(err.message, SLOT_TAKEN_MESSAGE);
      return true;
    }
  );

  // Original appointment A at 10:00 is completely untouched
  const stillA = store.appointments.get(apptA.appointment.apptId)!;
  assert.equal(stillA.startTime, '10:00');
  assert.equal(stillA.date, '2026-12-28');
  assert.equal(store.daySchedules.get('doc_1_2026-12-28')?.reservedIntervals.length, 2);

  // Valid reschedule onto free 14:00 slot succeeds and frees 10:00
  const moved = await service.rescheduleAppointmentAtomic({
    actor: patA,
    appointmentId: apptA.appointment.apptId,
    newDate: '2026-12-28',
    newStartTime: '14:00',
  });
  assert.equal(moved.startTime, '14:00');
  const intervals = store.daySchedules.get('doc_1_2026-12-28')!.reservedIntervals;
  assert.equal(intervals.some((i) => i.startMinute === 600), false);
  assert.equal(intervals.some((i) => i.startMinute === 840 && i.apptId === apptA.appointment.apptId), true);

  // Owner can create walk-in on the freed 10:00 slot
  const walkIn = await service.createAppointmentAtomic({
    actor: makeOwner(),
    idempotencyKey: 'idem_walkin_freed',
    doctorId: 'doc_1',
    serviceId: 'svc_30',
    date: '2026-12-28',
    startTime: '10:00',
    source: 'walk_in',
    patientName: 'Walk-in Guest',
  });
  assert.equal(walkIn.appointment.source, 'walk_in');
});
