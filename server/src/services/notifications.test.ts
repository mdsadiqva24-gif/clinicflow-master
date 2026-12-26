import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express, { type RequestHandler } from 'express';
import { errorHandler } from '../middleware/errorHandler';
import { UnauthorizedError } from '../lib/errors';
import type { AuditEventInput } from '../lib/audit';
import { parseEnv } from '../config/env';
import type {
  AppointmentDoc,
  ClinicLicenceDoc,
  ClinicProfileDoc,
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  IdempotencyKeyDoc,
  ServiceDoc,
  UserDoc,
  UserRole,
  WebsiteContentDoc,
} from '../types/firestore';
import {
  createInMemoryNotificationStore,
  createNotificationService,
  isSafeExternalHttpsUrl,
  maskRecipient,
  renderNotificationTemplate,
  type NotificationAdapter,
} from './notifications';
import { createBookingService, type BookingStore, type BookingTransaction } from './bookingService';
import { createAdminRouter, type AdminStore } from '../routes/admin';

function makeUser(role: UserRole, uid = `uid_${role}`): UserDoc {
  return {
    uid,
    name: `Test ${role}`,
    phone: '9876543210',
    email: `${role}@clinic.test`,
    role,
    active: true,
    permissions: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
}

function makeSampleAppointment(overrides: Partial<AppointmentDoc> = {}): AppointmentDoc {
  return {
    apptId: 'appt_n_1',
    patientId: 'uid_patient',
    patientName: 'Riya Sharma',
    patientPhone: '9876543210',
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-28',
    startTime: '10:30',
    startMinute: 630,
    endMinute: 660,
    durationMinutes: 30,
    source: 'online',
    status: 'confirmed',
    createdByUid: 'uid_patient',
    createdAt: '2026-12-26T10:00:00.000Z',
    updatedAt: '2026-12-26T10:00:00.000Z',
    ...overrides,
  };
}

function makeBookingMemoryStore(): BookingStore {
  const licence: ClinicLicenceDoc = {
    status: 'active',
    trialStartedAt: null,
    trialExpiresAt: null,
    licenceExpiresAt: '2027-12-31T00:00:00.000Z',
    planName: 'Annual',
    signature: 'sig',
    revision: 1,
  };
  const schedule: ClinicScheduleDoc = {
    timezone: 'Asia/Kolkata',
    slotDurationMinutes: 30,
    maxAdvanceBookingDays: 30,
    minNoticeMinutes: 0,
    weeklyHours: {
      mon: [{ startMinute: 540, endMinute: 1080 }],
      tue: [{ startMinute: 540, endMinute: 1080 }],
      wed: [{ startMinute: 540, endMinute: 1080 }],
      thu: [{ startMinute: 540, endMinute: 1080 }],
      fri: [{ startMinute: 540, endMinute: 1080 }],
      sat: [{ startMinute: 540, endMinute: 1080 }],
      sun: [],
    },
    closedDates: [],
    workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    openTime: '09:00',
    closeTime: '18:00',
    defaultSlotDurationMin: 30,
    bufferMin: 0,
    maxAdvanceDays: 30,
    bookingMode: 'auto',
    cancelGraceHours: 0,
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  const doctor: DoctorDoc = {
    doctorId: 'doc_1',
    name: 'Dr. Ananya Rao',
    speciality: 'General Medicine',
    qualifications: 'MBBS',
    consultationDurationMinutes: 30,
    active: true,
    weeklyAvailability: schedule.weeklyHours,
    leaveDates: [],
    displayOrder: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  const service: ServiceDoc = {
    serviceId: 'svc_1',
    name: 'General Consultation',
    durationMinutes: 30,
    doctorIds: ['doc_1'],
    visible: true,
    active: true,
    displayOrder: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };

  const appointments = new Map<string, AppointmentDoc>();
  const daySchedules = new Map<string, DoctorDayScheduleDoc>();
  const idempotencyKeys = new Map<string, IdempotencyKeyDoc>();
  let seq = 0;

  return {
    now: () => new Date('2026-12-26T04:00:00.000Z'),
    generateId: () => `appt_${++seq}`,
    async runTransaction<T>(fn: (tx: BookingTransaction) => Promise<T>): Promise<T> {
      const tx: BookingTransaction = {
        getLicence: async () => licence,
        getClinicSchedule: async () => schedule,
        getDoctor: async (id) => (id === 'doc_1' ? doctor : null),
        getService: async (id) => (id === 'svc_1' ? service : null),
        getDoctorDaySchedule: async (dId, date) => daySchedules.get(`${dId}_${date}`) ?? null,
        getAppointment: async (id) => appointments.get(id) ?? null,
        getIdempotencyKey: async (key) => idempotencyKeys.get(key) ?? null,
        setDoctorDaySchedule: (doc) => {
          daySchedules.set(doc.id, { ...doc });
        },
        setAppointment: (doc) => {
          appointments.set(doc.apptId, { ...doc });
        },
        setIdempotencyKey: (doc) => {
          idempotencyKeys.set(doc.key, { ...doc });
        },
        addAuditLog: () => {},
      };
      return fn(tx);
    },
  };
}

test('template rendering replaces all placeholders safely and prevents script or double-interpolation injection', () => {
  const rendered = renderNotificationTemplate(
    'Hi {{patientName}}, your {{serviceName}} with {{doctorName}} is on {{date}} at {{time}} ({{clinicName}}).',
    {
      patientName: '<script>alert("xss")</script>Aarav {{clinicName}}',
      doctorName: 'Dr. Meera <img src=x onerror=alert(1)>',
      serviceName: 'Dental Checkup',
      date: '2026-12-28',
      time: '10:30',
      clinicName: 'Care Clinic',
    }
  );

  assert.equal(rendered.includes('<script>'), false);
  assert.equal(rendered.includes('<img'), false);
  assert.equal(rendered.includes('javascript:'), false);
  assert.ok(rendered.includes('Aarav {{clinicName}}'));
  assert.ok(rendered.includes('Dr. Meera'));
  assert.ok(rendered.includes('Dental Checkup'));
  assert.ok(rendered.includes('2026-12-28'));
  assert.ok(rendered.includes('10:30'));
  assert.ok(rendered.includes('(Care Clinic)'));

  // Masking hides full PII
  assert.equal(maskRecipient('whatsapp', '+919876543210'), '********3210');
  assert.equal(maskRecipient('email', 'patient@example.com'), 'p***@example.com');

  // SSRF URL check
  assert.equal(isSafeExternalHttpsUrl('https://sms.provider.example/v1/send'), true);
  assert.equal(isSafeExternalHttpsUrl('http://sms.provider.example/v1/send'), false);
  assert.equal(isSafeExternalHttpsUrl('https://127.0.0.1/send'), false);
  assert.equal(isSafeExternalHttpsUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeExternalHttpsUrl('https://10.0.0.5/internal'), false);

  // Placeholder or malformed optional notification env vars never crash boot and stay unconfigured
  const resilientEnv = parseEnv({
    WHATSAPP_PROVIDER: 'MY_WHATSAPP_PROVIDER',
    WHATSAPP_API_TOKEN: 'MY_WHATSAPP_API_TOKEN',
    WHATSAPP_PHONE_NUMBER_ID: '""',
    SMS_PROVIDER: 'invalid_option',
    SMS_API_URL: 'not-a-url',
    EMAIL_PROVIDER: 'placeholder',
    EMAIL_FROM: 'not-an-email',
    EMAIL_SMTP_RELAY_URL: 'MY_EMAIL_SMTP_RELAY_URL',
  });
  const svc = createNotificationService({
    store: createInMemoryNotificationStore(),
    config: resilientEnv,
  });
  assert.equal(
    svc.getChannelStatuses().every((s) => s.configured === false),
    true
  );
});

test('unconfigured providers log skipped_unconfigured and never throw or block booking', async () => {
  const notifStore = createInMemoryNotificationStore();
  const emptyEnv = parseEnv({});
  const notifications = createNotificationService({
    store: notifStore,
    config: emptyEnv,
    now: () => new Date('2026-12-26T10:00:00.000Z'),
  });

  // Verify channel status is honest
  const statuses = notifications.getChannelStatuses();
  assert.deepEqual(
    statuses.map((s) => ({ channel: s.channel, configured: s.configured })),
    [
      { channel: 'whatsapp', configured: false },
      { channel: 'sms', configured: false },
      { channel: 'email', configured: false },
    ]
  );

  const bookingService = createBookingService(makeBookingMemoryStore(), {
    notifications,
  });

  const result = await bookingService.createAppointmentAtomic({
    actor: makeUser('patient'),
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-28',
    startTime: '10:30',
    source: 'online',
    idempotencyKey: 'idem_notif_unconfigured_1',
  });

  assert.equal(result.appointment.status, 'confirmed');

  // Allow non-blocking microtask notification dispatch to finish
  await new Promise((resolve) => setTimeout(resolve, 25));

  assert.equal(notifStore.logs.length, 3);
  for (const log of notifStore.logs) {
    assert.equal(log.eventId, 'booking_confirmed');
    assert.equal(log.status, 'skipped_unconfigured');
    assert.equal(log.appointmentId, result.appointment.apptId);
  }
});

test('configured mock adapters log sent on success and failed on provider error without failing booking transactions', async () => {
  const notifStore = createInMemoryNotificationStore();
  const sentBodies: string[] = [];

  const okWhatsApp: NotificationAdapter = {
    channel: 'whatsapp',
    providerName: 'Mock WhatsApp',
    isConfigured: () => true,
    async send(msg) {
      sentBodies.push(msg.body);
      return { status: 'sent', providerSummary: 'Delivered via Mock WhatsApp.' };
    },
  };
  const failingSms: NotificationAdapter = {
    channel: 'sms',
    providerName: 'Mock Failing SMS',
    isConfigured: () => true,
    async send() {
      throw new Error('upstream 502 gateway timeout');
    },
  };
  const unconfiguredEmail: NotificationAdapter = {
    channel: 'email',
    providerName: null,
    isConfigured: () => false,
    async send() {
      return { status: 'skipped_unconfigured', providerSummary: 'Unconfigured' };
    },
  };

  const notifications = createNotificationService({
    store: notifStore,
    adapters: {
      whatsapp: okWhatsApp,
      sms: failingSms,
      email: unconfiguredEmail,
    },
    now: () => new Date('2026-12-26T10:15:00.000Z'),
  });

  const bookingService = createBookingService(makeBookingMemoryStore(), {
    notifications,
  });

  // 1. Booking succeeds even though SMS adapter throws
  const created = await bookingService.createAppointmentAtomic({
    actor: makeUser('patient'),
    doctorId: 'doc_1',
    serviceId: 'svc_1',
    date: '2026-12-28',
    startTime: '11:00',
    source: 'online',
    idempotencyKey: 'idem_notif_mixed_1',
  });
  assert.equal(created.appointment.status, 'confirmed');

  // 2. Reschedule succeeds even though SMS adapter throws
  const rescheduled = await bookingService.rescheduleAppointmentAtomic({
    actor: makeUser('patient'),
    appointmentId: created.appointment.apptId,
    newDate: '2026-12-28',
    newStartTime: '11:30',
  });
  assert.equal(rescheduled.startTime, '11:30');

  // 3. Cancel succeeds even though SMS adapter throws
  const cancelled = await bookingService.cancelAppointmentAtomic({
    actor: makeUser('patient'),
    appointmentId: created.appointment.apptId,
  });
  assert.equal(cancelled.status, 'cancelled');

  await new Promise((resolve) => setTimeout(resolve, 40));

  const createdLogs = notifStore.logs.filter((l) => l.eventId === 'booking_confirmed');
  assert.equal(createdLogs.find((l) => l.channel === 'whatsapp')?.status, 'sent');
  assert.equal(createdLogs.find((l) => l.channel === 'sms')?.status, 'failed');
  assert.equal(createdLogs.find((l) => l.channel === 'email')?.status, 'skipped_unconfigured');

  assert.ok(notifStore.logs.some((l) => l.eventId === 'booking_rescheduled' && l.status === 'sent'));
  assert.ok(notifStore.logs.some((l) => l.eventId === 'booking_cancelled' && l.status === 'sent'));
  assert.equal(sentBodies.length, 3);
});

test('/api/v1/admin/notifications/* enforces owner/doctor RBAC, validates templates, and exposes honest config and logs', async () => {
  const notifStore = createInMemoryNotificationStore();
  const auditLogs: AuditEventInput[] = [];
  const notifications = createNotificationService({
    store: notifStore,
    config: parseEnv({}),
  });

  const adminStore: AdminStore = {
    listAppointments: async () => [],
    getAppointment: async () => null,
    updateAppointmentStatus: async () => makeSampleAppointment(),
    listDoctors: async () => [],
    getDoctor: async () => null,
    saveDoctor: async (d) => d,
    deleteDoctor: async () => {},
    listServices: async () => [],
    getService: async () => null,
    saveService: async (s) => s,
    deleteService: async () => {},
    listUsers: async () => [],
    getUser: async () => null,
    saveUser: async (u) => u,
    getProfile: async (): Promise<ClinicProfileDoc | null> => null,
    saveProfile: async (p) => p,
    syncScheduleBookingSettings: async () => {},
    listWebsiteContent: async (): Promise<WebsiteContentDoc[]> => [],
    replaceWebsiteContent: async () => {},
    getTimezone: async () => 'Asia/Kolkata',
  };

  const usersByToken: Record<string, UserDoc> = {
    owner: makeUser('owner'),
    doctor: makeUser('doctor'),
    nurse: makeUser('nurse'),
    helper: makeUser('helper'),
    patient: makeUser('patient'),
  };

  const authMw: RequestHandler = (req, _res, next) => {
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

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1/admin',
    createAdminRouter({
      authMiddleware: authMw,
      store: adminStore,
      notifications,
      auditLog: async (entry) => {
        auditLogs.push(entry);
        return `audit_${auditLogs.length}`;
      },
    })
  );
  app.use(errorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}/api/v1/admin/notifications`;

  try {
    // Unauthenticated -> 401
    const unauthRes = await fetch(`${base}/config`);
    assert.equal(unauthRes.status, 401);

    // Non-owner/doctor roles -> 403 across all 3 endpoints
    for (const roleToken of ['patient', 'nurse', 'helper']) {
      const cfgRes = await fetch(`${base}/config`, {
        headers: { Authorization: `Bearer ${roleToken}` },
      });
      assert.equal(cfgRes.status, 403, `${roleToken} should get 403 on /config`);

      const tplRes = await fetch(`${base}/templates`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${roleToken}`,
        },
        body: JSON.stringify({ templates: [] }),
      });
      assert.equal(tplRes.status, 403, `${roleToken} should get 403 on /templates`);

      const logsRes = await fetch(`${base}/logs`, {
        headers: { Authorization: `Bearer ${roleToken}` },
      });
      assert.equal(logsRes.status, 403, `${roleToken} should get 403 on /logs`);
    }

    // Owner GET /config -> 200 with honest unconfigured channel statuses
    const ownerCfgRes = await fetch(`${base}/config`, {
      headers: { Authorization: 'Bearer owner' },
    });
    assert.equal(ownerCfgRes.status, 200);
    const ownerCfg = (await ownerCfgRes.json()) as {
      channels: Array<{ channel: string; configured: boolean; provider: string | null }>;
      templates: Array<{ eventId: string }>;
      placeholders: string[];
    };
    assert.equal(ownerCfg.channels.length, 3);
    assert.equal(ownerCfg.channels.every((c) => c.configured === false), true);
    assert.equal(ownerCfg.templates.length, 6);
    assert.ok(ownerCfg.placeholders.includes('{{patientName}}'));

    // Reject script injection in template PUT -> 400
    const xssRes = await fetch(`${base}/templates`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        templates: [
          {
            eventId: 'booking_created',
            enabled: true,
            channels: { whatsapp: true, sms: false, email: false },
            bodyTemplate: 'Hello <script>alert(1)</script> {{patientName}}',
          },
        ],
      }),
    });
    assert.equal(xssRes.status, 400);

    // Valid template save -> 200 + audit log
    const saveRes = await fetch(`${base}/templates`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        templates: [
          {
            eventId: 'booking_created',
            enabled: true,
            channels: { whatsapp: true, sms: true, email: false },
            subject: 'Visit request — {{clinicName}}',
            bodyTemplate: 'Dear {{patientName}}, we received your {{serviceName}} request for {{date}} at {{time}}.',
          },
        ],
      }),
    });
    assert.equal(saveRes.status, 200);
    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0].action, 'notifications.templates_updated');

    // Empty logs initially -> []
    const emptyLogsRes = await fetch(`${base}/logs`, {
      headers: { Authorization: 'Bearer doctor' },
    });
    assert.equal(emptyLogsRes.status, 200);
    const emptyLogsBody = (await emptyLogsRes.json()) as {
      logs: unknown[];
      total: number;
    };
    assert.deepEqual(emptyLogsBody.logs, []);
    assert.equal(emptyLogsBody.total, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
