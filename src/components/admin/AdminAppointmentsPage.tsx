import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  CalendarPlus,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Skeleton,
} from '../ui';
import { adminApi } from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import type { AppointmentStatus } from '../../types';
import type {
  AdminAppointmentView,
  AdminDoctorView,
  AdminServiceView,
} from '../../types/admin';
import { formatDisplayDate, getTodayInTimezone } from '../../utils/dateTime';
import { AdminHeader, FeedbackBanner } from './AdminShared';

function createWalkInKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `wi-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function AdminAppointmentsPage() {
  const [appointments, setAppointments] = useState<AdminAppointmentView[]>([]);
  const [doctors, setDoctors] = useState<AdminDoctorView[]>([]);
  const [services, setServices] = useState<AdminServiceView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Walk-in modal state
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [walkInSubmitting, setWalkInSubmitting] = useState(false);
  const [walkInError, setWalkInError] = useState<string | null>(null);
  const [walkInForm, setWalkInForm] = useState({
    patientName: '',
    patientPhone: '',
    doctorId: '',
    serviceId: '',
    date: getTodayInTimezone('Asia/Kolkata'),
    startTime: '10:00',
    notes: '',
  });

  const activeDoctors = useMemo(() => doctors.filter((d) => d.active), [doctors]);
  const activeServices = useMemo(() => services.filter((s) => s.active), [services]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [apptRes, docRes, svcRes] = await Promise.all([
        adminApi.getAppointments({
          date: dateFilter || undefined,
          doctorId: doctorFilter || undefined,
          status: statusFilter || undefined,
          q: search.trim() || undefined,
        }),
        adminApi.getDoctors(),
        adminApi.getServices(),
      ]);
      setAppointments(apptRes.appointments);
      setDoctors(docRes.doctors);
      setServices(svcRes.services);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load appointments right now.'
      );
    } finally {
      setLoading(false);
    }
  }, [dateFilter, doctorFilter, search, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleStatusChange = async (apptId: string, nextStatus: AppointmentStatus) => {
    setUpdatingId(apptId);
    setError(null);
    setSuccess(null);
    try {
      await adminApi.updateAppointmentStatus(apptId, nextStatus);
      setSuccess(`Appointment marked as ${nextStatus.replace('_', ' ')}.`);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to update appointment status.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const openWalkInModal = () => {
    setWalkInError(null);
    setWalkInForm({
      patientName: '',
      patientPhone: '',
      doctorId: activeDoctors[0]?.doctorId ?? '',
      serviceId: activeServices[0]?.serviceId ?? '',
      date: getTodayInTimezone('Asia/Kolkata'),
      startTime: '10:00',
      notes: '',
    });
    setWalkInOpen(true);
  };

  const handleCreateWalkIn = async () => {
    if (
      !walkInForm.patientName.trim() ||
      !walkInForm.doctorId ||
      !walkInForm.serviceId ||
      !walkInForm.date ||
      !walkInForm.startTime
    ) {
      setWalkInError('Please fill in patient name, doctor, service, date, and start time.');
      return;
    }

    setWalkInSubmitting(true);
    setWalkInError(null);
    try {
      await adminApi.createWalkInAppointment({
        doctorId: walkInForm.doctorId,
        serviceId: walkInForm.serviceId,
        date: walkInForm.date,
        startTime: walkInForm.startTime,
        idempotencyKey: createWalkInKey(),
        patientName: walkInForm.patientName.trim(),
        ...(walkInForm.patientPhone.trim()
          ? { patientPhone: walkInForm.patientPhone.trim() }
          : {}),
        ...(walkInForm.notes.trim() ? { notes: walkInForm.notes.trim() } : {}),
      });
      setWalkInOpen(false);
      setSuccess('Walk-in appointment booked.');
      await loadData();
    } catch (err) {
      setWalkInError(
        err instanceof ApiError
          ? err.message
          : 'Unable to book walk-in appointment.'
      );
    } finally {
      setWalkInSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Appointments"
        description="Filter bookings, transition consultation statuses, and record front-desk walk-ins."
        action={
          <Button
            type="button"
            leftIcon={<CalendarPlus className="h-4 w-4" />}
            onClick={openWalkInModal}
          >
            New Walk-In Appointment
          </Button>
        }
      />

      <FeedbackBanner error={error} success={success} />

      {/* Filters */}
      <Card padding="md">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="lg:col-span-2 relative">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search appointments"
              placeholder="Search patient, phone, doctor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-10 rounded-lg border border-[#E2E8F0] bg-white pl-9 pr-3 text-sm focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
            />
          </div>

          <input
            type="date"
            aria-label="Filter by date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
          />

          <select
            aria-label="Filter by doctor"
            value={doctorFilter}
            onChange={(e) => setDoctorFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
          >
            <option value="">All Doctors</option>
            {doctors.map((d) => (
              <option key={d.doctorId} value={d.doctorId}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 rounded-lg border border-[#E2E8F0] bg-white px-3 text-sm focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="arrived">Arrived</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
            <option value="no_show">No-Show</option>
          </select>
        </div>

        {(search || dateFilter || doctorFilter || statusFilter) && (
          <div className="mt-3 flex items-center justify-between text-xs">
            <span className="text-slate-500">
              Showing {appointments.length} matching records
            </span>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setDateFilter('');
                setDoctorFilter('');
                setStatusFilter('');
              }}
              className="font-medium text-[#0F766E] hover:underline"
            >
              Clear filters
            </button>
          </div>
        )}
      </Card>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      ) : appointments.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck className="h-6 w-6" />}
          title="No appointments recorded"
          description="Online bookings and walk-in appointments will appear here once patients book or reception creates a walk-in visit."
          action={{
            label: 'Refresh',
            onClick: () => void loadData(),
          }}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void loadData()}
            >
              Refresh
            </Button>
          </div>
          {appointments.map((appt) => {
            const busy = updatingId === appt.apptId;
            return (
              <Card key={appt.apptId} padding="md">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {appt.patientName}
                      </span>
                      <Badge status={appt.status} />
                      <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">
                        {appt.source === 'walk_in' ? 'Walk-in' : 'Online'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">
                      {appt.serviceName} · {appt.doctorName}
                      {appt.patientPhone ? ` · ${appt.patientPhone}` : ''}
                    </p>
                    <p className="text-xs font-medium text-slate-700">
                      {formatDisplayDate(appt.date)} · {appt.startTime} – {appt.endTime} ({appt.durationMinutes} min)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {appt.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          loading={busy}
                          onClick={() => void handleStatusChange(appt.apptId, 'confirmed')}
                        >
                          Confirm
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          className="border-rose-200 text-rose-700 hover:bg-rose-50"
                          onClick={() => void handleStatusChange(appt.apptId, 'cancelled')}
                        >
                          Reject / Cancel
                        </Button>
                      </>
                    )}
                    {appt.status === 'confirmed' && (
                      <>
                        <Button
                          size="sm"
                          loading={busy}
                          onClick={() => void handleStatusChange(appt.apptId, 'arrived')}
                        >
                          Mark Arrived
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleStatusChange(appt.apptId, 'no_show')}
                        >
                          No-Show
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          className="border-rose-200 text-rose-700 hover:bg-rose-50"
                          onClick={() => void handleStatusChange(appt.apptId, 'cancelled')}
                        >
                          Cancel
                        </Button>
                      </>
                    )}
                    {appt.status === 'arrived' && (
                      <Button
                        size="sm"
                        loading={busy}
                        onClick={() => void handleStatusChange(appt.apptId, 'completed')}
                      >
                        Complete
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Walk-In Modal */}
      <Modal
        open={walkInOpen}
        title="New Walk-In Appointment"
        description="Book a front-desk walk-in visit atomically inside the clinic schedule."
        confirmLabel="Book Walk-In"
        cancelLabel="Cancel"
        loading={walkInSubmitting}
        onConfirm={() => void handleCreateWalkIn()}
        onClose={() => {
          if (!walkInSubmitting) setWalkInOpen(false);
        }}
      >
        <div className="space-y-3.5">
          {walkInError && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {walkInError}
            </p>
          )}
          <Input
            label="Patient Name"
            required
            placeholder="Full name"
            value={walkInForm.patientName}
            onChange={(e) =>
              setWalkInForm((prev) => ({ ...prev, patientName: e.target.value }))
            }
          />
          <Input
            label="Patient Mobile (Optional)"
            type="tel"
            placeholder="10-digit Indian or +91..."
            value={walkInForm.patientPhone}
            onChange={(e) =>
              setWalkInForm((prev) => ({ ...prev, patientPhone: e.target.value }))
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Doctor</span>
              <select
                value={walkInForm.doctorId}
                onChange={(e) =>
                  setWalkInForm((prev) => ({ ...prev, doctorId: e.target.value }))
                }
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">Select doctor</option>
                {activeDoctors.map((d) => (
                  <option key={d.doctorId} value={d.doctorId}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">Service</span>
              <select
                value={walkInForm.serviceId}
                onChange={(e) =>
                  setWalkInForm((prev) => ({ ...prev, serviceId: e.target.value }))
                }
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">Select service</option>
                {activeServices.map((s) => (
                  <option key={s.serviceId} value={s.serviceId}>
                    {s.name} ({s.durationMinutes} min)
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Date"
              type="date"
              value={walkInForm.date}
              onChange={(e) =>
                setWalkInForm((prev) => ({ ...prev, date: e.target.value }))
              }
            />
            <Input
              label="Start Time"
              type="time"
              value={walkInForm.startTime}
              onChange={(e) =>
                setWalkInForm((prev) => ({ ...prev, startTime: e.target.value }))
              }
            />
          </div>
          <Input
            label="Notes (Optional)"
            placeholder="Optional scheduling note"
            value={walkInForm.notes}
            onChange={(e) =>
              setWalkInForm((prev) => ({ ...prev, notes: e.target.value }))
            }
          />
        </div>
      </Modal>
    </div>
  );
}
