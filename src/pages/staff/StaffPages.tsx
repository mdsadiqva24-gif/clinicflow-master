import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  UserPlus,
  Users,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, Skeleton } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { ApiError } from '../../lib/api';
import { staffApi } from '../../lib/staffApi';
import type { StaffAppointmentItem } from '../../lib/staffApi';
import { cn } from '../../utils/cn';
import { formatDisplayDate } from '../../utils/dateTime';
import { buildWhatsAppUrl } from '../../utils/safeUrl';

type QueueScope = 'today' | 'upcoming';

function StaffHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {title}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
      </div>
      {action}
    </div>
  );
}

function buildSafeTelHref(rawPhone: string | null): string | null {
  if (!rawPhone) return null;
  const cleaned = rawPhone.replace(/[^\d+]/g, '');
  if (cleaned.replace(/\D/g, '').length < 7) return null;
  return `tel:${cleaned}`;
}

export function StaffQueuePage() {
  const { user } = useAuth();
  const [scope, setScope] = useState<QueueScope>('today');
  const [search, setSearch] = useState('');
  const [appointments, setAppointments] = useState<StaffAppointmentItem[]>([]);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [todayDate, setTodayDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const isPrivileged = user?.role === 'owner' || user?.role === 'doctor';
  const permissions = user?.permissions ?? [];
  const canMarkArrived = isPrivileged || permissions.includes('mark_arrived');
  const canMarkCompleted = isPrivileged || permissions.includes('mark_completed');

  const loadQueue = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await staffApi.getAppointments(scope, search, signal);
        if (signal?.aborted) return;
        setAppointments(res.appointments);
        setTimezone(res.timezone || 'Asia/Kolkata');
        setTodayDate(res.date || '');
      } catch (err) {
        if (signal?.aborted) return;
        setAppointments([]);
        if (err instanceof ApiError) {
          setError(
            err.statusCode === 403
              ? err.message || 'Access denied. Please contact the clinic owner.'
              : err.message
          );
        } else {
          setError('Unable to load appointments right now. Please try again.');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [scope, search]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadQueue(controller.signal);
    return () => controller.abort();
  }, [loadQueue]);

  const handleStatusUpdate = async (
    apptId: string,
    nextStatus: 'arrived' | 'completed'
  ) => {
    setUpdatingId(apptId);
    setError(null);
    setSuccess(null);
    try {
      await staffApi.updateStatus(apptId, nextStatus);
      setSuccess(
        nextStatus === 'arrived'
          ? 'Patient marked as arrived.'
          : 'Consultation marked as completed.'
      );
      await loadQueue();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to update appointment status. Please try again.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <StaffHeader
        title={scope === 'today' ? "Today's Appointments" : 'Upcoming Appointments'}
        description={
          todayDate
            ? `Minimal front-desk check-in list (${timezone} · ${formatDisplayDate(todayDate)}).`
            : 'Simple front-desk view to check in arriving patients and keep visits on schedule.'
        }
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => void loadQueue()}
          >
            Refresh
          </Button>
        }
      />

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
        >
          <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-start gap-2.5"
        >
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{success}</span>
        </div>
      )}

      {/* Toggle Tabs & Simple Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Appointment schedule view"
          className="inline-flex rounded-lg bg-slate-100 p-1 gap-1 self-start"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'today'}
            onClick={() => setScope('today')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
              scope === 'today'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            )}
          >
            Today&apos;s Appointments
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'upcoming'}
            onClick={() => setScope('upcoming')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
              scope === 'upcoming'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            )}
          >
            Upcoming
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search by patient name or phone"
            placeholder="Search name or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-10 rounded-lg border border-[#E2E8F0] bg-white pl-9 pr-3 text-sm focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
          />
        </div>
      </div>

      {/* Appointments List */}
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : appointments.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" />}
          title={
            scope === 'today'
              ? 'No visits scheduled for today'
              : 'No upcoming visits scheduled'
          }
          description={
            search.trim()
              ? 'No appointments match your search. Try clearing the search box.'
              : scope === 'today'
                ? 'Confirmed appointments and walk-in visits for today will appear here for quick check-in.'
                : 'Future confirmed appointments will appear here automatically once booked.'
          }
        />
      ) : (
        <div className="space-y-3">
          {appointments.map((appt) => {
            const busy = updatingId === appt.id;
            const telHref = buildSafeTelHref(appt.patientPhone);
            const whatsappHref = buildWhatsAppUrl(appt.patientPhone);
            const showArrivedBtn = appt.status === 'confirmed' && canMarkArrived;
            const showCompletedBtn = appt.status === 'arrived' && canMarkCompleted;

            return (
              <Card key={appt.id} padding="md">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F766E]">
                        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {appt.startTime} – {appt.endTime}
                      </span>
                      {scope === 'upcoming' && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                          <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          {formatDisplayDate(appt.date)}
                        </span>
                      )}
                      <Badge status={appt.status} />
                    </div>

                    <p className="text-base font-semibold text-slate-900 truncate">
                      {appt.patientName}
                    </p>

                    <p className="text-xs text-slate-600">
                      {appt.serviceName} · {appt.doctorName}
                    </p>

                    {appt.patientPhone && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="text-xs font-medium text-slate-700">
                          {appt.patientPhone}
                        </span>
                        {telHref && (
                          <a
                            href={telHref}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                          >
                            <Phone className="h-3 w-3 text-[#0F766E]" aria-hidden="true" />
                            Call
                          </a>
                        )}
                        {whatsappHref && (
                          <a
                            href={whatsappHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 transition-colors"
                          >
                            <MessageCircle className="h-3 w-3" aria-hidden="true" />
                            WhatsApp
                          </a>
                        )}
                      </div>
                    )}
                  </div>

                  {(showArrivedBtn || showCompletedBtn) && (
                    <div className="flex items-center gap-2 shrink-0">
                      {showArrivedBtn && (
                        <Button
                          type="button"
                          size="sm"
                          loading={busy}
                          onClick={() => void handleStatusUpdate(appt.id, 'arrived')}
                        >
                          Mark Arrived
                        </Button>
                      )}
                      {showCompletedBtn && (
                        <Button
                          type="button"
                          size="sm"
                          loading={busy}
                          onClick={() => void handleStatusUpdate(appt.id, 'completed')}
                        >
                          Mark Completed
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function StaffWalkInPage() {
  return (
    <div>
      <StaffHeader
        title="Walk-in Registration"
        description="Register a patient arriving directly at reception."
      />
      <EmptyState
        icon={<UserPlus className="h-6 w-6" />}
        title="No walk-in slots available right now"
        description="Walk-in registration becomes active once the clinic owner publishes doctors, services, and consultation timings."
      />
    </div>
  );
}

export function StaffPatientsPage() {
  return (
    <div>
      <StaffHeader
        title="Patient Lookup"
        description="Minimal contact lookup for front-desk check-in."
      />
      <EmptyState
        icon={<Users className="h-6 w-6" />}
        title="No patient contact entries yet"
        description="Only basic check-in details are shown to front-desk staff. Full history, settings, and clinic controls are restricted to clinic owners."
      />
    </div>
  );
}
