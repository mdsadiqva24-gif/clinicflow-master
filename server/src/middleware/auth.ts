import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { StaffPermission, UserDoc, UserRole } from '../types/firestore';
import { ForbiddenError, UnauthorizedError } from '../lib/errors';
import { getAdminAuth, getCollections } from '../lib/firebase';

export interface DecodedFirebaseIdentity {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  phoneNumber?: string;
}

export interface AuthDependencies {
  verifyIdToken: (token: string) => Promise<DecodedFirebaseIdentity>;
  fetchUserDoc: (uid: string) => Promise<UserDoc | null>;
}

declare global {
  namespace Express {
    interface Request {
      firebaseIdentity?: DecodedFirebaseIdentity;
      authUser?: UserDoc;
    }
  }
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const parts = headerValue.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return null;
  }
  const token = parts[1].trim();
  return token.length > 0 ? token : null;
}

const defaultAuthDeps: AuthDependencies = {
  async verifyIdToken(token: string): Promise<DecodedFirebaseIdentity> {
    const decoded = await getAdminAuth().verifyIdToken(token);
    return {
      uid: decoded.uid,
      email: decoded.email,
      emailVerified: decoded.email_verified,
      phoneNumber: decoded.phone_number,
    };
  },
  async fetchUserDoc(uid: string): Promise<UserDoc | null> {
    const snap = await getCollections().users.doc(uid).get();
    return snap.exists ? snap.data() ?? null : null;
  },
};

/**
 * Verifies the Firebase ID token only (used by first-time patient registration
 * before a users/{uid} document exists).
 */
export function createVerifyFirebaseTokenOnly(
  verifyIdToken: AuthDependencies['verifyIdToken'] = defaultAuthDeps.verifyIdToken
): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req.header('authorization'));
      if (!token) {
        throw new UnauthorizedError(
          'MISSING_BEARER_TOKEN',
          'Authorization Bearer token is required.'
        );
      }

      let identity: DecodedFirebaseIdentity;
      try {
        identity = await verifyIdToken(token);
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode === 503) {
          throw err;
        }
        throw new UnauthorizedError(
          'INVALID_ID_TOKEN',
          'Invalid or expired authentication token.'
        );
      }

      req.firebaseIdentity = identity;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Verifies Firebase ID token AND loads authoritative user record from
 * Firestore users/{uid}. Immediately rejects revoked accounts (active === false).
 */
export function createVerifyAuth(deps: AuthDependencies = defaultAuthDeps): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req.header('authorization'));
      if (!token) {
        throw new UnauthorizedError(
          'MISSING_BEARER_TOKEN',
          'Authorization Bearer token is required.'
        );
      }

      let identity: DecodedFirebaseIdentity;
      try {
        identity = await deps.verifyIdToken(token);
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode === 503) {
          throw err;
        }
        throw new UnauthorizedError(
          'INVALID_ID_TOKEN',
          'Invalid or expired authentication token.'
        );
      }

      const userDoc = await deps.fetchUserDoc(identity.uid);
      if (!userDoc) {
        throw new UnauthorizedError(
          'USER_PROFILE_NOT_FOUND',
          'No clinic user profile exists for this account.'
        );
      }

      if (userDoc.active !== true) {
        throw new ForbiddenError(
          'ACCOUNT_REVOKED',
          'Your account has been deactivated. Contact the clinic owner.'
        );
      }

      req.firebaseIdentity = identity;
      req.authUser = userDoc;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const verifyFirebaseTokenOnly: RequestHandler = createVerifyFirebaseTokenOnly();
export const verifyAuth: RequestHandler = createVerifyAuth();

/**
 * Enforces server-side RBAC. Never trusts role values sent by the client.
 */
export function requireRole(...allowedRoles: UserRole[]): RequestHandler {
  const allowedSet = new Set<UserRole>(allowedRoles);
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      next(new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.'));
      return;
    }
    if (!user.active) {
      next(
        new ForbiddenError(
          'ACCOUNT_REVOKED',
          'Your account has been deactivated. Contact the clinic owner.'
        )
      );
      return;
    }
    if (!allowedSet.has(user.role)) {
      next(
        new ForbiddenError(
          'INSUFFICIENT_ROLE',
          'You do not have the required role to access this resource.'
        )
      );
      return;
    }
    next();
  };
}

/**
 * Enforces granular staff permissions. Owners implicitly hold all permissions.
 */
export function requirePermission(permission: StaffPermission): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      next(new UnauthorizedError('UNAUTHENTICATED', 'Authentication is required.'));
      return;
    }
    if (!user.active) {
      next(
        new ForbiddenError(
          'ACCOUNT_REVOKED',
          'Your account has been deactivated. Contact the clinic owner.'
        )
      );
      return;
    }
    if (user.role === 'owner') {
      next();
      return;
    }
    const permissions = Array.isArray(user.permissions) ? user.permissions : [];
    if (!permissions.includes(permission)) {
      next(
        new ForbiddenError(
          'INSUFFICIENT_PERMISSION',
          `Missing required permission: ${permission}.`
        )
      );
      return;
    }
    next();
  };
}
