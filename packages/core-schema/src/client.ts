import pg from 'pg';
import type { QueryResultRow } from 'pg';

const DATE_OID = 1082;

export interface QueryResult<R> {
  rows: R[];
  rowCount: number | null;
}

/** Minimal query surface shared by the pool, transactions, and test doubles. */
export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface DbClient extends Queryable {
  readonly pool: pg.Pool;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface DbClientOptions {
  connectionString: string;
  maxConnections?: number;
  connectionTimeoutMillis?: number;
  statementTimeoutMillis?: number;
  applicationName?: string;
  onIdleError?: (error: Error) => void;
}

function createTypeOverrides(): pg.TypeOverrides {
  const types = new pg.TypeOverrides();
  // Keep DATE columns as `YYYY-MM-DD` strings so calendar days never shift with the host timezone.
  types.setTypeParser(DATE_OID, 'text', (value: string) => value);
  return types;
}

export function createDbClient(options: DbClientOptions): DbClient {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.maxConnections ?? 10,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 5_000,
    statement_timeout: options.statementTimeoutMillis ?? 30_000,
    application_name: options.applicationName ?? 'optima',
    types: createTypeOverrides(),
  });

  // An idle client error must never crash the process; the pool discards the broken client.
  const onIdleError =
    options.onIdleError ??
    ((error: Error) => {
      console.error('[db] idle client error', error.message);
    });
  pool.on('error', onIdleError);

  const poolQueryable: Queryable = pool;

  return {
    pool,
    query: poolQueryable.query.bind(pool),
    async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}
