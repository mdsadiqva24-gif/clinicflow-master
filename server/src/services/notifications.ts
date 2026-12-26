import crypto from 'node:crypto';
import net from 'node:net';
import { FieldValue } from 'firebase-admin/firestore';
import { env, type AppEnv } from '../config/env';
import { getCollections, isFirebaseAdminConfigured } from '../lib/firebase';
import { logger } from '../lib/logger';
import type {
  AppointmentDoc,
  FirestoreDateValue,
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationEvent,
  NotificationLogDoc,
  NotificationTemplateDoc,
} from '../types/firestore';

export const NOTIFICATION_EVENTS: readonly NotificationEvent[] = [
  'booking_created',
  'booking_confirmed',
  'booking_cancelled',
  'booking_rescheduled',
  'reminder_24h',
  'appointment_completed',
] as const;

export const NOTIFICATION_CHANNELS: readonly NotificationChannel[] = [
  'whatsapp',
  'sms',
  'email',
] as const;

export const NOTIFICATION_PLACEHOLDERS = [
  '{{patientName}}',
  '{{doctorName}}',
  '{{serviceName}}',
  '{{date}}',
  '{{time}}',
  '{{clinicName}}',
] as const;

export interface NotificationTemplateVariables {
  patientName?: string | null;
  doctorName?: string | null;
  serviceName?: string | null;
  date?: string | null;
  time?: string | null;
  clinicName?: string | null;
}

export interface NotificationTemplateView {
  eventId: NotificationEvent;
  enabled: boolean;
  channels: {
    whatsapp: boolean;
    sms: boolean;
    email: boolean;
  };
  subject: string;
  bodyTemplate: string;
  updatedAt: string | null;
}

export interface NotificationLogView {
  logId: string;
  eventId: NotificationEvent;
  channel: NotificationChannel;
  recipientMasked: string;
  appointmentId: string | null;
  status: NotificationDeliveryStatus;
  providerSummary: string;
  errorCode: string | null;
  createdAt: string | null;
}

export interface ChannelStatusView {
  channel: NotificationChannel;
  configured: boolean;
  provider: string | null;
}

export interface NotificationAdapterMessage {
  to: string;
  subject?: string;
  body: string;
  event: NotificationEvent;
  appointmentId?: string;
}

export interface NotificationAdapterResult {
  status: NotificationDeliveryStatus;
  providerSummary: string;
  errorCode?: string;
}

export interface NotificationAdapter {
  readonly channel: NotificationChannel;
  readonly providerName: string | null;
  isConfigured(): boolean;
  send(message: NotificationAdapterMessage): Promise<NotificationAdapterResult>;
}

export const DEFAULT_NOTIFICATION_TEMPLATES: Record<
  NotificationEvent,
  Omit<NotificationTemplateView, 'updatedAt'>
> = {
  booking_created: {
    eventId: 'booking_created',
    enabled: true,
    channels: { whatsapp: true, sms: true, email: true },
    subject: 'Appointment Request Received — {{clinicName}}',
    bodyTemplate:
      'Hello {{patientName}}, your request for {{serviceName}} with {{doctorName}} on {{date}} at {{time}} has been received by {{clinicName}}.',
  },
  booking_confirmed: {
    eventId: 'booking_confirmed',
    enabled: true,
    channels: { whatsapp: true, sms: true, email: true },
    subject: 'Appointment Confirmed — {{clinicName}}',
    bodyTemplate:
      'Hello {{patientName}}, your appointment for {{serviceName}} with {{doctorName}} is confirmed for {{date}} at {{time}} at {{clinicName}}.',
  },
  booking_cancelled: {
    eventId: 'booking_cancelled',
    enabled: true,
    channels: { whatsapp: true, sms: true, email: true },
    subject: 'Appointment Cancelled — {{clinicName}}',
    bodyTemplate:
      'Hello {{patientName}}, your appointment for {{serviceName}} with {{doctorName}} on {{date}} at {{time}} has been cancelled.',
  },
  booking_rescheduled: {
    eventId: 'booking_rescheduled',
    enabled: true,
    channels: { whatsapp: true, sms: true, email: true },
    subject: 'Appointment Rescheduled — {{clinicName}}',
    bodyTemplate:
      'Hello {{patientName}}, your appointment for {{serviceName}} with {{doctorName}} has been rescheduled to {{date}} at {{time}} at {{clinicName}}.',
  },
  reminder_24h: {
    eventId: 'reminder_24h',
    enabled: true,
    channels: { whatsapp: true, sms: true, email: false },
    subject: 'Appointment Reminder — {{clinicName}}',
    bodyTemplate:
      'Reminder for {{patientName}}: you have an upcoming {{serviceName}} appointment with {{doctorName}} on {{date}} at {{time}} at {{clinicName}}.',
  },
  appointment_completed: {
    eventId: 'appointment_completed',
    enabled: false,
    channels: { whatsapp: true, sms: false, email: true },
    subject: 'Thank You for Visiting {{clinicName}}',
    bodyTemplate:
      'Thank you {{patientName}} for visiting {{clinicName}} for {{serviceName}} with {{doctorName}} on {{date}}.',
  },
};

// ---------------------------------------------------------------------------
// Safe Plain-Text Escaping, Masking & SSRF Protection Helpers
// ---------------------------------------------------------------------------

/**
 * Strips HTML/script angle brackets, dangerous URL schemes, and control
 * characters so rendered notification text is strictly safe plain text.
 */
export function sanitizePlainText(input: string, maxLen = 1000): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/[<>]/g, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Single-pass safe placeholder substitution. Prevents double-interpolation
 * and strips any HTML/script payloads from both template and variable values.
 */
export function renderNotificationTemplate(
  template: string,
  variables: NotificationTemplateVariables
): string {
  const safeTemplate = sanitizePlainText(template, 2000);
  const safeValues: Record<string, string> = {
    patientName: sanitizePlainText(variables.patientName || 'Patient', 120),
    doctorName: sanitizePlainText(variables.doctorName || 'Doctor', 120),
    serviceName: sanitizePlainText(variables.serviceName || 'Consultation', 120),
    date: sanitizePlainText(variables.date || '', 40),
    time: sanitizePlainText(variables.time || '', 40),
    clinicName: sanitizePlainText(variables.clinicName || 'Clinic', 120),
  };

  return safeTemplate.replace(
    /\{\{(patientName|doctorName|serviceName|date|time|clinicName)\}\}/g,
    (_match, key: string) => safeValues[key] ?? ''
  );
}

export function maskRecipient(
  channel: NotificationChannel,
  recipient: string | null | undefined
): string {
  const cleaned = (recipient ?? '').trim();
  if (!cleaned) return 'none';
  if (channel === 'email') {
    const atIndex = cleaned.indexOf('@');
    if (atIndex <= 0) return '***';
    const local = cleaned.slice(0, atIndex);
    const domain = cleaned.slice(atIndex + 1);
    return `${local[0]}***@${domain}`;
  }
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function hashRecipient(recipient: string | null | undefined): string {
  const cleaned = (recipient ?? '').trim().toLowerCase();
  if (!cleaned) return 'none';
  return crypto.createHash('sha256').update(cleaned, 'utf8').digest('hex').slice(0, 16);
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  }
  if (ipVersion === 6) {
    if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function isSafeExternalHttpsUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (!parsed.hostname || isPrivateOrLoopbackHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function normalizePhoneForDispatch(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.startsWith('+')) {
    return `+${trimmed.slice(1).replace(/\D/g, '')}`;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  return digits ? `+${digits}` : '';
}

function toIsoDate(value: FirestoreDateValue | undefined | null): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof (value as { toDate?: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

// ---------------------------------------------------------------------------
// Built-in Provider Adapters (strictly configured via server env vars)
// ---------------------------------------------------------------------------

export function createWhatsAppAdapter(config: AppEnv = env): NotificationAdapter {
  const useMeta = Boolean(
    config.WHATSAPP_API_TOKEN &&
      config.WHATSAPP_PHONE_NUMBER_ID &&
      (!config.WHATSAPP_PROVIDER || config.WHATSAPP_PROVIDER === 'meta_cloud')
  );
  const useTwilio = Boolean(
    !useMeta &&
      config.TWILIO_ACCOUNT_SID &&
      config.TWILIO_AUTH_TOKEN &&
      config.TWILIO_WHATSAPP_FROM &&
      (!config.WHATSAPP_PROVIDER || config.WHATSAPP_PROVIDER === 'twilio')
  );

  const providerName = useMeta
    ? 'Meta WhatsApp Cloud API'
    : useTwilio
      ? 'Twilio WhatsApp'
      : null;

  return {
    channel: 'whatsapp',
    providerName,
    isConfigured: () => Boolean(providerName),
    async send(message): Promise<NotificationAdapterResult> {
      if (!providerName) {
        return {
          status: 'skipped_unconfigured',
          providerSummary: 'WhatsApp provider is not configured.',
        };
      }
      const normalizedTo = normalizePhoneForDispatch(message.to);
      if (!normalizedTo) {
        return {
          status: 'skipped_unconfigured',
          providerSummary: 'No valid WhatsApp recipient phone number on file.',
        };
      }

      try {
        if (useMeta) {
          const endpoint = `https://graph.facebook.com/v20.0/${encodeURIComponent(
            config.WHATSAPP_PHONE_NUMBER_ID!
          )}/messages`;
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.WHATSAPP_API_TOKEN!}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: normalizedTo.replace(/^\+/, ''),
              type: 'text',
              text: { body: message.body },
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            return {
              status: 'failed',
              providerSummary: `Meta WhatsApp API returned HTTP ${res.status}.`,
              errorCode: `HTTP_${res.status}`,
            };
          }
          return {
            status: 'sent',
            providerSummary: `Accepted by Meta WhatsApp Cloud API (HTTP ${res.status}).`,
          };
        }

        const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
          config.TWILIO_ACCOUNT_SID!
        )}/Messages.json`;
        const auth = Buffer.from(
          `${config.TWILIO_ACCOUNT_SID!}:${config.TWILIO_AUTH_TOKEN!}`
        ).toString('base64');
        const fromVal = config.TWILIO_WHATSAPP_FROM!.startsWith('whatsapp:')
          ? config.TWILIO_WHATSAPP_FROM!
          : `whatsapp:${config.TWILIO_WHATSAPP_FROM!}`;
        const form = new URLSearchParams({
          From: fromVal,
          To: `whatsapp:${normalizedTo}`,
          Body: message.body,
        });
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          return {
            status: 'failed',
            providerSummary: `Twilio WhatsApp returned HTTP ${res.status}.`,
            errorCode: `HTTP_${res.status}`,
          };
        }
        return {
          status: 'sent',
          providerSummary: `Accepted by Twilio WhatsApp (HTTP ${res.status}).`,
        };
      } catch (err) {
        return {
          status: 'failed',
          providerSummary:
            err instanceof Error ? `WhatsApp delivery error: ${err.message.slice(0, 120)}` : 'WhatsApp delivery error.',
          errorCode: 'PROVIDER_REQUEST_FAILED',
        };
      }
    },
  };
}

export function createSmsAdapter(config: AppEnv = env): NotificationAdapter {
  const useTwilio = Boolean(
    config.TWILIO_ACCOUNT_SID &&
      config.TWILIO_AUTH_TOKEN &&
      config.TWILIO_SMS_FROM &&
      (!config.SMS_PROVIDER || config.SMS_PROVIDER === 'twilio')
  );
  const useHttp = Boolean(
    !useTwilio &&
      config.SMS_API_URL &&
      isSafeExternalHttpsUrl(config.SMS_API_URL) &&
      config.SMS_API_KEY &&
      (!config.SMS_PROVIDER || config.SMS_PROVIDER === 'http')
  );

  const providerName = useTwilio
    ? 'Twilio SMS'
    : useHttp
      ? 'HTTP SMS Gateway'
      : null;

  return {
    channel: 'sms',
    providerName,
    isConfigured: () => Boolean(providerName),
    async send(message): Promise<NotificationAdapterResult> {
      if (!providerName) {
        return {
          status: 'skipped_unconfigured',
          providerSummary: 'SMS provider is not configured.',
        };
      }
      const normalizedTo = normalizePhoneForDispatch(message.to);
      if (!normalizedTo) {
        return {
          status: 'skipped_unconfigured',
          providerSummary: 'No valid SMS recipient phone number on file.',
        };
      }

      try {
        if (useTwilio) {
          const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
            config.TWILIO_ACCOUNT_SID!
          )}/Messages.json`;
          const auth = Buffer.from(
            `${config.TWILIO_ACCOUNT_SID!}:${config.TWILIO_AUTH_TOKEN!}`
          ).toString('base64');
          const form = new URLSearchParams({
            From: config.TWILIO_SMS_FROM!,
            To: normalizedTo,
            Body: message.body,
          });
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: form.toString(),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            return {
              status: 'failed',
              providerSummary: `Twilio SMS returned HTTP ${res.status}.`,
              errorCode: `HTTP_${res.status}`,
            };
          }
          return {
            status: 'sent',
            providerSummary: `Accepted by Twilio SMS (HTTP ${res.status}).`,
          };
        }

        const res = await fetch(config.SMS_API_URL!, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.SMS_API_KEY!}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            to: normalizedTo,
            senderId: config.SMS_SENDER_ID,
            message: message.body,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          return {
            status: 'failed',
            providerSummary: `HTTP SMS gateway returned HTTP ${res.status}.`,
            errorCode: `HTTP_${res.status}`,
          };
        }
        return {
          status: 'sent',
          providerSummary: `Accepted by HTTP SMS gateway (HTTP ${res.status}).`,
        };
      } catch (err) {
        return {
          status: 'failed',
          providerSummary:
            err instanceof Error ? `SMS delivery error: ${err.message.slice(0, 120)}` : 'SMS delivery error.',
          errorCode: 'PROVIDER_REQUEST_FAILED',
        };
      }
    },
  };
}

export function createEmailAdapter(config: AppEnv = env): NotificationAdapter {
  const hasBasic = Boolean(config.EMAIL_API_KEY && config.EMAIL_FROM);
  const mode = config.EMAIL_PROVIDER ?? (hasBasic ? 'resend' : undefined);
  const useResend = Boolean(hasBasic && mode === 'resend');
  const useSendGrid = Boolean(hasBasic && mode === 'sendgrid');
  const useSmtpHttp = Boolean(
    hasBasic &&
      mode === 'smtp_http' &&
      config.EMAIL_SMTP_RELAY_URL &&
      isSafeExternalHttpsUrl(config.EMAIL_SMTP_RELAY_URL)
  );

  const providerName = useResend
    ? 'Resend Email'
    : useSendGrid
      ? 'SendGrid Email'
      : useSmtpHttp
        ? 'SMTP HTTP Relay'
        : null;

  return {
    channel: 'email',
    providerName,
    isConfigured: () => Boolean(providerName),
    async send(message): Promise<NotificationAdapterResult> {
      if (!providerName) {
        return {
          status: 'skipped_unconfigured',
          providerSummary: 'Email provider is not configured.',
        };
      }
      const recipientEmail = message.to.trim();
      if (!recipientEmail || !recipientEmail.includes('@')) {
        return {
          status: 'skipped_unconfigured',
          providerSummary: 'No recipient email address on file.',
        };
      }

      try {
        const subject = message.subject || 'Clinic Appointment Update';
        if (useResend) {
          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.EMAIL_API_KEY!}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: config.EMAIL_FROM!,
              to: [recipientEmail],
              subject,
              text: message.body,
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            return {
              status: 'failed',
              providerSummary: `Resend API returned HTTP ${res.status}.`,
              errorCode: `HTTP_${res.status}`,
            };
          }
          return {
            status: 'sent',
            providerSummary: `Accepted by Resend Email (HTTP ${res.status}).`,
          };
        }

        if (useSendGrid) {
          const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.EMAIL_API_KEY!}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              personalizations: [{ to: [{ email: recipientEmail }] }],
              from: { email: config.EMAIL_FROM! },
              subject,
              content: [{ type: 'text/plain', value: message.body }],
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            return {
              status: 'failed',
              providerSummary: `SendGrid API returned HTTP ${res.status}.`,
              errorCode: `HTTP_${res.status}`,
            };
          }
          return {
            status: 'sent',
            providerSummary: `Accepted by SendGrid Email (HTTP ${res.status}).`,
          };
        }

        const res = await fetch(config.EMAIL_SMTP_RELAY_URL!, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.EMAIL_API_KEY!}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: config.EMAIL_FROM!,
            to: recipientEmail,
            subject,
            text: message.body,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) {
          return {
            status: 'failed',
            providerSummary: `Email relay returned HTTP ${res.status}.`,
            errorCode: `HTTP_${res.status}`,
          };
        }
        return {
          status: 'sent',
          providerSummary: `Accepted by Email relay (HTTP ${res.status}).`,
        };
      } catch (err) {
        return {
          status: 'failed',
          providerSummary:
            err instanceof Error ? `Email delivery error: ${err.message.slice(0, 120)}` : 'Email delivery error.',
          errorCode: 'PROVIDER_REQUEST_FAILED',
        };
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Notification Store Interface & Firestore Implementation
// ---------------------------------------------------------------------------

export interface AppointmentNotificationContext {
  doctorName?: string | null;
  serviceName?: string | null;
  clinicName?: string | null;
  patientEmail?: string | null;
  patientPhone?: string | null;
}

export interface NotificationStore {
  listTemplates(): Promise<NotificationTemplateDoc[]>;
  saveTemplates(docs: NotificationTemplateDoc[]): Promise<void>;
  appendLog(doc: Omit<NotificationLogDoc, 'logId'>): Promise<NotificationLogDoc>;
  listLogs(limit: number, offset: number): Promise<{
    logs: NotificationLogDoc[];
    total: number;
  }>;
  resolveAppointmentContext(
    appointment: AppointmentDoc
  ): Promise<AppointmentNotificationContext>;
}

export function createFirestoreNotificationStore(): NotificationStore {
  return {
    async listTemplates(): Promise<NotificationTemplateDoc[]> {
      if (!isFirebaseAdminConfigured()) return [];
      const snap = await getCollections().notificationTemplates.get();
      return snap.docs.map((d) => d.data());
    },
    async saveTemplates(docs: NotificationTemplateDoc[]): Promise<void> {
      const cols = getCollections();
      const db = cols.notificationTemplates.firestore;
      const batch = db.batch();
      for (const doc of docs) {
        batch.set(cols.notificationTemplates.doc(doc.eventId), {
          ...doc,
          updatedAt: FieldValue.serverTimestamp(),
        } as unknown as NotificationTemplateDoc);
      }
      await batch.commit();
    },
    async appendLog(input: Omit<NotificationLogDoc, 'logId'>): Promise<NotificationLogDoc> {
      const cols = getCollections();
      const ref = cols.notificationLogs.doc();
      const logDoc: NotificationLogDoc = {
        ...input,
        logId: ref.id,
      };
      await ref.set({
        ...logDoc,
        createdAt: FieldValue.serverTimestamp(),
      } as unknown as NotificationLogDoc);
      return logDoc;
    },
    async listLogs(limit: number, offset: number) {
      if (!isFirebaseAdminConfigured()) return { logs: [], total: 0 };
      const snap = await getCollections()
        .notificationLogs.orderBy('createdAt', 'desc')
        .limit(250)
        .get();
      const all = snap.docs.map((d) => d.data());
      return {
        logs: all.slice(offset, offset + limit),
        total: all.length,
      };
    },
    async resolveAppointmentContext(appointment: AppointmentDoc) {
      if (!isFirebaseAdminConfigured()) return {};
      const cols = getCollections();
      const [doctorSnap, serviceSnap, profileSnap, userSnap] = await Promise.all([
        cols.doctors.doc(appointment.doctorId).get().catch(() => null),
        cols.services.doc(appointment.serviceId).get().catch(() => null),
        cols.clinicProfileDoc.get().catch(() => null),
        appointment.patientId && !appointment.patientId.startsWith('walkin_')
          ? cols.users.doc(appointment.patientId).get().catch(() => null)
          : Promise.resolve(null),
      ]);
      const userData = userSnap?.exists ? userSnap.data() : null;
      return {
        doctorName: doctorSnap?.exists ? doctorSnap.data()?.name ?? null : null,
        serviceName: serviceSnap?.exists ? serviceSnap.data()?.name ?? null : null,
        clinicName: profileSnap?.exists ? profileSnap.data()?.name ?? null : null,
        patientEmail: userData?.email ?? null,
        patientPhone: appointment.patientPhone ?? userData?.phone ?? null,
      };
    },
  };
}

export function createInMemoryNotificationStore(): NotificationStore & {
  readonly templates: Map<NotificationEvent, NotificationTemplateDoc>;
  readonly logs: NotificationLogDoc[];
} {
  const templates = new Map<NotificationEvent, NotificationTemplateDoc>();
  const logs: NotificationLogDoc[] = [];

  return {
    templates,
    logs,
    async listTemplates() {
      return Array.from(templates.values());
    },
    async saveTemplates(docs) {
      for (const doc of docs) {
        templates.set(doc.eventId, { ...doc });
      }
    },
    async appendLog(input) {
      const doc: NotificationLogDoc = {
        ...input,
        logId: `nlog_${logs.length + 1}`,
      };
      logs.unshift(doc);
      return doc;
    },
    async listLogs(limit, offset) {
      return {
        logs: logs.slice(offset, offset + limit),
        total: logs.length,
      };
    },
    async resolveAppointmentContext(appointment) {
      return {
        patientPhone: appointment.patientPhone ?? null,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Notification Service / Dispatcher
// ---------------------------------------------------------------------------

export interface DispatchAppointmentEventInput {
  event: NotificationEvent;
  appointment: AppointmentDoc;
  context?: AppointmentNotificationContext;
}

export interface NotificationServiceDependencies {
  adapters?: Partial<Record<NotificationChannel, NotificationAdapter>>;
  store?: NotificationStore;
  now?: () => Date;
  config?: AppEnv;
}

function mergeTemplateView(
  eventId: NotificationEvent,
  saved?: NotificationTemplateDoc
): NotificationTemplateView {
  const fallback = DEFAULT_NOTIFICATION_TEMPLATES[eventId];
  if (!saved) {
    return { ...fallback, updatedAt: null };
  }
  const channels = saved.channels ?? {
    whatsapp: saved.channel ? saved.channel === 'whatsapp' : fallback.channels.whatsapp,
    sms: saved.channel ? saved.channel === 'sms' : fallback.channels.sms,
    email: saved.channel ? saved.channel === 'email' : fallback.channels.email,
  };
  return {
    eventId,
    enabled: typeof saved.enabled === 'boolean' ? saved.enabled : fallback.enabled,
    channels: {
      whatsapp: Boolean(channels.whatsapp),
      sms: Boolean(channels.sms),
      email: Boolean(channels.email),
    },
    subject:
      typeof saved.subject === 'string' && saved.subject.trim()
        ? saved.subject
        : fallback.subject,
    bodyTemplate:
      typeof saved.bodyTemplate === 'string' && saved.bodyTemplate.trim()
        ? saved.bodyTemplate
        : fallback.bodyTemplate,
    updatedAt: toIsoDate(saved.updatedAt),
  };
}

function toLogView(doc: NotificationLogDoc): NotificationLogView {
  return {
    logId: doc.logId,
    eventId: doc.eventId,
    channel: doc.channel,
    recipientMasked: doc.recipientMasked || 'none',
    appointmentId: doc.appointmentId ?? null,
    status: doc.status,
    providerSummary: doc.providerSummary || '',
    errorCode: doc.errorCode ?? null,
    createdAt: toIsoDate(doc.createdAt),
  };
}

export function createNotificationService(
  deps: NotificationServiceDependencies = {}
) {
  const config = deps.config ?? env;
  const adapters: Record<NotificationChannel, NotificationAdapter> = {
    whatsapp: deps.adapters?.whatsapp ?? createWhatsAppAdapter(config),
    sms: deps.adapters?.sms ?? createSmsAdapter(config),
    email: deps.adapters?.email ?? createEmailAdapter(config),
  };
  const store = deps.store ?? createFirestoreNotificationStore();
  const now = deps.now ?? (() => new Date());

  const getChannelStatuses = (): ChannelStatusView[] =>
    NOTIFICATION_CHANNELS.map((channel) => {
      const adapter = adapters[channel];
      return {
        channel,
        configured: adapter.isConfigured(),
        provider: adapter.isConfigured() ? adapter.providerName : null,
      };
    });

  const listTemplates = async (): Promise<NotificationTemplateView[]> => {
    const savedList = await store.listTemplates();
    const byEvent = new Map<NotificationEvent, NotificationTemplateDoc>(
      savedList.map((t) => [t.eventId, t])
    );
    return NOTIFICATION_EVENTS.map((eventId) =>
      mergeTemplateView(eventId, byEvent.get(eventId))
    );
  };

  const saveTemplates = async (
    items: Array<{
      eventId: NotificationEvent;
      enabled: boolean;
      channels: { whatsapp: boolean; sms: boolean; email: boolean };
      subject?: string;
      bodyTemplate: string;
    }>
  ): Promise<NotificationTemplateView[]> => {
    const timestamp = now().toISOString();
    const docs: NotificationTemplateDoc[] = items.map((item) => ({
      eventId: item.eventId,
      enabled: item.enabled,
      channels: {
        whatsapp: Boolean(item.channels.whatsapp),
        sms: Boolean(item.channels.sms),
        email: Boolean(item.channels.email),
      },
      subject: item.subject ? sanitizePlainText(item.subject, 200) : DEFAULT_NOTIFICATION_TEMPLATES[item.eventId].subject,
      bodyTemplate: sanitizePlainText(item.bodyTemplate, 1500),
      updatedAt: timestamp,
    }));
    await store.saveTemplates(docs);
    return listTemplates();
  };

  const listLogs = async (limit = 25, offset = 0) => {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const safeOffset = Math.max(0, Math.floor(offset));
    const { logs, total } = await store.listLogs(safeLimit, safeOffset);
    return {
      logs: logs.map(toLogView),
      total,
      limit: safeLimit,
      offset: safeOffset,
      hasMore: safeOffset + logs.length < total,
    };
  };

  /**
   * Dispatches notifications for an appointment event across enabled channels.
   * Never throws: unconfigured providers log `skipped_unconfigured` and
   * failed provider attempts log `failed`.
   */
  const dispatchAppointmentEvent = async (
    input: DispatchAppointmentEventInput
  ): Promise<NotificationLogView[]> => {
    const createdLogs: NotificationLogView[] = [];
    try {
      const templates = await listTemplates();
      const template = templates.find((t) => t.eventId === input.event);
      if (!template || !template.enabled) {
        return createdLogs;
      }

      const resolvedCtx = await store
        .resolveAppointmentContext(input.appointment)
        .catch(() => ({} as AppointmentNotificationContext));
      const mergedCtx: AppointmentNotificationContext = {
        ...resolvedCtx,
        ...input.context,
      };

      const variables: NotificationTemplateVariables = {
        patientName: input.appointment.patientName,
        doctorName: mergedCtx.doctorName ?? 'Doctor',
        serviceName: mergedCtx.serviceName ?? 'Consultation',
        date: input.appointment.date,
        time: input.appointment.startTime,
        clinicName: mergedCtx.clinicName ?? 'Clinic',
      };

      const renderedSubject = renderNotificationTemplate(template.subject, variables);
      const renderedBody = renderNotificationTemplate(template.bodyTemplate, variables);

      for (const channel of NOTIFICATION_CHANNELS) {
        if (!template.channels[channel]) continue;

        const adapter = adapters[channel];
        const rawRecipient =
          channel === 'email'
            ? mergedCtx.patientEmail ?? ''
            : mergedCtx.patientPhone ?? input.appointment.patientPhone ?? '';

        let result: NotificationAdapterResult;
        if (!adapter.isConfigured()) {
          result = {
            status: 'skipped_unconfigured',
            providerSummary: `${channel.toUpperCase()} provider is not configured.`,
          };
        } else if (!rawRecipient.trim()) {
          result = {
            status: 'skipped_unconfigured',
            providerSummary: `No recipient ${channel === 'email' ? 'email' : 'phone'} available.`,
          };
        } else {
          try {
            result = await adapter.send({
              to: rawRecipient,
              subject: renderedSubject,
              body: renderedBody,
              event: input.event,
              appointmentId: input.appointment.apptId,
            });
          } catch (err) {
            result = {
              status: 'failed',
              providerSummary:
                err instanceof Error
                  ? `Provider error: ${err.message.slice(0, 120)}`
                  : 'Unexpected provider error.',
              errorCode: 'PROVIDER_EXCEPTION',
            };
          }
        }

        try {
          const saved = await store.appendLog({
            eventId: input.event,
            channel,
            recipientHash: hashRecipient(rawRecipient),
            recipientMasked: maskRecipient(channel, rawRecipient),
            appointmentId: input.appointment.apptId,
            status: result.status,
            providerSummary: sanitizePlainText(result.providerSummary, 300),
            ...(result.errorCode ? { errorCode: result.errorCode } : {}),
            createdAt: now().toISOString(),
          });
          createdLogs.push(toLogView(saved));
        } catch (logErr) {
          logger.warn('notification_log_write_failed', {
            event: input.event,
            channel,
            appointmentId: input.appointment.apptId,
            error: logErr instanceof Error ? logErr.message : 'unknown',
          });
        }
      }
    } catch (err) {
      logger.warn('notification_dispatch_failed', {
        event: input.event,
        appointmentId: input.appointment.apptId,
        error: err instanceof Error ? err.message : 'unknown',
      });
    }

    return createdLogs;
  };

  /**
   * Non-blocking async trigger safe to call after booking/status commits.
   */
  const triggerAppointmentEventAsync = (
    input: DispatchAppointmentEventInput
  ): void => {
    void Promise.resolve()
      .then(() => dispatchAppointmentEvent(input))
      .catch((err) => {
        logger.warn('notification_async_trigger_error', {
          event: input.event,
          error: err instanceof Error ? err.message : 'unknown',
        });
      });
  };

  return {
    getChannelStatuses,
    listTemplates,
    saveTemplates,
    listLogs,
    dispatchAppointmentEvent,
    triggerAppointmentEventAsync,
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;

export const defaultNotificationService: NotificationService =
  createNotificationService();
