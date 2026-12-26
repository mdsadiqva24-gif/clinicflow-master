import { FieldValue } from 'firebase-admin/firestore';
import type { UserRole } from '../types/firestore';
import { getCollections } from './firebase';

export type AuditMetadataValue = string | number | boolean | null;

export interface AuditEventInput {
  actorUid: string;
  actorRole: UserRole | 'system';
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, AuditMetadataValue>;
}

const SENSITIVE_METADATA_KEYS = new Set([
  'password',
  'token',
  'idtoken',
  'authorization',
  'signature',
  'secret',
  'email',
  'phone',
]);

export function sanitizeAuditMetadata(
  metadata: Record<string, AuditMetadataValue> = {}
): Record<string, AuditMetadataValue> {
  const clean: Record<string, AuditMetadataValue> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_METADATA_KEYS.has(key.toLowerCase())) {
      clean[key] = '[REDACTED]';
    } else if (typeof value === 'string') {
      clean[key] = value.slice(0, 500);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

/**
 * Append-only audit log writer. Always creates a new document and never
 * updates or deletes existing audit entries.
 */
export async function logAuditEvent(input: AuditEventInput): Promise<string> {
  const { auditLogs } = getCollections();
  const docRef = auditLogs.doc();

  await docRef.set({
    logId: docRef.id,
    actorUid: input.actorUid,
    actorRole: input.actorRole,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    metadata: sanitizeAuditMetadata(input.metadata),
    createdAt: FieldValue.serverTimestamp() as unknown as Date,
  });

  return docRef.id;
}
