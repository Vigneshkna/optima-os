import path from 'node:path';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { requireAuth } from './auth/middleware.ts';
import { optimaCors } from './middleware/cors.ts';
import { registerBriefingRoutes } from './routes/briefing.ts';
import { registerDashboardRoutes } from './routes/dashboard.ts';
import { registerExportRoutes } from './routes/export.ts';
import { registerGraphRoutes } from './routes/graph.ts';
import { registerIngestRoutes } from './routes/ingest.ts';
import { registerReminderRoutes } from './routes/reminders.ts';
import type { AppDeps, AppEnv, AppLogger, ServiceDeps } from './types.ts';

export type { AppDeps, AppLogger } from './types.ts';

export interface HealthResponse {
  ok: boolean;
  pgvector: boolean;
}

class TimeoutError extends Error {
  override name = 'TimeoutError';
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TimeoutError(`timed out after ${ms}ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const consoleLogger: AppLogger = {
  error: (message, error) => {
    console.error(message, error instanceof Error ? error.message : error);
  },
};

export function createApp(deps: AppDeps): Hono<AppEnv> {
  const logger = deps.logger ?? consoleLogger;
  const services: ServiceDeps = {
    ...deps,
    logger,
    now: deps.now ?? (() => new Date()),
    audio: { ...deps.audio, storageDir: path.resolve(deps.audio.storageDir) },
  };
  const app = new Hono<AppEnv>();

  app.use('*', secureHeaders());

  // CORS must precede auth so browser `OPTIONS` preflights (which never carry Authorization)
  // get a 204 instead of a 401. It also precedes `/api/health` so the PWA's connection test can
  // read the health response cross-origin.
  app.use('/api/*', optimaCors(deps.cors ?? { allowedOrigins: [], allowPagesPreviews: false }));

  // Public (unauthenticated) by design per AGENTS.md; exposes readiness booleans only.
  app.get('/api/health', async (c) => {
    c.header('Cache-Control', 'no-store');
    try {
      const health = await withTimeout(deps.checkHealth(), deps.healthTimeoutMs);
      const ok = health.postgres && health.pgvector;
      const body: HealthResponse = { ok, pgvector: ok };
      return c.json(body, ok ? 200 : 503);
    } catch (error) {
      logger.error(
        error instanceof TimeoutError
          ? '[health] database check timed out'
          : '[health] database check failed',
      );
      const body: HealthResponse = { ok: false, pgvector: false };
      return c.json(body, 503);
    }
  });

  // Everything below requires `Authorization: Bearer <token>` (AGENTS.md rule 5), including
  // unknown /api paths, so endpoints cannot be enumerated anonymously.
  const auth = requireAuth(deps.tokens);
  app.use('/api/*', auth);
  app.use('/mcp', auth);
  app.use('/mcp/*', auth);

  registerIngestRoutes(app, services);
  registerReminderRoutes(app, services);
  registerBriefingRoutes(app, services);
  registerGraphRoutes(app, services);
  registerDashboardRoutes(app, services);
  registerExportRoutes(app, services);

  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.onError((error, c) => {
    logger.error('[api] unhandled error', error);
    c.header('Cache-Control', 'no-store');
    return c.json({ error: 'internal_error' }, 500);
  });

  return app;
}
