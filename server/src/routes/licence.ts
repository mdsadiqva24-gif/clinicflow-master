import { Router, type RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { env } from '../config/env';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '../lib/errors';
import { logAuditEvent, type AuditEventInput } from '../lib/audit';
import { getAdminFirestore, getCollections } from '../lib/firebase';
import {
  timingSafeEqualSecret,
  verifySignedLicence,
  type NormalizedSignedLicencePayload,
} from '../lib/licenceCrypto';
import { verifyAuth, requireRole } from '../middleware/auth';
import {
  evaluateLicence,
  getLicenceStatusView,
  type LicenceGuardDependencies,
} from '../middleware/licenceGuard';
import type { ClinicLicenceDoc } from '../types/firestore';

const vendorApplyBodySchema = z
  .object({
    payload: z.record(z.string(), z.unknown()),
    signature: z.string().trim().min(1, 'signature is required.').max(256),
  })
  .strict();

export interface LicenceStore {
  getLicence(): Promise<ClinicLicenceDoc | null>;
  applyVerifiedLicence(params: {
    verifyAndBuild: (current: ClinicLicenceDoc | null) => {
      doc: ClinicLicenceDoc;
      previousStatus: string | null;
      previousRevision: number | null;
      normalized: NormalizedSignedLicencePayload;
    };
  }): Promise<{
    doc: ClinicLicenceDoc;
    previousStatus: string | null;
    previousRevision: number | null;
    normalized: NormalizedSignedLicencePayload;
  }>;
}

export interface LicenceRouteDeps {
  authMiddleware?: RequestHandler;
  store?: LicenceStore;
  logAudit?: (input: AuditEventInput) => Promise<string | void>;
  getVendorKey?: () => string | undefined;
  getPublicKeyPem?: () => string | undefined;
  getExpectedClinicId?: () => string | undefined;
  now?: () => number;
}

function createFirestoreLicenceStore(): LicenceStore {
  return {
    async getLicence(): Promise<ClinicLicenceDoc | null> {
      const snap = await getCollections().clinicLicenceDoc.get();
      return snap.exists ? snap.data() ?? null : null;
    },
    async applyVerifiedLicence({ verifyAndBuild }) {
      const db = getAdminFirestore();
      const { clinicLicenceDoc } = getCollections(db);

      return db.runTransaction(async (tx) => {
        const snap = await tx.get(clinicLicenceDoc);
        const current = snap.exists ? snap.data() ?? null : null;
        const result = verifyAndBuild(current);

        tx.set(clinicLicenceDoc, {
          ...result.doc,
          updatedAt: FieldValue.serverTimestamp() as unknown as Date,
        });

        return result;
      });
    },
  };
}

export function createLicenceRouter(deps: LicenceRouteDeps = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const store = deps.store ?? createFirestoreLicenceStore();
  const auditWriter = deps.logAudit ?? logAuditEvent;
  const getVendorKey = deps.getVendorKey ?? (() => env.VENDOR_KEY);
  const getPublicKeyPem = deps.getPublicKeyPem ?? (() => env.LICENCE_PUBLIC_KEY);
  const getExpectedClinicId = deps.getExpectedClinicId ?? (() => env.CLINIC_ID);
  const nowFn = deps.now ?? (() => Date.now());

  const guardDeps: LicenceGuardDependencies = {
    fetchLicence: () => store.getLicence(),
    now: nowFn,
  };

  /**
   * Read-only licence status endpoint restricted to authenticated owners & doctors.
   * Remains accessible in restricted mode; never returns raw keys, signatures,
   * or trial countdown fields.
   */
  router.get(
    '/status',
    authMiddleware,
    requireRole('owner', 'doctor'),
    async (_req, res, next) => {
      try {
        const status = await getLicenceStatusView(guardDeps);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(status);
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * Vendor-only signed licence application endpoint.
   * Authenticated strictly via `x-vendor-key` (timing-safe comparison) and
   * verified with Ed25519 `LICENCE_PUBLIC_KEY` + monotonic revision anti-replay.
   * Clinic user tokens (owner/doctor/staff/patient) are never authorized here.
   */
  router.post('/vendor/apply', async (req, res, next) => {
    try {
      const configuredVendorKey = getVendorKey();
      const configuredPublicKey = getPublicKeyPem();

      if (!configuredVendorKey || !configuredPublicKey) {
        throw new ServiceUnavailableError(
          'VENDOR_LICENCING_NOT_CONFIGURED',
          'Vendor licence provisioning is not configured on this server.'
        );
      }

      const providedVendorKey = req.header('x-vendor-key')?.trim() ?? '';
      if (!providedVendorKey) {
        throw new UnauthorizedError(
          'VENDOR_KEY_REQUIRED',
          'Missing x-vendor-key authorization header.'
        );
      }

      if (!timingSafeEqualSecret(providedVendorKey, configuredVendorKey)) {
        throw new ForbiddenError(
          'INVALID_VENDOR_KEY',
          'Invalid vendor authorization key.'
        );
      }

      const parsedBody = vendorApplyBodySchema.safeParse(req.body);
      if (!parsedBody.success) {
        const details = parsedBody.error.issues
          .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
          .join('; ');
        throw new AppError(400, 'INVALID_LICENCE_PAYLOAD', details);
      }

      const { payload, signature } = parsedBody.data;
      const configuredClinicId = getExpectedClinicId();

      const applied = await store.applyVerifiedLicence({
        verifyAndBuild: (current) => {
          const expectedClinicId =
            configuredClinicId ??
            (current?.clinicId && current.clinicId.trim() !== ''
              ? current.clinicId
              : undefined);

          const currentRevision =
            current && typeof current.revision === 'number'
              ? current.revision
              : null;

          const verification = verifySignedLicence(
            payload,
            signature,
            configuredPublicKey,
            {
              expectedClinicId,
              currentRevision,
            }
          );

          if (!verification.valid) {
            if (verification.code === 'STALE_REVISION') {
              throw new ConflictError(
                'LICENCE_STALE_REVISION',
                verification.message
              );
            }
            if (verification.code === 'INVALID_LICENCE_PUBLIC_KEY') {
              throw new ServiceUnavailableError(
                'INVALID_LICENCE_PUBLIC_KEY',
                verification.message
              );
            }
            if (verification.code === 'INVALID_LICENCE_PAYLOAD') {
              throw new AppError(400, verification.code, verification.message);
            }
            throw new ForbiddenError(verification.code, verification.message);
          }

          const normalized = verification.payload;
          const nextDoc: ClinicLicenceDoc = {
            clinicId: normalized.clinicId,
            status: normalized.status,
            trialStartedAt: null,
            trialExpiresAt: null,
            licenceExpiresAt: normalized.licenceExpiresAt,
            planName: normalized.planName,
            signature,
            revision: normalized.revision,
            issuedAt: normalized.issuedAt,
            updatedAt: new Date(nowFn()).toISOString(),
          };

          return {
            doc: nextDoc,
            previousStatus: current?.status ?? null,
            previousRevision: currentRevision,
            normalized,
          };
        },
      });

      await auditWriter({
        actorUid: 'vendor',
        actorRole: 'system',
        action: 'licence.updated',
        entityType: 'clinicLicence',
        entityId: 'current',
        metadata: {
          clinicId: applied.normalized.clinicId,
          previousStatus: applied.previousStatus,
          newStatus: applied.normalized.status,
          previousRevision: applied.previousRevision,
          newRevision: applied.normalized.revision,
          planName: applied.normalized.planName,
          licenceExpiresAt: applied.normalized.licenceExpiresAt,
        },
      });

      const evaluation = evaluateLicence(applied.doc, nowFn());
      const normalizedStatus =
        evaluation.effectiveStatus === 'trial'
          ? 'active'
          : evaluation.effectiveStatus;

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        applied: true,
        licence: {
          clinicId: applied.normalized.clinicId,
          status: normalizedStatus,
          licenceExpiresAt: evaluation.licenceExpiresAt,
          planName: evaluation.planName,
          inRestrictedMode: !evaluation.allowed,
          revision: evaluation.revision,
          issuedAt: applied.normalized.issuedAt,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

export const licenceRouter = createLicenceRouter();
