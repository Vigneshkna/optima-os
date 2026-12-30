import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TokenRegistry } from '../src/auth/registry.ts';
import {
  bearer,
  buildTestApp,
  fakeAudio,
  listStorage,
  sha256Hex,
  TOKENS,
  type TestApp,
} from './helpers/app.ts';

describe('TokenRegistry', () => {
  const registry = new TokenRegistry(Object.values(TOKENS));

  it('resolves the matching token with its scopes and tiers', () => {
    const auth = registry.authenticate(TOKENS.standard.token);
    expect(auth?.tokenName).toBe('standard');
    expect(auth?.tiers).toEqual(['standard']);
    expect(auth?.scopes.has('ingest')).toBe(true);
  });

  it('rejects unknown tokens, including near-misses and any length, without throwing', () => {
    const near = `${TOKENS.owner.token.slice(0, -1)}x`;
    for (const candidate of [near, '', 'x', 'y'.repeat(4096), TOKENS.owner.token.toUpperCase()]) {
      expect(registry.authenticate(candidate)).toBeNull();
    }
  });
});

describe('scoped bearer auth middleware', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await buildTestApp();
  });
  afterEach(async () => {
    await t.cleanup();
  });

  it('keeps GET /api/health public', async () => {
    const res = await t.app.request('/api/health');
    expect(res.status).toBe(200);
  });

  it.each([
    ['POST', '/api/ingest'],
    ['POST', '/api/sync/reminders'],
    ['GET', '/api/briefing'],
    ['GET', '/api/does-not-exist'],
    ['POST', '/mcp'],
    ['GET', '/mcp/anything'],
  ])('returns 401 for %s %s without a token', async (method, url) => {
    const res = await t.app.request(url, { method });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer realm="optima"');
    expect(await res.json()).toEqual({ error: 'unauthorized' });
  });

  it.each([
    ['wrong token', `Bearer ${'a'.repeat(64)}`],
    ['basic scheme', `Basic ${TOKENS.owner.token}`],
    ['missing value', 'Bearer '],
    ['token with spaces', `Bearer ${TOKENS.owner.token} extra`],
  ])('returns 401 for a %s', async (_label, header) => {
    const res = await t.app.request('/api/briefing', { headers: { Authorization: header } });
    expect(res.status).toBe(401);
  });

  it('accepts a case-insensitive Bearer scheme and marks responses no-store', async () => {
    const res = await t.app.request('/api/briefing', {
      headers: { Authorization: `bearer ${TOKENS.owner.token}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('returns 403 when the token lacks the route capability scope', async () => {
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.briefingOnly), 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'hello', source_device: 'iphone' }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', required_scope: 'ingest' });
    expect(t.memory.nodes).toHaveLength(0);
  });

  it('returns 403 for JSON capture outside the token privacy-tier scope', async () => {
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.standard), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'HRV 38ms',
        privacy_tier: 'private_health',
        source_device: 'w',
      }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', required_scope: 'tier:private_health' });
    expect(t.memory.nodes).toHaveLength(0);
  });

  it('returns 403 for audio outside the tier scope before writing any bytes', async () => {
    const audio = fakeAudio();
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: {
        ...bearer(TOKENS.standard),
        'Content-Type': 'audio/x-m4a',
        'X-File-SHA256': sha256Hex(audio),
        'X-Privacy-Tier': 'financial',
      },
      body: audio,
    });
    expect(res.status).toBe(403);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
    expect(t.memory.events).toHaveLength(0);
  });

  it('returns 403 for multipart audio whose form field declares an out-of-scope tier', async () => {
    const audio = fakeAudio();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/x-m4a' }), 'memo.m4a');
    form.append('privacy_tier', 'personal_private');
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.standard), 'X-File-SHA256': sha256Hex(audio) },
      body: form,
    });
    expect(res.status).toBe(403);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });
});
