import './server/loadEnv.js';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { apiRouter } from './server/api/routes.js';
import { ensureEnvAdmin } from './server/auth.js';
import { startBackgroundWorker } from './server/jobs/queue.js';
import { seedFromRealDataset } from './server/seed.js';
import { store } from './server/store.js';

const PORT = Number(process.env.PORT || (process.env.NODE_ENV === 'production' ? '3000' : '3001'));

async function bootstrap(): Promise<void> {
  store.ensureDirs();
  store.get();
  ensureEnvAdmin();
  seedFromRealDataset();
  startBackgroundWorker(2000);

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  const allowedOrigins = new Set<string>(
    [
      process.env.APP_URL || '',
      process.env.RENDER_EXTERNAL_URL || '',
      process.env.RENDER_EXTERNAL_HOSTNAME ? `https://${process.env.RENDER_EXTERNAL_HOSTNAME}` : '',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      `http://localhost:${PORT}`,
      `http://127.0.0.1:${PORT}`,
    ]
      .map((u) => u.replace(/\/+$/, ''))
      .filter(Boolean)
  );
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || allowedOrigins.has(origin.replace(/\/+$/, ''))) {
          cb(null, true);
          return;
        }
        cb(new Error('Origin not allowed by CORS policy'));
      },
      credentials: true,
    })
  );

  // Never serve workspace-attached private dataset metadata or sandbox readme publicly
  app.use('/assets/aistudio', (_req, res) => {
    res.status(403).json({ error: 'Access to private workspace attachments is blocked.' });
  });

  app.use('/api', apiRouter);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[server error]', err?.message || err);
    const status = err?.status || (err?.message?.includes('Only PDF') ? 400 : 500);
    res.status(status).json({ error: err?.message || 'Internal server error' });
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[starr-copilot] Server listening on http://localhost:${PORT}`);
  });
}

void bootstrap();
