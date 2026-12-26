const ALLOWED_MAP_HOSTS = new Set([
  'www.google.com',
  'maps.google.com',
  'www.openstreetmap.org',
]);

const ALLOWED_FONT_FAMILIES = new Map<string, string>([
  ['Inter', '"Inter", ui-sans-serif, system-ui, sans-serif'],
  ['Plus Jakarta Sans', '"Plus Jakarta Sans", "Inter", ui-sans-serif, system-ui, sans-serif'],
  ['DM Sans', '"DM Sans", "Inter", ui-sans-serif, system-ui, sans-serif'],
  ['Manrope', '"Manrope", "Inter", ui-sans-serif, system-ui, sans-serif'],
  ['Public Sans', '"Public Sans", "Inter", ui-sans-serif, system-ui, sans-serif'],
]);

const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Allows only safe HTTPS URLs or single-slash internal relative paths
 * (blocking protocol-relative "//", "javascript:", "data:", etc.).
 */
export function sanitizeImageUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates navigation CTA hrefs: internal "/path" routes or HTTPS URLs only.
 */
export function sanitizeCtaHref(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Strictly validates iframe map embed URLs against an allowlist of trusted
 * HTTPS map providers and embed paths.
 */
export function sanitizeMapEmbedUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_MAP_HOSTS.has(host)) return null;

    if (host === 'www.google.com' || host === 'maps.google.com') {
      const isEmbedPath =
        parsed.pathname.startsWith('/maps/embed') ||
        (parsed.pathname.startsWith('/maps') &&
          parsed.searchParams.get('output') === 'embed');
      return isEmbedPath ? parsed.toString() : null;
    }

    if (host === 'www.openstreetmap.org') {
      return parsed.pathname.startsWith('/export/embed.html')
        ? parsed.toString()
        : null;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Builds a safe https://wa.me link from an Indian 10-digit mobile number or
 * international digits-only phone string (11-15 digits).
 */
export function buildWhatsAppUrl(
  rawPhone: string | null | undefined,
  message?: string
): string | null {
  if (typeof rawPhone !== 'string') return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (!digits) return null;

  let normalized: string;
  if (/^[6-9]\d{9}$/.test(digits)) {
    normalized = `91${digits}`;
  } else if (/^\d{11,15}$/.test(digits)) {
    normalized = digits;
  } else {
    return null;
  }

  const base = `https://wa.me/${normalized}`;
  if (message && message.trim().length > 0) {
    return `${base}?text=${encodeURIComponent(message.trim().slice(0, 300))}`;
  }
  return base;
}

export function sanitizeHexColor(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return HEX_COLOR_REGEX.test(trimmed) ? trimmed : null;
}

export function sanitizeFontFamily(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  return ALLOWED_FONT_FAMILIES.get(raw.trim()) ?? null;
}

export function isExternalHref(href: string): boolean {
  return href.startsWith('https://');
}
