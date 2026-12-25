import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { verifyLedgerIntegrity } from './ledger.js';
import adminRoutes from './routes/admin.js';
import publicRoutes from './routes/public.js';
import walletRoutes from './routes/wallet.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        if (config.corsOrigins.includes(origin) || !config.isProd) return cb(null, true);
        return cb(new Error('CORS origin blocked'));
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (req, res) => {
    const integrity = verifyLedgerIntegrity();
    res.json({
      status: integrity.balanced ? 'ok' : 'degraded',
      service: 'luxora-pay-backend',
      sandboxMode: config.sandboxMode,
      otpPolicy: 'DISABLED',
      ledgerBalanced: integrity.balanced,
      timestamp: new Date().toISOString(),
    });
  });

  // Strict route separation per Android application
  app.use('/api/v1/public', publicRoutes);
  app.use('/api/v1/wallet', walletRoutes);
  app.use('/api/v1/admin', adminRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.statusCode || 500;
    if (status >= 500) console.error('[LUXORA-ERROR]', err.message);
    res.status(status).json({
      error: err.code || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
      message: status >= 500 && config.isProd ? 'An unexpected server error occurred.' : err.message,
    });
  });

  return app;
}
