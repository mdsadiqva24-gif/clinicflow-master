import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import type { RequestHandler } from 'express';
import type { AuditEventInput } from '../lib/audit';
import { ConflictError, NotFoundError, UnauthorizedError } from '../lib/errors';
import {
  generateLicenceKeyPair,
  signLicencePayload,
} from '../lib/licenceCrypto';
import { createRequireActiveLicence } from '../middleware/licenceGuard';
import { errorHandler } from '../middleware/errorHandler';
import { createSecurityHeadersMiddleware } from '../middleware/securityHeaders';
import { createAdminRouter } from '../routes/admin';
import type { AdminStore } from '../routes/admin';
import { createAppointmentsRouter } from '../routes/appointments';
import { createAuthRouter } from '../routes/auth';
import { createLicenceRouter } from '../routes/licence';
import type { LicenceStore } from '../routes/licence';
import { createPatientRouter } from '../routes/patient';
import { createPublicRouter } from '../routes/public';
import {
  createAdminScheduleRouter,
  createPublicAvailabilityRouter,
} from '../routes/schedule';
import { createStaffRouter } from '../routes/staff';
import type { StaffStore } from '../routes/staff';
import { createBookingService } from '../services/bookingService';
import type { BookingStore, BookingTransaction } from '../services/bookingService';
import {
  createInMemoryNotificationStore,
  createNotificationService,
} from '../services/notifications';
import type {
  AppointmentDoc,
  AppointmentStatus,
  ClinicLicenceDoc,
  ClinicProfileDoc,
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  IdempotencyKeyDoc,
  ServiceDoc,
  UserDoc,
  WebsiteContentDoc,
} from '../types/firestore';

/**
 * Isolated in-memory transactional clinic database shared across all Express
 * routers (auth, public, availability, appointments, patient, staff, admin,
 * licence). Never touches live Firestore or seeds demo data into the app.
 */
class E2EMemoryClinicDB implements BookingStore, AdminStore, StaffStore, LicenceStore {
  public profile: ClinicProfileDoc | null = null;
  public schedule: ClinicScheduleDoc | null = null;
  public licence: ClinicLicenceDoc | null = null;
  public users = new Map<string, UserDoc>();
  public doctors = new Map<string, DoctorDoc>();
  public services = new Map<string, ServiceDoc>();
  public appointments = new Map<string, AppointmentDoc>();
  public daySchedules = new Map<string, DoctorDayScheduleDoc>();
  public idempotencyKeys = new Map<string, IdempotencyKeyDoc>();
  public websiteContent: WebsiteContentDoc[] = [];
  public auditLogs: AuditEventInput[] = [];

  private versions = new Map<string, number>();
  private idSeq = 0;
  private currentNow = new Date('2026-07-01T03:30:00.000Z'); // 2026-07-01 09:00 IST (Wednesday)

  public now = (): Date => this.currentNow;

  public generateId = (prefix = 'appt'): string => {
    this.idSeq += 1;
    return `${prefix}_${this.idSeq}`;
  };

  private getVersion(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  private bumpVersion(key: string): void {
    this.versions.set(key, this.getVersion(key) + 1);
  }

  // --- BookingStore (Optimistic Concurrency Transaction Engine) ---
  public async runTransaction<T>(
    fn: (tx: BookingTransaction) => Promise<T>
  ): Promise<T> {
    const maxAttempts = 10;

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

      // Force async interleaving so concurrent Promise.all requests genuinely race
      await new Promise((resolve) => setImmediate(resolve));

      let conflicted = false;
      for (const [key, versionAtRead] of readVersions.entries()) {
        if (this.getVersion(key) !== versionAtRead) {
          conflicted = true;
          break;
        }
      }
      if (conflicted) {
        continue;
      }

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

    throw new Error('Transaction contention exceeded max retries');
  }

  // --- Shared AdminStore & StaffStore ---
  public async listAppointments(): Promise<AppointmentDoc[]> {
    return Array.from(this.appointments.values()).map((a) => structuredClone(a));
  }

  public async getAppointment(apptId: string): Promise<AppointmentDoc | null> {
    const found = this.appointments.get(apptId);
    return found ? structuredClone(found) : null;
  }

  public async updateAppointmentStatus(
    apptId: string,
    nextStatus: AppointmentStatus
  ): Promise<AppointmentDoc> {
    const existing = this.appointments.get(apptId);
    if (!existing) {
      throw new NotFoundError('APPOINTMENT_NOT_FOUND', 'Appointment not found.');
    }
    const updated: AppointmentDoc = {
      ...existing,
      status: nextStatus,
      updatedAt: this.currentNow.toISOString(),
    };
    this.appointments.set(apptId, updated);
    this.bumpVersion(`appt:${apptId}`);

    const dayId = `${existing.doctorId}_${existing.date}`;
    const day = this.daySchedules.get(dayId);
    if (day) {
      day.reservedIntervals = day.reservedIntervals.map((interval) =>
        interval.apptId === apptId ? { ...interval, status: nextStatus } : interval
      );
      day.version = (day.version ?? 0) + 1;
      this.daySchedules.set(dayId, day);
      this.bumpVersion(`day:${dayId}`);
    }

    return structuredClone(updated);
  }

  public async listDoctors(): Promise<DoctorDoc[]> {
    return Array.from(this.doctors.values()).map((d) => structuredClone(d));
  }

  public async getDoctor(doctorId: string): Promise<DoctorDoc | null> {
    const found = this.doctors.get(doctorId);
    return found ? structuredClone(found) : null;
  }

  public async saveDoctor(doc: DoctorDoc): Promise<DoctorDoc> {
    const copy = structuredClone(doc);
    this.doctors.set(copy.doctorId, copy);
    this.bumpVersion(`doctor:${copy.doctorId}`);
    return structuredClone(copy);
  }

  public async deleteDoctor(doctorId: string): Promise<void> {
    this.doctors.delete(doctorId);
    this.bumpVersion(`doctor:${doctorId}`);
  }

  public async listServices(): Promise<ServiceDoc[]> {
    return Array.from(this.services.values()).map((s) => structuredClone(s));
  }

  public async getService(serviceId: string): Promise<ServiceDoc | null> {
    const found = this.services.get(serviceId);
    return found ? structuredClone(found) : null;
  }

  public async saveService(doc: ServiceDoc): Promise<ServiceDoc> {
    const copy = structuredClone(doc);
    this.services.set(copy.serviceId, copy);
    this.bumpVersion(`service:${copy.serviceId}`);
    return structuredClone(copy);
  }

  public async deleteService(serviceId: string): Promise<void> {
    this.services.delete(serviceId);
    this.bumpVersion(`service:${serviceId}`);
  }

  public async listUsers(): Promise<UserDoc[]> {
    return Array.from(this.users.values()).map((u) => structuredClone(u));
  }

  public async getUser(uid: string): Promise<UserDoc | null> {
    const found = this.users.get(uid);
    return found ? structuredClone(found) : null;
  }

  public async saveUser(doc: UserDoc): Promise<UserDoc> {
    const copy = structuredClone(doc);
    this.users.set(copy.uid, copy);
    return structuredClone(copy);
  }

  public async getProfile(): Promise<ClinicProfileDoc | null> {
    return this.profile ? structuredClone(this.profile) : null;
  }

  public async saveProfile(doc: ClinicProfileDoc): Promise<ClinicProfileDoc> {
    this.profile = structuredClone(doc);
    return structuredClone(this.profile);
  }

  public async syncScheduleBookingSettings(patch: {
    bookingMode?: 'manual' | 'auto';
    cancelGraceHours?: number;
  }): Promise<void> {
    if (!this.schedule) return;
    if (patch.bookingMode !== undefined) {
      this.schedule.bookingMode = patch.bookingMode;
    }
    if (patch.cancelGraceHours !== undefined) {
      this.schedule.cancelGraceHours = patch.cancelGraceHours;
    }
    this.bumpVersion('schedule');
  }

  public async listWebsiteContent(): Promise<WebsiteContentDoc[]> {
    return this.websiteContent.map((w) => structuredClone(w));
  }

  public async replaceWebsiteContent(docs: WebsiteContentDoc[]): Promise<void> {
    this.websiteContent = docs.map((d) => structuredClone(d));
  }

  public async getTimezone(): Promise<string> {
    return this.schedule?.timezone ?? this.profile?.timezone ?? 'Asia/Kolkata';
  }

  public async getDoctorsMap(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const d of this.doctors.values()) {
      map.set(d.doctorId, d.name);
    }
    return map;
  }

  public async getServicesMap(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (const s of this.services.values()) {
      map.set(s.serviceId, s.name);
    }
    return map;
  }

  // --- LicenceStore ---
  public async getLicence(): Promise<ClinicLicenceDoc | null> {
    return this.licence ? structuredClone(this.licence) : null;
  }

  public async applyVerifiedLicence({
    verifyAndBuild,
  }: Parameters<LicenceStore['applyVerifiedLicence']>[0]) {
    const result = verifyAndBuild(this.licence ? structuredClone(this.licence) : null);
    this.licence = structuredClone(result.doc);
    this.bumpVersion('licence');
    return result;
  }
}

interface E2EHarness {
  db: E2EMemoryClinicDB;
  baseUrl: string;
  vendorApiKey: string;
  clinicId: string;
  privateKeyPem: string;
  close: () => Promise<void>;
}

async function createE2EHarness(): Promise<E2EHarness> {
  const db = new E2EMemoryClinicDB();
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();
  const vendorApiKey = 'e2e-vendor-secret-key-2026';
  const clinicId = 'clinic-e2e-test-01';

  // Start with an active vendor-signed licence (revision 1)
  const initialPayload = {
    clinicId,
    status: 'active' as const,
    issuedAt: '2026-06-01T00:00:00.000Z',
    licenceExpiresAt: '2027-06-01T00:00:00.000Z',
    planName: 'ClinicFlow Standard',
    revision: 1,
  };
  const initialSigned = signLicencePayload(initialPayload, privateKeyPem);
  db.licence = {
    ...initialPayload,
    trialStartedAt: null,
    trialExpiresAt: null,
    signature: initialSigned.signature,
    updatedAt: '2026-06-01T00:00:00.000Z',
  };

  // Seed clinic accounts strictly inside this isolated test harness
  db.users.set('owner-1', {
    uid: 'owner-1',
    role: 'owner',
    name: 'Dr. Kavita Rao',
    email: 'owner@clinic-e2e.test',
    phone: '+919820000001',
    active: true,
    permissions: [],
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  });
  db.users.set('nurse-1', {
    uid: 'nurse-1',
    role: 'nurse',
    name: 'Sunita Patil',
    email: 'nurse@clinic-e2e.test',
    phone: '+919820000002',
    active: true,
    permissions: ['mark_arrived'],
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  });
  db.users.set('helper-1', {
    uid: 'helper-1',
    role: 'helper',
    name: 'Ramesh Verma',
    email: 'helper@clinic-e2e.test',
    phone: '+919820000003',
    active: true,
    permissions: ['mark_arrived'],
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  });

  // Token-based test auth middleware reading `Authorization: Bearer <uid>`
  const tokenOnlyMiddleware: RequestHandler = (req, _res, next) => {
    const authHeader = req.header('authorization') ?? '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Bearer token required.'));
      return;
    }
    const uid = match[1].trim();
    req.firebaseIdentity = {
      uid,
      email: `${uid}@patients.test`,
    };
    next();
  };

  const authMiddleware: RequestHandler = (req, _res, next) => {
    const authHeader = req.header('authorization') ?? '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      next(new UnauthorizedError('MISSING_BEARER_TOKEN', 'Bearer token required.'));
      return;
    }
    const uid = match[1].trim();
    const user = db.users.get(uid);
    if (!user || !user.active) {
      next(new UnauthorizedError('USER_NOT_FOUND', 'Account not found or inactive.'));
      return;
    }
    req.authUser = structuredClone(user);
    next();
  };

  const auditLog = async (input: AuditEventInput): Promise<string> => {
    db.auditLogs.push(structuredClone(input));
    return `audit_${db.auditLogs.length}`;
  };

  const notifications = createNotificationService({
    store: createInMemoryNotificationStore(),
    now: db.now,
  });

  const bookingService = createBookingService(db, {
    notifications,
  });

  const licenceMiddleware = createRequireActiveLicence({
    fetchLicence: () => db.getLicence(),
    now: () => db.now().getTime(),
  });

  const publicRouter = createPublicRouter({
    isConfigured: () => true,
    fetchSiteRaw: async () => ({
      profile: await db.getProfile(),
      contentDocs: await db.listWebsiteContent(),
    }),
    fetchDoctorsRaw: () => db.listDoctors(),
    fetchServicesRaw: () => db.listServices(),
    cacheTtlMs: 0,
  });

  const app = express();
  app.use(createSecurityHeadersMiddleware({ isProduction: false }));
  app.use(express.json({ limit: '1mb' }));

  app.use(
    '/api/v1/auth',
    createAuthRouter({
      authMiddleware,
      firebaseTokenMiddleware: tokenOnlyMiddleware,
      createPatientUser: async (input) => {
        if (db.users.has(input.uid)) {
          throw new ConflictError(
            'USER_ALREADY_REGISTERED',
            'A clinic profile already exists for this account.'
          );
        }
        const nowIso = db.now().toISOString();
        const userDoc: UserDoc = {
          uid: input.uid,
          name: input.name,
          phone: input.phone,
          ...(input.email ? { email: input.email } : {}),
          role: 'patient',
          active: true,
          permissions: [],
          consentAccepted: true,
          consentAcceptedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        db.users.set(input.uid, userDoc);
        return structuredClone(userDoc);
      },
      auditLog,
    })
  );

  app.use('/api/v1/public', publicRouter);

  app.use(
    '/api/v1/public',
    createPublicAvailabilityRouter({
      isConfigured: () => true,
      fetchClinicSchedule: async () =>
        db.schedule ? structuredClone(db.schedule) : null,
      fetchDoctor: (id) => db.getDoctor(id),
      fetchService: (id) => db.getService(id),
      fetchDoctorDaySchedule: async (doctorId, date) =>
        structuredClone(db.daySchedules.get(`${doctorId}_${date}`) ?? null),
      now: db.now,
    })
  );

  app.use(
    '/api/v1/admin',
    createAdminScheduleRouter({
      authMiddleware,
      fetchClinicSchedule: async () =>
        db.schedule ? structuredClone(db.schedule) : null,
      saveClinicSchedule: async (doc) => {
        db.schedule = structuredClone(doc);
        return structuredClone(doc);
      },
      auditLog,
      now: db.now,
    })
  );

  app.use(
    '/api/v1/admin',
    createAdminRouter({
      authMiddleware,
      store: db,
      bookingService,
      notifications,
      auditLog,
      invalidatePublicCache: () => publicRouter.clearCache(),
      now: db.now,
      generateId: db.generateId,
    })
  );

  app.use(
    '/api/v1/staff',
    createStaffRouter({
      authMiddleware,
      store: db,
      bookingService,
      auditLog,
      notifications,
      now: db.now,
    })
  );

  app.use(
    '/api/v1/appointments',
    createAppointmentsRouter({
      authMiddleware,
      licenceMiddleware,
      bookingService,
    })
  );

  app.use(
    '/api/v1/patient',
    createPatientRouter({
      authMiddleware,
      fetchUserDoc: (uid) => db.getUser(uid),
      fetchAppointmentsByPatient: async (uid) =>
        Array.from(db.appointments.values())
          .filter((a) => a.patientId === uid)
          .map((a) => structuredClone(a)),
      fetchDoctorsMap: async (ids) => {
        const res: Record<string, Pick<DoctorDoc, 'doctorId' | 'name'>> = {};
        for (const id of ids) {
          const d = db.doctors.get(id);
          if (d) res[id] = { doctorId: d.doctorId, name: d.name };
        }
        return res;
      },
      fetchServicesMap: async (ids) => {
        const res: Record<string, Pick<ServiceDoc, 'serviceId' | 'name'>> = {};
        for (const id of ids) {
          const s = db.services.get(id);
          if (s) res[id] = { serviceId: s.serviceId, name: s.name };
        }
        return res;
      },
      fetchTimezone: () => db.getTimezone(),
      deleteAndAnonymizeAccount: async (uid) => {
        const hashed = crypto
          .createHash('sha256')
          .update(uid)
          .digest('hex')
          .slice(0, 24);
        const anonId = `anonymized_${hashed}`;
        let anonymizedAppointments = 0;
        for (const [apptId, appt] of db.appointments.entries()) {
          if (appt.patientId === uid) {
            const copy = structuredClone(appt);
            copy.patientId = anonId;
            copy.patientName = 'Deleted Patient';
            delete copy.patientPhone;
            delete copy.notes;
            copy.updatedAt = db.now().toISOString();
            db.appointments.set(apptId, copy);
            anonymizedAppointments += 1;
          }
        }
        const profileDeleted = db.users.delete(uid);
        return { anonymizedAppointments, profileDeleted };
      },
      auditLog,
      now: () => db.now().getTime(),
    })
  );

  app.use(
    '/api/v1/licence',
    createLicenceRouter({
      authMiddleware,
      store: db,
      logAudit: auditLog,
      getVendorKey: () => vendorApiKey,
      getPublicKeyPem: () => publicKeyPem,
      getExpectedClinicId: () => clinicId,
      now: () => db.now().getTime(),
    })
  );

  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;

  return {
    db,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    vendorApiKey,
    clinicId,
    privateKeyPem,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function apiJson<T = Record<string, unknown>>(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {}
): Promise<{ status: number; data: T; raw: string }> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const raw = await res.text();
  let data = {} as T;
  try {
    data = JSON.parse(raw) as T;
  } catch {
    // Non-JSON response (e.g., CSV)
  }
  return { status: res.status, data, raw };
}

test('E2E Full Cross-Role ClinicFlow Workflow: Owner -> Patient -> Staff -> Licence -> Privacy', async () => {
  const h = await createE2EHarness();

  try {
    // =========================================================================
    // 1. OWNER JOURNEY: Profile -> Doctor -> Service -> Schedule -> Website -> Public Read
    // =========================================================================
    const profileRes = await apiJson(h.baseUrl, '/api/v1/admin/profile', {
      method: 'PUT',
      token: 'owner-1',
      body: {
        name: 'Arogya Care Clinic',
        tagline: 'Compassionate Family Healthcare',
        phone: '+919820001111',
        city: 'Pune',
        state: 'Maharashtra',
        pincode: '411004',
        timezone: 'Asia/Kolkata',
        bookingMode: 'auto',
        cancelGraceHours: 2,
      },
    });
    assert.equal(profileRes.status, 200, `Profile save failed: ${profileRes.raw}`);

    const doctorRes = await apiJson<{ doctor: DoctorDoc }>(
      h.baseUrl,
      '/api/v1/admin/doctors',
      {
        method: 'POST',
        token: 'owner-1',
        body: {
          name: 'Dr. Kavita Rao',
          qualifications: 'MBBS, MD (General Medicine)',
          specialization: 'General Physician',
          experienceYears: 12,
          bio: 'Focused on preventive family care.',
          active: true,
        },
      }
    );
    assert.equal(doctorRes.status, 201, `Doctor create failed: ${doctorRes.raw}`);
    const doctorId = doctorRes.data.doctor.doctorId;
    assert.ok(doctorId);

    const serviceRes = await apiJson<{ service: ServiceDoc }>(
      h.baseUrl,
      '/api/v1/admin/services',
      {
        method: 'POST',
        token: 'owner-1',
        body: {
          name: 'General Consultation',
          description: 'Comprehensive in-clinic physician checkup.',
          durationMinutes: 30,
          feeDisplay: '₹500',
          doctorIds: [doctorId],
          visible: true,
          active: true,
        },
      }
    );
    assert.equal(serviceRes.status, 201, `Service create failed: ${serviceRes.raw}`);
    const serviceId = serviceRes.data.service.serviceId;
    assert.ok(serviceId);

    const scheduleRes = await apiJson(h.baseUrl, '/api/v1/admin/schedule', {
      method: 'PUT',
      token: 'owner-1',
      body: {
        timezone: 'Asia/Kolkata',
        workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
        openTime: '09:00',
        closeTime: '17:00',
        breaks: [{ startTime: '13:00', endTime: '14:00', label: 'Lunch' }],
        holidays: [],
        defaultSlotDurationMin: 30,
        bufferMin: 0,
        maxAdvanceDays: 30,
        minNoticeMinutes: 30,
      },
    });
    assert.equal(scheduleRes.status, 200, `Schedule save failed: ${scheduleRes.raw}`);

    // Sync auto-confirm booking mode & cancel grace hours into clinic schedule
    const bookingPrefsRes = await apiJson(h.baseUrl, '/api/v1/admin/profile', {
      method: 'PUT',
      token: 'owner-1',
      body: {
        bookingMode: 'auto',
        cancelGraceHours: 2,
      },
    });
    assert.equal(bookingPrefsRes.status, 200);

    const websiteRes = await apiJson(h.baseUrl, '/api/v1/admin/website', {
      method: 'PUT',
      token: 'owner-1',
      body: {
        publish: true,
        theme: {
          primaryColor: '#0F766E',
          primaryHoverColor: '#115E59',
          fontFamily: 'Inter',
        },
        sections: [
          {
            id: 'hero',
            type: 'hero',
            title: 'Trusted Family Medicine in Pune',
            subtitle: 'Book verified consultation slots online in under 2 minutes.',
            ctaLabel: 'Book Appointment',
            ctaHref: '/book',
            order: 0,
            published: true,
          },
        ],
      },
    });
    assert.equal(websiteRes.status, 200, `Website publish failed: ${websiteRes.raw}`);

    // Verify public site reflects live data cleanly
    const publicSite = await apiJson<{
      profile: { name: string; city?: string } | null;
      sections: Array<{ id: string; title: string }>;
      theme: { primaryColor?: string } | null;
    }>(h.baseUrl, '/api/v1/public/site');
    assert.equal(publicSite.status, 200);
    assert.equal(publicSite.data.profile?.name, 'Arogya Care Clinic');
    assert.equal(publicSite.data.profile?.city, 'Pune');
    assert.equal(publicSite.data.sections[0]?.title, 'Trusted Family Medicine in Pune');
    assert.equal(publicSite.data.theme?.primaryColor, '#0F766E');

    const publicDoctors = await apiJson<{ doctors: Array<{ doctorId: string; name: string }> }>(
      h.baseUrl,
      '/api/v1/public/doctors'
    );
    assert.equal(publicDoctors.status, 200);
    assert.equal(publicDoctors.data.doctors.length, 1);
    assert.equal(publicDoctors.data.doctors[0].doctorId, doctorId);

    const publicServices = await apiJson<{ services: Array<{ serviceId: string; name: string }> }>(
      h.baseUrl,
      '/api/v1/public/services'
    );
    assert.equal(publicServices.status, 200);
    assert.equal(publicServices.data.services.length, 1);
    assert.equal(publicServices.data.services[0].serviceId, serviceId);

    // =========================================================================
    // 2. PATIENT JOURNEY: DPDP Registration -> Availability -> Atomic Booking ->
    //    Idempotency Replay -> Competing Concurrency (409) -> Upcoming ->
    //    Reschedule -> Cancel (Slot Released)
    // =========================================================================
    const bookingDate = '2026-07-02'; // Thursday (working day, tomorrow)

    // Consent is strictly mandatory
    const noConsentRes = await apiJson(h.baseUrl, '/api/v1/auth/register-patient', {
      method: 'POST',
      token: 'patient-1',
      body: {
        name: 'Rohan Kulkarni',
        phone: '9822112233',
        email: 'rohan@patients.test',
        consentAccepted: false,
      },
    });
    assert.equal(noConsentRes.status, 400);

    // Register Patient 1 & Patient 2 with explicit DPDP consent
    const regP1 = await apiJson(h.baseUrl, '/api/v1/auth/register-patient', {
      method: 'POST',
      token: 'patient-1',
      body: {
        name: 'Rohan Kulkarni',
        phone: '9822112233',
        email: 'rohan@patients.test',
        consentAccepted: true,
      },
    });
    assert.equal(regP1.status, 201);
    assert.ok(h.db.users.get('patient-1')?.consentAcceptedAt);

    const regP2 = await apiJson(h.baseUrl, '/api/v1/auth/register-patient', {
      method: 'POST',
      token: 'patient-2',
      body: {
        name: 'Ananya Deshmukh',
        phone: '9822445566',
        email: 'ananya@patients.test',
        consentAccepted: true,
      },
    });
    assert.equal(regP2.status, 201);

    // Check live availability
    const availBefore = await apiJson<{
      configured: boolean;
      slots: Array<{ startTime: string; available: boolean }>;
    }>(
      h.baseUrl,
      `/api/v1/public/availability?doctorId=${doctorId}&serviceId=${serviceId}&date=${bookingDate}`
    );
    assert.equal(availBefore.status, 200);
    assert.equal(availBefore.data.configured, true);
    assert.ok(
      availBefore.data.slots.some((s) => s.startTime === '10:00' && s.available)
    );

    // Book 10:00 slot atomically
    const bookRes = await apiJson<{
      appointment: AppointmentDoc;
      replayed: boolean;
    }>(h.baseUrl, '/api/v1/appointments', {
      method: 'POST',
      token: 'patient-1',
      body: {
        doctorId,
        serviceId,
        date: bookingDate,
        startTime: '10:00',
        idempotencyKey: 'e2e_booking_p1_1000',
        notes: 'Routine blood pressure check',
      },
    });
    assert.equal(bookRes.status, 201, `Booking failed: ${bookRes.raw}`);
    assert.equal(bookRes.data.replayed, false);
    const p1ApptId = bookRes.data.appointment.apptId;
    assert.equal(bookRes.data.appointment.status, 'confirmed');

    // Duplicate booking with identical idempotencyKey returns cached original without duplicate
    const replayRes = await apiJson<{
      appointment: AppointmentDoc;
      replayed: boolean;
    }>(h.baseUrl, '/api/v1/appointments', {
      method: 'POST',
      token: 'patient-1',
      body: {
        doctorId,
        serviceId,
        date: bookingDate,
        startTime: '10:00',
        idempotencyKey: 'e2e_booking_p1_1000',
        notes: 'Routine blood pressure check',
      },
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.data.replayed, true);
    assert.equal(replayRes.data.appointment.apptId, p1ApptId);
    assert.equal(h.db.appointments.size, 1);

    // Concurrent competing bookings for 11:00 -> strictly 1 succeeds (201) & 1 gets 409
    const [raceA, raceB] = await Promise.all([
      apiJson<{ appointment?: AppointmentDoc; error?: { code: string } }>(
        h.baseUrl,
        '/api/v1/appointments',
        {
          method: 'POST',
          token: 'patient-1',
          body: {
            doctorId,
            serviceId,
            date: bookingDate,
            startTime: '11:00',
            idempotencyKey: 'e2e_race_p1_1100',
          },
        }
      ),
      apiJson<{ appointment?: AppointmentDoc; error?: { code: string } }>(
        h.baseUrl,
        '/api/v1/appointments',
        {
          method: 'POST',
          token: 'patient-2',
          body: {
            doctorId,
            serviceId,
            date: bookingDate,
            startTime: '11:00',
            idempotencyKey: 'e2e_race_p2_1100',
          },
        }
      ),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [201, 409]);

    // Patient 1 views upcoming appointments (strictly only their own)
    const p1List = await apiJson<{
      upcoming: Array<{ apptId: string; startTime: string }>;
      history: Array<{ apptId: string }>;
    }>(h.baseUrl, '/api/v1/patient/appointments', { token: 'patient-1' });
    assert.equal(p1List.status, 200);
    assert.ok(p1List.data.upcoming.some((a) => a.apptId === p1ApptId));

    // Patient 1 reschedules p1ApptId from 10:00 -> 14:30 atomically
    const reschedRes = await apiJson<{ appointment: AppointmentDoc }>(
      h.baseUrl,
      `/api/v1/appointments/${p1ApptId}/reschedule`,
      {
        method: 'POST',
        token: 'patient-1',
        body: {
          date: bookingDate,
          startTime: '14:30',
        },
      }
    );
    assert.equal(reschedRes.status, 200, `Reschedule failed: ${reschedRes.raw}`);
    assert.equal(reschedRes.data.appointment.startTime, '14:30');

    // Old 10:00 slot is released and new 14:30 slot is reserved
    const availAfterResched = await apiJson<{
      slots: Array<{ startTime: string; available: boolean }>;
    }>(
      h.baseUrl,
      `/api/v1/public/availability?doctorId=${doctorId}&serviceId=${serviceId}&date=${bookingDate}`
    );
    assert.equal(
      availAfterResched.data.slots.find((s) => s.startTime === '10:00')?.available,
      true
    );
    assert.equal(
      availAfterResched.data.slots.find((s) => s.startTime === '14:30')?.available,
      false
    );

    // Patient 1 cancels p1ApptId -> 14:30 slot is released immediately
    const cancelRes = await apiJson<{ appointment: AppointmentDoc }>(
      h.baseUrl,
      `/api/v1/appointments/${p1ApptId}/cancel`,
      {
        method: 'POST',
        token: 'patient-1',
        body: { reason: 'Schedule changed' },
      }
    );
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.appointment.status, 'cancelled');

    const availAfterCancel = await apiJson<{
      slots: Array<{ startTime: string; available: boolean }>;
    }>(
      h.baseUrl,
      `/api/v1/public/availability?doctorId=${doctorId}&serviceId=${serviceId}&date=${bookingDate}`
    );
    assert.equal(
      availAfterCancel.data.slots.find((s) => s.startTime === '14:30')?.available,
      true
    );

    // =========================================================================
    // 3. STAFF JOURNEY: Nurse marks arrived, Helper blocked on completed,
    //    both blocked 403 from /admin/* and blocked from /licence/vendor/apply
    // =========================================================================
    // Ensure a confirmed appointment for Patient 2 at 15:00 exists for staff workflow
    const p2Book = await apiJson<{ appointment: AppointmentDoc }>(
      h.baseUrl,
      '/api/v1/appointments',
      {
        method: 'POST',
        token: 'patient-2',
        body: {
          doctorId,
          serviceId,
          date: bookingDate,
          startTime: '15:00',
          idempotencyKey: 'e2e_p2_1500_staff',
          notes: 'Follow-up visit',
        },
      }
    );
    assert.equal(p2Book.status, 201);
    const p2ApptId = p2Book.data.appointment.apptId;

    // Nurse views upcoming queue — verify minimal fields only (no email/notes)
    const staffQueue = await apiJson<{
      appointments: Array<Record<string, unknown>>;
    }>(h.baseUrl, '/api/v1/staff/appointments?scope=upcoming', {
      token: 'nurse-1',
    });
    assert.equal(staffQueue.status, 200);
    const queuedItem = staffQueue.data.appointments.find((a) => a.id === p2ApptId);
    assert.ok(queuedItem);
    assert.equal('email' in queuedItem, false);
    assert.equal('notes' in queuedItem, false);

    // Nurse with mark_arrived transitions confirmed -> arrived
    const nurseArrived = await apiJson<{ appointment: { status: string } }>(
      h.baseUrl,
      `/api/v1/staff/appointments/${p2ApptId}/status`,
      {
        method: 'PATCH',
        token: 'nurse-1',
        body: { status: 'arrived' },
      }
    );
    assert.equal(nurseArrived.status, 200);
    assert.equal(nurseArrived.data.appointment.status, 'arrived');

    // Helper without mark_completed gets 403 attempting arrived -> completed
    const helperCompleted = await apiJson(
      h.baseUrl,
      `/api/v1/staff/appointments/${p2ApptId}/status`,
      {
        method: 'PATCH',
        token: 'helper-1',
        body: { status: 'completed' },
      }
    );
    assert.equal(helperCompleted.status, 403);

    // Both Nurse and Helper are strictly blocked from admin & vendor endpoints
    for (const staffUid of ['nurse-1', 'helper-1']) {
      const adminOverview = await apiJson(h.baseUrl, '/api/v1/admin/overview', {
        token: staffUid,
      });
      assert.equal(adminOverview.status, 403);

      const adminWebsite = await apiJson(h.baseUrl, '/api/v1/admin/website', {
        token: staffUid,
      });
      assert.equal(adminWebsite.status, 403);

      const vendorAttempt = await apiJson(
        h.baseUrl,
        '/api/v1/licence/vendor/apply',
        {
          method: 'POST',
          token: staffUid,
          body: { payload: {}, signature: 'forged' },
        }
      );
      assert.equal(vendorAttempt.status, 401);
    }

    // =========================================================================
    // 4. LICENCE JOURNEY: Suspend -> New Bookings Blocked (403), Owner Read/Export
    //    Still Succeed -> Reactivate -> Bookings Resume Immediately Zero Data Loss
    // =========================================================================
    const suspendPayload = {
      clinicId: h.clinicId,
      status: 'suspended' as const,
      issuedAt: '2026-07-01T04:00:00.000Z',
      licenceExpiresAt: '2027-06-01T00:00:00.000Z',
      planName: 'ClinicFlow Standard',
      revision: 2,
    };
    const signedSuspend = signLicencePayload(suspendPayload, h.privateKeyPem);
    const suspendRes = await apiJson(h.baseUrl, '/api/v1/licence/vendor/apply', {
      method: 'POST',
      headers: { 'x-vendor-key': h.vendorApiKey },
      body: {
        payload: signedSuspend.payload,
        signature: signedSuspend.signature,
      },
    });
    assert.equal(suspendRes.status, 200, `Licence suspend failed: ${suspendRes.raw}`);

    // New booking while suspended is blocked 403
    const blockedBook = await apiJson<{ error: { code: string } }>(
      h.baseUrl,
      '/api/v1/appointments',
      {
        method: 'POST',
        token: 'patient-1',
        body: {
          doctorId,
          serviceId,
          date: bookingDate,
          startTime: '16:00',
          idempotencyKey: 'e2e_suspended_attempt',
        },
      }
    );
    assert.equal(blockedBook.status, 403);
    assert.equal(blockedBook.data.error.code, 'LICENCE_SUSPENDED');

    // Owner read-only overview & CSV export remain accessible while suspended
    const ownerOverviewSuspended = await apiJson<{ totalPatients: number }>(
      h.baseUrl,
      '/api/v1/admin/overview',
      { token: 'owner-1' }
    );
    assert.equal(ownerOverviewSuspended.status, 200);
    assert.equal(ownerOverviewSuspended.data.totalPatients, 2);

    const csvExportSuspended = await apiJson(
      h.baseUrl,
      '/api/v1/admin/export/appointments',
      { token: 'owner-1' }
    );
    assert.equal(csvExportSuspended.status, 200);
    assert.match(csvExportSuspended.raw, /Rohan Kulkarni/);
    assert.match(csvExportSuspended.raw, /Ananya Deshmukh/);

    // Vendor reactivates clinic licence (revision 3)
    const reactivatePayload = {
      clinicId: h.clinicId,
      status: 'active' as const,
      issuedAt: '2026-07-01T05:00:00.000Z',
      licenceExpiresAt: '2027-06-01T00:00:00.000Z',
      planName: 'ClinicFlow Standard',
      revision: 3,
    };
    const signedReactivate = signLicencePayload(
      reactivatePayload,
      h.privateKeyPem
    );
    const reactivateRes = await apiJson(h.baseUrl, '/api/v1/licence/vendor/apply', {
      method: 'POST',
      headers: { 'x-vendor-key': h.vendorApiKey },
      body: {
        payload: signedReactivate.payload,
        signature: signedReactivate.signature,
      },
    });
    assert.equal(reactivateRes.status, 200);

    // Bookings resume immediately with zero data loss
    const resumedBook = await apiJson<{ appointment: AppointmentDoc }>(
      h.baseUrl,
      '/api/v1/appointments',
      {
        method: 'POST',
        token: 'patient-1',
        body: {
          doctorId,
          serviceId,
          date: bookingDate,
          startTime: '16:00',
          idempotencyKey: 'e2e_resumed_booking_1600',
          notes: 'Evening checkup',
        },
      }
    );
    assert.equal(resumedBook.status, 201);
    const p1ActiveApptId = resumedBook.data.appointment.apptId;

    // =========================================================================
    // 5. PRIVACY JOURNEY: Patient 1 deletes account -> PII anonymized on
    //    appointments, doctorDaySchedules remain intact, Patient 2 unaffected
    // =========================================================================
    const dayScheduleBeforeDelete = structuredClone(
      h.db.daySchedules.get(`${doctorId}_${bookingDate}`)
    );
    assert.ok(dayScheduleBeforeDelete);
    assert.ok(
      dayScheduleBeforeDelete.reservedIntervals.some(
        (i) => i.apptId === p1ActiveApptId
      )
    );

    const deleteRes = await apiJson<{
      deleted: boolean;
      anonymizedAppointments: number;
    }>(h.baseUrl, '/api/v1/patient/account', {
      method: 'DELETE',
      token: 'patient-1',
    });
    assert.equal(deleteRes.status, 200);
    assert.equal(deleteRes.data.deleted, true);
    assert.ok(deleteRes.data.anonymizedAppointments >= 2);

    // Patient 1 profile deleted; Patient 2 untouched
    assert.equal(h.db.users.has('patient-1'), false);
    assert.equal(h.db.users.has('patient-2'), true);

    // Patient 1's active appointment anonymized while schedule fields stay intact
    const anonAppt = h.db.appointments.get(p1ActiveApptId)!;
    assert.equal(anonAppt.patientName, 'Deleted Patient');
    assert.equal(anonAppt.patientPhone, undefined);
    assert.equal(anonAppt.notes, undefined);
    assert.notEqual(anonAppt.patientId, 'patient-1');
    assert.equal(anonAppt.date, bookingDate);
    assert.equal(anonAppt.startTime, '16:00');

    // doctorDaySchedules slot reservation stays intact
    const dayScheduleAfterDelete = h.db.daySchedules.get(
      `${doctorId}_${bookingDate}`
    );
    assert.deepEqual(
      dayScheduleAfterDelete?.reservedIntervals,
      dayScheduleBeforeDelete.reservedIntervals
    );

    // Patient 2's appointment completely unaffected
    const p2Appt = h.db.appointments.get(p2ApptId)!;
    assert.equal(p2Appt.patientId, 'patient-2');
    assert.equal(p2Appt.patientName, 'Ananya Deshmukh');
    assert.equal(p2Appt.patientPhone, '9822445566');
    assert.equal(p2Appt.notes, 'Follow-up visit');
  } finally {
    await h.close();
  }
});
