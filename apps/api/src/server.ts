import { serve } from '@hono/node-server';
import { checkDatabaseHealth, createDbClient, runMigrations } from '@optima/core-schema';
import { createFieldCipher, PolicyGuard } from '@optima/privacy-router';
import { createApp } from './app.ts';
import { TokenRegistry } from './auth/registry.ts';
import { parseApiEnv } from './env.ts';
import { ensureStorageDirs } from './ingest/upload.ts';
import { createPgStore } from './store/pg-store.ts';

const env = parseApiEnv(process.env);

const db = createDbClient({
  connectionString: env.DATABASE_URL,
  applicationName: 'optima-api',
});

if (env.MIGRATE_ON_BOOT) {
  const result = await runMigrations(db.pool, {
    logger: {
      info: (m) => {
        console.log(`[migrate] ${m}`);
      },
    },
  });
  console.log(`[migrate] ${result.applied.length} applied, ${result.skipped.length} up to date`);
}

await ensureStorageDirs(env.AUDIO_STORAGE_DIR);

const app = createApp({
  checkHealth: () => checkDatabaseHealth(db),
  healthTimeoutMs: env.HEALTH_TIMEOUT_MS,
  tokens: new TokenRegistry(env.OPTIMA_API_TOKENS),
  store: createPgStore(db),
  cipher: createFieldCipher(env.OPTIMA_MASTER_KEY),
  policyGuard: new PolicyGuard(),
  audio: { storageDir: env.AUDIO_STORAGE_DIR, maxUploadBytes: env.MAX_UPLOAD_BYTES },
  timeZone: env.OPTIMA_TIMEZONE,
  encryptWorkConfidential: env.ENCRYPT_WORK_CONFIDENTIAL,
  cors: {
    allowedOrigins: env.CORS_ALLOWED_ORIGINS,
    allowPagesPreviews: env.CORS_ALLOW_PAGES_PREVIEWS,
  },
});

const server = serve({ fetch: app.fetch, hostname: env.HOST, port: env.PORT }, (info) => {
  console.log(`[api] listening on http://${info.address}:${info.port}`);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[api] ${signal} received, shutting down`);
  server.close(() => {
    void db.close().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
