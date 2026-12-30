import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { QueryResultRow } from 'pg';
import type { QueryResult } from './client.ts';

export const DEFAULT_MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../migrations');

/** Arbitrary constant so concurrent api/worker boots serialize migrations. */
export const MIGRATION_LOCK_KEY = 72_917_001;

const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;

export interface Migration {
  version: string;
  name: string;
  sql: string;
  checksum: string;
}

export interface MigrationConnection {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
  release(): void;
}

export interface MigrationPool {
  connect(): Promise<MigrationConnection>;
}

export interface MigrationLogger {
  info(message: string): void;
}

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export async function loadMigrations(dir: string = DEFAULT_MIGRATIONS_DIR): Promise<Migration[]> {
  const entries = (await readdir(dir)).filter((file) => file.endsWith('.sql')).sort();
  const seen = new Set<string>();
  const migrations: Migration[] = [];

  for (const file of entries) {
    const match = MIGRATION_FILE.exec(file);
    if (!match?.[1] || !match[2]) {
      throw new MigrationError(`Invalid migration filename "${file}" (expected NNNN_name.sql)`);
    }
    const version = match[1];
    if (seen.has(version)) {
      throw new MigrationError(`Duplicate migration version ${version}`);
    }
    seen.add(version);

    const sql = await readFile(path.join(dir, file), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    migrations.push({ version, name: match[2], sql, checksum });
  }
  return migrations;
}

/**
 * Applies pending migrations, each in its own transaction, under a session advisory lock.
 * Already-applied migrations are skipped; edited (checksum-drifted) migrations abort the run.
 */
export async function runMigrations(
  pool: MigrationPool,
  options: { migrations?: Migration[]; logger?: MigrationLogger } = {},
): Promise<MigrationResult> {
  const migrations = options.migrations ?? (await loadMigrations());
  const log = options.logger ?? { info: () => undefined };
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version     TEXT PRIMARY KEY,
          name        TEXT NOT NULL,
          checksum    TEXT NOT NULL,
          applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);

      const { rows } = await client.query<{ version: string; checksum: string }>(
        'SELECT version, checksum FROM schema_migrations',
      );
      const applied = new Map(rows.map((row) => [row.version, row.checksum]));
      const result: MigrationResult = { applied: [], skipped: [] };

      for (const migration of migrations) {
        const label = `${migration.version}_${migration.name}`;
        const existing = applied.get(migration.version);
        if (existing !== undefined) {
          if (existing !== migration.checksum) {
            throw new MigrationError(
              `Checksum mismatch for applied migration ${label}; add a new migration instead of editing it`,
            );
          }
          result.skipped.push(label);
          continue;
        }

        await client.query('BEGIN');
        try {
          await client.query(migration.sql);
          await client.query(
            'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
            [migration.version, migration.name, migration.checksum],
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw new MigrationError(`Migration ${label} failed`, { cause: error });
        }
        log.info(`applied migration ${label}`);
        result.applied.push(label);
      }
      return result;
    } finally {
      // Session-level lock is also released on disconnect; never mask the original error.
      await client
        .query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY])
        .catch(() => undefined);
    }
  } finally {
    client.release();
  }
}
