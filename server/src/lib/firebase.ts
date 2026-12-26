import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import type { App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { Auth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import type { CollectionReference, DocumentReference, Firestore } from 'firebase-admin/firestore';
import { env } from '../config/env';
import type {
  AppointmentDoc,
  AuditLogDoc,
  ClinicLicenceDoc,
  ClinicProfileDoc,
  ClinicScheduleDoc,
  DoctorDayScheduleDoc,
  DoctorDoc,
  IdempotencyKeyDoc,
  NotificationLogDoc,
  NotificationTemplateDoc,
  ServiceDoc,
  UserDoc,
  WebsiteContentDoc,
} from '../types/firestore';
import { ServiceUnavailableError } from './errors';

let cachedApp: App | null = null;

export function isFirebaseAdminConfigured(): boolean {
  return Boolean(
    env.FIREBASE_PROJECT_ID ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.GCLOUD_PROJECT
  );
}

export function getFirebaseAdminApp(): App {
  if (cachedApp) return cachedApp;
  if (!isFirebaseAdminConfigured()) {
    throw new ServiceUnavailableError(
      'FIREBASE_NOT_CONFIGURED',
      'Firebase Admin SDK is not configured. Set FIREBASE_PROJECT_ID and Application Default Credentials in your environment.'
    );
  }

  cachedApp = getApps().length
    ? getApp()
    : initializeApp(
        env.FIREBASE_PROJECT_ID ? { projectId: env.FIREBASE_PROJECT_ID } : undefined
      );

  return cachedApp;
}

export function getAdminAuth(): Auth {
  return getAuth(getFirebaseAdminApp());
}

export function getAdminFirestore(): Firestore {
  const app = getFirebaseAdminApp();
  if (env.FIREBASE_DATABASE_ID && env.FIREBASE_DATABASE_ID !== '(default)') {
    return getFirestore(app, env.FIREBASE_DATABASE_ID);
  }
  return getFirestore(app);
}

export interface ClinicCollections {
  clinicProfileDoc: DocumentReference<ClinicProfileDoc>;
  clinicScheduleDoc: DocumentReference<ClinicScheduleDoc>;
  clinicLicenceDoc: DocumentReference<ClinicLicenceDoc>;
  users: CollectionReference<UserDoc>;
  doctors: CollectionReference<DoctorDoc>;
  services: CollectionReference<ServiceDoc>;
  appointments: CollectionReference<AppointmentDoc>;
  doctorDaySchedules: CollectionReference<DoctorDayScheduleDoc>;
  idempotencyKeys: CollectionReference<IdempotencyKeyDoc>;
  websiteContent: CollectionReference<WebsiteContentDoc>;
  notificationTemplates: CollectionReference<NotificationTemplateDoc>;
  notificationLogs: CollectionReference<NotificationLogDoc>;
  auditLogs: CollectionReference<AuditLogDoc>;
}

export function getCollections(db: Firestore = getAdminFirestore()): ClinicCollections {
  return {
    clinicProfileDoc: db
      .collection('clinicSettings')
      .doc('profile') as DocumentReference<ClinicProfileDoc>,
    clinicScheduleDoc: db
      .collection('clinicSettings')
      .doc('schedule') as DocumentReference<ClinicScheduleDoc>,
    clinicLicenceDoc: db
      .collection('clinicLicence')
      .doc('current') as DocumentReference<ClinicLicenceDoc>,
    users: db.collection('users') as CollectionReference<UserDoc>,
    doctors: db.collection('doctors') as CollectionReference<DoctorDoc>,
    services: db.collection('services') as CollectionReference<ServiceDoc>,
    appointments: db.collection('appointments') as CollectionReference<AppointmentDoc>,
    doctorDaySchedules: db.collection(
      'doctorDaySchedules'
    ) as CollectionReference<DoctorDayScheduleDoc>,
    idempotencyKeys: db.collection(
      'idempotencyKeys'
    ) as CollectionReference<IdempotencyKeyDoc>,
    websiteContent: db.collection(
      'websiteContent'
    ) as CollectionReference<WebsiteContentDoc>,
    notificationTemplates: db.collection(
      'notificationTemplates'
    ) as CollectionReference<NotificationTemplateDoc>,
    notificationLogs: db.collection(
      'notificationLogs'
    ) as CollectionReference<NotificationLogDoc>,
    auditLogs: db.collection('auditLogs') as CollectionReference<AuditLogDoc>,
  };
}
