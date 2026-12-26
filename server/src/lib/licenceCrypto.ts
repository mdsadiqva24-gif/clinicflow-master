import crypto from 'node:crypto';
import { z } from 'zod';

export type VendorLicenceStatus = 'active' | 'suspended' | 'expired';

export interface SignedLicencePayload {
  clinicId: string;
  status: VendorLicenceStatus;
  issuedAt: string;
  licenceExpiresAt?: string | null;
  planName?: string | null;
  revision: number;
}

export interface NormalizedSignedLicencePayload {
  clinicId: string;
  status: VendorLicenceStatus;
  issuedAt: string;
  licenceExpiresAt: string | null;
  planName: string;
  revision: number;
}

const isoDateString = z
  .string()
  .trim()
  .min(10)
  .max(64)
  .refine((val) => !Number.isNaN(Date.parse(val)), 'Must be a valid ISO-8601 timestamp.');

export const signedLicencePayloadSchema = z
  .object({
    clinicId: z
      .string()
      .trim()
      .min(2, 'clinicId must be at least 2 characters.')
      .max(128, 'clinicId must be at most 128 characters.')
      .regex(/^[a-zA-Z0-9._-]+$/, 'clinicId contains invalid characters.'),
    status: z.enum(['active', 'suspended', 'expired']),
    issuedAt: isoDateString,
    licenceExpiresAt: isoDateString.nullable().optional(),
    planName: z.string().trim().min(1).max(80).nullable().optional(),
    revision: z
      .number()
      .int('revision must be an integer.')
      .min(1, 'revision must be >= 1.'),
  })
  .strict();

export type LicenceVerifyErrorCode =
  | 'INVALID_LICENCE_PAYLOAD'
  | 'INVALID_LICENCE_PUBLIC_KEY'
  | 'INVALID_LICENCE_SIGNATURE'
  | 'CLINIC_ID_MISMATCH'
  | 'STALE_REVISION';

export type VerifySignedLicenceResult =
  | {
      valid: true;
      payload: NormalizedSignedLicencePayload;
    }
  | {
      valid: false;
      code: LicenceVerifyErrorCode;
      message: string;
    };

export interface VerifySignedLicenceOptions {
  expectedClinicId?: string | null;
  currentRevision?: number | null;
}

/**
 * Normalizes PEM strings supplied via Cloud Run / shell environment variables
 * where newlines may be encoded as literal `\n` sequences.
 */
export function normalizePemKey(rawPem: string): string {
  return rawPem.trim().replace(/\\n/g, '\n');
}

export function normalizeSignedLicencePayload(
  parsed: z.infer<typeof signedLicencePayloadSchema>
): NormalizedSignedLicencePayload {
  return {
    clinicId: parsed.clinicId,
    status: parsed.status,
    issuedAt: new Date(Date.parse(parsed.issuedAt)).toISOString(),
    licenceExpiresAt: parsed.licenceExpiresAt
      ? new Date(Date.parse(parsed.licenceExpiresAt)).toISOString()
      : null,
    planName: parsed.planName ?? 'standard',
    revision: parsed.revision,
  };
}

/**
 * Produces a deterministic canonical JSON string with fixed key order so
 * signing and verification are independent of property ordering in JSON objects.
 */
export function canonicalizeLicencePayload(
  payload: NormalizedSignedLicencePayload
): string {
  return JSON.stringify({
    clinicId: payload.clinicId,
    issuedAt: payload.issuedAt,
    licenceExpiresAt: payload.licenceExpiresAt,
    planName: payload.planName,
    revision: payload.revision,
    status: payload.status,
  });
}

/**
 * Generates an Ed25519 key pair (PKCS8 private PEM, SPKI public PEM).
 * Intended strictly for the offline vendor CLI tool and unit tests.
 */
export function generateLicenceKeyPair(): {
  publicKeyPem: string;
  privateKeyPem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return {
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
  };
}

/**
 * Signs a licence payload using an Ed25519 private key PEM.
 * Strictly for the vendor CLI script — NEVER import in frontend or expose over HTTP.
 */
export function signLicencePayload(
  payload: SignedLicencePayload,
  privateKeyPem: string
): {
  payload: NormalizedSignedLicencePayload;
  signature: string;
} {
  const parsed = signedLicencePayloadSchema.parse(payload);
  const normalized = normalizeSignedLicencePayload(parsed);
  const canonical = canonicalizeLicencePayload(normalized);
  const keyObj = crypto.createPrivateKey(normalizePemKey(privateKeyPem));

  if (keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error('Private key must be an Ed25519 key.');
  }

  const signatureBuffer = crypto.sign(null, Buffer.from(canonical, 'utf8'), keyObj);
  return {
    payload: normalized,
    signature: signatureBuffer.toString('base64'),
  };
}

function decodeBase64Signature(signature: string): Buffer | null {
  if (typeof signature !== 'string') return null;
  const trimmed = signature.trim();
  if (!trimmed || trimmed.length > 256) return null;
  // Support standard base64 and base64url
  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+=*$/.test(normalized)) return null;
  try {
    const buf = Buffer.from(normalized, 'base64');
    // Ed25519 signatures are always 64 bytes
    return buf.length === 64 ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Verifies an Ed25519 signed licence payload, checking schema integrity,
 * signature validity, optional clinicId binding, and monotonic revision anti-replay.
 */
export function verifySignedLicence(
  payload: unknown,
  signature: unknown,
  publicKeyPem: string,
  options: VerifySignedLicenceOptions = {}
): VerifySignedLicenceResult {
  const parsed = signedLicencePayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      valid: false,
      code: 'INVALID_LICENCE_PAYLOAD',
      message: parsed.error.issues
        .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
        .join('; '),
    };
  }

  const normalized = normalizeSignedLicencePayload(parsed.data);

  if (
    normalized.licenceExpiresAt &&
    Date.parse(normalized.licenceExpiresAt) < Date.parse(normalized.issuedAt)
  ) {
    return {
      valid: false,
      code: 'INVALID_LICENCE_PAYLOAD',
      message: 'licenceExpiresAt cannot be earlier than issuedAt.',
    };
  }

  const sigBuffer =
    typeof signature === 'string' ? decodeBase64Signature(signature) : null;
  if (!sigBuffer) {
    return {
      valid: false,
      code: 'INVALID_LICENCE_SIGNATURE',
      message: 'Licence signature is missing or malformed.',
    };
  }

  let keyObj: crypto.KeyObject;
  try {
    keyObj = crypto.createPublicKey(normalizePemKey(publicKeyPem));
    if (keyObj.asymmetricKeyType !== 'ed25519') {
      return {
        valid: false,
        code: 'INVALID_LICENCE_PUBLIC_KEY',
        message: 'Configured LICENCE_PUBLIC_KEY must be an Ed25519 public key.',
      };
    }
  } catch {
    return {
      valid: false,
      code: 'INVALID_LICENCE_PUBLIC_KEY',
      message: 'Configured LICENCE_PUBLIC_KEY is invalid.',
    };
  }

  const canonical = canonicalizeLicencePayload(normalized);
  let verified = false;
  try {
    verified = crypto.verify(null, Buffer.from(canonical, 'utf8'), keyObj, sigBuffer);
  } catch {
    verified = false;
  }

  if (!verified) {
    return {
      valid: false,
      code: 'INVALID_LICENCE_SIGNATURE',
      message: 'Licence signature verification failed.',
    };
  }

  if (
    options.expectedClinicId &&
    options.expectedClinicId.trim() !== '' &&
    normalized.clinicId !== options.expectedClinicId.trim()
  ) {
    return {
      valid: false,
      code: 'CLINIC_ID_MISMATCH',
      message: 'Licence token clinicId does not match this deployment.',
    };
  }

  if (
    typeof options.currentRevision === 'number' &&
    Number.isFinite(options.currentRevision) &&
    normalized.revision <= options.currentRevision
  ) {
    return {
      valid: false,
      code: 'STALE_REVISION',
      message: `Licence revision ${normalized.revision} must be strictly greater than current revision ${options.currentRevision}.`,
    };
  }

  return {
    valid: true,
    payload: normalized,
  };
}

/**
 * Constant-time string comparison using SHA-256 digests so input length
 * differences never leak via early returns.
 */
export function timingSafeEqualSecret(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}
