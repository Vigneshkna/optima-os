import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { QueryResultRow } from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadMigrations,
  MIGRATION_LOCK_KEY,
  MigrationError,
  runMigrations,
  type Migration,
  type MigrationConnection,
  type MigrationPool,
} from '../src/migrate.ts';

/** In-memory stand-in for PostgreSQL that understands only what the runner issues. */
class FakeDatabase implements MigrationPool {
  readonly log: string[] = [];
  readonly applied = new Map<string, string>();
  released = 0;
  failOnSql: string | undefined;

  connect(): Promise<MigrationConnection> {
    let pending: [string, string] | undefined;
    const query = (text: string, values: unknown[] = []) => {
      const sql = text.trim();
      this.log.push(sql.split('\n')[0] ?? sql);
      let rows: QueryResultRow[] = [];
      if (sql === this.failOnSql) return Promise.reject(new Error('syntax error'));
      if (sql.startsWith('SELECT version, checksum')) {
        rows = [...this.applied].map(([version, checksum]) => ({ version, checksum }));
      } else if (sql.startsWith('INSERT INTO schema_migrations')) {
        pending = [String(values[0]), String(values[2])];
      } else if (sql === 'COMMIT' && pending) {
        this.applied.set(...pending);
        pending = undefined;
      } else if (sql === 'ROLLBACK') {
        pending = undefined;
      }
      return Promise.resolve({ rows, rowCount: rows.length });
    };
    return Promise.resolve({
      query: query as MigrationConnection['query'],
      release: () => {
        this.released += 1;
      },
    });
  }
}

const migration = (version: string, sql: string, checksum = `sum-${version}`): Migration => ({
  version,
  name: `m${version}`,
  sql,
  checksum,
});

describe('loadMigrations', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'optima-migrations-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('loads .sql files in version order with sha256 checksums', async () => {
    await writeFile(path.join(dir, '0002_second.sql'), 'SELECT 2;');
    await writeFile(path.join(dir, '0001_first.sql'), 'SELECT 1;');
    await writeFile(path.join(dir, 'README.txt'), 'ignored');

    const migrations = await loadMigrations(dir);

    expect(migrations.map((m) => `${m.version}_${m.name}`)).toEqual(['0001_first', '0002_second']);
    expect(migrations[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects badly named migration files', async () => {
    await writeFile(path.join(dir, '1_bad name.sql'), 'SELECT 1;');
    await expect(loadMigrations(dir)).rejects.toThrow(MigrationError);
  });

  it('rejects duplicate versions', async () => {
    await writeFile(path.join(dir, '0001_a.sql'), 'SELECT 1;');
    await writeFile(path.join(dir, '0001_b.sql'), 'SELECT 1;');
    await expect(loadMigrations(dir)).rejects.toThrow(/Duplicate migration version 0001/);
  });

  it('ships the initial schema migration', async () => {
    const [first] = await loadMigrations();
    expect(first?.version).toBe('0001');
    expect(first?.sql).toContain('USING hnsw (embedding vector_cosine_ops)');
  });
});

describe('runMigrations', () => {
  it('applies pending migrations inside transactions under an advisory lock', async () => {
    const db = new FakeDatabase();
    const result = await runMigrations(db, {
      migrations: [migration('0001', 'CREATE TABLE a ()'), migration('0002', 'CREATE TABLE b ()')],
    });

    expect(result).toEqual({ applied: ['0001_m0001', '0002_m0002'], skipped: [] });
    expect(db.log[0]).toBe('SELECT pg_advisory_lock($1)');
    expect(db.log.at(-1)).toBe('SELECT pg_advisory_unlock($1)');
    expect(db.log.filter((q) => q === 'BEGIN')).toHaveLength(2);
    expect(db.released).toBe(1);
    expect(MIGRATION_LOCK_KEY).toBeTypeOf('number');
  });

  it('is idempotent: a second run skips everything', async () => {
    const db = new FakeDatabase();
    const migrations = [migration('0001', 'CREATE TABLE a ()')];
    await runMigrations(db, { migrations });
    const second = await runMigrations(db, { migrations });

    expect(second).toEqual({ applied: [], skipped: ['0001_m0001'] });
  });

  it('aborts when an applied migration was edited (checksum drift)', async () => {
    const db = new FakeDatabase();
    await runMigrations(db, { migrations: [migration('0001', 'CREATE TABLE a ()', 'old')] });

    await expect(
      runMigrations(db, { migrations: [migration('0001', 'CREATE TABLE a (x int)', 'new')] }),
    ).rejects.toThrow(/Checksum mismatch/);
    expect(db.log.at(-1)).toBe('SELECT pg_advisory_unlock($1)');
  });

  it('rolls back a failing migration, records nothing, and still releases the lock', async () => {
    const db = new FakeDatabase();
    db.failOnSql = 'BROKEN SQL';

    await expect(
      runMigrations(db, {
        migrations: [migration('0001', 'CREATE TABLE a ()'), migration('0002', 'BROKEN SQL')],
      }),
    ).rejects.toThrow(/Migration 0002_m0002 failed/);

    expect([...db.applied.keys()]).toEqual(['0001']);
    expect(db.log).toContain('ROLLBACK');
    expect(db.log.at(-1)).toBe('SELECT pg_advisory_unlock($1)');
    expect(db.released).toBe(1);
  });
});
