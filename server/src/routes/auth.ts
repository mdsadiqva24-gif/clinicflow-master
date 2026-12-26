import { Router } from 'express';
import type { RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { verifyAuth, verifyFirebaseTokenOnly } from '../middleware/auth';
import { getCollections } from '../lib/firebase';
import { logAuditEvent } from '../lib/audit';
import type { AuditEventInput } from '../lib/audit';
import { ConflictError } from '../lib/errors';
import type { UserDoc } from '../types/firestore';

const indianPhoneRegex = /^[6-9]\d{9}$/;
const e164PhoneRegex = /^\+[1-9]\d{6,14}$/;

export const registerPatientPayloadSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter your full name (at least 2 characters).')
    .max(80, 'Name must be 80 characters or fewer.'),
  phone: z
    .string()
    .trim()
    .transform((val) => val.replace(/[\s\-()]/g, ''))
    .refine(
      (val) => indianPhoneRegex.test(val) || e164PhoneRegex.test(val),
      'Enter a valid 10-digit Indian mobile number or international format (e.g. +919876543210).'
    ),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .optional()
    .or(z.literal('')),
  consentAccepted: z.literal(true, {
    error: 'Explicit patient privacy consent is required to create an account.',
  }),
});

export interface AuthRouterDependencies {
  authMiddleware?: RequestHandler;
  firebaseTokenMiddleware?: RequestHandler;
  createPatientUser?: (input: {
    uid: string;
    name: string;
    phone: string;
    email?: string;
  }) => Promise<UserDoc>;
  auditLog?: (input: AuditEventInput) => Promise<string | void>;
}

export function createAuthRouter(deps: AuthRouterDependencies = {}): Router {
  const router = Router();
  const authMiddleware = deps.authMiddleware ?? verifyAuth;
  const firebaseTokenMiddleware =
    deps.firebaseTokenMiddleware ?? verifyFirebaseTokenOnly;
  const auditLog = deps.auditLog ?? logAuditEvent;

  const createPatientUser =
    deps.createPatientUser ??
    (async (input: {
      uid: string;
      name: string;
      phone: string;
      email?: string;
    }): Promise<UserDoc> => {
      const { users } = getCollections();
      const userRef = users.doc(input.uid);
      const db = userRef.firestore;
      const nowServer = FieldValue.serverTimestamp() as unknown as Date;

      const userDoc: UserDoc = {
        uid: input.uid,
        name: input.name,
        phone: input.phone,
        ...(input.email ? { email: input.email } : {}),
        role: 'patient',
        active: true,
        permissions: [],
        consentAccepted: true,
        consentAcceptedAt: nowServer,
        createdAt: nowServer,
        updatedAt: nowServer,
      };

      await db.runTransaction(async (tx) => {
        const existingSnap = await tx.get(userRef);
        if (existingSnap.exists) {
          throw new ConflictError(
            'USER_ALREADY_REGISTERED',
            'A clinic profile already exists for this account.'
          );
        }

        tx.set(userRef, userDoc);
      });

      return userDoc;
    });

  /**
   * Returns the server-verified user record for the currently authenticated
   * Firebase ID token. Frontend AuthContext treats this as authoritative.
   */
  router.get('/me', authMiddleware, (req, res) => {
    const user = req.authUser!;
    res.status(200).json({
      user: {
        uid: user.uid,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        active: user.active,
        permissions: user.permissions ?? [],
      },
    });
  });

  /**
   * Registers a first-time patient profile linked to the caller's verified
   * Firebase Auth UID. Always forces role = 'patient' and requires explicit consent.
   */
  router.post(
    '/register-patient',
    firebaseTokenMiddleware,
    async (req, res, next) => {
      try {
        const payload = registerPatientPayloadSchema.parse(req.body);
        const identity = req.firebaseIdentity!;
        const resolvedEmail =
          payload.email && payload.email.length > 0
            ? payload.email
            : identity.email;

        await createPatientUser({
          uid: identity.uid,
          name: payload.name,
          phone: payload.phone,
          ...(resolvedEmail ? { email: resolvedEmail } : {}),
        });

        await auditLog({
          actorUid: identity.uid,
          actorRole: 'patient',
          action: 'patient.registered',
          entityType: 'user',
          entityId: identity.uid,
          metadata: {
            consentAccepted: true,
          },
        });

        res.status(201).json({
          user: {
            uid: identity.uid,
            name: payload.name,
            ...(resolvedEmail ? { email: resolvedEmail } : {}),
            phone: payload.phone,
            role: 'patient' as const,
            active: true,
            permissions: [],
          },
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}

export const authRouter = createAuthRouter();
