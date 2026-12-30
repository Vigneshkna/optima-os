import { checkDatabaseHealth, createDbClient, databaseUrlSchema } from '@optima/core-schema';
import { createFieldCipher, parseMasterKey } from '@optima/privacy-router';
import { createProvidersFromEnv, ProviderConfigError } from '@optima/providers';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { cleanExpired } from './audio.ts';
import { createWorker } from './worker.ts';

const env = z
  .object({
    DATABASE_URL: databaseUrlSchema,
    AUDIO_STORAGE_DIR: z.string().min(1).default('./data/audio'),
    OPTIMA_TIMEZONE: z.string().default('UTC'),
    ENCRYPT_WORK_CONFIDENTIAL: z.stringbool().default(false),
    WORKER_HEARTBEAT_MS: z.coerce.number().int().min(1_000).default(60_000),
  })
  .parse(process.env);

const root = resolve(import.meta.dirname, '../../api', env.AUDIO_STORAGE_DIR);
const timeZone = new Intl.DateTimeFormat('en', { timeZone: env.OPTIMA_TIMEZONE }).resolvedOptions()
  .timeZone;
const cipher = createFieldCipher(parseMasterKey(process.env.OPTIMA_MASTER_KEY));
const db = createDbClient({
  connectionString: env.DATABASE_URL,
  maxConnections: 2,
  applicationName: 'optima-worker',
});

async function heartbeat(): Promise<void> {
  try {
    const health = await checkDatabaseHealth(db);
    console.log(`[worker] heartbeat postgres=${health.postgres} pgvector=${health.pgvector}`);
  } catch {
    console.error('[worker] database unreachable');
  }
}

let poll: ReturnType<typeof createWorker> | undefined;
try {
  poll = createWorker(db, createProvidersFromEnv(), {
    root,
    timeZone,
    cipher,
    encryptWorkConfidential: env.ENCRYPT_WORK_CONFIDENTIAL,
  });
} catch (error) {
  if (!(error instanceof ProviderConfigError)) throw error;
  console.error('[worker] invalid provider configuration; only retention and heartbeat enabled');
}

const shutdown = new AbortController();
process.once('SIGTERM', () => {
  shutdown.abort();
});
process.once('SIGINT', () => {
  shutdown.abort();
});

let sweep: Promise<void> | undefined;
function retention() {
  sweep ??= cleanExpired(db, root)
    .catch(() => {
      console.error('[worker] retention sweep failed');
    })
    .finally(() => {
      sweep = undefined;
    });
}
await heartbeat();
retention();
const daily = setInterval(retention, 86400000);
const timer = setInterval(() => void heartbeat(), env.WORKER_HEARTBEAT_MS);
try {
  while (!shutdown.signal.aborted) {
    try {
      if (poll && (await poll())) continue;
    } catch {
      console.error('[worker] queue database operation failed');
    }
    await sleep(2000);
  }
} finally {
  clearInterval(timer);
  clearInterval(daily);
  await sweep;
  await db.close();
}
