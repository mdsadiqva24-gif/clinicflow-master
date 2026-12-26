export type LogLevel = 'info' | 'warn' | 'error';

const REDACTED_KEYS = new Set([
  'authorization',
  'password',
  'token',
  'idtoken',
  'email',
  'phone',
  'patientphone',
  'patientname',
  'secret',
  'signature',
  'vendorkey',
]);

function sanitizeMeta(
  input: Record<string, unknown>
): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      safe[key] = '[REDACTED]';
    } else if (value instanceof Error) {
      safe[key] = { name: value.name, message: value.message };
    } else {
      safe[key] = value;
    }
  }
  return safe;
}

export function log(
  level: LogLevel,
  message: string,
  meta: Record<string, unknown> = {}
): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...sanitizeMeta(meta),
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) =>
    log('info', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) =>
    log('warn', message, meta),
  error: (message: string, meta?: Record<string, unknown>) =>
    log('error', message, meta),
};
