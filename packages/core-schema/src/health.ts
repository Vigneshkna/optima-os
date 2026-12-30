import type { Queryable } from './client.ts';

export interface DatabaseHealth {
  postgres: boolean;
  pgvector: boolean;
  pgvectorVersion: string | null;
}

/**
 * Verifies PostgreSQL is reachable and that pgvector is installed *and* operational
 * (a real cosine-distance evaluation, not just a catalog lookup).
 * Connection failures propagate so callers can decide how to report them.
 */
export async function checkDatabaseHealth(db: Queryable): Promise<DatabaseHealth> {
  const { rows } = await db.query<{ extversion: string | null }>(
    `SELECT (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS extversion`,
  );
  const version = rows[0]?.extversion ?? null;
  if (version === null) {
    return { postgres: true, pgvector: false, pgvectorVersion: null };
  }

  const probe = await db.query<{ ok: boolean }>(
    `SELECT ('[1,0,0]'::vector <=> '[1,0,0]'::vector) = 0 AS ok`,
  );
  return { postgres: true, pgvector: probe.rows[0]?.ok === true, pgvectorVersion: version };
}
