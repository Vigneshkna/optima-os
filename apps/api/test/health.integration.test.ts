import { checkDatabaseHealth, createDbClient, runMigrations } from '@optima/core-schema';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { baseDeps } from './helpers/app.ts';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('GET /api/health against real PostgreSQL + pgvector', () => {
  const db = createDbClient({ connectionString: url ?? '', applicationName: 'optima-api-test' });

  afterAll(async () => {
    await db.close();
  });

  it('returns 200 { ok: true, pgvector: true } after migrations', async () => {
    await runMigrations(db.pool);
    const app = createApp(
      baseDeps({ checkHealth: () => checkDatabaseHealth(db), healthTimeoutMs: 2_000 }),
    );

    const res = await app.request('/api/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, pgvector: true });
  });

  it('returns 503 when PostgreSQL is unreachable', async () => {
    const dead = createDbClient({
      connectionString: 'postgres://optima:x@127.0.0.1:1/optima',
      connectionTimeoutMillis: 500,
    });
    const app = createApp(
      baseDeps({
        checkHealth: () => checkDatabaseHealth(dead),
        healthTimeoutMs: 2_000,
        logger: { error: () => undefined },
      }),
    );

    const res = await app.request('/api/health');
    await dead.close();

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, pgvector: false });
  });
});
