import { useCallback, useEffect, useState } from 'react';
import {
  BriefcaseMedical,
  Download,
  Edit2,
  Eye,
  EyeOff,
  Plus,
  Search,
  Stethoscope,
  Trash2,
  UserCog,
  Users,
} from 'lucide-react';
import { Button, Card, EmptyState, Input, Modal, Skeleton } from '../ui';
import { adminApi } from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { invalidatePublicClinicCache } from '../../hooks/usePublicClinic';
import type {
  AdminDoctorView,
  AdminPatientSummary,
  AdminServiceView,
  AdminStaffView,
  StaffPermission,
  WeekdayKey,
} from '../../types/admin';
import { cn } from '../../utils/cn';
import { formatDisplayDate } from '../../utils/dateTime';
import {
  AdminHeader,
  FeedbackBanner,
  STAFF_PERMISSION_OPTIONS,
  WEEKDAYS,
} from './AdminShared';

// ---------------------------------------------------------------------------
// Doctors CRUD (/admin/doctors)
// ---------------------------------------------------------------------------

export function AdminDoctorsPage() {
  const [doctors, setDoctors] = useState<AdminDoctorView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminDoctorView | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    specialization: '',
    qualifications: '',
    experienceYears: '',
    registrationNumber: '',
    photoUrl: '',
    bio: '',
    consultationDurationMinutes: 15,
    active: true,
    enableOverride: false,
    overrideOpenTime: '09:30',
    overrideCloseTime: '17:30',
    overrideWorkingDays: ['mon', 'tue', 'wed', 'thu', 'fri'] as WeekdayKey[],
  });

  const loadDoctors = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getDoctors();
      setDoctors(res.doctors);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load doctors.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDoctors();
  }, [loadDoctors]);

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setForm({
      name: '',
      specialization: '',
      qualifications: '',
      experienceYears: '',
      registrationNumber: '',
      photoUrl: '',
      bio: '',
      consultationDurationMinutes: 15,
      active: true,
      enableOverride: false,
      overrideOpenTime: '09:30',
      overrideCloseTime: '17:30',
      overrideWorkingDays: ['mon', 'tue', 'wed', 'thu', 'fri'],
    });
    setModalOpen(true);
  };

  const openEdit = (doc: AdminDoctorView) => {
    setEditing(doc);
    setFormError(null);
    setForm({
      name: doc.name,
      specialization: doc.specialization,
      qualifications: doc.qualifications,
      experienceYears: doc.experienceYears !== null ? String(doc.experienceYears) : '',
      registrationNumber: doc.registrationNumber ?? '',
      photoUrl: doc.photoUrl ?? '',
      bio: doc.bio ?? '',
      consultationDurationMinutes: doc.consultationDurationMinutes,
      active: doc.active,
      enableOverride: Boolean(doc.scheduleOverride),
      overrideOpenTime: doc.scheduleOverride?.openTime ?? '09:30',
      overrideCloseTime: doc.scheduleOverride?.closeTime ?? '17:30',
      overrideWorkingDays:
        doc.scheduleOverride?.workingDays ?? ['mon', 'tue', 'wed', 'thu', 'fri'],
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.specialization.trim()) {
      setFormError('Doctor name and specialization are required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: form.name.trim(),
        specialization: form.specialization.trim(),
        qualifications: form.qualifications.trim(),
        ...(form.experienceYears ? { experienceYears: Number(form.experienceYears) } : {}),
        ...(form.registrationNumber.trim()
          ? { registrationNumber: form.registrationNumber.trim() }
          : { registrationNumber: '' }),
        ...(form.photoUrl.trim() ? { photoUrl: form.photoUrl.trim() } : { photoUrl: '' }),
        ...(form.bio.trim() ? { bio: form.bio.trim() } : { bio: '' }),
        consultationDurationMinutes: form.consultationDurationMinutes,
        active: form.active,
        scheduleOverride: form.enableOverride
          ? {
              workingDays: form.overrideWorkingDays,
              openTime: form.overrideOpenTime,
              closeTime: form.overrideCloseTime,
            }
          : null,
      };
      if (editing) {
        await adminApi.updateDoctor(editing.doctorId, payload);
        setSuccess('Doctor profile updated.');
      } else {
        await adminApi.createDoctor(payload);
        setSuccess('Doctor profile added.');
      }
      invalidatePublicClinicCache();
      setModalOpen(false);
      await loadDoctors();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save doctor.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (doc: AdminDoctorView) => {
    setError(null);
    setSuccess(null);
    try {
      await adminApi.updateDoctor(doc.doctorId, { active: !doc.active });
      invalidatePublicClinicCache();
      setSuccess(doc.active ? 'Doctor deactivated.' : 'Doctor reactivated.');
      await loadDoctors();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update doctor status.');
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Doctors"
        description="Manage profiles, consultation durations, and optional schedule overrides."
        action={
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Add Doctor
          </Button>
        }
      />

      <FeedbackBanner error={error} success={success} />

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Skeleton className="h-28 rounded-xl" />
          <Skeleton className="h-28 rounded-xl" />
        </div>
      ) : doctors.length === 0 ? (
        <EmptyState
          icon={<Stethoscope className="h-6 w-6" />}
          title="No doctors added yet"
          description="Add each practising doctor so patients can view their profile and book appointments."
          action={{ label: 'Add First Doctor', onClick: openCreate }}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {doctors.map((doc) => (
            <Card key={doc.doctorId} padding="md" className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">{doc.name}</h2>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                        doc.active
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      )}
                    >
                      {doc.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-[#0F766E]">{doc.specialization}</p>
                  {doc.qualifications && (
                    <p className="text-xs text-slate-500 mt-0.5">{doc.qualifications}</p>
                  )}
                </div>
                <span className="text-xs text-slate-500 shrink-0">
                  {doc.consultationDurationMinutes} min
                </span>
              </div>
              {doc.scheduleOverride && (
                <p className="text-[11px] text-slate-600 bg-slate-50 rounded-md px-2.5 py-1.5">
                  Custom hours: {doc.scheduleOverride.openTime ?? '—'} –{' '}
                  {doc.scheduleOverride.closeTime ?? '—'}
                </p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <Button size="sm" variant="outline" leftIcon={<Edit2 className="h-3.5 w-3.5" />} onClick={() => openEdit(doc)}>
                  Edit
                </Button>
                <Button size="sm" variant="outline" onClick={() => void handleToggleActive(doc)}>
                  {doc.active ? 'Deactivate' : 'Reactivate'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit Doctor' : 'Add Doctor'}
        confirmLabel={editing ? 'Save Changes' : 'Add Doctor'}
        cancelLabel="Cancel"
        loading={saving}
        onConfirm={() => void handleSave()}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
      >
        <div className="space-y-3 max-h-[65vh] overflow-y-auto pr-1">
          {formError && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </p>
          )}
          <Input label="Doctor Name" required value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          <Input label="Specialization" required value={form.specialization} onChange={(e) => setForm((p) => ({ ...p, specialization: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Qualifications" value={form.qualifications} onChange={(e) => setForm((p) => ({ ...p, qualifications: e.target.value }))} />
            <Input label="Experience (yrs)" type="number" min={0} value={form.experienceYears} onChange={(e) => setForm((p) => ({ ...p, experienceYears: e.target.value }))} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Consult Duration (min)"
              type="number"
              min={5}
              max={240}
              value={String(form.consultationDurationMinutes)}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  consultationDurationMinutes: Math.max(5, Number(e.target.value) || 15),
                }))
              }
            />
            <Input label="Registration No." value={form.registrationNumber} onChange={(e) => setForm((p) => ({ ...p, registrationNumber: e.target.value }))} />
          </div>
          <Input label="Photo URL (HTTPS, optional)" value={form.photoUrl} onChange={(e) => setForm((p) => ({ ...p, photoUrl: e.target.value }))} />
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Bio (Optional)</span>
            <textarea rows={2} value={form.bio} onChange={(e) => setForm((p) => ({ ...p, bio: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <div className="rounded-lg border border-slate-200 p-3 space-y-2.5">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={form.enableOverride}
                onChange={(e) => setForm((p) => ({ ...p, enableOverride: e.target.checked }))}
              />
              Enable custom schedule override for this doctor
            </label>
            {form.enableOverride && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((day) => {
                    const selected = form.overrideWorkingDays.includes(day.key);
                    return (
                      <button
                        key={day.key}
                        type="button"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            overrideWorkingDays: selected
                              ? p.overrideWorkingDays.filter((d) => d !== day.key)
                              : [...p.overrideWorkingDays, day.key],
                          }))
                        }
                        className={cn(
                          'rounded border px-2 py-1 text-[11px] font-medium',
                          selected ? 'border-[#0F766E] bg-[#0F766E] text-white' : 'border-slate-200 text-slate-600'
                        )}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input label="Open Time" type="time" value={form.overrideOpenTime} onChange={(e) => setForm((p) => ({ ...p, overrideOpenTime: e.target.value }))} />
                  <Input label="Close Time" type="time" value={form.overrideCloseTime} onChange={(e) => setForm((p) => ({ ...p, overrideCloseTime: e.target.value }))} />
                </div>
              </div>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Services CRUD (/admin/services)
// ---------------------------------------------------------------------------

export function AdminServicesPage() {
  const [services, setServices] = useState<AdminServiceView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminServiceView | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    description: '',
    imageUrl: '',
    durationMinutes: 15,
    feeDisplay: '',
    visible: true,
    active: true,
  });

  const loadServices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getServices();
      setServices(res.services);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load services.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setForm({
      name: '',
      description: '',
      imageUrl: '',
      durationMinutes: 15,
      feeDisplay: '',
      visible: true,
      active: true,
    });
    setModalOpen(true);
  };

  const openEdit = (svc: AdminServiceView) => {
    setEditing(svc);
    setFormError(null);
    setForm({
      name: svc.name,
      description: svc.description ?? '',
      imageUrl: svc.imageUrl ?? '',
      durationMinutes: svc.durationMinutes,
      feeDisplay: svc.feeDisplay ?? '',
      visible: svc.visible,
      active: svc.active,
    });
    setModalOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim()) {
      setFormError('Service name is required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        imageUrl: form.imageUrl.trim(),
        durationMinutes: form.durationMinutes,
        feeDisplay: form.feeDisplay.trim(),
        visible: form.visible,
        active: form.active,
      };
      if (editing) {
        await adminApi.updateService(editing.serviceId, payload);
        setSuccess('Service updated.');
      } else {
        await adminApi.createService(payload);
        setSuccess('Service created.');
      }
      invalidatePublicClinicCache();
      setModalOpen(false);
      await loadServices();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save service.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleVisible = async (svc: AdminServiceView) => {
    try {
      await adminApi.updateService(svc.serviceId, { visible: !svc.visible });
      invalidatePublicClinicCache();
      setSuccess(svc.visible ? 'Service hidden from public website.' : 'Service published on public website.');
      await loadServices();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update visibility.');
    }
  };

  const handleDelete = async (svc: AdminServiceView) => {
    try {
      await adminApi.deleteService(svc.serviceId);
      invalidatePublicClinicCache();
      setSuccess('Service deleted.');
      await loadServices();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to delete service.');
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Services"
        description="Define outpatient consultation types, durations, and informational in-clinic fees."
        action={
          <Button leftIcon={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Add Service
          </Button>
        }
      />

      <FeedbackBanner error={error} success={success} />

      {loading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : services.length === 0 ? (
        <EmptyState
          icon={<BriefcaseMedical className="h-6 w-6" />}
          title="No services configured"
          description="Add your clinic's real consultation services so patients can choose an appointment type."
          action={{ label: 'Add First Service', onClick: openCreate }}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {services.map((svc) => (
            <Card key={svc.serviceId} padding="md" className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">{svc.name}</h2>
                    {!svc.visible && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        Hidden
                      </span>
                    )}
                  </div>
                  {svc.description && (
                    <p className="mt-1 text-xs text-slate-600">{svc.description}</p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  {svc.feeDisplay && (
                    <p className="text-sm font-semibold text-[#0F766E]">{svc.feeDisplay}</p>
                  )}
                  <p className="text-xs text-slate-500">{svc.durationMinutes} min</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" leftIcon={<Edit2 className="h-3.5 w-3.5" />} onClick={() => openEdit(svc)}>
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={svc.visible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  onClick={() => void handleToggleVisible(svc)}
                >
                  {svc.visible ? 'Hide' : 'Show'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="border-rose-200 text-rose-700 hover:bg-rose-50"
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => void handleDelete(svc)}
                >
                  Delete
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit Service' : 'Add Service'}
        confirmLabel={editing ? 'Save Changes' : 'Create Service'}
        cancelLabel="Cancel"
        loading={saving}
        onConfirm={() => void handleSave()}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
      >
        <div className="space-y-3">
          {formError && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </p>
          )}
          <Input label="Service Name" required value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Description (Optional)</span>
            <textarea rows={2} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Duration (minutes)"
              type="number"
              min={5}
              max={240}
              value={String(form.durationMinutes)}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  durationMinutes: Math.max(5, Number(e.target.value) || 15),
                }))
              }
            />
            <Input label="In-Clinic Fee (Optional)" placeholder="e.g. ₹500" value={form.feeDisplay} onChange={(e) => setForm((p) => ({ ...p, feeDisplay: e.target.value }))} />
          </div>
          <Input label="Image URL (HTTPS, optional)" value={form.imageUrl} onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))} />
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={form.visible} onChange={(e) => setForm((p) => ({ ...p, visible: e.target.checked }))} />
            Visible on public website and booking flow
          </label>
        </div>
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Staff Management (/admin/staff)
// ---------------------------------------------------------------------------

export function AdminStaffPage() {
  const [staff, setStaff] = useState<AdminStaffView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'nurse' as 'nurse' | 'helper',
    permissions: ['mark_arrived', 'create_walk_in'] as StaffPermission[],
  });

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getStaff();
      setStaff(res.staff);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load staff list.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const handleInvite = async () => {
    if (!form.name.trim() || (!form.email.trim() && !form.phone.trim())) {
      setFormError('Enter a name and either an email address or mobile number.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await adminApi.inviteStaff({
        name: form.name.trim(),
        ...(form.email.trim() ? { email: form.email.trim() } : {}),
        ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
        role: form.role,
        permissions: form.permissions,
      });
      setModalOpen(false);
      setForm({
        name: '',
        email: '',
        phone: '',
        role: 'nurse',
        permissions: ['mark_arrived', 'create_walk_in'],
      });
      setSuccess('Staff member added.');
      await loadStaff();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to invite staff.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePermission = async (member: AdminStaffView, perm: StaffPermission) => {
    const has = member.permissions.includes(perm);
    const next = has
      ? member.permissions.filter((p) => p !== perm)
      : [...member.permissions, perm];
    try {
      await adminApi.updateStaff(member.uid, { permissions: next });
      setSuccess(`Updated permissions for ${member.name}.`);
      await loadStaff();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update permissions.');
    }
  };

  const handleToggleActive = async (member: AdminStaffView) => {
    try {
      await adminApi.updateStaff(member.uid, { active: !member.active });
      setSuccess(
        member.active
          ? `${member.name} deactivated (access revoked immediately).`
          : `${member.name} reactivated.`
      );
      await loadStaff();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update staff status.');
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Staff Access"
        description="Invite nurses and front-desk helpers with granular permissions and instant access revocation."
        action={
          <Button
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => {
              setFormError(null);
              setModalOpen(true);
            }}
          >
            Invite Staff
          </Button>
        }
      />

      <FeedbackBanner error={error} success={success} />

      {loading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : staff.length === 0 ? (
        <EmptyState
          icon={<UserCog className="h-6 w-6" />}
          title="No staff members added"
          description="Invite nurses or helpers so they can manage arrivals and walk-ins without full owner permissions."
          action={{
            label: 'Invite First Staff Member',
            onClick: () => setModalOpen(true),
          }}
        />
      ) : (
        <div className="space-y-4">
          {staff.map((member) => (
            <Card key={member.uid} padding="md" className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">{member.name}</h2>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
                      {member.role}
                    </span>
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                        member.active
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      )}
                    >
                      {member.active ? 'Active' : 'Revoked'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {[member.email, member.phone].filter(Boolean).join(' · ') || 'No contact recorded'}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className={member.active ? 'border-rose-200 text-rose-700 hover:bg-rose-50' : ''}
                  onClick={() => void handleToggleActive(member)}
                >
                  {member.active ? 'Deactivate' : 'Reactivate'}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 pt-1 border-t border-slate-100">
                {STAFF_PERMISSION_OPTIONS.map((opt) => {
                  const checked = member.permissions.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs cursor-pointer',
                        checked
                          ? 'border-[#0F766E] bg-teal-50/70 text-[#0F766E]'
                          : 'border-slate-200 bg-white text-slate-600'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => void handleTogglePermission(member, opt.key)}
                      />
                      {opt.label}
                    </label>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        title="Invite Staff Member"
        confirmLabel="Add Staff Member"
        cancelLabel="Cancel"
        loading={saving}
        onConfirm={() => void handleInvite()}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
      >
        <div className="space-y-3">
          {formError && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {formError}
            </p>
          )}
          <Input label="Full Name" required value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Email" type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} />
            <Input label="Mobile Number" type="tel" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700">Role</span>
            <select
              value={form.role}
              onChange={(e) => setForm((p) => ({ ...p, role: e.target.value === 'helper' ? 'helper' : 'nurse' }))}
              className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="nurse">Nurse</option>
              <option value="helper">Helper</option>
            </select>
          </label>
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-700">Permissions</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {STAFF_PERMISSION_OPTIONS.map((opt) => (
                <label key={opt.key} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.permissions.includes(opt.key)}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        permissions: e.target.checked
                          ? [...p.permissions, opt.key]
                          : p.permissions.filter((k) => k !== opt.key),
                      }))
                    }
                  />
                  <span>
                    <strong className="block text-slate-800">{opt.label}</strong>
                    <span className="text-slate-500">{opt.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Minimal Patients Directory + CSV Export (/admin/patients)
// ---------------------------------------------------------------------------

export function AdminPatientsPage() {
  const [patients, setPatients] = useState<AdminPatientSummary[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadPatients = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getPatients(search);
      setPatients(res.patients);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load patients.');
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadPatients();
  }, [loadPatients]);

  const handleExportCsv = async () => {
    setExporting(true);
    setError(null);
    setSuccess(null);
    try {
      await adminApi.downloadAppointmentsCsv();
      setSuccess('Appointments CSV downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export CSV.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Patients"
        description="Minimal contact directory for appointment management (no medical records stored)."
        action={
          <Button
            variant="outline"
            loading={exporting}
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void handleExportCsv()}
          >
            Export CSV
          </Button>
        }
      />

      <FeedbackBanner error={error} success={success} />

      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
        <input
          type="search"
          placeholder="Search patients by name, phone, or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-10 rounded-lg border border-[#E2E8F0] bg-white pl-9 pr-3 text-sm focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/20"
        />
      </div>

      {loading ? (
        <Skeleton className="h-32 w-full rounded-xl" />
      ) : patients.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No patients registered"
          description="Minimal patient contact records appear here automatically after patient registration or booking."
        />
      ) : (
        <Card padding="none" className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3 text-right">Bookings</th>
                <th className="px-4 py-3">Last Visit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {patients.map((p) => (
                <tr key={p.uid} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                  <td className="px-4 py-3 text-slate-600">{p.phone ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{p.email ?? '—'}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{p.totalBookings}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {p.lastVisitDate ? formatDisplayDate(p.lastVisitDate) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
