import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button, Card, Input, Skeleton } from '../ui';
import { adminApi } from '../../lib/adminApi';
import { api, ApiError } from '../../lib/api';
import { invalidatePublicClinicCache } from '../../hooks/usePublicClinic';
import type { LicenceStatusView } from '../../types';
import type { AdminClinicProfile } from '../../types/admin';
import { AdminHeader, FeedbackBanner } from './AdminShared';

export function AdminSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [licence, setLicence] = useState<LicenceStatusView | null>(null);
  const [profile, setProfile] = useState<Partial<AdminClinicProfile>>({
    name: '',
    tagline: '',
    about: '',
    phone: '',
    whatsappPhone: '',
    email: '',
    addressLine1: '',
    city: '',
    state: '',
    pincode: '',
    logoUrl: '',
    mapEmbedUrl: '',
    timezone: 'Asia/Kolkata',
    bookingMode: 'manual',
    cancelGraceHours: 2,
  });

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [profileRes, licenceRes] = await Promise.all([
        adminApi.getProfile(),
        api.getLicenceStatus().catch(() => null),
      ]);
      setProfile(profileRes.profile);
      setLicence(licenceRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load clinic settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      await adminApi.updateProfile(profile);
      invalidatePublicClinicCache();
      setSuccess('Clinic settings saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <AdminHeader
        title="Clinic Settings"
        description="Manage clinic contact details, booking approval rules, cancellation grace period, and view read-only licence status."
      />

      <FeedbackBanner error={error} success={success} />

      {loading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : (
        <>
          <Card padding="lg" className="space-y-4">
            <h2 className="text-base font-semibold text-slate-900">Clinic Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input label="Clinic Name" value={profile.name ?? ''} onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))} />
              <Input label="Tagline" value={profile.tagline ?? ''} onChange={(e) => setProfile((p) => ({ ...p, tagline: e.target.value }))} />
              <Input label="Phone" type="tel" value={profile.phone ?? ''} onChange={(e) => setProfile((p) => ({ ...p, phone: e.target.value }))} />
              <Input label="WhatsApp Number" type="tel" value={profile.whatsappPhone ?? ''} onChange={(e) => setProfile((p) => ({ ...p, whatsappPhone: e.target.value }))} />
              <Input label="Email" type="email" value={profile.email ?? ''} onChange={(e) => setProfile((p) => ({ ...p, email: e.target.value }))} />
              <Input label="Logo URL (HTTPS)" value={profile.logoUrl ?? ''} onChange={(e) => setProfile((p) => ({ ...p, logoUrl: e.target.value }))} />
              <Input label="Address Line 1" value={profile.addressLine1 ?? ''} onChange={(e) => setProfile((p) => ({ ...p, addressLine1: e.target.value }))} />
              <Input label="City" value={profile.city ?? ''} onChange={(e) => setProfile((p) => ({ ...p, city: e.target.value }))} />
              <Input label="State" value={profile.state ?? ''} onChange={(e) => setProfile((p) => ({ ...p, state: e.target.value }))} />
              <Input label="Pincode" maxLength={6} value={profile.pincode ?? ''} onChange={(e) => setProfile((p) => ({ ...p, pincode: e.target.value }))} />
            </div>
            <Input label="Google Maps Embed URL (Optional)" value={profile.mapEmbedUrl ?? ''} onChange={(e) => setProfile((p) => ({ ...p, mapEmbedUrl: e.target.value }))} />

            <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Booking Mode</span>
                <select
                  value={profile.bookingMode ?? 'manual'}
                  onChange={(e) =>
                    setProfile((p) => ({
                      ...p,
                      bookingMode: e.target.value === 'auto' ? 'auto' : 'manual',
                    }))
                  }
                  className="w-full h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="manual">Manual Approval (starts pending)</option>
                  <option value="auto">Auto-Confirm Immediately</option>
                </select>
              </label>

              <Input
                label="Cancel Grace Period (Hours)"
                type="number"
                min={0}
                max={168}
                helperText="Minimum hours before visit that patients can self-cancel."
                value={String(profile.cancelGraceHours ?? 2)}
                onChange={(e) =>
                  setProfile((p) => ({
                    ...p,
                    cancelGraceHours: Math.max(0, Math.min(168, Number(e.target.value) || 0)),
                  }))
                }
              />
            </div>

            <div className="pt-2 flex justify-end">
              <Button loading={saving} onClick={() => void handleSave()}>
                Save Settings
              </Button>
            </div>
          </Card>

          {/* Strictly read-only licence summary */}
          <Card padding="md" className="bg-slate-50/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Licence Status (Read-Only)
                </h2>
              </div>
              {licence && (
                <span
                  className={
                    licence.status === 'active'
                      ? 'inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800'
                      : licence.status === 'suspended'
                        ? 'inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800'
                        : licence.status === 'expired'
                          ? 'inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800'
                          : 'inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700'
                  }
                >
                  {licence.status === 'active'
                    ? 'Active'
                    : licence.status === 'suspended'
                      ? 'Suspended'
                      : licence.status === 'expired'
                        ? 'Expired'
                        : 'Pending Activation'}
                </span>
              )}
            </div>
            {licence ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-700 pt-1">
                  <div>
                    <span className="text-slate-500 block">Plan</span>
                    <strong>{licence.planName ?? '—'}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Valid Until</span>
                    <strong>
                      {licence.licenceExpiresAt
                        ? new Date(licence.licenceExpiresAt).toLocaleDateString('en-IN', {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                          })
                        : 'No expiry set'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Revision</span>
                    <strong>
                      {typeof licence.revision === 'number' ? `#${licence.revision}` : '—'}
                    </strong>
                  </div>
                </div>
                {licence.inRestrictedMode && (
                  <p className="text-xs text-amber-800">
                    New appointment bookings are currently paused. Existing records and CSV export remain available.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                Licence status is managed exclusively by the vendor and cannot be edited here.
              </p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
