import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Skeleton,
} from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { api, ApiError } from '../../lib/api';
import { BookAppointmentPage } from '../public/BookAppointmentPage';
import type {
  AvailabilitySlot,
  PatientAppointmentItem,
  PatientProfile,
} from '../../types';
import { cn } from '../../utils/cn';
import {
  addDaysToDateString,
  formatDisplayDate,
  getTodayInTimezone,
} from '../../utils/dateTime';
import {
  extractFieldErrors,
  normalizePhone,
  patientProfileSchema,
} from '../../utils/validation';
import type { PatientProfileFormValues } from '../../utils/validation';

const RESCHEDULE_MAX_ADVANCE_DAYS = 30;
const SLOT_CONFLICT_CODES = new Set([
  'SLOT_ALREADY_BOOKED',
  'SLOT_UNAVAILABLE',
  'DAILY_LIMIT_REACHED',
  'SCHEDULE_NOT_CONFIGURED',
]);

function PatientHeader({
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

function formatIsoDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(parsed);
}

function canPatientModifyAppointment(appt: PatientAppointmentItem): boolean {
  return appt.status === 'pending' || appt.status === 'confirmed';
}

type AppointmentsTab = 'upcoming' | 'history';

function AppointmentCard({
  appointment,
  isUpcoming,
  onRequestCancel,
  onRequestReschedule,
}: {
  appointment: PatientAppointmentItem;
  isUpcoming: boolean;
  onRequestCancel: (appt: PatientAppointmentItem) => void;
  onRequestReschedule: (appt: PatientAppointmentItem) => void;
}) {
  const modifiable = isUpcoming && canPatientModifyAppointment(appointment);

  return (
    <Card padding="md" className="transition-colors hover:border-slate-300">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="h-10 w-10 rounded-lg bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0 mt-0.5">
            <Stethoscope className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-900 truncate">
                {appointment.serviceName}
              </h3>
              <Badge status={appointment.status} />
            </div>
            <p className="text-xs font-medium text-slate-700">
              {appointment.doctorName}
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {formatDisplayDate(appointment.date)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                {appointment.startTime} – {appointment.endTime} ({appointment.durationMinutes} min)
              </span>
            </div>
            {appointment.notes && (
              <p className="text-xs text-slate-500 pt-1">
                Note: {appointment.notes}
              </p>
            )}
          </div>
        </div>

        {modifiable && (
          <div className="flex items-center gap-2 shrink-0 sm:self-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onRequestReschedule(appointment)}
            >
              Reschedule
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
              onClick={() => onRequestCancel(appointment)}
            >
              Cancel
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function PatientAppointmentsView({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<AppointmentsTab>('upcoming');
  const [upcoming, setUpcoming] = useState<PatientAppointmentItem[]>([]);
  const [history, setHistory] = useState<PatientAppointmentItem[]>([]);
  const [timezone, setTimezone] = useState('Asia/Kolkata');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Cancel modal state
  const [cancelTarget, setCancelTarget] = useState<PatientAppointmentItem | null>(
    null
  );
  const [cancelReason, setCancelReason] = useState('');
  const [cancelSubmitting, setCancelSubmitting] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] =
    useState<PatientAppointmentItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleSlots, setRescheduleSlots] = useState<AvailabilitySlot[]>([]);
  const [rescheduleSlotsConfigured, setRescheduleSlotsConfigured] = useState(true);
  const [rescheduleSlotsLoading, setRescheduleSlotsLoading] = useState(false);
  const [rescheduleSlotsError, setRescheduleSlotsError] = useState<string | null>(
    null
  );
  const [selectedNewSlot, setSelectedNewSlot] =
    useState<AvailabilitySlot | null>(null);
  const [rescheduleSubmitting, setRescheduleSubmitting] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  const todayInTz = useMemo(() => getTodayInTimezone(timezone), [timezone]);
  const maxRescheduleDate = useMemo(
    () => addDaysToDateString(todayInTz, RESCHEDULE_MAX_ADVANCE_DAYS),
    [todayInTz]
  );

  const loadAppointments = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getPatientAppointments();
      setUpcoming(res.upcoming);
      setHistory(res.history);
      if (res.timezone) setTimezone(res.timezone);
    } catch (err) {
      setLoadError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load your appointments right now. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAppointments();
  }, [loadAppointments]);

  const fetchRescheduleAvailability = useCallback(
    async (
      appt: PatientAppointmentItem,
      date: string,
      signal?: AbortSignal
    ) => {
      if (!date) return;
      setRescheduleSlotsLoading(true);
      setRescheduleSlotsError(null);
      try {
        const res = await api.getAvailability(
          { doctorId: appt.doctorId, serviceId: appt.serviceId, date },
          signal
        );
        if (signal?.aborted) return;
        setRescheduleSlotsConfigured(res.configured);
        setRescheduleSlots(res.slots);
        setSelectedNewSlot((current) => {
          if (!current) return null;
          const match = res.slots.find(
            (s) => s.startTime === current.startTime && s.available
          );
          return match ?? null;
        });
      } catch (err) {
        if (signal?.aborted) return;
        setRescheduleSlots([]);
        setRescheduleSlotsError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load available time slots.'
        );
      } finally {
        if (!signal?.aborted) {
          setRescheduleSlotsLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!rescheduleTarget || !rescheduleDate) return;
    const controller = new AbortController();
    void fetchRescheduleAvailability(
      rescheduleTarget,
      rescheduleDate,
      controller.signal
    );
    return () => controller.abort();
  }, [fetchRescheduleAvailability, rescheduleDate, rescheduleTarget]);

  const openCancelModal = (appt: PatientAppointmentItem) => {
    setBannerSuccess(null);
    setCancelTarget(appt);
    setCancelReason('');
    setCancelError(null);
  };

  const closeCancelModal = () => {
    if (cancelSubmitting) return;
    setCancelTarget(null);
    setCancelReason('');
    setCancelError(null);
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget || cancelSubmitting) return;
    setCancelSubmitting(true);
    setCancelError(null);
    try {
      await api.cancelAppointment(
        cancelTarget.apptId,
        cancelReason.trim() || undefined
      );
      setCancelTarget(null);
      setCancelReason('');
      setBannerSuccess('Your appointment has been cancelled.');
      await loadAppointments();
    } catch (err) {
      setCancelError(
        err instanceof ApiError
          ? err.message
          : 'Unable to cancel this appointment right now.'
      );
    } finally {
      setCancelSubmitting(false);
    }
  };

  const openRescheduleModal = (appt: PatientAppointmentItem) => {
    setBannerSuccess(null);
    const initialDate = appt.date >= todayInTz ? appt.date : todayInTz;
    setRescheduleTarget(appt);
    setRescheduleDate(initialDate);
    setRescheduleSlots([]);
    setRescheduleSlotsConfigured(true);
    setRescheduleSlotsError(null);
    setSelectedNewSlot(null);
    setRescheduleError(null);
  };

  const closeRescheduleModal = () => {
    if (rescheduleSubmitting) return;
    setRescheduleTarget(null);
    setRescheduleDate('');
    setRescheduleSlots([]);
    setSelectedNewSlot(null);
    setRescheduleError(null);
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget || !selectedNewSlot || rescheduleSubmitting) return;
    setRescheduleSubmitting(true);
    setRescheduleError(null);
    try {
      await api.rescheduleAppointment(rescheduleTarget.apptId, {
        date: rescheduleDate,
        startTime: selectedNewSlot.startTime,
      });
      setRescheduleTarget(null);
      setSelectedNewSlot(null);
      setBannerSuccess(
        `Your appointment has been rescheduled to ${formatDisplayDate(rescheduleDate)} at ${selectedNewSlot.startTime}.`
      );
      await loadAppointments();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.statusCode === 409 || SLOT_CONFLICT_CODES.has(err.code)) {
          setRescheduleError(
            err.message ||
              'That slot was just booked. Your original appointment is unchanged — please select another available time.'
          );
          setSelectedNewSlot(null);
          void fetchRescheduleAvailability(rescheduleTarget, rescheduleDate);
          return;
        }
        setRescheduleError(err.message);
      } else {
        setRescheduleError(
          'Unable to reschedule right now. Your original appointment remains unchanged.'
        );
      }
    } finally {
      setRescheduleSubmitting(false);
    }
  };

  const totalAppointments = upcoming.length + history.length;
  const visibleList = activeTab === 'upcoming' ? upcoming : history;

  return (
    <div className="space-y-6">
      <PatientHeader
        title={title}
        description={description}
        action={
          <Link
            to="/book"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#0D9488] transition-colors shrink-0"
          >
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            Book Appointment
          </Link>
        }
      />

      {bannerSuccess && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-start gap-2.5"
        >
          <CheckCircle2
            className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{bannerSuccess}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-10 w-64 rounded-lg" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
      ) : loadError ? (
        <Card padding="lg" className="space-y-4">
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
          >
            <AlertCircle
              className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{loadError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadAppointments()}
          >
            Retry
          </Button>
        </Card>
      ) : totalAppointments === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-6 w-6" />}
          title="No appointments yet"
          description="Your upcoming and past clinic visits will appear here once you book an appointment."
          action={{
            label: 'Book Appointment',
            onClick: () => navigate('/book'),
          }}
        />
      ) : (
        <div className="space-y-4">
          {/* Tabs */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div
              role="tablist"
              aria-label="Appointment views"
              className="inline-flex rounded-lg bg-slate-100 p-1 gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'upcoming'}
                onClick={() => setActiveTab('upcoming')}
                className={cn(
                  'rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
                  activeTab === 'upcoming'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Upcoming Appointments ({upcoming.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'history'}
                onClick={() => setActiveTab('history')}
                className={cn(
                  'rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
                  activeTab === 'history'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                )}
              >
                Appointment History ({history.length})
              </button>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void loadAppointments()}
            >
              Refresh
            </Button>
          </div>

          {visibleList.length === 0 ? (
            <EmptyState
              icon={<CalendarDays className="h-6 w-6" />}
              title={
                activeTab === 'upcoming'
                  ? 'No upcoming appointments'
                  : 'No past appointments yet'
              }
              description={
                activeTab === 'upcoming'
                  ? 'You do not have any upcoming clinic visits scheduled right now.'
                  : 'Completed, cancelled, and past appointments will appear here.'
              }
              action={
                activeTab === 'upcoming'
                  ? {
                      label: 'Book Appointment',
                      onClick: () => navigate('/book'),
                    }
                  : undefined
              }
            />
          ) : (
            <div className="space-y-3">
              {visibleList.map((appt) => (
                <AppointmentCard
                  key={appt.apptId}
                  appointment={appt}
                  isUpcoming={activeTab === 'upcoming'}
                  onRequestCancel={openCancelModal}
                  onRequestReschedule={openRescheduleModal}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Cancel Appointment Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        title="Cancel Appointment"
        description={
          cancelTarget
            ? `Cancel ${cancelTarget.serviceName} with ${cancelTarget.doctorName} on ${formatDisplayDate(cancelTarget.date)} at ${cancelTarget.startTime}?`
            : undefined
        }
        confirmLabel="Cancel Appointment"
        cancelLabel="Keep Appointment"
        confirmVariant="danger"
        loading={cancelSubmitting}
        onConfirm={() => void handleConfirmCancel()}
        onClose={closeCancelModal}
      >
        <div className="space-y-3">
          {cancelError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-800 flex items-start gap-2"
            >
              <AlertCircle
                className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{cancelError}</span>
            </div>
          )}
          <div className="space-y-1.5">
            <label
              htmlFor="cancel-reason"
              className="block text-xs font-medium text-slate-700"
            >
              Reason (Optional)
            </label>
            <textarea
              id="cancel-reason"
              rows={2}
              maxLength={200}
              placeholder="Optional note for the clinic"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
            />
          </div>
          <p className="text-xs text-slate-500">
            Cancelling immediately releases this slot so another patient can book
            it. Clinic cancellation grace rules may apply close to your visit time.
          </p>
        </div>
      </Modal>

      {/* Reschedule Appointment Modal */}
      <Modal
        open={Boolean(rescheduleTarget)}
        title="Reschedule Appointment"
        description={
          rescheduleTarget
            ? `Move ${rescheduleTarget.serviceName} with ${rescheduleTarget.doctorName}. Your current visit (${formatDisplayDate(rescheduleTarget.date)} at ${rescheduleTarget.startTime}) stays active until the new slot is confirmed.`
            : undefined
        }
        confirmLabel="Confirm New Time"
        cancelLabel="Keep Current Time"
        loading={rescheduleSubmitting}
        onConfirm={
          selectedNewSlot ? () => void handleConfirmReschedule() : undefined
        }
        onClose={closeRescheduleModal}
      >
        <div className="space-y-4">
          {rescheduleError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs leading-relaxed text-rose-800 flex items-start gap-2"
            >
              <AlertCircle
                className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{rescheduleError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="reschedule-date"
              className="block text-xs font-medium text-slate-700"
            >
              Select New Date
            </label>
            <input
              id="reschedule-date"
              type="date"
              min={todayInTz}
              max={maxRescheduleDate}
              value={rescheduleDate}
              onChange={(e) => {
                const next = e.target.value;
                if (!next) return;
                const clamped =
                  next < todayInTz
                    ? todayInTz
                    : next > maxRescheduleDate
                      ? maxRescheduleDate
                      : next;
                setRescheduleDate(clamped);
                setSelectedNewSlot(null);
                setRescheduleError(null);
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700">
              Available Time Slots ({timezone})
            </p>
            {rescheduleSlotsLoading ? (
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <Skeleton key={idx} className="h-9 w-full rounded-lg" />
                ))}
              </div>
            ) : rescheduleSlotsError ? (
              <p className="text-xs text-rose-700">{rescheduleSlotsError}</p>
            ) : !rescheduleSlotsConfigured || rescheduleSlots.length === 0 ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-4 text-center text-xs text-slate-600">
                No slots available on this date. Please choose another day.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                {rescheduleSlots.map((slot) => {
                  const isCurrentSlot =
                    rescheduleTarget?.date === rescheduleDate &&
                    rescheduleTarget?.startTime === slot.startTime;
                  const disabled = !slot.available || isCurrentSlot;
                  const isSelected =
                    selectedNewSlot?.startTime === slot.startTime && !disabled;

                  return (
                    <button
                      key={slot.startTime}
                      type="button"
                      disabled={disabled}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setSelectedNewSlot(slot);
                        setRescheduleError(null);
                      }}
                      className={cn(
                        'rounded-lg border px-2 py-2 text-xs font-medium transition-colors text-center',
                        disabled
                          ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                          : isSelected
                            ? 'border-[#0F766E] bg-[#0F766E] text-white'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-[#0F766E] hover:bg-teal-50/50'
                      )}
                    >
                      {slot.startTime}
                      {isCurrentSlot && (
                        <span className="block text-[9px] font-normal">Current</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

export function PatientOverviewPage() {
  const { user } = useAuth();
  return (
    <PatientAppointmentsView
      title={user?.name ? `Welcome, ${user.name}` : 'My Appointments'}
      description="View your upcoming clinic visits, reschedule or cancel bookings, and review appointment history."
    />
  );
}

export function PatientAppointmentsPage() {
  return (
    <PatientAppointmentsView
      title="My Appointments"
      description="Manage upcoming consultations and review your complete appointment history."
    />
  );
}

export function PatientBookPage() {
  return <BookAppointmentPage embedded />;
}

export function PatientProfilePage() {
  const { user, setUser, logout } = useAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<PatientProfile | null>(null);
  const [values, setValues] = useState<PatientProfileFormValues>({
    name: user?.name ?? '',
    phone: user?.phone ?? '',
    email: user?.email ?? '',
  });
  const [errors, setErrors] = useState<
    Partial<Record<keyof PatientProfileFormValues, string>>
  >({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getPatientProfile();
      setProfile(res.profile);
      setValues({
        name: res.profile.name,
        phone: res.profile.phone ?? '',
        email: res.profile.email ?? '',
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setLoadError(err.message);
      } else {
        setLoadError('Unable to load your profile right now. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaveSuccess(null);
    setSaveError(null);

    const parsed = patientProfileSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      return;
    }

    setErrors({});
    setSaving(true);
    try {
      const res = await api.updatePatientProfile({
        name: parsed.data.name,
        phone: normalizePhone(parsed.data.phone),
        email: parsed.data.email ?? '',
      });
      setProfile(res.profile);
      setValues({
        name: res.profile.name,
        phone: res.profile.phone ?? '',
        email: res.profile.email ?? '',
      });
      if (user) {
        setUser({
          ...user,
          name: res.profile.name,
          phone: res.profile.phone ?? undefined,
          email: res.profile.email ?? undefined,
        });
      }
      setSaveSuccess('Your contact details have been updated.');
    } catch (err) {
      if (err instanceof ApiError) {
        setSaveError(err.message);
      } else {
        setSaveError('Unable to save your profile changes. Please try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteError(null);
    setDeletingAccount(true);
    try {
      await api.deletePatientAccount();
      try {
        await logout();
      } catch {
        // Proceed with redirect even if client sign-out already cleared the session
      }
      setDeleteModalOpen(false);
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setDeleteError(err.message);
      } else {
        setDeleteError(
          'Unable to delete your account right now. Please try again.'
        );
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  const formattedConsent = formatIsoDateTime(profile?.consentAcceptedAt ?? null);
  const formattedUpdated = formatIsoDateTime(profile?.updatedAt ?? null);

  return (
    <div className="max-w-2xl space-y-6">
      <PatientHeader
        title="My Profile"
        description="Manage your name, mobile number, and optional email address for clinic reminders."
      />

      {loading ? (
        <Card padding="lg" className="space-y-4">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-36" />
        </Card>
      ) : loadError ? (
        <Card padding="lg" className="space-y-4">
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
          >
            <AlertCircle
              className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{loadError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            onClick={() => void loadProfile()}
          >
            Retry
          </Button>
        </Card>
      ) : (
        <Card padding="lg">
          {saveError && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-relaxed text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle
                className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{saveError}</span>
            </div>
          )}

          {saveSuccess && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs leading-relaxed text-emerald-900 flex items-start gap-2.5"
            >
              <CheckCircle2
                className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{saveSuccess}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <Input
              label="Full Name"
              name="name"
              autoComplete="name"
              required
              placeholder="Your full name"
              value={values.name}
              error={errors.name}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, name: e.target.value }));
                if (saveSuccess) setSaveSuccess(null);
              }}
            />

            <Input
              label="Mobile Number"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              placeholder="10-digit Indian or +919876543210"
              helperText="Used for appointment confirmations and reminders."
              value={values.phone}
              error={errors.phone}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, phone: e.target.value }));
                if (saveSuccess) setSaveSuccess(null);
              }}
            />

            <Input
              label="Email Address (Optional)"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              helperText="Optional. Leave blank if you prefer not to store an email address."
              value={values.email ?? ''}
              error={errors.email}
              onChange={(e) => {
                setValues((prev) => ({ ...prev, email: e.target.value }));
                if (saveSuccess) setSaveSuccess(null);
              }}
            />

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
              <Button type="submit" loading={saving}>
                Save Changes
              </Button>
              {formattedUpdated && (
                <span className="text-xs text-slate-500">
                  Last updated: {formattedUpdated}
                </span>
              )}
            </div>
          </form>
        </Card>
      )}

      <Card padding="md" className="bg-slate-50/70">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-lg bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5 text-xs leading-relaxed text-slate-700">
            <h2 className="text-sm font-semibold text-slate-900">
              DPDP Privacy Notice &amp; Consent
            </h2>
            <p>
              In line with India&apos;s Digital Personal Data Protection (DPDP) Act,
              this clinic collects only the minimum contact information needed for
              appointment scheduling and visit reminders (your name, mobile number,
              and optional email address). No medical records or diagnostic notes are
              stored in this portal.
            </p>
            {formattedConsent && (
              <p className="text-slate-600">
                Consent recorded on:{' '}
                <span className="font-medium text-slate-800">{formattedConsent}</span>
              </p>
            )}
          </div>
        </div>
      </Card>

      <Card padding="md" className="border-rose-200/80 bg-rose-50/30">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900">
              Delete My Account
            </h2>
            <p className="text-xs leading-relaxed text-slate-600">
              Permanently remove your profile contact details and anonymize your
              personal information on past clinic bookings.
            </p>
          </div>
          <Button
            type="button"
            variant="danger"
            size="sm"
            leftIcon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
            onClick={() => {
              setDeleteError(null);
              setDeleteModalOpen(true);
            }}
            className="shrink-0"
          >
            Delete My Account
          </Button>
        </div>
      </Card>

      <Modal
        open={deleteModalOpen}
        onClose={() => {
          if (!deletingAccount) {
            setDeleteModalOpen(false);
            setDeleteError(null);
          }
        }}
        title="Delete your patient account?"
        description="This action permanently removes your contact profile and cannot be undone."
        confirmLabel="Yes, Delete My Account"
        cancelLabel="Keep Account"
        confirmVariant="danger"
        loading={deletingAccount}
        onConfirm={() => void handleDeleteAccount()}
      >
        <div className="space-y-3 text-xs leading-relaxed text-slate-700">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <p className="font-semibold text-slate-900">What will be removed:</p>
            <ul className="list-disc pl-4 space-y-1 text-slate-700">
              <li>
                Your patient profile (name, mobile number, and optional email
                address) will be permanently deleted.
              </li>
              <li>
                Your portal sign-in session will be ended immediately.
              </li>
            </ul>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2">
            <p className="font-semibold text-slate-900">
              What will be anonymized for clinic schedule records:
            </p>
            <ul className="list-disc pl-4 space-y-1 text-slate-700">
              <li>
                Existing appointment dates, times, and statuses remain on the
                doctor&apos;s schedule so clinic slots stay accurate.
              </li>
              <li>
                Your name is replaced with{' '}
                <span className="font-medium text-slate-900">
                  &ldquo;Deleted Patient&rdquo;
                </span>{' '}
                and your mobile number and visit notes are removed from those
                records.
              </li>
            </ul>
          </div>

          {deleteError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle
                className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{deleteError}</span>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
