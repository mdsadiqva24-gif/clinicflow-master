import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Card, Input, Skeleton } from '../ui';
import { adminApi } from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import type { AdminScheduleConfig, ScheduleBreak, WeekdayKey } from '../../types/admin';
import { cn } from '../../utils/cn';
import { AdminHeader, FeedbackBanner, WEEKDAYS } from './AdminShared';

export function AdminSchedulePage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [holidaysText, setHolidaysText] = useState('');

  const [config, setConfig] = useState<Omit<AdminScheduleConfig, 'updatedAt'>>({
    timezone: 'Asia/Kolkata',
    workingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
    openTime: '09:30',
    closeTime: '18:30',
    breaks: [],
    holidays: [],
    defaultSlotDurationMin: 15,
    bufferMin: 0,
    maxAdvanceDays: 30,
    dailyBookingLimit: null,
    minNoticeMinutes: 0,
  });

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getSchedule();
      if (res.schedule) {
        setConfig({
          timezone: res.schedule.timezone || 'Asia/Kolkata',
          workingDays: res.schedule.workingDays ?? ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
          openTime: res.schedule.openTime || '09:30',
          closeTime: res.schedule.closeTime || '18:30',
          breaks: res.schedule.breaks ?? [],
          holidays: res.schedule.holidays ?? [],
          defaultSlotDurationMin: res.schedule.defaultSlotDurationMin || 15,
          bufferMin: res.schedule.bufferMin ?? 0,
          maxAdvanceDays: res.schedule.maxAdvanceDays ?? 30,
          dailyBookingLimit: res.schedule.dailyBookingLimit ?? null,
          minNoticeMinutes: res.schedule.minNoticeMinutes ?? 0,
        });
        setHolidaysText((res.schedule.holidays ?? []).join(', '));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load schedule.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  const toggleDay = (day: WeekdayKey) => {
    setConfig((prev) => {
      const has = prev.workingDays.includes(day);
      return {
        ...prev,
        workingDays: has
          ? prev.workingDays.filter((d) => d !== day)
          : [...prev.workingDays, day],
      };
    });
  };

  const addBreak = () => {
    setConfig((prev) => ({
      ...prev,
      breaks: [...prev.breaks, { startTime: '13:00', endTime: '14:00', label: 'Break' }],
    }));
  };

  const updateBreak = (index: number, patch: Partial<ScheduleBreak>) => {
    setConfig((prev) => ({
      ...prev,
      breaks: prev.breaks.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    }));
  };

  const handleSave = async () => {
    if (config.workingDays.length === 0) {
      setError('Select at least one working day.');
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const holidays = holidaysText
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
      await adminApi.updateSchedule({ ...config, holidays });
      setSuccess('Clinic schedule saved and live availability updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save schedule.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <AdminHeader
        title="Clinic Schedule"
        description="Configure working days, clinic hours, breaks, holidays, slot duration, and booking limits."
      />

      <FeedbackBanner error={error} success={success} />

      {loading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : (
        <Card padding="lg" className="space-y-6">
          <div className="space-y-2">
            <span className="text-sm font-medium text-slate-800">Working Days</span>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((day) => {
                const selected = config.workingDays.includes(day.key);
                return (
                  <button
                    key={day.key}
                    type="button"
                    onClick={() => toggleDay(day.key)}
                    className={cn(
                      'rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors',
                      selected
                        ? 'border-[#0F766E] bg-[#0F766E] text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    )}
                  >
                    {day.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Input label="Open Time" type="time" value={config.openTime} onChange={(e) => setConfig((p) => ({ ...p, openTime: e.target.value }))} />
            <Input label="Close Time" type="time" value={config.closeTime} onChange={(e) => setConfig((p) => ({ ...p, closeTime: e.target.value }))} />
            <Input
              label="Default Slot (min)"
              type="number"
              min={5}
              max={240}
              value={String(config.defaultSlotDurationMin)}
              onChange={(e) => setConfig((p) => ({ ...p, defaultSlotDurationMin: Math.max(5, Number(e.target.value) || 15) }))}
            />
            <Input
              label="Buffer (min)"
              type="number"
              min={0}
              max={120}
              value={String(config.bufferMin)}
              onChange={(e) => setConfig((p) => ({ ...p, bufferMin: Math.max(0, Number(e.target.value) || 0) }))}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              label="Max Advance Days"
              type="number"
              min={0}
              max={365}
              value={String(config.maxAdvanceDays)}
              onChange={(e) => setConfig((p) => ({ ...p, maxAdvanceDays: Math.max(0, Number(e.target.value) || 0) }))}
            />
            <Input
              label="Daily Booking Limit (Optional)"
              type="number"
              min={1}
              placeholder="Unlimited"
              value={config.dailyBookingLimit !== null ? String(config.dailyBookingLimit) : ''}
              onChange={(e) =>
                setConfig((p) => ({
                  ...p,
                  dailyBookingLimit: e.target.value ? Math.max(1, Number(e.target.value)) : null,
                }))
              }
            />
            <Input
              label="Min Notice (min)"
              type="number"
              min={0}
              value={String(config.minNoticeMinutes)}
              onChange={(e) => setConfig((p) => ({ ...p, minNoticeMinutes: Math.max(0, Number(e.target.value) || 0) }))}
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-800">Daily Breaks</span>
              <Button size="sm" variant="outline" leftIcon={<Plus className="h-3.5 w-3.5" />} onClick={addBreak}>
                Add Break
              </Button>
            </div>
            {config.breaks.length === 0 ? (
              <p className="text-xs text-slate-500">No breaks configured.</p>
            ) : (
              <div className="space-y-2">
                {config.breaks.map((brk, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                    <Input label="Start" type="time" value={brk.startTime} onChange={(e) => updateBreak(idx, { startTime: e.target.value })} />
                    <Input label="End" type="time" value={brk.endTime} onChange={(e) => updateBreak(idx, { endTime: e.target.value })} />
                    <Input label="Label" value={brk.label ?? ''} onChange={(e) => updateBreak(idx, { label: e.target.value })} />
                    <Button
                      variant="outline"
                      size="sm"
                      className="border-rose-200 text-rose-700 hover:bg-rose-50"
                      leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() =>
                        setConfig((p) => ({
                          ...p,
                          breaks: p.breaks.filter((_, i) => i !== idx),
                        }))
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Input
            label="Holidays (comma-separated YYYY-MM-DD)"
            placeholder="2027-01-26, 2027-08-15"
            value={holidaysText}
            onChange={(e) => setHolidaysText(e.target.value)}
          />

          <div className="pt-2 border-t border-slate-100 flex justify-end">
            <Button loading={saving} onClick={() => void handleSave()}>
              Save Schedule
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
