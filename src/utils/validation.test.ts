import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessRoles,
  getAppointmentStatusMeta,
  getDefaultRouteForRole,
} from './status';
import {
  contactInquirySchema,
  forgotPasswordSchema,
  isValidPhone,
  loginSchema,
  otpCodeSchema,
  patientProfileSchema,
  phoneOtpSchema,
  registerSchema,
  toE164Phone,
} from './validation';

test('role access helper grants and denies expected roles', () => {
  assert.equal(canAccessRoles('owner', ['owner', 'doctor']), true);
  assert.equal(canAccessRoles('doctor', ['owner', 'doctor']), true);
  assert.equal(canAccessRoles('nurse', ['owner', 'doctor']), false);
  assert.equal(canAccessRoles('helper', ['nurse', 'helper']), true);
  assert.equal(canAccessRoles('patient', ['patient']), true);
  assert.equal(canAccessRoles(undefined, ['patient']), false);
});

test('default routes map every role to the correct interface', () => {
  assert.equal(getDefaultRouteForRole('owner'), '/admin');
  assert.equal(getDefaultRouteForRole('doctor'), '/admin');
  assert.equal(getDefaultRouteForRole('nurse'), '/staff');
  assert.equal(getDefaultRouteForRole('helper'), '/staff');
  assert.equal(getDefaultRouteForRole('patient'), '/patient');
});

test('appointment status metadata covers all six statuses with labels', () => {
  const statuses = [
    'pending',
    'confirmed',
    'arrived',
    'completed',
    'cancelled',
    'no_show',
  ] as const;

  for (const status of statuses) {
    const meta = getAppointmentStatusMeta(status);
    assert.ok(meta.label.length > 0);
    assert.ok(meta.className.length > 0);
  }
});

test('loginSchema validates email or 10-digit Indian phone', () => {
  assert.equal(
    loginSchema.safeParse({ identifier: 'person@example.com', password: 'secret' })
      .success,
    true
  );
  assert.equal(
    loginSchema.safeParse({ identifier: '9876543210', password: 'secret' }).success,
    true
  );
  assert.equal(
    loginSchema.safeParse({ identifier: '12345', password: 'secret' }).success,
    false
  );
  assert.equal(
    loginSchema.safeParse({ identifier: 'person@example.com', password: '123' })
      .success,
    false
  );
});

test('registerSchema enforces matching passwords, required email, and Indian mobile number', () => {
  const valid = registerSchema.safeParse({
    name: 'Asha Rao',
    phone: '9876543210',
    email: 'asha@example.com',
    password: 'StrongPassword1',
    confirmPassword: 'StrongPassword1',
  });
  assert.equal(valid.success, true);

  const missingEmail = registerSchema.safeParse({
    name: 'Asha Rao',
    phone: '9876543210',
    email: '',
    password: 'StrongPassword1',
    confirmPassword: 'StrongPassword1',
  });
  assert.equal(missingEmail.success, false);

  const mismatch = registerSchema.safeParse({
    name: 'Asha Rao',
    phone: '9876543210',
    email: 'asha@example.com',
    password: 'StrongPassword1',
    confirmPassword: 'DifferentPassword1',
  });
  assert.equal(mismatch.success, false);
});

test('contactInquirySchema requires message length and valid mobile', () => {
  assert.equal(
    contactInquirySchema.safeParse({
      name: 'Rohan',
      phone: '9876543210',
      email: '',
      topic: 'appointments',
      message: 'Please share clinic consultation timings.',
    }).success,
    true
  );

  assert.equal(
    contactInquirySchema.safeParse({
      name: 'Rohan',
      phone: '5551234',
      email: 'bad-email',
      topic: 'general',
      message: 'Hi',
    }).success,
    false
  );
});

test('phone helpers and Phase 4 schemas validate Indian and international numbers', () => {
  assert.equal(isValidPhone('9876543210'), true);
  assert.equal(isValidPhone('+91 98765-43210'), true);
  assert.equal(isValidPhone('+14155552671'), true);
  assert.equal(isValidPhone('12345'), false);

  assert.equal(toE164Phone('9876543210'), '+919876543210');
  assert.equal(toE164Phone('+1 415-555-2671'), '+14155552671');

  assert.equal(phoneOtpSchema.safeParse({ phone: '9876543210' }).success, true);
  assert.equal(phoneOtpSchema.safeParse({ phone: '999' }).success, false);

  assert.equal(otpCodeSchema.safeParse({ code: '123456' }).success, true);
  assert.equal(otpCodeSchema.safeParse({ code: '12ab' }).success, false);

  assert.equal(
    forgotPasswordSchema.safeParse({ email: 'user@example.com' }).success,
    true
  );
  assert.equal(forgotPasswordSchema.safeParse({ email: 'invalid' }).success, false);

  assert.equal(
    patientProfileSchema.safeParse({
      name: 'Meera Iyer',
      phone: '+919876543210',
      email: '',
    }).success,
    true
  );
  assert.equal(
    patientProfileSchema.safeParse({
      name: 'Meera Iyer',
      phone: '12345',
      email: 'bad-email',
    }).success,
    false
  );
});
