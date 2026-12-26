import crypto from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { TooManyRequestsError } from '../lib/errors';

export interface SecurityHeadersOptions {
  isProduction?: boolean;
  /** Force X-Frame-Options: DENY on all responses (default: always true on /api/* and in production). */
  forceFrameDeny?: boolean;
}

/**
 * Builds a strict yet practical Content-Security-Policy allowing self assets,
 * Google Fonts, trusted Firebase Auth domains, and safe HTTPS map embed iframes.
 */
export function buildContentSecurityPolicy(options: {
  isProduction: boolean;
  isApiRequest: boolean;
}): string {
  if (options.isApiRequest) {
    return [
      "default-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  }

  const scriptSrc = options.isProduction
    ? "script-src 'self' https://apis.google.com https://www.gstatic.com https://www.google.com https://www.recaptcha.net"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com https://www.google.com https://www.recaptcha.net";

  const connectSrc = options.isProduction
    ? "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com"
    : "connect-src 'self' ws: wss: https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com";

  const frameAncestors = options.isProduction
    ? "frame-ancestors 'none'"
    : "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com";

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' https: data: blob:",
    connectSrc,
    "frame-src 'self' https://www.google.com https://maps.google.com https://www.openstreetmap.org https://*.firebaseapp.com https://accounts.google.com https://www.recaptcha.net",
    frameAncestors,
  ].join('; ');
}

/**
 * Applies strict security headers on every Express response without breaking
 * Vite/React assets, Google Fonts, Firebase Auth, or HTTPS map embeds.
 */
export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions = {}
): RequestHandler {
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';

  return (req: Request, res: Response, next: NextFunction) => {
    const isApiRequest = req.path.startsWith('/api');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
    );
    res.setHeader(
      'Content-Security-Policy',
      buildContentSecurityPolicy({ isProduction, isApiRequest })
    );

    if (isApiRequest || isProduction || options.forceFrameDeny) {
      res.setHeader('X-Frame-Options', 'DENY');
    }

    if (isProduction) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }

    next();
  };
}

// ---------------------------------------------------------------------------
// Lightweight In-Memory Sliding-Window Rate Limiter
// ---------------------------------------------------------------------------

export interface RateLimiterOptions {
  name: string;
  maxRequests: number;
  windowMs: number;
  maxTrackedKeys?: number;
  keyGenerator?: (req: Request) => string;
  now?: () => number;
}

export type RateLimitMiddleware = RequestHandler & {
  reset: () => void;
};

function defaultClientKey(req: Request): string {
  const rawIp = req.ip || req.socket?.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(rawIp, 'utf8').digest('hex').slice(0, 24);
}

/**
 * In-memory sliding-window HTTP rate limiter with bounded bucket eviction.
 * Emits standard rate-limit headers and returns 429 + Retry-After when exceeded.
 */
export function createSlidingWindowRateLimiter(
  options: RateLimiterOptions
): RateLimitMiddleware {
  const buckets = new Map<string, number[]>();
  const now = options.now ?? (() => Date.now());
  const keyGenerator = options.keyGenerator ?? defaultClientKey;
  const maxTrackedKeys = options.maxTrackedKeys ?? 10_000;

  const pruneExpiredBuckets = (cutoff: number) => {
    if (buckets.size <= maxTrackedKeys) return;
    for (const [k, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, fresh);
      }
    }
    // Hard cap fallback if still over limit under flood
    if (buckets.size > maxTrackedKeys) {
      const excess = buckets.size - maxTrackedKeys;
      let removed = 0;
      for (const k of buckets.keys()) {
        buckets.delete(k);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  };

  const middleware = ((req: Request, res: Response, next: NextFunction) => {
    const currentMs = now();
    const cutoff = currentMs - options.windowMs;
    pruneExpiredBuckets(cutoff);

    const key = `${options.name}:${keyGenerator(req)}`;
    const existing = buckets.get(key);
    const active = existing ? existing.filter((ts) => ts > cutoff) : [];

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));

    if (active.length >= options.maxRequests) {
      const oldest = active[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + options.windowMs - currentMs) / 1000)
      );
      buckets.set(key, active);
      res.setHeader('X-RateLimit-Remaining', '0');
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(
        new TooManyRequestsError(
          'RATE_LIMIT_EXCEEDED',
          'Too many requests. Please wait a moment and try again.',
          retryAfterSeconds
        )
      );
      return;
    }

    active.push(currentMs);
    buckets.set(key, active);
    res.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, options.maxRequests - active.length))
    );
    next();
  }) as RateLimitMiddleware;

  middleware.reset = () => {
    buckets.clear();
  };

  return middleware;
}
