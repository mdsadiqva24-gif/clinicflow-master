import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Globe,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { Button, Card, EmptyState, Input, Skeleton } from '../ui';
import { adminApi } from '../../lib/adminApi';
import { ApiError } from '../../lib/api';
import { invalidatePublicClinicCache } from '../../hooks/usePublicClinic';
import type {
  AdminWebsiteSection,
  AdminWebsiteTheme,
  WebsiteSectionType,
} from '../../types/admin';
import { cn } from '../../utils/cn';
import {
  ALLOWED_FONTS,
  AdminHeader,
  FeedbackBanner,
  THEME_PRESETS,
} from './AdminShared';

type EditorMode = 'basic' | 'advanced';

const SECTION_TYPE_LABELS: Array<{ type: WebsiteSectionType; label: string }> = [
  { type: 'hero', label: 'Hero Banner' },
  { type: 'welcome', label: 'Welcome Note' },
  { type: 'about', label: 'About Clinic' },
  { type: 'doctors_preview', label: 'Doctors Preview' },
  { type: 'services_preview', label: 'Services Preview' },
  { type: 'gallery', label: 'Gallery' },
  { type: 'contact_cta', label: 'Contact Call-to-Action' },
];

export function AdminWebsitePage({ initialGalleryOnly = false }: { initialGalleryOnly?: boolean }) {
  const [mode, setMode] = useState<EditorMode>('basic');
  const [sections, setSections] = useState<AdminWebsiteSection[]>([]);
  const [theme, setTheme] = useState<AdminWebsiteTheme>({
    primaryColor: '#0F766E',
    primaryHoverColor: '#0D9488',
    fontFamily: 'Inter',
  });
  const [newType, setNewType] = useState<WebsiteSectionType>(
    initialGalleryOnly ? 'gallery' : 'about'
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadWebsite = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.getWebsite();
      setSections(res.sections);
      if (res.theme) {
        setTheme({
          primaryColor: res.theme.primaryColor || '#0F766E',
          primaryHoverColor: res.theme.primaryHoverColor || '#0D9488',
          fontFamily: res.theme.fontFamily || 'Inter',
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load website content.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWebsite();
  }, [loadWebsite]);

  const addSection = () => {
    const id = `${newType}_${Date.now().toString(36).slice(-4)}`;
    const label = SECTION_TYPE_LABELS.find((t) => t.type === newType)?.label ?? 'Section';
    setSections((prev) => [
      ...prev,
      {
        id,
        type: newType,
        title: label,
        subtitle: '',
        body: '',
        order: prev.length,
        published: true,
        ...(newType === 'gallery' ? { galleryItems: [] } : {}),
      },
    ]);
  };

  const updateSection = (id: string, patch: Partial<AdminWebsiteSection>) => {
    setSections((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const copy = [...sections];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    setSections(copy.map((s, idx) => ({ ...s, order: idx })));
  };

  const handleSave = async (publish: boolean) => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const normalized = sections.map((s, idx) => ({
        ...s,
        order: idx,
        ...(s.ctaHref ? { ctaHref: s.ctaHref.trim() } : { ctaHref: undefined }),
        ...(s.imageUrl ? { imageUrl: s.imageUrl.trim() } : { imageUrl: undefined }),
      }));
      await adminApi.saveWebsite({
        sections: normalized,
        theme,
        publish,
      });
      if (publish) {
        invalidatePublicClinicCache();
      }
      setSuccess(
        publish
          ? 'Website published and public cache refreshed.'
          : 'Draft saved safely (not yet published).'
      );
      await loadWebsite();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to save website changes. Raw HTML and unsafe URLs are not permitted.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminHeader
        title={initialGalleryOnly ? 'Gallery & Website Editor' : 'Website Editor'}
        description="Safe structured content editor — edit text, HTTPS images, order, visibility, and theme presets. Raw HTML and scripts are strictly blocked."
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              loading={saving}
              leftIcon={<Save className="h-4 w-4" />}
              onClick={() => void handleSave(false)}
            >
              Save Draft
            </Button>
            <Button
              loading={saving}
              leftIcon={<Globe className="h-4 w-4" />}
              onClick={() => void handleSave(true)}
            >
              Publish
            </Button>
          </div>
        }
      />

      <FeedbackBanner error={error} success={success} />

      {/* Mode toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="inline-flex rounded-lg bg-slate-100 p-1 gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'basic'}
            onClick={() => setMode('basic')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-sm font-medium',
              mode === 'basic' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            )}
          >
            Basic Editor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'advanced'}
            onClick={() => setMode('advanced')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-sm font-medium',
              mode === 'advanced' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            )}
          >
            Advanced Builder &amp; Preview
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="New section type"
            value={newType}
            onChange={(e) => setNewType(e.target.value as WebsiteSectionType)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
          >
            {SECTION_TYPE_LABELS.map((item) => (
              <option key={item.type} value={item.type}>
                {item.label}
              </option>
            ))}
          </select>
          <Button size="sm" variant="outline" leftIcon={<Plus className="h-3.5 w-3.5" />} onClick={addSection}>
            Add Section
          </Button>
        </div>
      </div>

      {/* Theme controls */}
      <Card padding="md" className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Brand Theme</h2>
        <div className="flex flex-wrap items-center gap-3">
          {THEME_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() =>
                setTheme((prev) => ({
                  ...prev,
                  primaryColor: preset.primaryColor,
                  primaryHoverColor: preset.primaryHoverColor,
                }))
              }
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium',
                theme.primaryColor === preset.primaryColor
                  ? 'border-slate-900 bg-slate-50'
                  : 'border-slate-200 bg-white'
              )}
            >
              <span
                className="h-3 w-3 rounded-full"
                style={{ backgroundColor: preset.primaryColor }}
              />
              {preset.name}
            </button>
          ))}
          <select
            aria-label="Theme font family"
            value={theme.fontFamily ?? 'Inter'}
            onChange={(e) => setTheme((prev) => ({ ...prev, fontFamily: e.target.value }))}
            className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs"
          >
            {ALLOWED_FONTS.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {loading ? (
        <Skeleton className="h-48 w-full rounded-xl" />
      ) : sections.length === 0 ? (
        <EmptyState
          icon={<Globe className="h-6 w-6" />}
          title="No website sections configured yet"
          description="Add structured sections like Hero Banner, About Clinic, or Gallery to customize your public clinic website."
          action={{ label: 'Add Section', onClick: addSection }}
        />
      ) : (
        <div className={cn('grid gap-6', mode === 'advanced' ? 'lg:grid-cols-2' : 'grid-cols-1')}>
          {/* Editor Column */}
          <div className="space-y-4">
            {sections.map((section, idx) => (
              <Card key={section.id} padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-[#0F766E]">
                      {section.type}
                    </span>
                    <span className="text-xs text-slate-400 font-mono">{section.id}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveSection(idx, -1)}
                      className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                      aria-label="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sections.length - 1}
                      onClick={() => moveSection(idx, 1)}
                      className="p-1 rounded hover:bg-slate-100 disabled:opacity-30"
                      aria-label="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateSection(section.id, { published: !section.published })}
                      className="p-1 rounded hover:bg-slate-100"
                      aria-label={section.published ? 'Hide section' : 'Show section'}
                    >
                      {section.published ? (
                        <Eye className="h-3.5 w-3.5 text-[#0F766E]" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5 text-slate-400" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSections((prev) => prev.filter((s) => s.id !== section.id))}
                      className="p-1 rounded hover:bg-rose-50 text-rose-600"
                      aria-label="Delete section"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <Input
                  label="Heading"
                  value={section.title}
                  onChange={(e) => updateSection(section.id, { title: e.target.value })}
                />
                <Input
                  label="Subtitle (Optional)"
                  value={section.subtitle ?? ''}
                  onChange={(e) => updateSection(section.id, { subtitle: e.target.value })}
                />
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-700">Body Text (Plain text only)</span>
                  <textarea
                    rows={3}
                    value={section.body ?? ''}
                    onChange={(e) => updateSection(section.id, { body: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Image URL (HTTPS, optional)"
                    placeholder="https://..."
                    value={section.imageUrl ?? ''}
                    onChange={(e) => updateSection(section.id, { imageUrl: e.target.value })}
                  />
                  <Input
                    label="CTA Label (Optional)"
                    value={section.ctaLabel ?? ''}
                    onChange={(e) => updateSection(section.id, { ctaLabel: e.target.value })}
                  />
                </div>
                {section.ctaLabel && (
                  <Input
                    label="CTA Link (/path or https://...)"
                    value={section.ctaHref ?? ''}
                    onChange={(e) => updateSection(section.id, { ctaHref: e.target.value })}
                  />
                )}
              </Card>
            ))}
          </div>

          {/* Live Preview Column (Advanced Mode) */}
          {mode === 'advanced' && (
            <div className="space-y-4">
              <Card padding="md" className="sticky top-20 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Safe Live Preview
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Font: {theme.fontFamily ?? 'Inter'}
                  </span>
                </div>
                {sections
                  .filter((s) => s.published)
                  .map((s) => (
                    <div
                      key={s.id}
                      className="rounded-lg border border-slate-200 p-4 space-y-1.5 bg-[#FAFAF9]"
                    >
                      <h3
                        className="text-base font-bold"
                        style={{ color: theme.primaryColor || '#0F766E' }}
                      >
                        {s.title}
                      </h3>
                      {s.subtitle && (
                        <p className="text-xs font-medium text-slate-600">{s.subtitle}</p>
                      )}
                      {s.body && (
                        <p className="text-xs leading-relaxed text-slate-700 whitespace-pre-line">
                          {s.body}
                        </p>
                      )}
                      {s.ctaLabel && (
                        <span
                          className="inline-block mt-2 rounded-md px-3 py-1 text-xs font-medium text-white"
                          style={{ backgroundColor: theme.primaryColor || '#0F766E' }}
                        >
                          {s.ctaLabel}
                        </span>
                      )}
                    </div>
                  ))}
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
