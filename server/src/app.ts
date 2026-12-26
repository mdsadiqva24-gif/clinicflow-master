import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env, getAllowedOrigins } from './config/env';
import { requestLogger } from './middleware/requestLogger';
import { apiNotFoundHandler, errorHandler } from './middleware/errorHandler';
import {
  createSecurityHeadersMiddleware,
  createSlidingWindowRateLimiter,
  type RateLimitMiddleware,
} from './middleware/securityHeaders';
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth';
import { licenceRouter } from './routes/licence';
import { publicRouter } from './routes/public';
import { patientRouter } from './routes/patient';
import {
  adminScheduleRouter,
  publicAvailabilityRouter,
} from './routes/schedule';
import { adminRouter } from './routes/admin';
import { staffRouter } from './routes/staff';
import { appointmentsRouter } from './routes/appointments';

export interface CreateApiAppOptions {
  jsonBodyLimit?: string;
  isProduction?: boolean;
  generalApiRateLimit?: { maxRequests: number; windowMs: number };
  authRegisterRateLimit?: { maxRequests: number; windowMs: number };
  bookingCreateRateLimit?: { maxRequests: number; windowMs: number };
  now?: () => number;
}

export function createApiApp(options: CreateApiAppOptions = {}): express.Express {
  const app = express();
  const allowedOrigins = new Set(getAllowedOrigins(env));
  const isProduction = options.isProduction ?? env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      // Managed explicitly by createSecurityHeadersMiddleware for precise dev/prod CSP and iframe control
      contentSecurityPolicy: false,
      frameguard: false,
      crossOriginEmbedderPolicy: false,
    })
  );

  app.use(createSecurityHeadersMiddleware({ isProduction }));

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })
  );

  app.use(express.json({ limit: options.jsonBodyLimit ?? '1mb' }));
  app.use(requestLogger);

  const generalApiLimiter: RateLimitMiddleware = createSlidingWindowRateLimiter({
    name: 'api_general',
    maxRequests: options.generalApiRateLimit?.maxRequests ?? 120,
    windowMs: options.generalApiRateLimit?.windowMs ?? 60_000,
    now: options.now,
  });

  const registerLimiter: RateLimitMiddleware = createSlidingWindowRateLimiter({
    name: 'auth_register',
    maxRequests: options.authRegisterRateLimit?.maxRequests ?? 10,
    windowMs: options.authRegisterRateLimit?.windowMs ?? 15 * 60_000,
    now: options.now,
  });

  const bookingCreateLimiter: RateLimitMiddleware = createSlidingWindowRateLimiter({
    name: 'appointments_create',
    maxRequests: options.bookingCreateRateLimit?.maxRequests ?? 20,
    windowMs: options.bookingCreateRateLimit?.windowMs ?? 10 * 60_000,
    now: options.now,
  });

  const apiV1 = express.Router();
  apiV1.use(generalApiLimiter);
  apiV1.post('/auth/register-patient', registerLimiter);
  apiV1.post('/appointments', bookingCreateLimiter);

  apiV1.use(healthRouter);
  apiV1.use('/auth', authRouter);
  apiV1.use('/licence', licenceRouter);
  apiV1.use('/public', publicRouter);
  apiV1.use('/public', publicAvailabilityRouter);
  apiV1.use('/patient', patientRouter);
  apiV1.use('/admin', adminScheduleRouter);
  apiV1.use('/admin', adminRouter);
  apiV1.use('/staff', staffRouter);
  apiV1.use('/appointments', appointmentsRouter);

  app.use('/api/v1', apiV1);
  app.use('/api', apiNotFoundHandler);
  app.use(errorHandler);

  return app;
}
