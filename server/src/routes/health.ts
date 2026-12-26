import { Router } from 'express';
import { env } from '../config/env';
import { isFirebaseAdminConfigured } from '../lib/firebase';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'clinicflow-api',
    timezone: env.CLINIC_TIMEZONE,
    firebaseConfigured: isFirebaseAdminConfigured(),
    timestamp: new Date().toISOString(),
  });
});
