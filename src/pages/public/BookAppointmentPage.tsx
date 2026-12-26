import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  Stethoscope,
  UserCheck,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, Skeleton } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { usePublicClinic } from '../../hooks/usePublicClinic';
import { api, ApiError } from '../../lib/api';
import type {
  AppointmentMutationRecord,
  AvailabilitySlot,
} from '../../types';
import type { PublicDoctor, PublicService } from '../../types/public';
import { cn } from '../../utils/cn';
import {
  addDaysToDateString,
  formatDisplayDate,
  getTodayInTimezone,
} from '../../utils/dateTime';

const PENDING_BOOKING_STORAGE_KEY = 'clinicflow_pending_booking';
const DEFAULT_MAX_ADVANCE_DAYS = 30;
const LICENCE_BLOCK_CODES = new Set([
  'LICENCE_EXPIRED',
  'LICENCE_SUSPENDED',
  'LICENCE_PENDING_ACTIVATION',
]);
const SLOT_CONFLICT_CODES = new Set([
  'SLOT_ALREADY_BOOKED',
  'SLOT_UNAVAILABLE',
  'DAILY_LIMIT_REACHED',
  'SCHEDULE_NOT_CONFIGURED',
]);

interface PendingBookingSelection {
  serviceId?: string;
  doctorId?: string;
  date?: string;
  startTime?: string;
}

type BookingStep = 1 | 2 | 3 | 4;

const STEP_LABELS: Array<{ step: BookingStep; label: string }> = [
  { step: 1, label: 'Service' },
  { step: 2, label: 'Doctor' },
  { step: 3, label: 'Date & Time' },
  { step: 4, label: 'Confirm' },
];

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cf-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function readStoredSelection(): PendingBookingSelection {
  try {
    const raw = window.sessionStorage.getItem(PENDING_BOOKING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const record = parsed as Record<string, unknown>;
    return {
      serviceId: typeof record.serviceId === 'string' ? record.serviceId : undefined,
      doctorId: typeof record.doctorId === 'string' ? record.doctorId : undefined,
      date: typeof record.date === 'string' ? record.date : undefined,
      startTime: typeof record.startTime === 'string' ? record.startTime : undefined,
    };
  } catch {
    return {};
  }
}

function writeStoredSelection(selection: PendingBookingSelection): void {
  try {
    window.sessionStorage.setItem(
      PENDING_BOOKING_STORAGE_KEY,
      JSON.stringify(selection)
    );
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function clearStoredSelection(): void {
  try {
    window.sessionStorage.removeItem(PENDING_BOOKING_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function formatTimeRange(startTime: string, endTime: string): string {
  return `${startTime} – ${endTime}`;
}

export interface BookAppointmentPageProps {
  embedded?: boolean;
}

export function BookAppointmentPage({
  embedded = false,
}: BookAppointmentPageProps) {
  const { user, loading: authLoading } = useAuth();
  const { profile, doctors, services, loading: clinicLoading, error: clinicError, refresh } =
    usePublicClinic();
  const [searchParams, setSearchParams] = useSearchParams();

  const timezone = profile?.timezone || 'Asia/Kolkata';
  const todayInTz = useMemo(() => getTodayInTimezone(timezone), [timezone]);
  const maxDate = useMemo(
    () => addDaysToDateString(todayInTz, DEFAULT_MAX_ADVANCE_DAYS),
    [todayInTz]
  );

  // Restore initial selection from URL query params, falling back to sessionStorage
  const initialSelection = useMemo<PendingBookingSelection>(() => {
    const stored = readStoredSelection();
    return {
      serviceId: searchParams.get('serviceId') || stored.serviceId,
      doctorId: searchParams.get('doctorId') || stored.doctorId,
      date: searchParams.get('date') || stored.date,
      startTime: searchParams.get('startTime') || stored.startTime,
    };
    // Intentionally compute once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [step, setStep] = useState<BookingStep>(1);
  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    initialSelection.serviceId ?? ''
  );
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>(
    initialSelection.doctorId ?? ''
  );
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (
      initialSelection.date &&
      /^\d{4}-\d{2}-\d{2}$/.test(initialSelection.date) &&
      initialSelection.date >= todayInTz
    ) {
      return initialSelection.date;
    }
    return todayInTz;
  });
  const [selectedSlot, setSelectedSlot] = useState<AvailabilitySlot | null>(null);
  const [pendingStartTime, setPendingStartTime] = useState<string | null>(
    initialSelection.startTime ?? null
  );
  const [notes, setNotes] = useState('');

  // Availability fetch state
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [slotsConfigured, setSlotsConfigured] = useState<boolean>(true);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [slotsTimezone, setSlotsTimezone] = useState<string>(timezone);

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [licenceBlockedMessage, setLicenceBlockedMessage] = useState<string | null>(
    null
  );
  const [confirmation, setConfirmation] =
    useState<AppointmentMutationRecord | null>(null);

  // Idempotency key pinned to the exact selection fingerprint; regenerated when selection changes
  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const selectedService: PublicService | undefined = useMemo(
    () => services.find((s) => s.serviceId === selectedServiceId),
    [services, selectedServiceId]
  );

  const selectedDoctor: PublicDoctor | undefined = useMemo(
    () => doctors.find((d) => d.doctorId === selectedDoctorId),
    [doctors, selectedDoctorId]
  );

  // Keep query params cleanly synced whenever selection changes (excluding confirmed state)
  useEffect(() => {
    if (confirmation) return;
    const next = new URLSearchParams();
    if (selectedServiceId) next.set('serviceId', selectedServiceId);
    if (selectedDoctorId) next.set('doctorId', selectedDoctorId);
    if (selectedDate) next.set('date', selectedDate);
    if (selectedSlot?.startTime) next.set('startTime', selectedSlot.startTime);

    writeStoredSelection({
      serviceId: selectedServiceId || undefined,
      doctorId: selectedDoctorId || undefined,
      date: selectedDate || undefined,
      startTime: selectedSlot?.startTime || pendingStartTime || undefined,
    });

    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [
    confirmation,
    pendingStartTime,
    searchParams,
    selectedDate,
    selectedDoctorId,
    selectedServiceId,
    selectedSlot,
    setSearchParams,
  ]);

  // Auto-select doctor when exactly one active doctor exists; jump ahead when URL/session restores selections
  const hydratedRef = useRef(false);
  useEffect(() => {
    if (clinicLoading) return;

    if (doctors.length === 1 && !selectedDoctorId) {
      setSelectedDoctorId(doctors[0].doctorId);
    }

    if (hydratedRef.current) return;
    hydratedRef.current = true;

    const validService = services.some((s) => s.serviceId === selectedServiceId);
    const effectiveDoctorId =
      selectedDoctorId || (doctors.length === 1 ? doctors[0].doctorId : '');
    const validDoctor = doctors.some((d) => d.doctorId === effectiveDoctorId);

    if (selectedServiceId && !validService) {
      setSelectedServiceId('');
    }
    if (selectedDoctorId && !validDoctor) {
      setSelectedDoctorId(doctors.length === 1 ? doctors[0].doctorId : '');
    }

    if (validService && validDoctor) {
      setStep(3);
    } else if (validService) {
      setStep(2);
    }
  }, [clinicLoading, doctors, selectedDoctorId, selectedServiceId, services]);

  const fetchAvailability = useCallback(
    async (
      doctorId: string,
      serviceId: string,
      date: string,
      signal?: AbortSignal
    ) => {
      if (!doctorId || !serviceId || !date) return;
      setSlotsLoading(true);
      setSlotsError(null);
      try {
        const res = await api.getAvailability(
          { doctorId, serviceId, date },
          signal
        );
        if (signal?.aborted) return;
        setSlotsConfigured(res.configured);
        setSlots(res.slots);
        if (res.timezone) setSlotsTimezone(res.timezone);

        // If returning from login with a preselected startTime, re-select if still available
        if (pendingStartTime) {
          const matched = res.slots.find(
            (slot) => slot.startTime === pendingStartTime && slot.available
          );
          if (matched) {
            setSelectedSlot(matched);
            setStep((prev) => (prev === 3 ? 4 : prev));
          } else {
            setSelectedSlot(null);
          }
          setPendingStartTime(null);
        } else {
          setSelectedSlot((current) => {
            if (!current) return null;
            const updated = res.slots.find(
              (s) => s.startTime === current.startTime && s.available
            );
            return updated ?? null;
          });
        }
      } catch (err) {
        if (signal?.aborted) return;
        setSlots([]);
        setSlotsError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load available slots right now. Please try again.'
        );
      } finally {
        if (!signal?.aborted) {
          setSlotsLoading(false);
        }
      }
    },
    [pendingStartTime]
  );

  // Load slots whenever the user enters Step 3/4 or changes doctor/service/date
  useEffect(() => {
    if (
      confirmation ||
      (step !== 3 && step !== 4) ||
      !selectedDoctorId ||
      !selectedServiceId ||
      !selectedDate
    ) {
      return;
    }
    const controller = new AbortController();
    void fetchAvailability(
      selectedDoctorId,
      selectedServiceId,
      selectedDate,
      controller.signal
    );
    return () => controller.abort();
  }, [
    confirmation,
    fetchAvailability,
    selectedDate,
    selectedDoctorId,
    selectedServiceId,
    step,
  ]);

  const getAttemptIdempotencyKey = useCallback((): string => {
    const fingerprint = `${selectedServiceId}|${selectedDoctorId}|${selectedDate}|${selectedSlot?.startTime ?? ''}`;
    if (!idempotencyRef.current || idempotencyRef.current.fingerprint !== fingerprint) {
      idempotencyRef.current = {
        fingerprint,
        key: createIdempotencyKey(),
      };
    }
    return idempotencyRef.current.key;
  }, [selectedDate, selectedDoctorId, selectedServiceId, selectedSlot]);

  const handleSelectService = (serviceId: string) => {
    if (serviceId !== selectedServiceId) {
      setSelectedServiceId(serviceId);
      setSelectedSlot(null);
      setSlots([]);
      setSubmitError(null);
      idempotencyRef.current = null;
    }
    if (doctors.length === 1) {
      setSelectedDoctorId(doctors[0].doctorId);
      setStep(3);
    } else {
      setStep(2);
    }
  };

  const handleSelectDoctor = (doctorId: string) => {
    if (doctorId !== selectedDoctorId) {
      setSelectedDoctorId(doctorId);
      setSelectedSlot(null);
      setSlots([]);
      setSubmitError(null);
      idempotencyRef.current = null;
    }
    setStep(3);
  };

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) return;
    const clamped =
      nextDate < todayInTz
        ? todayInTz
        : nextDate > maxDate
          ? maxDate
          : nextDate;
    setSelectedDate(clamped);
    setSelectedSlot(null);
    setSubmitError(null);
    idempotencyRef.current = null;
  };

  const handleSelectSlot = (slot: AvailabilitySlot) => {
    if (!slot.available) return;
    setSelectedSlot(slot);
    setSubmitError(null);
    setLicenceBlockedMessage(null);
    idempotencyRef.current = null;
  };

  const handleConfirmBooking = async () => {
    if (!selectedService || !selectedDoctor || !selectedSlot || submitting) {
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setLicenceBlockedMessage(null);

    try {
      const idempotencyKey = getAttemptIdempotencyKey();
      const res = await api.createAppointment({
        doctorId: selectedDoctor.doctorId,
        serviceId: selectedService.serviceId,
        date: selectedDate,
        startTime: selectedSlot.startTime,
        idempotencyKey,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      clearStoredSelection();
      idempotencyRef.current = null;
      setConfirmation(res.appointment);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.statusCode === 403 && LICENCE_BLOCK_CODES.has(err.code)) {
          setLicenceBlockedMessage(
            'Online booking is temporarily unavailable right now. Please contact the clinic directly to schedule your visit.'
          );
          return;
        }
        if (err.statusCode === 409 || SLOT_CONFLICT_CODES.has(err.code)) {
          setSubmitError(
            err.message ||
              'This time slot was just booked. Please select another available time.'
          );
          setSelectedSlot(null);
          idempotencyRef.current = null;
          setStep(3);
          void fetchAvailability(
            selectedDoctor.doctorId,
            selectedService.serviceId,
            selectedDate
          );
          return;
        }
        setSubmitError(err.message);
      } else {
        setSubmitError(
          'Unable to complete your booking right now. Please try again.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleBookAnother = () => {
    setConfirmation(null);
    setSelectedSlot(null);
    setNotes('');
    setSubmitError(null);
    setLicenceBlockedMessage(null);
    idempotencyRef.current = null;
    clearStoredSelection();
    setStep(1);
  };

  const currentBookingUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (selectedServiceId) params.set('serviceId', selectedServiceId);
    if (selectedDoctorId) params.set('doctorId', selectedDoctorId);
    if (selectedDate) params.set('date', selectedDate);
    if (selectedSlot?.startTime) params.set('startTime', selectedSlot.startTime);
    const qs = params.toString();
    return qs ? `/book?${qs}` : '/book';
  }, [selectedDate, selectedDoctorId, selectedServiceId, selectedSlot]);

  const wrapperClass = embedded
    ? 'max-w-3xl space-y-6'
    : 'mx-auto max-w-3xl px-4 sm:px-6 py-10 sm:py-12 space-y-6';

  if (confirmation) {
    const endHourMin = selectedSlot?.endTime ?? '';
    return (
      <div className={wrapperClass}>
        <Card padding="lg" className="text-center sm:text-left">
          <div className="flex flex-col sm:flex-row sm:items-start gap-4">
            <div className="mx-auto sm:mx-0 h-12 w-12 rounded-full bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="flex-1 space-y-4">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  Appointment Confirmed
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  Your consultation request has been recorded. You can view,
                  reschedule, or cancel it anytime from your patient portal.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-left space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Status</span>
                  <Badge status={confirmation.status} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Reference</span>
                  <span className="font-mono text-xs font-medium text-slate-800">
                    {confirmation.apptId}
                  </span>
                </div>
                {selectedService && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">Service</span>
                    <span className="font-medium text-slate-900">
                      {selectedService.name}
                    </span>
                  </div>
                )}
                {selectedDoctor && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">Doctor</span>
                    <span className="font-medium text-slate-900">
                      {selectedDoctor.name}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Date</span>
                  <span className="font-medium text-slate-900">
                    {formatDisplayDate(confirmation.date)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Time</span>
                  <span className="font-medium text-slate-900">
                    {endHourMin
                      ? formatTimeRange(confirmation.startTime, endHourMin)
                      : confirmation.startTime}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({confirmation.durationMinutes} min)
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-3 pt-1">
                <Link
                  to="/patient"
                  className="inline-flex items-center justify-center rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-[#0D9488] transition-colors"
                >
                  View My Appointments
                </Link>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBookAnother}
                >
                  Book Another Visit
                </Button>
              </div>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className={wrapperClass}>
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Book Appointment
        </h1>
        <p className="mt-1.5 text-sm text-slate-600">
          Choose a service, doctor, and available time slot in a few quick steps.
          Fees are payable at the clinic.
        </p>
      </div>

      {/* Step Indicator */}
      <nav aria-label="Booking steps">
        <ol className="grid grid-cols-4 gap-2">
          {STEP_LABELS.map(({ step: s, label }) => {
            const isActive = step === s;
            const isCompleted = step > s;
            const canNavigate =
              (s === 1) ||
              (s === 2 && Boolean(selectedService)) ||
              (s === 3 && Boolean(selectedService && selectedDoctor)) ||
              (s === 4 &&
                Boolean(selectedService && selectedDoctor && selectedSlot));
            return (
              <li key={s}>
                <button
                  type="button"
                  disabled={!canNavigate}
                  onClick={() => {
                    if (canNavigate) setStep(s);
                  }}
                  aria-current={isActive ? 'step' : undefined}
                  className={cn(
                    'w-full flex flex-col sm:flex-row items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 text-xs font-medium transition-colors',
                    isActive
                      ? 'border-[#0F766E] bg-teal-50/70 text-[#0F766E]'
                      : isCompleted
                        ? 'border-teal-200 bg-white text-slate-700 hover:bg-teal-50/40'
                        : 'border-slate-200 bg-white text-slate-400',
                    canNavigate ? 'cursor-pointer' : 'cursor-not-allowed'
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold shrink-0',
                      isActive
                        ? 'bg-[#0F766E] text-white'
                        : isCompleted
                          ? 'bg-teal-100 text-[#0F766E]'
                          : 'bg-slate-100 text-slate-400'
                    )}
                  >
                    {isCompleted ? <Check className="h-3 w-3" /> : s}
                  </span>
                  <span className="truncate">{label}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Inline error / licence alerts */}
      {licenceBlockedMessage && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-900 flex items-start gap-3"
        >
          <ShieldAlert
            className="h-5 w-5 text-amber-600 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div>
            <p className="font-medium">Booking temporarily unavailable</p>
            <p className="mt-0.5 text-xs text-amber-800">{licenceBlockedMessage}</p>
          </div>
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 flex items-start gap-3"
        >
          <AlertCircle
            className="h-5 w-5 text-rose-600 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <span>{submitError}</span>
        </div>
      )}

      {clinicLoading ? (
        <Card padding="lg" className="space-y-4">
          <Skeleton className="h-5 w-44" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </Card>
      ) : clinicError ? (
        <Card padding="lg" className="space-y-4">
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
          >
            <AlertCircle
              className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span>{clinicError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void refresh()}
          >
            Retry
          </Button>
        </Card>
      ) : (
        <>
          {/* Step 1: Select Service */}
          {step === 1 && (
            <Card padding="lg" className="space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  1. Select a Service
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Pick the consultation or service you need to book.
                </p>
              </div>

              {services.length === 0 ? (
                <EmptyState
                  icon={<Stethoscope className="h-6 w-6" />}
                  title="No consultation services published yet"
                  description="Online booking opens once the clinic owner adds consultation services and publishes clinic hours."
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {services.map((service) => {
                    const isSelected = service.serviceId === selectedServiceId;
                    return (
                      <button
                        key={service.serviceId}
                        type="button"
                        onClick={() => handleSelectService(service.serviceId)}
                        aria-pressed={isSelected}
                        className={cn(
                          'text-left rounded-xl border p-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2',
                          isSelected
                            ? 'border-[#0F766E] bg-teal-50/50 ring-1 ring-[#0F766E]'
                            : 'border-slate-200 bg-white hover:border-teal-300 hover:bg-slate-50/60'
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {service.name}
                          </h3>
                          {service.feeDisplay && (
                            <span className="text-xs font-semibold text-[#0F766E] shrink-0">
                              {service.feeDisplay}
                            </span>
                          )}
                        </div>
                        {service.description && (
                          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 line-clamp-2">
                            {service.description}
                          </p>
                        )}
                        <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{service.durationMinutes} min</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {/* Step 2: Select Doctor */}
          {step === 2 && (
            <Card padding="lg" className="space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    2. Select a Doctor
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    {selectedService
                      ? `For ${selectedService.name} (${selectedService.durationMinutes} min)`
                      : 'Choose your preferred doctor.'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon={<ArrowLeft className="h-4 w-4" />}
                  onClick={() => setStep(1)}
                >
                  Back
                </Button>
              </div>

              {doctors.length === 0 ? (
                <EmptyState
                  icon={<UserCheck className="h-6 w-6" />}
                  title="No doctors available yet"
                  description="Booking will be ready once the clinic owner adds active doctor profiles and consultation schedules."
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {doctors.map((doctor) => {
                    const isSelected = doctor.doctorId === selectedDoctorId;
                    return (
                      <button
                        key={doctor.doctorId}
                        type="button"
                        onClick={() => handleSelectDoctor(doctor.doctorId)}
                        aria-pressed={isSelected}
                        className={cn(
                          'text-left rounded-xl border p-4 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2',
                          isSelected
                            ? 'border-[#0F766E] bg-teal-50/50 ring-1 ring-[#0F766E]'
                            : 'border-slate-200 bg-white hover:border-teal-300 hover:bg-slate-50/60'
                        )}
                      >
                        <div className="flex items-start gap-3">
                          <div className="h-10 w-10 rounded-full bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0 overflow-hidden">
                            {doctor.photoUrl ? (
                              <img
                                src={doctor.photoUrl}
                                alt={doctor.name}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Stethoscope className="h-5 w-5" aria-hidden="true" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-slate-900 truncate">
                              {doctor.name}
                            </h3>
                            <p className="text-xs text-[#0F766E] font-medium truncate">
                              {doctor.specialization}
                            </p>
                            {doctor.qualifications && (
                              <p className="mt-1 text-xs text-slate-500 truncate">
                                {doctor.qualifications}
                              </p>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {/* Step 3: Pick Date & Slot */}
          {step === 3 && (
            <Card padding="lg" className="space-y-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    3. Choose Date &amp; Time
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    {selectedService?.name} · {selectedDoctor?.name}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon={<ArrowLeft className="h-4 w-4" />}
                  onClick={() => setStep(doctors.length === 1 ? 1 : 2)}
                >
                  Back
                </Button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="w-full sm:max-w-xs space-y-1.5">
                  <label
                    htmlFor="booking-date"
                    className="block text-sm font-medium text-slate-700"
                  >
                    Appointment Date
                  </label>
                  <input
                    id="booking-date"
                    type="date"
                    min={todayInTz}
                    max={maxDate}
                    value={selectedDate}
                    onChange={(e) => handleDateChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
                  />
                  <p className="text-xs text-slate-500">
                    Times shown in clinic timezone ({slotsTimezone}).
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() =>
                    void fetchAvailability(
                      selectedDoctorId,
                      selectedServiceId,
                      selectedDate
                    )
                  }
                  disabled={slotsLoading}
                >
                  Refresh slots
                </Button>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-slate-800">
                    Slots for {formatDisplayDate(selectedDate)}
                  </h3>
                  {slots.length > 0 && (
                    <span className="text-xs text-slate-500">
                      {slots.filter((s) => s.available).length} available
                    </span>
                  )}
                </div>

                {slotsLoading ? (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                    {Array.from({ length: 8 }).map((_, idx) => (
                      <Skeleton key={idx} className="h-11 w-full rounded-lg" />
                    ))}
                  </div>
                ) : slotsError ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-start gap-2.5"
                  >
                    <AlertCircle
                      className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{slotsError}</span>
                  </div>
                ) : !slotsConfigured ? (
                  <EmptyState
                    icon={<CalendarDays className="h-6 w-6" />}
                    title="Schedule not published yet"
                    description="Live time slots will appear here once the clinic owner configures working hours for this doctor."
                  />
                ) : slots.length === 0 ? (
                  <EmptyState
                    icon={<CalendarDays className="h-6 w-6" />}
                    title="No slots available on this date"
                    description="The clinic may be closed, on holiday, or past booking hours for this day. Try picking another date."
                  />
                ) : (
                  <div
                    className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
                    role="group"
                    aria-label="Available appointment time slots"
                  >
                    {slots.map((slot) => {
                      const isSelected =
                        selectedSlot?.startTime === slot.startTime &&
                        slot.available;
                      return (
                        <button
                          key={slot.startTime}
                          type="button"
                          disabled={!slot.available}
                          aria-pressed={isSelected}
                          onClick={() => handleSelectSlot(slot)}
                          className={cn(
                            'rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-1',
                            !slot.available
                              ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed line-through decoration-slate-300'
                              : isSelected
                                ? 'border-[#0F766E] bg-[#0F766E] text-white shadow-sm'
                                : 'border-slate-200 bg-white text-slate-800 hover:border-[#0F766E] hover:bg-teal-50/50'
                          )}
                        >
                          <span className="block">{slot.startTime}</span>
                          {!slot.available && (
                            <span className="block text-[10px] font-normal no-underline text-slate-400">
                              {slot.reason === 'daily_limit_reached'
                                ? 'Full'
                                : 'Booked'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end">
                <Button
                  type="button"
                  disabled={!selectedSlot}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                  onClick={() => setStep(4)}
                >
                  Continue to Review
                </Button>
              </div>
            </Card>
          )}

          {/* Step 4: Review & Confirm */}
          {step === 4 && selectedService && selectedDoctor && selectedSlot && (
            <Card padding="lg" className="space-y-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    4. Review &amp; Confirm
                  </h2>
                  <p className="mt-1 text-xs text-slate-600">
                    Verify your visit details before confirming your booking.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  leftIcon={<ArrowLeft className="h-4 w-4" />}
                  onClick={() => setStep(3)}
                >
                  Change time
                </Button>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Service</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {selectedService.name}
                    {selectedService.feeDisplay && (
                      <span className="ml-2 font-normal text-slate-600">
                        ({selectedService.feeDisplay})
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Doctor</span>
                  <span className="font-semibold text-slate-900 text-right">
                    {selectedDoctor.name}
                    <span className="block text-xs font-normal text-slate-500">
                      {selectedDoctor.specialization}
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Date</span>
                  <span className="font-medium text-slate-900">
                    {formatDisplayDate(selectedDate)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500">Time</span>
                  <span className="font-medium text-slate-900">
                    {formatTimeRange(
                      selectedSlot.startTime,
                      selectedSlot.endTime
                    )}{' '}
                    <span className="text-xs font-normal text-slate-500">
                      ({selectedService.durationMinutes} min · {slotsTimezone})
                    </span>
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-200/80 text-xs text-slate-600">
                  No online payment required. Pay consultation fees directly at the
                  clinic reception.
                </div>
              </div>

              {authLoading ? (
                <Skeleton className="h-24 w-full rounded-xl" />
              ) : !user ? (
                <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4 space-y-3">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Sign in to confirm your appointment
                    </h3>
                    <p className="text-xs leading-relaxed text-slate-700">
                      Your selected service, doctor, and time slot are saved and
                      will be waiting right here once you sign in or create a
                      patient account.
                    </p>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <Link
                      to="/login"
                      state={{ from: currentBookingUrl }}
                      className="inline-flex items-center justify-center rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#0D9488] transition-colors"
                    >
                      Sign In
                    </Link>
                    <Link
                      to="/register"
                      state={{ from: currentBookingUrl }}
                      className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      Create Patient Account
                    </Link>
                  </div>
                </div>
              ) : user.role !== 'patient' ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">
                  You are signed in with a <span className="font-semibold">{user.role}</span> account.
                  Online self-booking is reserved for patient accounts.
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="booking-notes"
                      className="block text-sm font-medium text-slate-700"
                    >
                      Visit Note (Optional)
                    </label>
                    <textarea
                      id="booking-notes"
                      rows={2}
                      maxLength={500}
                      placeholder="Optional scheduling note (e.g. arriving 10 min early). Do not enter sensitive medical records."
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
                    />
                    <p className="text-xs text-slate-500">
                      Booking as <span className="font-medium text-slate-700">{user.name}</span>
                      {user.phone ? ` · ${user.phone}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3 pt-1">
                    <Button
                      type="button"
                      size="lg"
                      loading={submitting}
                      disabled={submitting || Boolean(licenceBlockedMessage)}
                      onClick={() => void handleConfirmBooking()}
                    >
                      Confirm Appointment
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}
