import { z } from 'zod';

const PLACEHOLDER_VALUE_REGEX =
  /^(?:""|''|MY_[A-Z0-9_]+|YOUR_[A-Z0-9_]+|CHANGE_ME.*|REPLACE_ME.*|<[^>]+>)$/i;

const emptyToUndefined = (val: unknown) => {
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed || PLACEHOLDER_VALUE_REGEX.test(trimmed)) return undefined;
  return trimmed;
};

function optionalValidOrUndefined<T extends z.ZodTypeAny>(schema: T) {
  return z.preprocess((val) => {
    const cleaned = emptyToUndefined(val);
    if (cleaned === undefined) return undefined;
    const parsed = schema.safeParse(cleaned);
    return parsed.success ? parsed.data : undefined;
  }, schema.optional());
}

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_URL: optionalValidOrUndefined(z.string().url()),
  CORS_ALLOWED_ORIGINS: z.preprocess(
    emptyToUndefined,
    z.string().optional()
  ),
  CLINIC_TIMEZONE: z
    .string()
    .trim()
    .min(1)
    .default('Asia/Kolkata')
    .refine((tz) => {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'CLINIC_TIMEZONE must be a valid IANA timezone (e.g. Asia/Kolkata).'),
  FIREBASE_PROJECT_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/, 'Invalid FIREBASE_PROJECT_ID format.')
      .optional()
  ),
  FIREBASE_DATABASE_ID: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).optional()
  ),
  LICENCE_PUBLIC_KEY: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).optional()
  ),
  VENDOR_KEY: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(16, 'VENDOR_KEY must be at least 16 characters.').optional()
  ),
  CLINIC_ID: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .trim()
      .min(2)
      .max(128)
      .regex(/^[a-zA-Z0-9._-]+$/, 'Invalid CLINIC_ID format.')
      .optional()
  ),
  // Optional Notification Provider Settings (server-side only; invalid/placeholder values fall back to unconfigured)
  WHATSAPP_PROVIDER: optionalValidOrUndefined(z.enum(['meta_cloud', 'twilio'])),
  WHATSAPP_API_TOKEN: optionalValidOrUndefined(z.string().trim().min(1)),
  WHATSAPP_PHONE_NUMBER_ID: optionalValidOrUndefined(z.string().trim().min(1)),
  TWILIO_ACCOUNT_SID: optionalValidOrUndefined(z.string().trim().min(1)),
  TWILIO_AUTH_TOKEN: optionalValidOrUndefined(z.string().trim().min(1)),
  TWILIO_WHATSAPP_FROM: optionalValidOrUndefined(z.string().trim().min(1)),
  SMS_PROVIDER: optionalValidOrUndefined(z.enum(['twilio', 'http'])),
  TWILIO_SMS_FROM: optionalValidOrUndefined(z.string().trim().min(1)),
  SMS_API_URL: optionalValidOrUndefined(z.string().url()),
  SMS_API_KEY: optionalValidOrUndefined(z.string().trim().min(1)),
  SMS_SENDER_ID: optionalValidOrUndefined(z.string().trim().max(32)),
  EMAIL_PROVIDER: optionalValidOrUndefined(z.enum(['resend', 'sendgrid', 'smtp_http'])),
  EMAIL_API_KEY: optionalValidOrUndefined(z.string().trim().min(1)),
  EMAIL_FROM: optionalValidOrUndefined(z.string().trim().email()),
  EMAIL_SMTP_RELAY_URL: optionalValidOrUndefined(z.string().url()),
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}

export const env: AppEnv = parseEnv(process.env);

export function getAllowedOrigins(config: AppEnv = env): string[] {
  const origins = new Set<string>();
  if (config.APP_URL) {
    origins.add(new URL(config.APP_URL).origin);
  }
  if (config.CORS_ALLOWED_ORIGINS) {
    for (const raw of config.CORS_ALLOWED_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        origins.add(new URL(trimmed).origin);
      } catch {
        // Ignore malformed entries rather than allowing wildcard fallback
      }
    }
  }
  if (config.NODE_ENV !== 'production') {
    origins.add(`http://localhost:${config.PORT}`);
    origins.add(`http://127.0.0.1:${config.PORT}`);
  }
  return Array.from(origins);
}
