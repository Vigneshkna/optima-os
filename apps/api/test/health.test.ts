import type { DatabaseHealth } from '@optima/core-schema';
import { describe, expect, it, vi } from 'vitest';
import { createApp, type AppLogger } from '../src/app.ts';
import { baseDeps, bearer, TOKENS } from './helpers/app.ts';

const healthy: DatabaseHealth = { postgres: true, pgvector: true, pgvectorVersion: '0.8.1' };

function setup(checkHealth: () => Promise<DatabaseHealth>, healthTimeoutMs = 1_000) {
  const logError = vi.fn<AppLogger['error']>();
  const app = createApp(baseDeps({ checkHealth, healthTimeoutMs, logger: { error: logError } }));
  return { app, logError };
}

describe('GET /api/health', () => {
  it('returns 200 { ok: true, pgvector: true } when PostgreSQL + pgvector are ready', async () => {
    const { app } = setup(() => Promise.resolve(healthy));
    const res = await app.request('/api/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, pgvector: true });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('does not run the public probe for POST requests', async () => {
    const checkHealth = vi.fn(() => Promise.resolve(healthy));
    const { app } = setup(checkHealth);
    // Only GET /api/health is public; any other /api request needs a bearer token first.
    const anonymous = await app.request('/api/health', { method: 'POST' });
    expect(anonymous.status).toBe(401);
    const authed = await app.request('/api/health', {
      method: 'POST',
      headers: bearer(TOKENS.owner),
    });
    expect(authed.status).toBe(404);
    expect(checkHealth).not.toHaveBeenCalled();
  });

  it('requires PostgreSQL readiness even if the vector probe reports success', async () => {
    const { app } = setup(() => Promise.resolve({ ...healthy, postgres: false }));
    const res = await app.request('/api/health');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, pgvector: false });
  });

  it('returns 503 when pgvector is unavailable', async () => {
    const { app } = setup(() =>
      Promise.resolve({ postgres: true, pgvector: false, pgvectorVersion: null }),
    );
    const res = await app.request('/api/health');

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, pgvector: false });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 503 without leaking error details when the database is unreachable', async () => {
    const secret = 'connect ECONNREFUSED postgres://optima:s3cret@db:5432/optima';
    const { app, logError } = setup(() => Promise.reject(new Error(secret)));
    const res = await app.request('/api/health');
    const text = await res.text();

    expect(res.status).toBe(503);
    expect(JSON.parse(text)).toEqual({ ok: false, pgvector: false });
    expect(text).not.toContain('s3cret');
    expect(logError).toHaveBeenCalledWith('[health] database check failed');
  });

  it('returns 503 when the database check exceeds the timeout', async () => {
    const { app, logError } = setup(() => new Promise<DatabaseHealth>(() => undefined), 50);
    const res = await app.request('/api/health');

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, pgvector: false });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(logError).toHaveBeenCalledWith('[health] database check timed out');
  });

  it('sets secure headers', async () => {
    const { app } = setup(() => Promise.resolve(healthy));
    const res = await app.request('/api/health');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('fallback handlers', () => {
  it('returns JSON 404 for unknown routes', async () => {
    const { app } = setup(() => Promise.resolve(healthy));
    const res = await app.request('/api/nope', { headers: bearer(TOKENS.owner) });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});
