import type { QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';
import type { Queryable } from '../src/client.ts';
import { checkDatabaseHealth } from '../src/health.ts';

function fakeDb(responses: QueryResultRow[][]): Queryable & { calls: number } {
  const db = {
    calls: 0,
    query: () => {
      const rows = responses[db.calls] ?? [];
      db.calls += 1;
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
  return db as Queryable & { calls: number };
}

describe('checkDatabaseHealth', () => {
  it('reports healthy when pgvector is installed and computes cosine distance', async () => {
    const db = fakeDb([[{ extversion: '0.8.1' }], [{ ok: true }]]);
    await expect(checkDatabaseHealth(db)).resolves.toEqual({
      postgres: true,
      pgvector: true,
      pgvectorVersion: '0.8.1',
    });
  });

  it('reports pgvector=false when the extension is missing (skips the vector probe)', async () => {
    const db = fakeDb([[{ extversion: null }]]);
    await expect(checkDatabaseHealth(db)).resolves.toEqual({
      postgres: true,
      pgvector: false,
      pgvectorVersion: null,
    });
    expect(db.calls).toBe(1);
  });

  it('reports pgvector=false when the vector probe does not evaluate correctly', async () => {
    const db = fakeDb([[{ extversion: '0.8.1' }], [{ ok: false }]]);
    const health = await checkDatabaseHealth(db);
    expect(health.pgvector).toBe(false);
  });

  it('propagates connection errors to the caller', async () => {
    const db: Queryable = { query: () => Promise.reject(new Error('ECONNREFUSED')) };
    await expect(checkDatabaseHealth(db)).rejects.toThrow('ECONNREFUSED');
  });
});
