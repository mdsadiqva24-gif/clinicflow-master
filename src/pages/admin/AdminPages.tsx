import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarCheck,
  Clock,
  Globe,
  RefreshCw,
  Stethoscope,
  UserCog,
} from 'lucide-react';
import { Button, Card, Skeleton } from '../../components/ui';
import { adminApi } from '../../lib/adminApi';
import { api, ApiError } from '../../lib/api';
import type { LicenceStatusView } from '../../types';
import type { AdminClinicProfile, AdminOverviewResponse } from '../../types/admin';
import {
  AdminHeader,
  FeedbackBanner,
  LicenceStatusBar,
  SetupIncompleteBanner,
  StatCard,
} from '../../components/admin/AdminShared';
import { AdminWebsitePage } from '../../components/admin/AdminWebsitePage';

export { AdminAppointmentsPage } from '../../components/admin/AdminAppointmentsPage';
export {
  AdminDoctorsPage,
  AdminPatientsPage,
  AdminServicesPage,
  AdminStaffPage,
} from '../../components/admin/AdminCatalogPages';
export { AdminSchedulePage } from '../../components/admin/AdminSchedulePage';
export { AdminNotificationsPage } from '../../components/admin/AdminNotificationsPage';
export { AdminSettingsPage } from '../../components/admin/AdminSettingsPage';
export { AdminWebsitePage } from '../../components/admin/AdminWebsitePage';
export { SetupWizardPage } from '../../components/admin/SetupWizardPage';

export function AdminGalleryPage() {
  return <AdminWebsitePage initialGalleryOnly />;
}

export function AdminOverviewPage() {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [profile, setProfile] = useState<AdminClinicProfile | null>(null);
  const [licence, setLicence] = useState<LicenceStatusView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, profRes, licRes] = await Promise.all([
        adminApi.getOverview(),
        adminApi.getProfile(),
        api.getLicenceStatus().catch(() => null),
      ]);
      setOverview(ovRes);
      setProfile(profRes.profile);
      setLicence(licRes);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load clinic overview right now.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const showSetupBanner = profile ? !profile.setupCompleted : false;

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Overview"
        description="Real-time clinic snapshot and quick actions for owners and doctors."
        action={
          <Button
            variant="outline"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={() => void loadOverview()}
          >
            Refresh
          </Button>
        }
      />

      <LicenceStatusBar licence={licence} />
      {showSetupBanner && <SetupIncompleteBanner setupStep={profile?.setupStep ?? 1} />}
      <FeedbackBanner error={error} />

      {loading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <Skeleton key={idx} className="h-24 rounded-xl" />
          ))}
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">
              Today&apos;s Appointments ({overview?.todayDate ?? '—'})
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <StatCard label="Pending" value={overview?.today.pending ?? 0} tone="amber" />
              <StatCard label="Confirmed" value={overview?.today.confirmed ?? 0} tone="teal" />
              <StatCard label="Arrived" value={overview?.today.arrived ?? 0} tone="teal" />
              <StatCard label="Completed" value={overview?.today.completed ?? 0} tone="emerald" />
              <StatCard label="Cancelled" value={overview?.today.cancelled ?? 0} tone="rose" />
              <StatCard label="No-Show" value={overview?.today.no_show ?? 0} />
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">Clinic Directory</h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <StatCard label="Upcoming Visits" value={overview?.upcomingCount ?? 0} tone="teal" />
              <StatCard label="Total Patients" value={overview?.totalPatients ?? 0} />
              <StatCard label="Active Doctors" value={overview?.activeDoctors ?? 0} />
              <StatCard label="Active Staff" value={overview?.activeStaff ?? 0} />
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">Quick Actions</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                {
                  to: '/admin/appointments',
                  icon: CalendarCheck,
                  title: 'Manage Appointments',
                  desc: 'Confirm requests, check in arrivals, or log a walk-in.',
                },
                {
                  to: '/admin/doctors',
                  icon: Stethoscope,
                  title: 'Doctors & Services',
                  desc: 'Add real doctor profiles, durations, and consultation types.',
                },
                {
                  to: '/admin/schedule',
                  icon: Clock,
                  title: 'Clinic Hours & Holidays',
                  desc: 'Publish weekly shifts, breaks, and booking windows.',
                },
                {
                  to: '/admin/staff',
                  icon: UserCog,
                  title: 'Staff Access',
                  desc: 'Invite nurses and helpers with granular permissions.',
                },
                {
                  to: '/admin/website',
                  icon: Globe,
                  title: 'Website Editor',
                  desc: 'Safely customize clinic text, images, and theme presets.',
                },
              ].map(({ to, icon: Icon, title, desc }) => (
                <Link key={to} to={to} className="group">
                  <Card padding="md" className="h-full flex flex-col justify-between gap-3 transition-colors group-hover:border-[#0F766E]">
                    <div className="flex items-start gap-3">
                      <div className="h-9 w-9 rounded-lg bg-teal-50 text-[#0F766E] flex items-center justify-center shrink-0">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{desc}</p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E]">
                      Open <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  </Card>
                </Link>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
