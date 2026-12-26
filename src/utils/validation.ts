import { z } from 'zod';

const indianPhoneRegex = /^[6-9]\d{9}$/;
const e164PhoneRegex = /^\+[1-9]\d{6,14}$/;

export function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-()]/g, '');
}

export function isValidPhone(raw: string): boolean {
  const normalized = normalizePhone(raw);
  return indianPhoneRegex.test(normalized) || e164PhoneRegex.test(normalized);
}

/**
 * Formats an Indian 10-digit mobile into E.164 (+91...) or keeps an already
 * international E.164 number intact for Firebase Phone Auth.
 */
export function toE164Phone(raw: string): string {
  const normalized = normalizePhone(raw);
  if (normalized.startsWith('+')) return normalized;
  if (indianPhoneRegex.test(normalized)) return `+91${normalized}`;
  return normalized;
}

export const loginSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Enter your email address or 10-digit mobile number.')
    .refine(
      (value) =>
        z.string().email().safeParse(value).success || isValidPhone(value),
      'Enter a valid email address or 10-digit Indian mobile number.'
    ),
  password: z
    .string()
    .min(6, 'Password must be at least 6 characters.'),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const phoneOtpSchema = z.object({
  phone: z
    .string()
    .trim()
    .min(1, 'Enter your mobile number.')
    .refine(
      isValidPhone,
      'Enter a valid 10-digit Indian mobile number or international format (e.g. +919876543210).'
    ),
});

export type PhoneOtpFormValues = z.infer<typeof phoneOtpSchema>;

export const otpCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
});

export type OtpCodeFormValues = z.infer<typeof otpCodeSchema>;

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your registered email address.')
    .email('Enter a valid email address.'),
});

export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

export const registerSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Enter your full name (at least 2 characters).')
      .max(80, 'Name must be 80 characters or fewer.'),
    phone: z
      .string()
      .trim()
      .refine(
        isValidPhone,
        'Enter a valid 10-digit Indian mobile number or international format (e.g. +919876543210).'
      ),
    email: z
      .string()
      .trim()
      .min(1, 'Enter your email address.')
      .email('Enter a valid email address.'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters.'),
    confirmPassword: z
      .string()
      .min(1, 'Confirm your password.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

export type RegisterFormValues = z.infer<typeof registerSchema>;

export const completeProfileRegistrationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter your full name (at least 2 characters).')
    .max(80, 'Name must be 80 characters or fewer.'),
  phone: z
    .string()
    .trim()
    .refine(
      isValidPhone,
      'Enter a valid 10-digit Indian mobile number or international format (e.g. +919876543210).'
    ),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .optional()
    .or(z.literal('')),
});

export type CompleteProfileRegistrationValues = z.infer<
  typeof completeProfileRegistrationSchema
>;

export const patientProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter your full name (at least 2 characters).')
    .max(80, 'Name must be 80 characters or fewer.'),
  phone: z
    .string()
    .trim()
    .refine(
      isValidPhone,
      'Enter a valid 10-digit Indian mobile number or international format (e.g. +919876543210).'
    ),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .max(120, 'Email must be 120 characters or fewer.')
    .optional()
    .or(z.literal('')),
});

export type PatientProfileFormValues = z.infer<typeof patientProfileSchema>;

export const contactInquirySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Enter your name.'),
  phone: z
    .string()
    .trim()
    .regex(indianPhoneRegex, 'Enter a valid 10-digit Indian mobile number.'),
  email: z
    .string()
    .trim()
    .email('Enter a valid email address.')
    .optional()
    .or(z.literal('')),
  topic: z.enum(['general', 'appointments', 'clinic_hours', 'other']),
  message: z
    .string()
    .trim()
    .min(10, 'Write at least 10 characters so the clinic team can help you.')
    .max(1000, 'Message must be 1,000 characters or fewer.'),
});

export type ContactInquiryValues = z.infer<typeof contactInquirySchema>;

export function extractFieldErrors<T extends z.ZodRawShape>(
  error: z.ZodError<z.infer<z.ZodObject<T>>>
): Partial<Record<keyof T, string>> {
  const fieldErrors: Partial<Record<keyof T, string>> = {};
  for (const issue of error.issues) {
    const key = issue.path[0] as keyof T | undefined;
    if (key && !fieldErrors[key]) {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}
