import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { baseDeps, bearer, TOKENS } from './helpers/app.ts';

const PWA = 'https://app.example.com';

function preflight(origin: string, method = 'GET'): RequestInit {
  return {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': method,
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  };
}

describe('CORS for the apps/web PWA', () => {
  const app = createApp(
    baseDeps({
      cors: { allowedOrigins: [PWA, 'http://localhost:5173'], allowPagesPreviews: true },
    }),
  );

  it('answers unauthenticated preflights for allowlisted origins with 204 before auth', async () => {
    for (const [path, method] of [
      ['/api/graph', 'GET'],
      ['/api/nodes/00000000-0000-4000-8000-000000000000/speaker', 'PATCH'],
      ['/api/dashboard', 'GET'],
      ['/api/ingest', 'POST'],
    ] as const) {
      const res = await app.request(path, preflight(PWA, method));
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe(PWA);
      expect(res.headers.get('access-control-allow-methods')).toContain(method);
      expect(res.headers.get('access-control-allow-headers')).toBe(
        'Authorization,Content-Type,X-File-SHA256',
      );
      expect(res.headers.get('access-control-allow-credentials')).toBeNull();
    }
  });

  it('allows Cloudflare Pages previews only when enabled', async () => {
    const preview = 'https://feat-x.optima-os.pages.dev';
    const on = await app.request('/api/graph', preflight(preview));
    expect(on.headers.get('access-control-allow-origin')).toBe(preview);

    const off = createApp(baseDeps({ cors: { allowedOrigins: [PWA], allowPagesPreviews: false } }));
    const res = await off.request('/api/graph', preflight(preview));
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('omits Access-Control-Allow-Origin for unlisted or look-alike origins', async () => {
    for (const origin of [
      'https://evil.example.com',
      `${PWA}.evil.com`,
      'http://app.example.com',
      'https://x.optima-os.pages.dev.evil.com',
    ]) {
      const res = await app.request('/api/graph', preflight(origin));
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('still requires Bearer auth on the actual cross-origin request', async () => {
    const anon = await app.request('/api/dashboard', { headers: { Origin: PWA } });
    expect(anon.status).toBe(401);
    expect(anon.headers.get('access-control-allow-origin')).toBe(PWA);

    const authed = await app.request('/api/dashboard', {
      headers: { Origin: PWA, ...bearer(TOKENS.owner) },
    });
    expect(authed.status).toBe(200);
    expect(authed.headers.get('access-control-allow-origin')).toBe(PWA);
    expect(authed.headers.get('vary')).toContain('Origin');
  });

  it('exposes the public /api/health response to allowlisted origins only', async () => {
    const res = await app.request('/api/health', { headers: { Origin: PWA } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(PWA);

    const evil = await app.request('/api/health', {
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('grants no cross-origin access when CORS is not configured', async () => {
    const plain = createApp(baseDeps());
    const res = await plain.request('/api/graph', preflight(PWA));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});
