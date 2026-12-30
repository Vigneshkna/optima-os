import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDbClient, type DbClient } from '../src/client.ts';
import { CREATED_BY_SOURCES, NODE_TYPES, PRIVACY_TIERS, RECORD_STATUSES } from '../src/enums.ts';
import { checkDatabaseHealth } from '../src/health.ts';
import { loadMigrations, runMigrations } from '../src/migrate.ts';
import { TABLE_NAMES } from '../src/types.ts';

// Runs only against a disposable database, e.g.
// TEST_DATABASE_URL=postgres://optima:optima@localhost:5432/optima_test pnpm test
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('schema against real PostgreSQL + pgvector', () => {
  let db: DbClient;

  beforeAll(async () => {
    db = createDbClient({ connectionString: url ?? '', applicationName: 'optima-test' });
    await db.query(`
      DROP TABLE IF EXISTS edges, ingest_events, telemetry_series, sync_cursors, nodes,
        schema_migrations CASCADE;
      DROP TYPE IF EXISTS privacy_tier, node_type, record_status, created_by_source CASCADE;
    `);
  });

  afterAll(async () => {
    await db.close();
  });

  it('applies migrations once and is idempotent on re-run', async () => {
    const first = await runMigrations(db.pool);
    await db.query(`INSERT INTO nodes (type, title, privacy_tier)
      VALUES ('idea', 'preserved', 'personal_private')`);
    const second = await runMigrations(db.pool);
    expect(first.applied).toContain('0001_init');
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(first.applied);
    const { rows } = await db.query<{ privacy_tier: string }>(
      `SELECT privacy_tier FROM nodes WHERE title = 'preserved'`,
    );
    expect(rows).toEqual([{ privacy_tier: 'personal_private' }]);
  });

  it('migration SQL itself is re-runnable without the tracking table', async () => {
    for (const migration of await loadMigrations()) {
      await expect(db.query(migration.sql)).resolves.toBeDefined();
    }
  });

  it('creates all 5 tables', async () => {
    const { rows } = await db.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [[...TABLE_NAMES]],
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual([...TABLE_NAMES].sort());
  });

  it.each([
    ['privacy_tier', PRIVACY_TIERS],
    ['node_type', NODE_TYPES],
    ['record_status', RECORD_STATUSES],
    ['created_by_source', CREATED_BY_SOURCES],
  ] as const)('enum %s matches the TypeScript constants', async (name, expected) => {
    const { rows } = await db.query<{ label: string }>(
      `SELECT enumlabel AS label FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = $1 ORDER BY e.enumsortorder`,
      [name],
    );
    expect(rows.map((r) => r.label)).toEqual([...expected]);
  });

  it('creates the HNSW cosine index on nodes.embedding', async () => {
    const { rows } = await db.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'nodes'
        AND indexname = 'nodes_embedding_hnsw_idx'`,
    );
    expect(rows[0]?.indexdef).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/);
    const column = await db.query<{ type: string }>(
      `SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute
        WHERE attrelid = 'public.nodes'::regclass AND attname = 'embedding'`,
    );
    expect(column.rows).toEqual([{ type: 'vector(1024)' }]);
  });

  it('enforces defaults, confidence bounds, and the sha256 format', async () => {
    const { rows } = await db.query<{
      privacy_tier: string;
      status: string;
      created_by: string;
      confidence: number;
    }>(
      `INSERT INTO nodes (type, title) VALUES ('idea', 'test')
        RETURNING privacy_tier, status, created_by, confidence`,
    );
    expect(rows[0]).toEqual({
      privacy_tier: 'standard',
      status: 'active',
      created_by: 'user',
      confidence: 1,
    });

    await expect(
      db.query(`INSERT INTO nodes (type, title, confidence) VALUES ('idea', 'x', 1.5)`),
    ).rejects.toThrow(/nodes_confidence_range/);
    await expect(
      db.query(
        `INSERT INTO ingest_events (sha256, source_device, event_type, processing_state)
          VALUES ('not-a-hash', 'iphone', 'quick_text', 'queued')`,
      ),
    ).rejects.toThrow(/ingest_events_sha256_format/);
  });

  it('keeps telemetry DATE values as calendar strings', async () => {
    const { rows } = await db.query<{ recorded_date: string }>(
      `INSERT INTO telemetry_series (recorded_date, domain, metric, value, unit, privacy_tier, source)
        VALUES ('2026-12-18', 'health', 'sleep_hours', 7.5, 'h', 'private_health', 'test')
        RETURNING recorded_date`,
    );
    expect(rows[0]?.recorded_date).toBe('2026-12-18');
  });

  it('reports pgvector as healthy', async () => {
    const health = await checkDatabaseHealth(db);
    expect(health).toMatchObject({ postgres: true, pgvector: true });
  });
});
