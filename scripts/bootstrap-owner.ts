import 'dotenv/config';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

export interface BootstrapOwnerConfig {
  email: string;
  password: string;
  name: string;
  phone: string;
  clinicId?: string;
  projectId?: string;
  databaseId?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;
const E164_PHONE_REGEX = /^\+[1-9]\d{6,14}$/;
const CLINIC_ID_REGEX = /^[a-zA-Z0-9._-]{2,128}$/;

export function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-()]/g, '');
}

export function printUsage(): void {
  const lines = [
    'ClinicFlow — Initial Clinic Owner Bootstrap CLI',
    '',
    'Creates the first Clinic Owner account in Firebase Auth and Firestore (users/{uid})',
    'with role="owner" and active=true. Zero passwords or credentials are hardcoded.',
    '',
    'Usage:',
    '  npm run owner:bootstrap -- \\',
    '    --email <owner@clinic.in> \\',
    '    --password <strong-password-min-10-chars> \\',
    '    --name "<Dr. Full Name>" \\',
    '    --phone <+9198XXXXXXXX> \\',
    '    [--clinic-id <clinic-slug>] \\',
    '    [--project-id <firebase-project-id>] \\',
    '    [--database-id <firestore-database-id>]',
    '',
    'Environment Variable Fallbacks (recommended so passwords stay out of shell history):',
    '  OWNER_EMAIL, OWNER_PASSWORD, OWNER_NAME, OWNER_PHONE,',
    '  CLINIC_ID, FIREBASE_PROJECT_ID, FIREBASE_DATABASE_ID',
    '',
    'Authentication:',
    '  Uses Google Application Default Credentials (GOOGLE_APPLICATION_CREDENTIALS or',
    '  `gcloud auth application-default login`).',
  ];
  console.error(lines.join('\n'));
}

export function parseBootstrapOwnerArgs(
  argv: string[],
  envVars: NodeJS.ProcessEnv = process.env
): BootstrapOwnerConfig {
  const flags = new Map<string, string>();

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      throw new Error('HELP_REQUESTED');
    }
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Missing value for flag --${key}`);
    }
    flags.set(key, value);
    i += 1;
  }

  const email = (flags.get('email') ?? envVars.OWNER_EMAIL ?? '').trim().toLowerCase();
  const password = flags.get('password') ?? envVars.OWNER_PASSWORD ?? '';
  const name = (flags.get('name') ?? envVars.OWNER_NAME ?? '').trim();
  const rawPhone = (flags.get('phone') ?? envVars.OWNER_PHONE ?? '').trim();
  const phone = normalizePhone(rawPhone);
  const clinicId = (flags.get('clinic-id') ?? envVars.CLINIC_ID ?? '').trim() || undefined;
  const projectId =
    (flags.get('project-id') ?? envVars.FIREBASE_PROJECT_ID ?? '').trim() || undefined;
  const databaseId =
    (flags.get('database-id') ?? envVars.FIREBASE_DATABASE_ID ?? '').trim() || undefined;

  if (!email || !EMAIL_REGEX.test(email)) {
    throw new Error('Provide a valid owner email via --email or OWNER_EMAIL.');
  }
  if (!password || password.length < 10) {
    throw new Error(
      'Provide a strong password (at least 10 characters) via --password or OWNER_PASSWORD.'
    );
  }
  if (name.length < 2 || name.length > 80) {
    throw new Error('Provide the owner full name (2–80 characters) via --name or OWNER_NAME.');
  }
  if (!INDIAN_PHONE_REGEX.test(phone) && !E164_PHONE_REGEX.test(phone)) {
    throw new Error(
      'Provide a valid 10-digit Indian mobile number or E.164 phone (e.g. +919876543210) via --phone or OWNER_PHONE.'
    );
  }
  if (clinicId && !CLINIC_ID_REGEX.test(clinicId)) {
    throw new Error(
      'Invalid --clinic-id format (use 2–128 alphanumeric, dot, underscore, or hyphen characters).'
    );
  }

  return {
    email,
    password,
    name,
    phone,
    clinicId,
    projectId,
    databaseId,
  };
}

async function runBootstrap(config: BootstrapOwnerConfig): Promise<void> {
  const app = getApps().length
    ? getApp()
    : initializeApp(config.projectId ? { projectId: config.projectId } : undefined);

  const auth = getAuth(app);
  const db =
    config.databaseId && config.databaseId !== '(default)'
      ? getFirestore(app, config.databaseId)
      : getFirestore(app);

  let uid: string;
  let authCreated = false;

  try {
    const existing = await auth.getUserByEmail(config.email);
    uid = existing.uid;
    console.log(`Found existing Firebase Auth user for ${config.email} (uid: ${uid}).`);
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code !== 'auth/user-not-found') {
      throw err;
    }
    const created = await auth.createUser({
      email: config.email,
      password: config.password,
      displayName: config.name,
      emailVerified: true,
      disabled: false,
    });
    uid = created.uid;
    authCreated = true;
    console.log(`Created Firebase Auth user for ${config.email} (uid: ${uid}).`);
  }

  const userRef = db.collection('users').doc(uid);
  const existingUserSnap = await userRef.get();
  const nowTs = FieldValue.serverTimestamp();

  if (existingUserSnap.exists) {
    await userRef.set(
      {
        uid,
        role: 'owner',
        name: config.name,
        email: config.email,
        phone: config.phone,
        active: true,
        updatedAt: nowTs,
      },
      { merge: true }
    );
    console.log(`Updated Firestore users/${uid} with role="owner" and active=true.`);
  } else {
    await userRef.set({
      uid,
      role: 'owner',
      name: config.name,
      email: config.email,
      phone: config.phone,
      active: true,
      permissions: [],
      createdAt: nowTs,
      updatedAt: nowTs,
    });
    console.log(`Created Firestore users/${uid} with role="owner" and active=true.`);
  }

  await db.collection('auditLogs').add({
    actorUid: 'bootstrap-cli',
    actorRole: 'system',
    action: 'owner.bootstrapped',
    entityType: 'user',
    entityId: uid,
    metadata: {
      authCreated,
      clinicId: config.clinicId ?? null,
    },
    createdAt: nowTs,
  });

  const clinicSlug = config.clinicId ?? '<clinic-id>';
  console.log('');
  console.log('Owner bootstrap complete.');
  console.log(`  Owner UID: ${uid}`);
  console.log(`  Email:     ${config.email}`);
  console.log('  Next steps:');
  console.log('    1. Issue and apply the initial Ed25519 licence token:');
  console.log(
    `       npm run licence:cli -- issue --clinic ${clinicSlug} --status active --days 365 --revision 1 --private-key ./vendor-private.pem`
  );
  console.log(
    '    2. Share the clinic URL (/login) with the owner so they can sign in and complete the 7-step Setup Wizard at /admin/setup.'
  );
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  process.argv[1].replace(/\\/g, '/').endsWith('scripts/bootstrap-owner.ts');

if (isDirectExecution) {
  try {
    const config = parseBootstrapOwnerArgs(process.argv.slice(2), process.env);
    await runBootstrap(config);
  } catch (err) {
    if (err instanceof Error && err.message === 'HELP_REQUESTED') {
      printUsage();
      process.exit(0);
    }
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    console.error('');
    printUsage();
    process.exit(1);
  }
}
