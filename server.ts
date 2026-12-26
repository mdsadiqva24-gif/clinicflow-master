import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createApiApp } from './server/src/app';
import { env } from './server/src/config/env';
import { logger } from './server/src/lib/logger';
import { errorHandler } from './server/src/middleware/errorHandler';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const app = createApiApp();

  if (env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.use(errorHandler);

  app.listen(env.PORT, '0.0.0.0', () => {
    logger.info('server_started', {
      port: env.PORT,
      env: env.NODE_ENV,
      timezone: env.CLINIC_TIMEZONE,
    });
  });
}

startServer().catch((err) => {
  logger.error('server_boot_failed', {
    error: err instanceof Error ? err.message : 'unknown_error',
  });
  process.exit(1);
});
