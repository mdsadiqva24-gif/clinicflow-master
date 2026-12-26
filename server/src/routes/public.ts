import crypto from 'node:crypto';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { env } from '../config/env';
import { getCollections, isFirebaseAdminConfigured } from '../lib/firebase';
import { logger } from '../lib/logger';
import type {
  ClinicProfileDoc,
  DoctorDoc,
  ServiceDoc,
  WebsiteContentDoc,
} from '../types/firestore';

export interface PublicSitePayload {
  profile: {
    name: string;
    tagline?: string;
    about?: string;
    mission?: string;
    registrationNumber?: string;
    phone?: string;
    whatsappPhone?: string;
    email?: string;
    addressLine1?: string;
    addressLine2?: string;
    city?: string;
    state?: string;
    pincode?: string;
    timezone: string;
    logoUrl?: string;
    mapEmbedUrl?: string;
    timingsSummary?: string;
  } | null;
  sections: Array<{
    id: string;
    type:
      | 'hero'
      | 'welcome'
      | 'about'
      | 'doctors_preview'
      | 'services_preview'
      | 'gallery'
      | 'contact_cta';
    title: string;
    subtitle?: string;
    body?: string;
    ctaLabel?: string;
    ctaHref?: string;
    imageUrl?: string;
    galleryItems?: Array<{
      url: string;
      caption?: string;
      order: number;
    }>;
    order: number;
  }>;
  theme: {
    primaryColor?: string;
    primaryHoverColor?: string;
    fontFamily?: string;
  } | null;
}

export interface PublicDoctorsPayload {
  doctors: Array<{
    doctorId: string;
    name: string;
    photoUrl?: string;
    qualifications: string;
    specialization: string;
    experienceYears?: number;
    bio?: string;
  }>;
}

export interface PublicServicesPayload {
  services: Array<{
    serviceId: string;
    name: string;
    description?: string;
    imageUrl?: string;
    durationMinutes: number;
    feeDisplay?: string;
  }>;
}

export interface PublicDataDependencies {
  isConfigured: () => boolean;
  fetchSiteRaw: () => Promise<{
    profile: ClinicProfileDoc | null;
    contentDocs: WebsiteContentDoc[];
  }>;
  fetchDoctorsRaw: () => Promise<DoctorDoc[]>;
  fetchServicesRaw: () => Promise<ServiceDoc[]>;
  now?: () => number;
  cacheTtlMs?: number;
  transientFallbackTtlMs?: number;
  unavailableCooldownMs?: number;
  onLog?: (level: 'info' | 'warn', message: string, meta: Record<string, unknown>) => void;
}

const DEFAULT_TRANSIENT_FALLBACK_TTL_MS = 10_000;
const DEFAULT_UNAVAILABLE_COOLDOWN_MS = 300_000;

export function isFirestoreUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  if (code === 7 || code === 5 || code === 'PERMISSION_DENIED' || code === 'NOT_FOUND') {
    return true;
  }
  const message =
    err instanceof Error ? err.message : String((err as { message?: unknown }).message ?? '');
  const lower = message.toLowerCase();
  return (
    lower.includes('cloud firestore api has not been used') ||
    lower.includes('firestore.googleapis.com') ||
    lower.includes('service_disabled') ||
    lower.includes('permission_denied') ||
    lower.includes('database does not exist') ||
    lower.includes('the database (default) does not exist')
  );
}

export function describeFirestoreUnavailableReason(
  err: unknown
): 'firestore_api_disabled' | 'database_not_found' | 'permission_denied' | 'firestore_unavailable' {
  const message =
    err instanceof Error
      ? err.message
      : String((err as { message?: unknown })?.message ?? '');
  const lower = message.toLowerCase();
  if (
    lower.includes('cloud firestore api has not been used') ||
    lower.includes('firestore.googleapis.com') ||
    lower.includes('service_disabled')
  ) {
    return 'firestore_api_disabled';
  }
  const code =
    err && typeof err === 'object' ? (err as { code?: unknown }).code : undefined;
  if (
    code === 5 ||
    code === 'NOT_FOUND' ||
    lower.includes('database does not exist')
  ) {
    return 'database_not_found';
  }
  if (
    code === 7 ||
    code === 'PERMISSION_DENIED' ||
    lower.includes('permission_denied')
  ) {
    return 'permission_denied';
  }
  return 'firestore_unavailable';
}

const VALID_SECTION_TYPES = new Set([
  'hero',
  'welcome',
  'about',
  'doctors_preview',
  'services_preview',
  'gallery',
  'contact_cta',
] as const);

function pickPublicProfile(
  doc: ClinicProfileDoc | null
): PublicSitePayload['profile'] {
  if (!doc || typeof doc.name !== 'string' || doc.name.trim().length === 0) {
    return null;
  }
  return {
    name: doc.name.trim(),
    ...(doc.tagline ? { tagline: doc.tagline } : {}),
    ...(doc.about ? { about: doc.about } : {}),
    ...(doc.mission ? { mission: doc.mission } : {}),
    ...(doc.registrationNumber ? { registrationNumber: doc.registrationNumber } : {}),
    ...(doc.phone ? { phone: doc.phone } : {}),
    ...(doc.whatsappPhone ? { whatsappPhone: doc.whatsappPhone } : {}),
    ...(doc.email ? { email: doc.email } : {}),
    ...(doc.addressLine1 ? { addressLine1: doc.addressLine1 } : {}),
    ...(doc.addressLine2 ? { addressLine2: doc.addressLine2 } : {}),
    ...(doc.city ? { city: doc.city } : {}),
    ...(doc.state ? { state: doc.state } : {}),
    ...(doc.pincode ? { pincode: doc.pincode } : {}),
    timezone: doc.timezone || env.CLINIC_TIMEZONE,
    ...(doc.logoUrl ? { logoUrl: doc.logoUrl } : {}),
    ...(doc.mapEmbedUrl ? { mapEmbedUrl: doc.mapEmbedUrl } : {}),
    ...(doc.timingsSummary ? { timingsSummary: doc.timingsSummary } : {}),
  };
}

function pickPublicSectionsAndTheme(docs: WebsiteContentDoc[]): {
  sections: PublicSitePayload['sections'];
  theme: PublicSitePayload['theme'];
} {
  const published = docs.filter((d) => d.published === true);
  let theme: PublicSitePayload['theme'] = null;

  const sections: PublicSitePayload['sections'] = [];
  for (const doc of published) {
    if (doc.theme && !theme) {
      theme = {
        ...(doc.theme.primaryColor ? { primaryColor: doc.theme.primaryColor } : {}),
        ...(doc.theme.primaryHoverColor
          ? { primaryHoverColor: doc.theme.primaryHoverColor }
          : {}),
        ...(doc.theme.fontFamily ? { fontFamily: doc.theme.fontFamily } : {}),
      };
    }

    const sectionType =
      doc.type && VALID_SECTION_TYPES.has(doc.type)
        ? doc.type
        : doc.pageId === 'gallery'
          ? 'gallery'
          : doc.pageId === 'about'
            ? 'about'
            : doc.pageId === 'home'
              ? 'hero'
              : null;

    if (!sectionType) continue;

    const galleryItems = Array.isArray(doc.galleryItems)
      ? [...doc.galleryItems]
          .filter((item) => typeof item?.url === 'string' && item.url.trim().length > 0)
          .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
          .map((item) => ({
            url: item.url,
            ...(item.caption ? { caption: item.caption } : {}),
            order: typeof item.order === 'number' ? item.order : 0,
          }))
      : undefined;

    const fallbackBody =
      doc.body ??
      doc.summary ??
      (Array.isArray(doc.sections) && doc.sections.length > 0
        ? doc.sections
            .slice()
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((s) => s.body)
            .filter(Boolean)
            .join('\n\n')
        : undefined);

    sections.push({
      id: doc.pageId,
      type: sectionType,
      title: doc.title,
      ...(doc.subtitle ? { subtitle: doc.subtitle } : {}),
      ...(fallbackBody ? { body: fallbackBody } : {}),
      ...(doc.ctaLabel ? { ctaLabel: doc.ctaLabel } : {}),
      ...(doc.ctaHref ? { ctaHref: doc.ctaHref } : {}),
      ...(doc.imageUrl ? { imageUrl: doc.imageUrl } : {}),
      ...(galleryItems && galleryItems.length > 0 ? { galleryItems } : {}),
      order: typeof doc.order === 'number' ? doc.order : 0,
    });
  }

  sections.sort((a, b) => a.order - b.order);
  return { sections, theme };
}

function pickPublicDoctors(docs: DoctorDoc[]): PublicDoctorsPayload['doctors'] {
  return docs
    .filter((d) => d.active === true)
    .slice()
    .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    .map((d) => ({
      doctorId: d.doctorId,
      name: d.name,
      ...(d.photoUrl ? { photoUrl: d.photoUrl } : {}),
      qualifications: d.qualifications ?? '',
      specialization: d.specialization ?? d.speciality ?? '',
      ...(typeof d.experienceYears === 'number'
        ? { experienceYears: d.experienceYears }
        : {}),
      ...(d.bio ? { bio: d.bio } : {}),
    }));
}

function pickPublicServices(docs: ServiceDoc[]): PublicServicesPayload['services'] {
  return docs
    .filter((s) => s.visible === true && s.active !== false)
    .slice()
    .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    .map((s) => {
      const formattedFee =
        typeof s.feeDisplay === 'string' && s.feeDisplay.trim().length > 0
          ? s.feeDisplay.trim()
          : typeof s.feeInr === 'number' && Number.isFinite(s.feeInr)
            ? `₹${Math.round(s.feeInr)}`
            : undefined;
      return {
        serviceId: s.serviceId,
        name: s.name,
        ...(s.description ? { description: s.description } : {}),
        ...(s.imageUrl ? { imageUrl: s.imageUrl } : {}),
        durationMinutes: s.durationMinutes,
        ...(formattedFee ? { feeDisplay: formattedFee } : {}),
      };
    });
}

function defaultDeps(): PublicDataDependencies {
  return {
    isConfigured: isFirebaseAdminConfigured,
    async fetchSiteRaw() {
      const cols = getCollections();
      const [profileSnap, contentSnap] = await Promise.all([
        cols.clinicProfileDoc.get(),
        cols.websiteContent.where('published', '==', true).limit(30).get(),
      ]);
      return {
        profile: profileSnap.exists ? profileSnap.data() ?? null : null,
        contentDocs: contentSnap.docs.map((d) => d.data()),
      };
    },
    async fetchDoctorsRaw() {
      const snap = await getCollections()
        .doctors.where('active', '==', true)
        .limit(20)
        .get();
      return snap.docs.map((d) => d.data());
    },
    async fetchServicesRaw() {
      const snap = await getCollections()
        .services.where('visible', '==', true)
        .limit(50)
        .get();
      return snap.docs.map((d) => d.data());
    },
    now: () => Date.now(),
    cacheTtlMs: 30_000,
  };
}

interface CacheEntry<T> {
  payload: T;
  etag: string;
  expiresAt: number;
}

function makeEtag(payload: unknown): string {
  const hash = crypto
    .createHash('sha1')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 16);
  return `W/"${hash}"`;
}

function sendCachedJson<T>(
  req: Request,
  res: Response,
  payload: T,
  etag: string
): void {
  res.setHeader(
    'Cache-Control',
    'public, max-age=30, stale-while-revalidate=60'
  );
  res.setHeader('ETag', etag);

  const ifNoneMatch = req.header('if-none-match');
  if (ifNoneMatch && ifNoneMatch === etag) {
    res.status(304).end();
    return;
  }

  res.status(200).json(payload);
}

export function createPublicRouter(
  deps: PublicDataDependencies = defaultDeps()
): Router & { clearCache: () => void } {
  const router = Router() as Router & { clearCache: () => void };
  const cache = new Map<string, CacheEntry<unknown>>();
  const ttlMs = deps.cacheTtlMs ?? 30_000;
  const transientFallbackTtlMs =
    deps.transientFallbackTtlMs ?? DEFAULT_TRANSIENT_FALLBACK_TTL_MS;
  const unavailableCooldownMs =
    deps.unavailableCooldownMs ?? DEFAULT_UNAVAILABLE_COOLDOWN_MS;
  const now = deps.now ?? (() => Date.now());
  const emitLog =
    deps.onLog ??
    ((level, message, meta) => {
      if (level === 'info') {
        logger.info(message, meta);
      } else {
        logger.warn(message, meta);
      }
    });

  let unavailableUntil = 0;

  router.clearCache = () => {
    cache.clear();
    unavailableUntil = 0;
  };

  async function resolveWithCache<T>(
    key: string,
    loader: () => Promise<T>,
    emptyFallback: T
  ): Promise<CacheEntry<T>> {
    const currentTime = now();
    const existing = cache.get(key) as CacheEntry<T> | undefined;
    if (existing && currentTime < existing.expiresAt) {
      return existing;
    }

    if (!deps.isConfigured() || currentTime < unavailableUntil) {
      const expiresAt =
        currentTime < unavailableUntil ? unavailableUntil : currentTime + ttlMs;
      const entry: CacheEntry<T> = {
        payload: emptyFallback,
        etag: makeEtag(emptyFallback),
        expiresAt,
      };
      cache.set(key, entry);
      return entry;
    }

    try {
      const payload = await loader();
      const entry: CacheEntry<T> = {
        payload,
        etag: makeEtag(payload),
        expiresAt: now() + ttlMs,
      };
      cache.set(key, entry);
      return entry;
    } catch (err) {
      const failedAt = now();
      if (isFirestoreUnavailableError(err)) {
        const wasAlreadyUnavailable = failedAt < unavailableUntil;
        unavailableUntil = failedAt + unavailableCooldownMs;
        if (!wasAlreadyUnavailable) {
          emitLog('info', 'public_firestore_unavailable', {
            cacheKey: key,
            cooldownMs: unavailableCooldownMs,
            reason: describeFirestoreUnavailableReason(err),
          });
        }
        const entry: CacheEntry<T> = {
          payload: emptyFallback,
          etag: makeEtag(emptyFallback),
          expiresAt: unavailableUntil,
        };
        cache.set(key, entry);
        return entry;
      }

      emitLog('warn', 'public_read_fallback', {
        cacheKey: key,
        error: err instanceof Error ? err.message : 'unknown_error',
      });
      const entry: CacheEntry<T> = {
        payload: emptyFallback,
        etag: makeEtag(emptyFallback),
        expiresAt: failedAt + transientFallbackTtlMs,
      };
      cache.set(key, entry);
      return entry;
    }
  }

  router.get('/site', async (req, res) => {
    const entry = await resolveWithCache<PublicSitePayload>(
      'site',
      async () => {
        const { profile, contentDocs } = await deps.fetchSiteRaw();
        const { sections, theme } = pickPublicSectionsAndTheme(contentDocs);
        return {
          profile: pickPublicProfile(profile),
          sections,
          theme,
        };
      },
      { profile: null, sections: [], theme: null }
    );
    sendCachedJson(req, res, entry.payload, entry.etag);
  });

  router.get('/doctors', async (req, res) => {
    const entry = await resolveWithCache<PublicDoctorsPayload>(
      'doctors',
      async () => {
        const docs = await deps.fetchDoctorsRaw();
        return { doctors: pickPublicDoctors(docs) };
      },
      { doctors: [] }
    );
    sendCachedJson(req, res, entry.payload, entry.etag);
  });

  router.get('/services', async (req, res) => {
    const entry = await resolveWithCache<PublicServicesPayload>(
      'services',
      async () => {
        const docs = await deps.fetchServicesRaw();
        return { services: pickPublicServices(docs) };
      },
      { services: [] }
    );
    sendCachedJson(req, res, entry.payload, entry.etag);
  });

  return router;
}

export const publicRouter = createPublicRouter();
