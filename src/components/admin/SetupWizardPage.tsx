import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Globe,
  Plus,
  Trash2,
} from 'lucide-react';
import { Button, Card, Input, Skeleton } from '../ui';
import { adminApi } from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { invalidatePublicClinicCache } from '../../hooks/usePublicClinic';
import type {
  AdminClinicProfile,
  AdminWebsiteSection,
  StaffPermission,
  WeekdayKey,
} from '../../types/admin';
import { cn } from '../../utils/cn';
import {
  ALLOWED_FONTS,
  AdminHeader,
  FeedbackBanner,
  THEME_PRESETS,
  WEEKDAYS,
} from './AdminShared';

const WIZARD_STEPS = [
  { step: 1, label: 'Clinic Info' },
  { step: 2, label: 'Doctor' },
  { step: 3, label: 'Services' },
  { step: 4, label: 'Timings' },
  { step: 5, label: 'Appearance' },
  { step: 6, label: 'Staff' },
  { step: 7, label: 'Publish' },
] as const;

export function SetupWizardPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Step 1: Clinic Info
  const [clinic, setClinic] = useState<Partial<AdminClinicProfile>>({
    name: '',
    logoUrl: '',
    addressLine1: '',
    city: '',
    state: '',
    pincode: '',
    phone: '',
    whatsappPhone: '',
    email: '',
    about: '',
    mapEmbedUrl: '',
    timezone: 'Asia/Kolkata',
    bookingMode: 'manual',
    cancelGraceHours: 2,
  });

  // Step 2: Doctor Profile (optional to skip)
  const [doctor, setDoctor] = useState({
    name: '',
    photoUrl: '',
    qualifications: '',
    specialization: '',
    experienceYears: '',
    bio: '',
  });
  const [savedDoctorCount, setSavedDoctorCount] = useState(0);

  // Step 3: Services (zero presets — owner enters real services only)
  const [servicesDraft, setServicesDraft] = useState<
    Array<{ name: string; durationMinutes: number; feeDisplay: string }>
  >([]);
  const [newService, setNewService] = useState({
    name: '',
    durationMinutes: 15,
    feeDisplay: '',
  });
  const [savedServiceCount, setSavedServiceCount] = useState(0);

  // Step 4: Timings
  const [schedule, setSchedule] = useState({
    workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as WeekdayKey[],
    openTime: '09:30',
    closeTime: '18:30',
    breakStart: '13:00',
    breakEnd: '14:00',
    includeBreak: true,
    holidaysText: '',
    defaultSlotDurationMin: 15,
    bufferMin: 0,
    maxAdvanceDays: 30,
  });

  // Step 5: Appearance
  const [appearance, setAppearance] = useState({
    primaryColor: '#0F766E',
    primaryHoverColor: '#0D9488',
    fontFamily: 'Inter',
    heroTitle: '',
    heroSubtitle: '',
  });

  // Step 6: Staff Invitation (optional)
  const [staffInvite, setStaffInvite] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'nurse' as 'nurse' | 'helper',
  });
  const [savedStaffCount, setSavedStaffCount] = useState(0);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profileRes, doctorsRes, servicesRes, staffRes] = await Promise.all([
        adminApi.getProfile(),
        adminApi.getDoctors(),
        adminApi.getServices(),
        adminApi.getStaff(),
      ]);
      setClinic(profileRes.profile);
      setStep(Math.min(7, Math.max(1, profileRes.profile.setupStep || 1)));
      setSavedDoctorCount(doctorsRes.doctors.length);
      setSavedServiceCount(servicesRes.services.length);
      setSavedStaffCount(staffRes.staff.length);
      if (profileRes.profile.name && !appearance.heroTitle) {
        setAppearance((prev) => ({
          ...prev,
          heroTitle: profileRes.profile.name,
        }));
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load setup status right now.'
      );
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const handleSaveStep = async (targetStep: number, skip = false) => {
    setSaving(true);
    setError(null);
    setSuccess(null);

    try {
      if (!skip && step === 1) {
        if (!clinic.name?.trim()) {
          setError('Please enter your clinic name before continuing (or skip for now).');
          return;
        }
        await adminApi.updateProfile({
          ...clinic,
          setupStep: targetStep,
        });
        if (!appearance.heroTitle) {
          setAppearance((prev) => ({ ...prev, heroTitle: clinic.name ?? '' }));
        }
      } else if (!skip && step === 2 && doctor.name.trim()) {
        if (!doctor.specialization.trim()) {
          setError('Enter the doctor specialization.');
          return;
        }
        await adminApi.createDoctor({
          name: doctor.name.trim(),
          specialization: doctor.specialization.trim(),
          qualifications: doctor.qualifications.trim(),
          ...(doctor.photoUrl.trim() ? { photoUrl: doctor.photoUrl.trim() } : {}),
          ...(doctor.experienceYears
            ? { experienceYears: Number(doctor.experienceYears) }
            : {}),
          ...(doctor.bio.trim() ? { bio: doctor.bio.trim() } : {}),
          consultationDurationMinutes: schedule.defaultSlotDurationMin || 15,
          active: true,
        });
        setSavedDoctorCount((c) => c + 1);
        setDoctor({
          name: '',
          photoUrl: '',
          qualifications: '',
          specialization: '',
          experienceYears: '',
          bio: '',
        });
        await adminApi.updateProfile({ setupStep: targetStep });
      } else if (!skip && step === 3 && servicesDraft.length > 0) {
        for (let i = 0; i < servicesDraft.length; i += 1) {
          const svc = servicesDraft[i];
          await adminApi.createService({
            name: svc.name,
            durationMinutes: svc.durationMinutes,
            ...(svc.feeDisplay ? { feeDisplay: svc.feeDisplay } : {}),
            visible: true,
            active: true,
            displayOrder: i,
          });
        }
        setSavedServiceCount((c) => c + servicesDraft.length);
        setServicesDraft([]);
        await adminApi.updateProfile({ setupStep: targetStep });
      } else if (!skip && step === 4) {
        if (schedule.workingDays.length === 0) {
          setError('Select at least one working day.');
          return;
        }
        const holidays = schedule.holidaysText
          .split(',')
          .map((d) => d.trim())
          .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
        await adminApi.updateSchedule({
          timezone: clinic.timezone || 'Asia/Kolkata',
          workingDays: schedule.workingDays,
          openTime: schedule.openTime,
          closeTime: schedule.closeTime,
          breaks:
            schedule.includeBreak && schedule.breakStart && schedule.breakEnd
              ? [{ startTime: schedule.breakStart, endTime: schedule.breakEnd, label: 'Break' }]
              : [],
          holidays,
          defaultSlotDurationMin: schedule.defaultSlotDurationMin,
          bufferMin: schedule.bufferMin,
          maxAdvanceDays: schedule.maxAdvanceDays,
          dailyBookingLimit: null,
          minNoticeMinutes: 0,
        });
        await adminApi.updateProfile({
          bookingMode: clinic.bookingMode ?? 'manual',
          cancelGraceHours: clinic.cancelGraceHours ?? 2,
          setupStep: targetStep,
        });
      } else if (!skip && step === 5) {
        const heroSection: AdminWebsiteSection = {
          id: 'home',
          type: 'hero',
          title: (appearance.heroTitle || clinic.name || 'Welcome').trim(),
          ...(appearance.heroSubtitle.trim()
            ? { subtitle: appearance.heroSubtitle.trim() }
            : {}),
          order: 0,
          published: false,
        };
        await adminApi.saveWebsite({
          sections: [heroSection],
          theme: {
            primaryColor: appearance.primaryColor,
            primaryHoverColor: appearance.primaryHoverColor,
            fontFamily: appearance.fontFamily,
          },
          publish: false,
        });
        await adminApi.updateProfile({ setupStep: targetStep });
      } else if (!skip && step === 6 && staffInvite.name.trim()) {
        if (!staffInvite.email.trim() && !staffInvite.phone.trim()) {
          setError('Provide an email or phone number to invite a staff member.');
          return;
        }
        const defaultPerms: StaffPermission[] = ['mark_arrived', 'create_walk_in'];
        await adminApi.inviteStaff({
          name: staffInvite.name.trim(),
          ...(staffInvite.email.trim() ? { email: staffInvite.email.trim() } : {}),
          ...(staffInvite.phone.trim() ? { phone: staffInvite.phone.trim() } : {}),
          role: staffInvite.role,
          permissions: defaultPerms,
        });
        setSavedStaffCount((c) => c + 1);
        setStaffInvite({ name: '', email: '', phone: '', role: 'nurse' });
        await adminApi.updateProfile({ setupStep: targetStep });
      } else {
        await adminApi.updateProfile({ setupStep: targetStep });
      }

      setStep(targetStep);
      setSuccess(skip ? 'Step skipped. You can complete it anytime later.' : 'Progress saved.');
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to save this step right now.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const existing = await adminApi.getWebsite();
      const baseSections: AdminWebsiteSection[] =
        existing.sections.length > 0
          ? existing.sections.map((s) => ({ ...s, published: true }))
          : [
              {
                id: 'home',
                type: 'hero',
                title: (appearance.heroTitle || clinic.name || 'Welcome').trim(),
                ...(appearance.heroSubtitle.trim()
                  ? { subtitle: appearance.heroSubtitle.trim() }
                  : {}),
                order: 0,
                published: true,
              },
            ];

      await adminApi.saveWebsite({
        sections: baseSections,
        theme: existing.theme ?? {
          primaryColor: appearance.primaryColor,
          primaryHoverColor: appearance.primaryHoverColor,
          fontFamily: appearance.fontFamily,
        },
        publish: true,
      });

      await adminApi.updateProfile({
        setupStep: 7,
        setupCompleted: true,
      });
      invalidatePublicClinicCache();
      setSuccess('Clinic website published! Redirecting to overview...');
      window.setTimeout(() => navigate('/admin'), 800);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to publish right now.'
      );
    } finally {
      setSaving(false);
    }
  };

  const toggleWorkingDay = (day: WeekdayKey) => {
    setSchedule((prev) => {
      const exists = prev.workingDays.includes(day);
      return {
        ...prev,
        workingDays: exists
          ? prev.workingDays.filter((d) => d !== day)
          : [...prev.workingDays, day],
      };
    });
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <AdminHeader
        title="Clinic Setup Wizard"
        description="Configure your clinic in 7 quick steps. Optional steps can be skipped anytime without blocking access to your dashboard."
        action={
          <Link
            to="/admin"
            className="text-sm font-medium text-slate-600 hover:text-[#0F766E]"
          >
            Back to Overview
          </Link>
        }
      />

      {/* Stepper */}
      <ol className="grid grid-cols-7 gap-1.5" aria-label="Setup steps">
        {WIZARD_STEPS.map(({ step: s, label }) => {
          const active = step === s;
          const done = step > s;
          return (
            <li key={s}>
              <button
                type="button"
                onClick={() => setStep(s)}
                className={cn(
                  'w-full flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-medium transition-colors',
                  active
                    ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                    : done
                      ? 'border-teal-200 bg-white text-slate-700'
                      : 'border-slate-200 bg-white text-slate-400'
                )}
              >
                <span
                  className={cn(
                    'inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold',
                    active
                      ? 'bg-[#0F766E] text-white'
                      : done
                        ? 'bg-teal-100 text-[#0F766E]'
                        : 'bg-slate-100 text-slate-500'
                  )}
                >
                  {done ? <Check className="h-3 w-3" /> : s}
                </span>
                <span className="hidden sm:inline truncate max-w-full">{label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <FeedbackBanner error={error} success={success} />

      <Card padding="lg" className="space-y-5">
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">1. Clinic Information</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Clinic Name"
                required
                value={clinic.name ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, name: e.target.value }))}
              />
              <Input
                label="Logo URL (HTTPS, optional)"
                placeholder="https://..."
                value={clinic.logoUrl ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, logoUrl: e.target.value }))}
              />
              <Input
                label="Phone"
                type="tel"
                value={clinic.phone ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, phone: e.target.value }))}
              />
              <Input
                label="WhatsApp Number"
                type="tel"
                value={clinic.whatsappPhone ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, whatsappPhone: e.target.value }))}
              />
              <Input
                label="Email"
                type="email"
                value={clinic.email ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, email: e.target.value }))}
              />
              <Input
                label="Address Line 1"
                value={clinic.addressLine1 ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, addressLine1: e.target.value }))}
              />
              <Input
                label="City"
                value={clinic.city ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, city: e.target.value }))}
              />
              <Input
                label="Pincode"
                maxLength={6}
                value={clinic.pincode ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, pincode: e.target.value }))}
              />
            </div>
            <Input
              label="Google Maps Embed URL (Optional)"
              placeholder="https://www.google.com/maps/embed?..."
              value={clinic.mapEmbedUrl ?? ''}
              onChange={(e) => setClinic((p) => ({ ...p, mapEmbedUrl: e.target.value }))}
            />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">About / Description</span>
              <textarea
                rows={3}
                value={clinic.about ?? ''}
                onChange={(e) => setClinic((p) => ({ ...p, about: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">2. Doctor Profile</h2>
            <p className="text-xs text-slate-600">
              {savedDoctorCount > 0
                ? `${savedDoctorCount} doctor profile(s) saved. You can add another or continue.`
                : 'Add the first practising doctor at your clinic (optional to skip).'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Doctor Name"
                value={doctor.name}
                onChange={(e) => setDoctor((p) => ({ ...p, name: e.target.value }))}
              />
              <Input
                label="Specialization"
                value={doctor.specialization}
                onChange={(e) => setDoctor((p) => ({ ...p, specialization: e.target.value }))}
              />
              <Input
                label="Qualifications"
                value={doctor.qualifications}
                onChange={(e) => setDoctor((p) => ({ ...p, qualifications: e.target.value }))}
              />
              <Input
                label="Experience (Years)"
                type="number"
                min={0}
                value={doctor.experienceYears}
                onChange={(e) => setDoctor((p) => ({ ...p, experienceYears: e.target.value }))}
              />
              <Input
                label="Photo URL (HTTPS, optional)"
                value={doctor.photoUrl}
                onChange={(e) => setDoctor((p) => ({ ...p, photoUrl: e.target.value }))}
              />
            </div>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-slate-700">Short Bio (Optional)</span>
              <textarea
                rows={2}
                value={doctor.bio}
                onChange={(e) => setDoctor((p) => ({ ...p, bio: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </label>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">3. Services</h2>
            <p className="text-xs text-slate-600">
              Add your real consultation services. No preset services are pre-filled.
              {savedServiceCount > 0 ? ` (${savedServiceCount} already saved)` : ''}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
              <div className="sm:col-span-2">
                <Input
                  label="Service Name"
                  value={newService.name}
                  onChange={(e) => setNewService((p) => ({ ...p, name: e.target.value }))}
                />
              </div>
              <Input
                label="Minutes"
                type="number"
                min={5}
                max={240}
                value={String(newService.durationMinutes)}
                onChange={(e) =>
                  setNewService((p) => ({
                    ...p,
                    durationMinutes: Math.max(5, Number(e.target.value) || 15),
                  }))
                }
              />
              <Input
                label="In-Clinic Fee"
                placeholder="e.g. ₹500"
                value={newService.feeDisplay}
                onChange={(e) => setNewService((p) => ({ ...p, feeDisplay: e.target.value }))}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => {
                if (!newService.name.trim()) return;
                setServicesDraft((prev) => [
                  ...prev,
                  {
                    name: newService.name.trim(),
                    durationMinutes: newService.durationMinutes,
                    feeDisplay: newService.feeDisplay.trim(),
                  },
                ]);
                setNewService({ name: '', durationMinutes: 15, feeDisplay: '' });
              }}
            >
              Add Service to List
            </Button>

            {servicesDraft.length > 0 && (
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                {servicesDraft.map((s, idx) => (
                  <li key={`${s.name}-${idx}`} className="flex items-center justify-between px-3 py-2 text-sm">
                    <span>
                      <strong>{s.name}</strong> · {s.durationMinutes} min
                      {s.feeDisplay ? ` · ${s.feeDisplay}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setServicesDraft((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-rose-600 hover:text-rose-800"
                      aria-label={`Remove ${s.name}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">4. Clinic Timings</h2>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const selected = schedule.workingDays.includes(day.key);
                return (
                  <button
                    key={day.key}
                    type="button"
                    onClick={() => toggleWorkingDay(day.key)}
                    className={cn(
                      'rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                      selected
                        ? 'border-[#0F766E] bg-[#0F766E] text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    )}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Input
                label="Open Time"
                type="time"
                value={schedule.openTime}
                onChange={(e) => setSchedule((p) => ({ ...p, openTime: e.target.value }))}
              />
              <Input
                label="Close Time"
                type="time"
                value={schedule.closeTime}
                onChange={(e) => setSchedule((p) => ({ ...p, closeTime: e.target.value }))}
              />
              <Input
                label="Slot (min)"
                type="number"
                min={5}
                max={240}
                value={String(schedule.defaultSlotDurationMin)}
                onChange={(e) =>
                  setSchedule((p) => ({
                    ...p,
                    defaultSlotDurationMin: Math.max(5, Number(e.target.value) || 15),
                  }))
                }
              />
              <Input
                label="Buffer (min)"
                type="number"
                min={0}
                max={120}
                value={String(schedule.bufferMin)}
                onChange={(e) =>
                  setSchedule((p) => ({
                    ...p,
                    bufferMin: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={schedule.includeBreak}
                onChange={(e) =>
                  setSchedule((p) => ({ ...p, includeBreak: e.target.checked }))
                }
              />
              Include daily lunch/break window
            </label>
            {schedule.includeBreak && (
              <div className="grid grid-cols-2 gap-3 max-w-sm">
                <Input
                  label="Break Start"
                  type="time"
                  value={schedule.breakStart}
                  onChange={(e) => setSchedule((p) => ({ ...p, breakStart: e.target.value }))}
                />
                <Input
                  label="Break End"
                  type="time"
                  value={schedule.breakEnd}
                  onChange={(e) => setSchedule((p) => ({ ...p, breakEnd: e.target.value }))}
                />
              </div>
            )}
            <Input
              label="Holidays (comma-separated YYYY-MM-DD, optional)"
              placeholder="2027-01-26, 2027-08-15"
              value={schedule.holidaysText}
              onChange={(e) => setSchedule((p) => ({ ...p, holidaysText: e.target.value }))}
            />
            <label className="block space-y-1 max-w-xs">
              <span className="text-sm font-medium text-slate-700">Booking Approval Mode</span>
              <select
                value={clinic.bookingMode ?? 'manual'}
                onChange={(e) =>
                  setClinic((p) => ({
                    ...p,
                    bookingMode: e.target.value === 'auto' ? 'auto' : 'manual',
                  }))
                }
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="manual">Manual Approval (pending first)</option>
                <option value="auto">Auto-Confirm Immediately</option>
              </select>
            </label>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">5. Website Appearance</h2>
            <div className="flex flex-wrap gap-2">
              {THEME_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() =>
                    setAppearance((p) => ({
                      ...p,
                      primaryColor: preset.primaryColor,
                      primaryHoverColor: preset.primaryHoverColor,
                    }))
                  }
                  className={cn(
                    'inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium',
                    appearance.primaryColor === preset.primaryColor
                      ? 'border-slate-900 bg-slate-50'
                      : 'border-slate-200 bg-white'
                  )}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full"
                    style={{ backgroundColor: preset.primaryColor }}
                  />
                  {preset.name}
                </button>
              ))}
            </div>
            <label className="block space-y-1 max-w-xs">
              <span className="text-sm font-medium text-slate-700">Font Family</span>
              <select
                value={appearance.fontFamily}
                onChange={(e) =>
                  setAppearance((p) => ({ ...p, fontFamily: e.target.value }))
                }
                className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {ALLOWED_FONTS.map((font) => (
                  <option key={font} value={font}>
                    {font}
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="Home Page Heading"
              value={appearance.heroTitle}
              onChange={(e) => setAppearance((p) => ({ ...p, heroTitle: e.target.value }))}
            />
            <Input
              label="Intro Text (Subtitle)"
              value={appearance.heroSubtitle}
              onChange={(e) => setAppearance((p) => ({ ...p, heroSubtitle: e.target.value }))}
            />
          </div>
        )}

        {step === 6 && (
          <div className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">6. Staff Invitation (Optional)</h2>
            <p className="text-xs text-slate-600">
              Invite a nurse or front-desk helper. {savedStaffCount > 0 ? `${savedStaffCount} staff member(s) already added.` : 'You can also skip and add staff later.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Staff Name"
                value={staffInvite.name}
                onChange={(e) => setStaffInvite((p) => ({ ...p, name: e.target.value }))}
              />
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Role</span>
                <select
                  value={staffInvite.role}
                  onChange={(e) =>
                    setStaffInvite((p) => ({
                      ...p,
                      role: e.target.value === 'helper' ? 'helper' : 'nurse',
                    }))
                  }
                  className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="nurse">Nurse</option>
                  <option value="helper">Helper</option>
                </select>
              </label>
              <Input
                label="Email (optional if phone provided)"
                type="email"
                value={staffInvite.email}
                onChange={(e) => setStaffInvite((p) => ({ ...p, email: e.target.value }))}
              />
              <Input
                label="Phone (optional if email provided)"
                type="tel"
                value={staffInvite.phone}
                onChange={(e) => setStaffInvite((p) => ({ ...p, phone: e.target.value }))}
              />
            </div>
          </div>
        )}

        {step === 7 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-[#0F766E]">
              <CheckCircle2 className="h-5 w-5" />
              <h2 className="text-lg font-semibold text-slate-900">7. Preview &amp; Publish</h2>
            </div>
            <p className="text-sm text-slate-600">
              Review your setup summary and publish your clinic website to make booking live.
            </p>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2 text-sm">
              <p><span className="text-slate-500">Clinic Name:</span> <strong>{clinic.name || 'Not set yet'}</strong></p>
              <p><span className="text-slate-500">Doctors Added:</span> <strong>{savedDoctorCount}</strong></p>
              <p><span className="text-slate-500">Services Added:</span> <strong>{savedServiceCount}</strong></p>
              <p><span className="text-slate-500">Staff Invited:</span> <strong>{savedStaffCount}</strong></p>
              <p><span className="text-slate-500">Booking Mode:</span> <strong>{clinic.bookingMode === 'auto' ? 'Auto-Confirm' : 'Manual Approval'}</strong></p>
              <p><span className="text-slate-500">Theme Font:</span> <strong>{appearance.fontFamily}</strong></p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                size="lg"
                loading={saving}
                leftIcon={<Globe className="h-4 w-4" />}
                onClick={() => void handlePublish()}
              >
                Publish Website
              </Button>
              <Link
                to="/"
                className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Preview Site
              </Link>
            </div>
          </div>
        )}

        {/* Footer Controls */}
        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={step === 1 || saving}
            leftIcon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
          >
            Previous
          </Button>

          <div className="flex items-center gap-2">
            {step < 7 && (
              <>
                {step >= 2 && step <= 6 && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saving}
                    onClick={() => void handleSaveStep(step + 1, true)}
                  >
                    Skip for now
                  </Button>
                )}
                <Button
                  type="button"
                  loading={saving}
                  rightIcon={<ArrowRight className="h-4 w-4" />}
                  onClick={() => void handleSaveStep(step + 1, false)}
                >
                  Save &amp; Continue
                </Button>
              </>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
