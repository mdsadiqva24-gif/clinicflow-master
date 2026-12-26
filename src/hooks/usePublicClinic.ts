import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type {
  PublicClinicProfile,
  PublicContentSection,
  PublicDoctor,
  PublicService,
  PublicThemeConfig,
} from '../types/public';
import { sanitizeFontFamily, sanitizeHexColor } from '../utils/safeUrl';

export interface PublicClinicState {
  profile: PublicClinicProfile | null;
  sections: PublicContentSection[];
  theme: PublicThemeConfig | null;
  doctors: PublicDoctor[];
  services: PublicService[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

const DEFAULT_PRIMARY = '#0F766E';
const DEFAULT_PRIMARY_HOVER = '#0D9488';
const DEFAULT_FONT = '"Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

interface CachedSnapshot {
  profile: PublicClinicProfile | null;
  sections: PublicContentSection[];
  theme: PublicThemeConfig | null;
  doctors: PublicDoctor[];
  services: PublicService[];
  fetchedAt: number;
}

const CLIENT_CACHE_TTL_MS = 30_000;
let memoryCache: CachedSnapshot | null = null;
let inFlightPromise: Promise<CachedSnapshot> | null = null;

function applyThemeTokens(theme: PublicThemeConfig | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const primary = sanitizeHexColor(theme?.primaryColor) ?? DEFAULT_PRIMARY;
  const primaryHover =
    sanitizeHexColor(theme?.primaryHoverColor) ?? DEFAULT_PRIMARY_HOVER;
  const fontStack = sanitizeFontFamily(theme?.fontFamily) ?? DEFAULT_FONT;

  root.style.setProperty('--color-primary', primary);
  root.style.setProperty('--color-primary-hover', primaryHover);
  root.style.setProperty('--font-sans', fontStack);
}

async function fetchPublicSnapshot(): Promise<CachedSnapshot> {
  if (inFlightPromise) return inFlightPromise;

  inFlightPromise = (async () => {
    const [site, doctorsRes, servicesRes] = await Promise.all([
      api.getPublicSite(),
      api.getPublicDoctors(),
      api.getPublicServices(),
    ]);

    const snapshot: CachedSnapshot = {
      profile: site.profile ?? null,
      sections: Array.isArray(site.sections) ? site.sections : [],
      theme: site.theme ?? null,
      doctors: Array.isArray(doctorsRes.doctors) ? doctorsRes.doctors : [],
      services: Array.isArray(servicesRes.services) ? servicesRes.services : [],
      fetchedAt: Date.now(),
    };

    memoryCache = snapshot;
    applyThemeTokens(snapshot.theme);
    return snapshot;
  })().finally(() => {
    inFlightPromise = null;
  });

  return inFlightPromise;
}

export function invalidatePublicClinicCache(): void {
  memoryCache = null;
}

export function usePublicClinic(): PublicClinicState {
  const hasFreshCache =
    memoryCache !== null && Date.now() - memoryCache.fetchedAt < CLIENT_CACHE_TTL_MS;

  const [snapshot, setSnapshot] = useState<CachedSnapshot | null>(
    () => memoryCache
  );
  const [loading, setLoading] = useState<boolean>(!hasFreshCache);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (force = false) => {
    if (!force && memoryCache && Date.now() - memoryCache.fetchedAt < CLIENT_CACHE_TTL_MS) {
      applyThemeTokens(memoryCache.theme);
      setSnapshot(memoryCache);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const next = await fetchPublicSnapshot();
      setSnapshot(next);
    } catch {
      setError('Unable to load clinic details right now. Showing empty state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (memoryCache && Date.now() - memoryCache.fetchedAt < CLIENT_CACHE_TTL_MS) {
      applyThemeTokens(memoryCache.theme);
      setSnapshot(memoryCache);
      setLoading(false);
      return;
    }

    load(false).catch(() => {
      if (active) setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [load]);

  return {
    profile: snapshot?.profile ?? null,
    sections: snapshot?.sections ?? [],
    theme: snapshot?.theme ?? null,
    doctors: snapshot?.doctors ?? [],
    services: snapshot?.services ?? [],
    loading,
    error,
    refresh: () => load(true),
  };
}
