import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Mail,
  MessageSquare,
  RefreshCw,
  Smartphone,
  XCircle,
  MinusCircle,
} from 'lucide-react';
import { Button, Card, EmptyState, Input, Skeleton } from '../ui';
import { adminApi } from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import type {
  AdminChannelStatus,
  AdminNotificationChannel,
  AdminNotificationDeliveryStatus,
  AdminNotificationEvent,
  AdminNotificationLogItem,
  AdminNotificationTemplate,
} from '../../types/admin';
import { cn } from '../../utils/cn';
import { AdminHeader, FeedbackBanner } from './AdminShared';

const EVENT_METADATA: Record<
  AdminNotificationEvent,
  { label: string; description: string }
> = {
  booking_created: {
    label: 'Booking Created (Pending)',
    description: 'Sent when a patient submits a booking request awaiting manual confirmation.',
  },
  booking_confirmed: {
    label: 'Booking Confirmed',
    description: 'Sent when an appointment is auto-confirmed or approved by the clinic.',
  },
  booking_cancelled: {
    label: 'Booking Cancelled',
    description: 'Sent when an appointment is cancelled by the patient or clinic.',
  },
  booking_rescheduled: {
    label: 'Booking Rescheduled',
    description: 'Sent when an existing appointment is moved to a new date or time.',
  },
  reminder_24h: {
    label: '24-Hour Reminder',
    description: 'Template for automated appointment reminders prior to the visit.',
  },
  appointment_completed: {
    label: 'Appointment Completed',
    description: 'Optional follow-up thank-you message when a visit is marked completed.',
  },
};

const CHANNEL_META: Record<
  AdminNotificationChannel,
  { label: string; envHint: string; icon: typeof MessageSquare }
> = {
  whatsapp: {
    label: 'WhatsApp',
    envHint: 'WHATSAPP_API_TOKEN & WHATSAPP_PHONE_NUMBER_ID (or Twilio WhatsApp)',
    icon: MessageSquare,
  },
  sms: {
    label: 'SMS',
    envHint: 'TWILIO_SMS_FROM (or SMS_API_URL & SMS_API_KEY)',
    icon: Smartphone,
  },
  email: {
    label: 'Email',
    envHint: 'EMAIL_API_KEY & EMAIL_FROM (Resend, SendGrid, or HTTPS relay)',
    icon: Mail,
  },
};

function DeliveryStatusBadge({ status }: { status: AdminNotificationDeliveryStatus }) {
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Sent
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-800">
        <XCircle className="h-3 w-3" aria-hidden="true" />
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
      <MinusCircle className="h-3 w-3" aria-hidden="true" />
      Skipped
    </span>
  );
}

const LOGS_PAGE_SIZE = 20;

export function AdminNotificationsPage() {
  const [loading, setLoading] = useState(true);
  const [logsLoading, setLogsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [channels, setChannels] = useState<AdminChannelStatus[]>([]);
  const [templates, setTemplates] = useState<AdminNotificationTemplate[]>([]);
  const [placeholders, setPlaceholders] = useState<string[]>([]);

  const [logs, setLogs] = useState<AdminNotificationLogItem[]>([]);
  const [logsTotal, setLogsTotal] = useState(0);
  const [logsOffset, setLogsOffset] = useState(0);
  const [logsHasMore, setLogsHasMore] = useState(false);

  const loadLogs = useCallback(async (offset = 0) => {
    setLogsLoading(true);
    try {
      const res = await adminApi.getNotificationLogs(LOGS_PAGE_SIZE, offset);
      setLogs(res.logs);
      setLogsTotal(res.total);
      setLogsOffset(res.offset);
      setLogsHasMore(res.hasMore);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load notification delivery logs.'
      );
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [configRes, logsRes] = await Promise.all([
        adminApi.getNotificationsConfig(),
        adminApi.getNotificationLogs(LOGS_PAGE_SIZE, 0),
      ]);
      setChannels(configRes.channels);
      setTemplates(configRes.templates);
      setPlaceholders(configRes.placeholders);
      setLogs(logsRes.logs);
      setLogsTotal(logsRes.total);
      setLogsOffset(logsRes.offset);
      setLogsHasMore(logsRes.hasMore);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load notification preferences.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateTemplate = (
    eventId: AdminNotificationEvent,
    updater: (current: AdminNotificationTemplate) => AdminNotificationTemplate
  ) => {
    setTemplates((prev) =>
      prev.map((item) => (item.eventId === eventId ? updater(item) : item))
    );
  };

  const handleInsertPlaceholder = (
    eventId: AdminNotificationEvent,
    placeholder: string
  ) => {
    updateTemplate(eventId, (curr) => {
      const needsSpace =
        curr.bodyTemplate.length > 0 && !/\s$/.test(curr.bodyTemplate);
      return {
        ...curr,
        bodyTemplate: `${curr.bodyTemplate}${needsSpace ? ' ' : ''}${placeholder}`,
      };
    });
  };

  const handleSaveTemplates = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const payload = templates.map(
        ({ eventId, enabled, channels: ch, subject, bodyTemplate }) => ({
          eventId,
          enabled,
          channels: ch,
          subject,
          bodyTemplate,
        })
      );
      const res = await adminApi.saveNotificationTemplates(payload);
      setTemplates(res.templates);
      setSuccess('Notification templates saved.');
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to save notification templates.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Notifications"
        description="Review provider configuration status, customize plain-text event templates, and inspect honest delivery logs."
        action={
          <Button
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void loadAll()}
          >
            Refresh
          </Button>
        }
      />

      <FeedbackBanner error={error} success={success} />

      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : (
        <>
          {/* Honest Provider Status Cards */}
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Channel Provider Status
              </h2>
              <p className="text-xs text-slate-500">
                API credentials are configured strictly via server environment variables. Bookings always succeed even when providers are unconfigured.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {channels.map((ch) => {
                const meta = CHANNEL_META[ch.channel];
                const Icon = meta.icon;
                return (
                  <Card key={ch.channel} padding="md" className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="h-9 w-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div>
                          <h3 className="text-sm font-semibold text-slate-900">
                            {meta.label}
                          </h3>
                          <p className="text-xs text-slate-500">
                            {ch.configured && ch.provider
                              ? ch.provider
                              : 'No active provider'}
                          </p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold shrink-0',
                          ch.configured
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        )}
                      >
                        {ch.configured ? 'Configured' : 'Not Configured'}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-500">
                      Env: <span className="font-mono">{meta.envHint}</span>
                    </p>
                  </Card>
                );
              })}
            </div>
          </section>

          {/* Editable Templates per Event */}
          <section className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Event Notification Templates
                </h2>
                <p className="text-xs text-slate-500">
                  Enable events, choose channels, and insert safe plain-text placeholders.
                </p>
              </div>
              <Button loading={saving} onClick={() => void handleSaveTemplates()}>
                Save Templates
              </Button>
            </div>

            <div className="space-y-4">
              {templates.map((tpl) => {
                const meta = EVENT_METADATA[tpl.eventId];
                return (
                  <Card key={tpl.eventId} padding="md" className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {meta.label}
                        </h3>
                        <p className="text-xs text-slate-500">{meta.description}</p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={tpl.enabled}
                          onChange={(e) =>
                            updateTemplate(tpl.eventId, (c) => ({
                              ...c,
                              enabled: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
                        />
                        <span>{tpl.enabled ? 'Enabled' : 'Disabled'}</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                      <span className="font-medium text-slate-500">Channels:</span>
                      {(['whatsapp', 'sms', 'email'] as const).map((chKey) => (
                        <label
                          key={chKey}
                          className="inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            disabled={!tpl.enabled}
                            checked={tpl.channels[chKey]}
                            onChange={(e) =>
                              updateTemplate(tpl.eventId, (c) => ({
                                ...c,
                                channels: {
                                  ...c.channels,
                                  [chKey]: e.target.checked,
                                },
                              }))
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
                          />
                          <span>{CHANNEL_META[chKey].label}</span>
                        </label>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 gap-3">
                      <Input
                        label="Email Subject"
                        disabled={!tpl.enabled}
                        value={tpl.subject}
                        onChange={(e) =>
                          updateTemplate(tpl.eventId, (c) => ({
                            ...c,
                            subject: e.target.value,
                          }))
                        }
                      />

                      <div className="space-y-1.5">
                        <label className="block text-sm font-medium text-slate-700">
                          Message Body
                        </label>
                        <textarea
                          rows={3}
                          disabled={!tpl.enabled}
                          value={tpl.bodyTemplate}
                          onChange={(e) =>
                            updateTemplate(tpl.eventId, (c) => ({
                              ...c,
                              bodyTemplate: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20 disabled:bg-slate-50 disabled:text-slate-500"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] text-slate-500 mr-1">
                            Insert placeholder:
                          </span>
                          {placeholders.map((ph) => (
                            <button
                              key={ph}
                              type="button"
                              disabled={!tpl.enabled}
                              onClick={() => handleInsertPlaceholder(tpl.eventId, ph)}
                              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-[#0F766E] hover:bg-teal-50 hover:text-[#0F766E] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {ph}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>

          {/* Recent Delivery Logs */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Recent Delivery Logs ({logsTotal})
                </h2>
                <p className="text-xs text-slate-500">
                  Every delivery attempt is logged honestly with masked recipient details.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                loading={logsLoading}
                onClick={() => void loadLogs(logsOffset)}
              >
                Refresh Logs
              </Button>
            </div>

            {logs.length === 0 ? (
              <Card padding="lg">
                <EmptyState
                  icon={<Bell className="h-6 w-6" />}
                  title="No notification logs yet"
                  description="Delivery attempts for bookings, confirmations, cancellations, and reschedules will appear here once appointments occur."
                />
              </Card>
            ) : (
              <Card padding="none" className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Timestamp</th>
                        <th className="px-4 py-3 font-semibold">Event</th>
                        <th className="px-4 py-3 font-semibold">Channel</th>
                        <th className="px-4 py-3 font-semibold">Recipient</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700">
                      {logs.map((log) => (
                        <tr key={log.logId} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3 whitespace-nowrap text-slate-500 tabular-nums">
                            {log.createdAt
                              ? new Date(log.createdAt).toLocaleString('en-IN', {
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                })
                              : '—'}
                          </td>
                          <td className="px-4 py-3 font-medium text-slate-900 whitespace-nowrap">
                            {EVENT_METADATA[log.eventId]?.label ?? log.eventId}
                          </td>
                          <td className="px-4 py-3 uppercase text-[11px] font-medium text-slate-600">
                            {log.channel}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                            {log.recipientMasked}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <DeliveryStatusBadge status={log.status} />
                          </td>
                          <td className="px-4 py-3 text-slate-600 max-w-xs truncate" title={log.providerSummary}>
                            {log.providerSummary || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {(logsOffset > 0 || logsHasMore) && (
                  <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
                    <span>
                      Showing {logsOffset + 1}–{logsOffset + logs.length} of {logsTotal}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={logsOffset === 0 || logsLoading}
                        onClick={() =>
                          void loadLogs(Math.max(0, logsOffset - LOGS_PAGE_SIZE))
                        }
                      >
                        Previous
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!logsHasMore || logsLoading}
                        onClick={() => void loadLogs(logsOffset + LOGS_PAGE_SIZE)}
                      >
                        Next
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            )}
          </section>
        </>
      )}
    </div>
  );
}
