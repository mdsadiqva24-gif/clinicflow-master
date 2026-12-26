import fs from 'node:fs';
import path from 'node:path';
import {
  generateLicenceKeyPair,
  signLicencePayload,
  type VendorLicenceStatus,
} from '../server/src/lib/licenceCrypto';

function printUsage(): void {
  const usage = [
    'ClinicFlow Vendor Licence CLI (Ed25519)',
    '',
    'Commands:',
    '  keygen [--out-dir <directory>]',
    '    Generates an Ed25519 key pair. Store the private key strictly offline',
    '    and place the public key in Cloud Run env var LICENCE_PUBLIC_KEY.',
    '',
    '  issue --clinic <clinicId> --status active|suspended|expired \\',
    '        --revision <integer> --private-key <pemPath> \\',
    '        [--days <integer>] [--plan <planName>]',
    '    Outputs a signed JSON payload ready to POST to /api/v1/licence/vendor/apply.',
    '',
    'Examples:',
    '  npx tsx scripts/licence-cli.ts keygen',
    '  npx tsx scripts/licence-cli.ts issue --clinic sunrise-dental --status active --days 365 --revision 1 --private-key ./vendor-private.pem',
    '  npx tsx scripts/licence-cli.ts issue --clinic sunrise-dental --status suspended --revision 2 --private-key ./vendor-private.pem',
  ].join('\n');
  console.error(usage);
}

function parseFlags(args: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected argument: ${token}`);
    }
    const key = token.slice(2);
    const next = args[i + 1];
    if (!next || next.startsWith('--')) {
      throw new Error(`Missing value for flag --${key}`);
    }
    flags.set(key, next);
    i += 1;
  }
  return flags;
}

function handleKeygen(args: string[]): void {
  const flags = parseFlags(args);
  const outDir = flags.get('out-dir');
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();

  if (outDir) {
    const resolvedDir = path.resolve(outDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    const privPath = path.join(resolvedDir, 'vendor-private.pem');
    const pubPath = path.join(resolvedDir, 'vendor-public.pem');

    fs.writeFileSync(privPath, privateKeyPem, { encoding: 'utf8', mode: 0o600 });
    fs.writeFileSync(pubPath, publicKeyPem, { encoding: 'utf8', mode: 0o644 });

    console.log(`Generated Ed25519 key pair in ${resolvedDir}:`);
    console.log(`  Private key (KEEP OFFLINE, NEVER COMMIT): ${privPath}`);
    console.log(`  Public key  (set as LICENCE_PUBLIC_KEY):  ${pubPath}`);
  } else {
    console.log('=== VENDOR PRIVATE KEY (STORE STRICTLY OFFLINE — NEVER COMMIT) ===');
    console.log(privateKeyPem.trim());
    console.log('');
    console.log('=== LICENCE_PUBLIC_KEY (SET IN CLOUD RUN ENV) ===');
    console.log(publicKeyPem.trim());
    console.log('');
    console.log('Single-line format for Cloud Run env var LICENCE_PUBLIC_KEY:');
    console.log(publicKeyPem.trim().replace(/\n/g, '\\n'));
  }

  console.error(
    '\nNext steps:\n' +
      '1. Save the private key offline in a secure password manager or hardware vault.\n' +
      '2. Set LICENCE_PUBLIC_KEY and a high-entropy VENDOR_KEY (>= 16 chars) in Cloud Run environment variables.\n' +
      '3. Optionally set CLINIC_ID in Cloud Run to pin this deployment to a single clinic identifier.'
  );
}

function handleIssue(args: string[]): void {
  const flags = parseFlags(args);
  const clinicId = flags.get('clinic');
  const status = flags.get('status') as VendorLicenceStatus | undefined;
  const revisionRaw = flags.get('revision');
  const privateKeyPath = flags.get('private-key');
  const daysRaw = flags.get('days');
  const planName = flags.get('plan') ?? 'standard';

  if (!clinicId) throw new Error('Missing required flag --clinic <clinicId>');
  if (!status || !['active', 'suspended', 'expired'].includes(status)) {
    throw new Error('Flag --status must be one of: active, suspended, expired');
  }
  if (!revisionRaw) throw new Error('Missing required flag --revision <integer>');
  const revision = Number(revisionRaw);
  if (!Number.isInteger(revision) || revision < 1) {
    throw new Error('Flag --revision must be a positive integer (>= 1)');
  }
  if (!privateKeyPath) {
    throw new Error('Missing required flag --private-key <path>');
  }

  let licenceExpiresAt: string | null = null;
  const nowMs = Date.now();
  if (daysRaw !== undefined) {
    const days = Number(daysRaw);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      throw new Error('Flag --days must be an integer between 1 and 3650');
    }
    licenceExpiresAt = new Date(nowMs + days * 86_400_000).toISOString();
  }

  const resolvedKeyPath = path.resolve(privateKeyPath);
  const privateKeyPem = fs.readFileSync(resolvedKeyPath, 'utf8');

  const signed = signLicencePayload(
    {
      clinicId,
      status,
      issuedAt: new Date(nowMs).toISOString(),
      licenceExpiresAt,
      planName,
      revision,
    },
    privateKeyPem
  );

  // Print pure JSON to stdout so it can be piped directly into curl/jq/files.
  console.log(JSON.stringify(signed, null, 2));

  console.error(
    '\nApply to clinic deployment:\n' +
      '  curl -X POST https://<clinic-domain>/api/v1/licence/vendor/apply \\\n' +
      '    -H "Content-Type: application/json" \\\n' +
      '    -H "x-vendor-key: $VENDOR_KEY" \\\n' +
      "    -d '<json-above>'"
  );
}

function main(): void {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    printUsage();
    process.exit(command ? 0 : 1);
  }

  try {
    if (command === 'keygen') {
      handleKeygen(rest);
      return;
    }
    if (command === 'issue') {
      handleIssue(rest);
      return;
    }
    console.error(`Unknown command: ${command}\n`);
    printUsage();
    process.exit(1);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Error: ${message}`);
    process.exit(1);
  }
}

main();
