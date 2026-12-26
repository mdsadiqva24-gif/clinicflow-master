import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type {
  ClinicLicenceDoc,
  FirestoreDateValue,
  LicenceStatus,
} from '../types/firestore';
import { ForbiddenError } from '../lib/errors';
import { getCollections } from '../lib/firebase';

const MS_PER_DAY = 86_400_000;

export interface LicenceEvaluation {
  allowed: boolean;
  effectiveStatus: LicenceStatus;
  errorCode?: 'LICENCE_EXPIRED' | 'LICENCE_SUSPENDED' | 'LICENCE_PENDING_ACTIVATION';
  message?: string;
  daysRemaining: number | null;
  trialExpiresAt: string | null;
  licenceExpiresAt: string | null;
  planName: string | null;
  revision: number | null;
}

export function toMillis(value: FirestoreDateValue | null | undefined): number | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof (value as { toMillis?: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

function toIsoString(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function computeDaysRemaining(expiryMs: number | null, nowMs: number): number | null {
  if (expiryMs === null) return null;
  const remaining = expiryMs - nowMs;
  if (remaining <= 0) return 0;
  return Math.ceil(remaining / MS_PER_DAY);
}

/**
 * Pure vendor licence & 10-day trial evaluator. Fails closed when the licence
 * document is absent, pending activation, suspended, or expired.
 */
export function evaluateLicence(
  licence: ClinicLicenceDoc | null,
  nowMs: number = Date.now()
): LicenceEvaluation {
  if (!licence) {
    return {
      allowed: false,
      effectiveStatus: 'pending_activation',
      errorCode: 'LICENCE_PENDING_ACTIVATION',
      message:
        'Clinic licence has not been activated yet. Contact ClinicFlow support to start your trial or activate your plan.',
      daysRemaining: null,
      trialExpiresAt: null,
      licenceExpiresAt: null,
      planName: null,
      revision: null,
    };
  }

  const trialExpiryMs = toMillis(licence.trialExpiresAt);
  const licenceExpiryMs = toMillis(licence.licenceExpiresAt);
  const base = {
    trialExpiresAt: toIsoString(trialExpiryMs),
    licenceExpiresAt: toIsoString(licenceExpiryMs),
    planName: licence.planName ?? null,
    revision: typeof licence.revision === 'number' ? licence.revision : null,
  };

  if (licence.status === 'suspended') {
    return {
      ...base,
      allowed: false,
      effectiveStatus: 'suspended',
      errorCode: 'LICENCE_SUSPENDED',
      message:
        'This clinic deployment is currently suspended. New bookings are paused while owner read-only access remains available.',
      daysRemaining: 0,
    };
  }

  if (licence.status === 'expired') {
    return {
      ...base,
      allowed: false,
      effectiveStatus: 'expired',
      errorCode: 'LICENCE_EXPIRED',
      message:
        'Your clinic licence has expired. Renew your plan to resume appointment bookings.',
      daysRemaining: 0,
    };
  }

  if (licence.status === 'pending_activation') {
    return {
      ...base,
      allowed: false,
      effectiveStatus: 'pending_activation',
      errorCode: 'LICENCE_PENDING_ACTIVATION',
      message:
        'Clinic licence is pending activation. Booking actions remain locked until activation completes.',
      daysRemaining: null,
    };
  }

  if (licence.status === 'trial') {
    if (trialExpiryMs === null || nowMs >= trialExpiryMs) {
      return {
        ...base,
        allowed: false,
        effectiveStatus: 'expired',
        errorCode: 'LICENCE_EXPIRED',
        message:
          'Your 10-day trial period has ended. Activate a paid licence to resume bookings.',
        daysRemaining: 0,
      };
    }
    return {
      ...base,
      allowed: true,
      effectiveStatus: 'trial',
      daysRemaining: computeDaysRemaining(trialExpiryMs, nowMs),
    };
  }

  // status === 'active'
  if (licenceExpiryMs !== null && nowMs >= licenceExpiryMs) {
    return {
      ...base,
      allowed: false,
      effectiveStatus: 'expired',
      errorCode: 'LICENCE_EXPIRED',
      message:
        'Your active clinic licence has expired. Renew your plan to resume appointment bookings.',
      daysRemaining: 0,
    };
  }

  return {
    ...base,
    allowed: true,
    effectiveStatus: 'active',
    daysRemaining: computeDaysRemaining(licenceExpiryMs, nowMs),
  };
}

export interface LicenceGuardDependencies {
  fetchLicence: () => Promise<ClinicLicenceDoc | null>;
  now?: () => number;
}

const defaultLicenceDeps: LicenceGuardDependencies = {
  async fetchLicence(): Promise<ClinicLicenceDoc | null> {
    const snap = await getCollections().clinicLicenceDoc.get();
    return snap.exists ? snap.data() ?? null : null;
  },
  now: () => Date.now(),
};

export function createRequireActiveLicence(
  deps: LicenceGuardDependencies = defaultLicenceDeps
): RequestHandler {
  return async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      const licence = await deps.fetchLicence();
      const nowMs = deps.now ? deps.now() : Date.now();
      const result = evaluateLicence(licence, nowMs);

      if (!result.allowed) {
        throw new ForbiddenError(
          result.errorCode ?? 'LICENCE_EXPIRED',
          result.message ?? 'Clinic licence is not active.'
        );
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireActiveLicence: RequestHandler = createRequireActiveLicence();

export interface LicenceStatusResponse {
  status: 'active' | 'suspended' | 'expired' | 'pending_activation';
  licenceExpiresAt: string | null;
  planName: string | null;
  inRestrictedMode: boolean;
  revision: number | null;
}

export async function getLicenceStatusView(
  deps: LicenceGuardDependencies = defaultLicenceDeps
): Promise<LicenceStatusResponse> {
  const licence = await deps.fetchLicence();
  const nowMs = deps.now ? deps.now() : Date.now();
  const evaluation = evaluateLicence(licence, nowMs);

  const normalizedStatus: LicenceStatusResponse['status'] =
    evaluation.effectiveStatus === 'trial' ? 'active' : evaluation.effectiveStatus;

  return {
    status: normalizedStatus,
    licenceExpiresAt: evaluation.licenceExpiresAt,
    planName: evaluation.planName,
    inRestrictedMode: !evaluation.allowed,
    revision: evaluation.revision,
  };
}
