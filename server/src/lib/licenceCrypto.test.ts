import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateLicenceKeyPair,
  signLicencePayload,
  timingSafeEqualSecret,
  verifySignedLicence,
} from './licenceCrypto';

test('valid Ed25519 signature passes verification and supports single-line escaped PEM', () => {
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();
  const signed = signLicencePayload(
    {
      clinicId: 'clinic-alpha-01',
      status: 'active',
      issuedAt: '2026-12-26T00:00:00.000Z',
      licenceExpiresAt: '2027-12-26T00:00:00.000Z',
      planName: 'Clinic Pro',
      revision: 1,
    },
    privateKeyPem
  );

  // Verify with standard PEM
  const ok = verifySignedLicence(signed.payload, signed.signature, publicKeyPem, {
    expectedClinicId: 'clinic-alpha-01',
    currentRevision: null,
  });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.payload.clinicId, 'clinic-alpha-01');
    assert.equal(ok.payload.status, 'active');
    assert.equal(ok.payload.revision, 1);
    assert.equal(ok.payload.planName, 'Clinic Pro');
  }

  // Verify with Cloud Run single-line escaped \n PEM and reordered JSON keys
  const escapedPublicPem = publicKeyPem.trim().replace(/\n/g, '\\n');
  const reorderedPayload = {
    revision: signed.payload.revision,
    status: signed.payload.status,
    planName: signed.payload.planName,
    licenceExpiresAt: signed.payload.licenceExpiresAt,
    issuedAt: signed.payload.issuedAt,
    clinicId: signed.payload.clinicId,
  };
  const okEscaped = verifySignedLicence(
    reorderedPayload,
    signed.signature,
    escapedPublicPem,
    { expectedClinicId: 'clinic-alpha-01', currentRevision: 0 }
  );
  assert.equal(okEscaped.valid, true);
});

test('tampered payload, wrong key, or malformed signature fails verification cleanly', () => {
  const pairA = generateLicenceKeyPair();
  const pairB = generateLicenceKeyPair();

  const signed = signLicencePayload(
    {
      clinicId: 'clinic-alpha-01',
      status: 'suspended',
      issuedAt: '2026-12-26T00:00:00.000Z',
      licenceExpiresAt: null,
      planName: 'Clinic Pro',
      revision: 2,
    },
    pairA.privateKeyPem
  );

  // Tamper status from suspended -> active
  const tamperedStatus = verifySignedLicence(
    { ...signed.payload, status: 'active' },
    signed.signature,
    pairA.publicKeyPem
  );
  assert.equal(tamperedStatus.valid, false);
  if (!tamperedStatus.valid) {
    assert.equal(tamperedStatus.code, 'INVALID_LICENCE_SIGNATURE');
  }

  // Tamper revision
  const tamperedRevision = verifySignedLicence(
    { ...signed.payload, revision: 99 },
    signed.signature,
    pairA.publicKeyPem
  );
  assert.equal(tamperedRevision.valid, false);
  if (!tamperedRevision.valid) {
    assert.equal(tamperedRevision.code, 'INVALID_LICENCE_SIGNATURE');
  }

  // Wrong public key
  const wrongKey = verifySignedLicence(
    signed.payload,
    signed.signature,
    pairB.publicKeyPem
  );
  assert.equal(wrongKey.valid, false);
  if (!wrongKey.valid) {
    assert.equal(wrongKey.code, 'INVALID_LICENCE_SIGNATURE');
  }

  // Corrupted/malformed signature string
  const badSig = verifySignedLicence(
    signed.payload,
    'not-a-valid-signature!!!',
    pairA.publicKeyPem
  );
  assert.equal(badSig.valid, false);
  if (!badSig.valid) {
    assert.equal(badSig.code, 'INVALID_LICENCE_SIGNATURE');
  }
});

test('verifySignedLicence enforces clinicId binding and monotonic revision anti-replay', () => {
  const { publicKeyPem, privateKeyPem } = generateLicenceKeyPair();
  const signed = signLicencePayload(
    {
      clinicId: 'clinic-alpha-01',
      status: 'active',
      issuedAt: '2026-12-26T00:00:00.000Z',
      licenceExpiresAt: null,
      revision: 3,
    },
    privateKeyPem
  );

  // Clinic ID mismatch
  const mismatch = verifySignedLicence(signed.payload, signed.signature, publicKeyPem, {
    expectedClinicId: 'clinic-beta-02',
  });
  assert.equal(mismatch.valid, false);
  if (!mismatch.valid) {
    assert.equal(mismatch.code, 'CLINIC_ID_MISMATCH');
  }

  // Equal revision rejected (replay)
  const sameRev = verifySignedLicence(signed.payload, signed.signature, publicKeyPem, {
    currentRevision: 3,
  });
  assert.equal(sameRev.valid, false);
  if (!sameRev.valid) {
    assert.equal(sameRev.code, 'STALE_REVISION');
  }

  // Older revision rejected (rollback/replay)
  const olderRev = verifySignedLicence(signed.payload, signed.signature, publicKeyPem, {
    currentRevision: 5,
  });
  assert.equal(olderRev.valid, false);
  if (!olderRev.valid) {
    assert.equal(olderRev.code, 'STALE_REVISION');
  }
});

test('timingSafeEqualSecret compares strings accurately in constant time', () => {
  assert.equal(timingSafeEqualSecret('vendor_secret_123456', 'vendor_secret_123456'), true);
  assert.equal(timingSafeEqualSecret('vendor_secret_123456', 'vendor_secret_123457'), false);
  assert.equal(timingSafeEqualSecret('short', 'much_longer_secret_value'), false);
  assert.equal(timingSafeEqualSecret('', 'non_empty'), false);
});
