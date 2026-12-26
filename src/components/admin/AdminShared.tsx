import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { LicenceStatusView } from '../../types';
import type { StaffPermission, WeekdayKey } from '../../types/admin';
import { cn } from '../../utils/cn';

export const WEEKDAYS: Array<{ key: WeekdayKey; label: string; short: string }> = [
  { key: 'mon', label: 'Monday', short: 'Mon' },
  { key: 'tue', label: 'Tuesday', short: 'Tue' },
  { key: 'wed', label: 'Wednesday', short: 'Wed' },
  { key: 'thu', label: 'Thursday', short: 'Thu' },
  { key: 'fri', label: 'Friday', short: 'Fri' },
  { key: 'sat', label: 'Saturday', short: 'Sat' },
  { key: 'sun', label: 'Sunday', short: 'Sun' },
];

export const STAFF_PERMISSION_OPTIONS: Array<{
  key: StaffPermission;
  label: string;
  description: string;
}> = [
  {
    key: 'mark_arrived',
    label: 'Mark Arrived',
    description: 'Check in patients when they reach reception',
  },
  {
    key: 'mark_completed',
    label: 'Mark Completed',
    description: 'Close consultations after the visit',
  },
  {
    key: 'create_walk_in',
    label: 'Create Walk-In',
    description: 'Book walk-in visits for arriving patients',
  },
  {
    key: 'mark_no_show',
    label: 'Mark No-Show',
    description: 'Mark missed confirmed appointments',
  },
  {
    key: 'cancel_appointment',
    label: 'Cancel Appointments',
    description: 'Cancel bookings and release slots',
  },
  {
    key: 'view_patients',
    label: 'View Patients',
    description: 'Read basic patient contact details',
  },
];

export const THEME_PRESETS: Array<{
  name: string;
  primaryColor: string;
  primaryHoverColor: string;
}> = [
  { name: 'Medical Teal', primaryColor: '#0F766E', primaryHoverColor: '#0D9488' },
  { name: 'Clinical Slate', primaryColor: '#1E3A8A', primaryHoverColor: '#1D4ED8' },
  { name: 'Calm Forest', primaryColor: '#166534', primaryHoverColor: '#15803D' },
  { name: 'Warm Indigo', primaryColor: '#3730A3', primaryHoverColor: '#4338CA' },
  { name: 'Deep Plum', primaryColor: '#6B21A8', primaryHoverColor: '#7E22CE' },
];

export const ALLOWED_FONTS = [
  'Inter',
  'Plus Jakarta Sans',
  'DM Sans',
  'Manrope',
  'Public Sans',
] as const;

export function AdminHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {title}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{description}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function StatCard({
  label,
  value,
  sublabel,
  tone = 'default',
}: {
  label: string;
  value: number | string;
  sublabel?: string;
  tone?: 'default' | 'teal' | 'amber' | 'rose' | 'emerald';
}) {
  const toneClass =
    tone === 'teal'
      ? 'text-[#0F766E]'
      : tone === 'amber'
        ? 'text-amber-700'
        : tone === 'rose'
          ? 'text-rose-700'
          : tone === 'emerald'
            ? 'text-emerald-700'
            : 'text-slate-900';

  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-4 shadow-2xs">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={cn('mt-1.5 text-2xl font-bold tracking-tight tabular-nums', toneClass)}>
        {value}
      </p>
      {sublabel && <p className="mt-1 text-[11px] text-slate-500">{sublabel}</p>}
    </div>
  );
}

export function FeedbackBanner({
  error,
  success,
}: {
  error?: string | null;
  success?: string | null;
}) {
  if (!error && !success) return null;
  if (error) {
    return (
      <div
        role="alert"
        className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start gap-2.5"
      >
        <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{error}</span>
      </div>
    );
  }
  return (
    <div
      role="status"
      className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 flex items-start gap-2.5"
    >
      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
      <span>{success}</span>
    </div>
  );
}

export function LicenceStatusBar({ licence }: { licence: LicenceStatusView | null }) {
  if (!licence || !licence.inRestrictedMode) return null;

  const statusLabel =
    licence.status === 'suspended'
      ? 'Suspended'
      : licence.status === 'expired'
        ? 'Expired'
        : 'Pending Activation';

  return (
    <div
      role="status"
      className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2"
    >
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <span className="font-semibold">Licence {statusLabel}</span>
        {licence.planName && <span className="text-amber-800/80">· {licence.planName}</span>}
      </div>
      <span className="text-amber-800">
        New bookings are paused. Dashboard records and CSV export remain available.
      </span>
    </div>
  );
}

export function SetupIncompleteBanner({ setupStep }: { setupStep: number }) {
  return (
    <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-lg bg-[#0F766E] text-white flex items-center justify-center shrink-0">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Complete Clinic Setup
          </h2>
          <p className="mt-0.5 text-xs text-slate-700">
            Finish the 7-step setup wizard (currently on step {setupStep} of 7) to add
            clinic details, doctors, services, timings, and publish your website.
          </p>
        </div>
      </div>
      <Link
        to="/admin/setup"
        className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-[#0D9488] transition-colors shrink-0"
      >
        Resume Setup
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
