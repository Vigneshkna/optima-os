import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OptimaApiClient, OptimaApiError } from '../src/lib/api.ts';
import { defaultPrivacyTierForNodeType } from '../src/lib/node-meta.ts';
import {
  clearBearerToken,
  FALLBACK_API_BASE_URL,
  getDefaultApiBaseUrl,
  isPreviewModeEnabled,
  loadSettings,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  validateApiBaseUrl,
} from '../src/lib/settings.ts';

const MINIMAL_GRAPH = { nodes: [], edges: [], truncated: false };

afterEach(() => {
  vi.unstubAllEnvs();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|html)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

describe('settings & zero VITE_* secret leakage', () => {
  it('uses the production build URL and honors explicit mode preferences, not token absence', () => {
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_API_BASE_URL', 'https://optimaos.duckdns.org/');
    const settings = loadSettings(null);
    expect(settings.apiBaseUrl).toBe('https://optimaos.duckdns.org');
    expect(isPreviewModeEnabled(settings)).toBe(false);
    expect(isPreviewModeEnabled({ ...settings, previewMode: true })).toBe(true);
    vi.stubEnv('PROD', false);
    expect(isPreviewModeEnabled(settings)).toBe(true);
    expect(isPreviewModeEnabled({ ...settings, previewMode: false })).toBe(false);
    expect(isPreviewModeEnabled({ ...settings, bearerToken: 'test-token' })).toBe(false);
  });

  it('falls back to http://localhost:3000 when VITE_API_BASE_URL is empty', () => {
    expect(getDefaultApiBaseUrl('')).toBe(FALLBACK_API_BASE_URL);
    expect(getDefaultApiBaseUrl('https://api.example.com///')).toBe('https://api.example.com');
  });

  it('persists and clears bearer token in localStorage only', () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    const saved = saveSettings(
      { apiBaseUrl: 'https://api.optima.test/', bearerToken: 'tok_secret_123' },
      storage,
    );
    expect(saved).toEqual({
      apiBaseUrl: 'https://api.optima.test',
      bearerToken: 'tok_secret_123',
    });
    expect(loadSettings(storage)).toEqual(saved);
    expect(store.get(SETTINGS_STORAGE_KEY)).toContain('tok_secret_123');

    const cleared = clearBearerToken(saved, storage);
    expect(cleared.bearerToken).toBe('');
    expect(loadSettings(storage).bearerToken).toBe('');
  });

  it('accepts only https:// or loopback http:// API base URLs', () => {
    expect(validateApiBaseUrl(' https://api.optima.test/v1/ ')).toBe('https://api.optima.test/v1');
    expect(validateApiBaseUrl('http://localhost:3000')).toBe('http://localhost:3000');
    expect(validateApiBaseUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000');
    expect(validateApiBaseUrl('http://[::1]:3000')).toBe('http://[::1]:3000');

    for (const bad of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'http://api.optima.test',
      'http://localhost.evil.test',
      'https://user:pass@api.optima.test',
      'https://api.optima.test/?x=1',
      'https://api.optima.test/?',
      'https://api.optima.test/#frag',
      'not a url',
      '',
    ]) {
      expect(validateApiBaseUrl(bad), bad).toBeNull();
    }
  });

  it('falls back to the local API when a stored or env URL is unsafe', () => {
    expect(getDefaultApiBaseUrl('javascript:alert(1)')).toBe(FALLBACK_API_BASE_URL);
    const storage = {
      getItem: () =>
        JSON.stringify({ apiBaseUrl: 'http://evil.test', bearerToken: 'tok_secret_123' }),
    };
    expect(loadSettings(storage).apiBaseUrl).toBe(FALLBACK_API_BASE_URL);
  });

  it('never references any VITE_* secret/token/key env var or dangerouslySetInnerHTML in apps/web source', () => {
    const srcDir = path.resolve(import.meta.dirname, '../src');
    const files = collectSourceFiles(srcDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const matches = content.match(/VITE_[A-Z0-9_]+/g) ?? [];
      for (const envVar of matches) {
        expect(envVar).toBe('VITE_API_BASE_URL');
      }
      expect(content).not.toMatch(/OPTIMA_TOKEN|OPTIMA_MASTER_KEY|OPTIMA_API_TOKENS/);
      expect(content).not.toContain('dangerouslySetInnerHTML');
    }
  });

  it('enforces Quick Capture privacy tier defaults', () => {
    expect(defaultPrivacyTierForNodeType('financial_entry')).toBe('financial');
    expect(defaultPrivacyTierForNodeType('thought')).toBe('personal_private');
    expect(defaultPrivacyTierForNodeType('idea')).toBe('standard');
    expect(defaultPrivacyTierForNodeType('task')).toBe('standard');
    expect(defaultPrivacyTierForNodeType('project')).toBe('standard');
  });
});

describe('OptimaApiClient', () => {
  it('rejects authenticated requests locally without a token but still allows health checks', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ ok: true, pgvector: true }));
    const client = new OptimaApiClient(
      { apiBaseUrl: 'https://api.optima.test', bearerToken: ' ' },
      fetchMock,
    );
    await expect(client.getGraph()).rejects.toThrow('Enter your API token in Settings');
    await expect(client.getDashboard()).rejects.toThrow('Enter your API token in Settings');
    await expect(
      client.quickCapture({ content: 'Test', node_type: 'idea', privacy_tier: 'standard' }),
    ).rejects.toThrow('Enter your API token in Settings');
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(client.checkHealth()).resolves.toEqual({ ok: true, pgvector: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends query & type filters with Bearer auth on getGraph', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        nodes: [],
        edges: [],
        truncated: false,
      }),
    );

    const client = new OptimaApiClient(
      { apiBaseUrl: 'https://api.optima.test/', bearerToken: 'test-token' },
      fetchMock,
    );
    const result = await client.getGraph({ q: 'design', types: ['meeting', 'task'], limit: 50 });

    expect(result).toEqual({ nodes: [], edges: [], truncated: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCall = fetchMock.mock.calls[0];
    expect(firstCall).toBeDefined();
    expect(firstCall?.[0]).toBe(
      'https://api.optima.test/api/graph?q=design&type=meeting%2Ctask&limit=50',
    );
    expect(firstCall?.[1]?.headers).toMatchObject({ Authorization: 'Bearer test-token' });
  });

  it('tests both /api/health and /api/dashboard in testConnection', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ ok: true, pgvector: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          date: '2026-12-18',
          generated_at: '2026-12-18T10:00:00.000Z',
          open_task_count: 3,
          tasks: [],
          moms: [],
          ingest: { queued: 0, processing: 0, failed: 0 },
          proposed_count: 1,
        }),
      );

    const client = new OptimaApiClient(
      { apiBaseUrl: 'https://api.optima.test', bearerToken: 'scoped-tok' },
      fetchMock,
    );
    const report = await client.testConnection();
    expect(report.healthOk).toBe(true);
    expect(report.pgvector).toBe(true);
    expect(report.dashboardOk).toBe(true);
    expect(report.openTaskCount).toBe(3);
  });

  it('refuses unsafe base URLs and never follows redirects with the Bearer token', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(MINIMAL_GRAPH));
    for (const apiBaseUrl of ['javascript:alert(1)', 'http://api.optima.test']) {
      expect(() => new OptimaApiClient({ apiBaseUrl, bearerToken: 'tok' }, fetchMock)).toThrow(
        OptimaApiError,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const client = new OptimaApiClient(
      { apiBaseUrl: 'https://api.optima.test', bearerToken: 'tok' },
      fetchMock,
    );
    await client.getGraph();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.optima.test/api/graph',
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it('reports 401 cleanly during testConnection and throws OptimaApiError on failure', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ ok: true, pgvector: true }))
      .mockResolvedValueOnce(jsonResponse({ error: 'unauthorized' }, 401));

    const client = new OptimaApiClient(
      { apiBaseUrl: 'https://api.optima.test', bearerToken: 'bad-tok' },
      fetchMock,
    );
    const report = await client.testConnection();
    expect(report.healthOk).toBe(true);
    expect(report.dashboardOk).toBe(false);
    expect(report.dashboardDetail).toContain('401');

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'forbidden' }, 403));
    await expect(client.getGraph()).rejects.toBeInstanceOf(OptimaApiError);
  });

  it('reads a degraded 503 /api/health body instead of failing the request', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ ok: false, pgvector: false }, 503));
    const client = new OptimaApiClient(
      { apiBaseUrl: 'https://api.optima.test', bearerToken: '' },
      fetchMock,
    );
    const report = await client.testConnection();
    expect(report.healthOk).toBe(false);
    expect(report.healthDetail).toBe('API reachable but database check failed');

    fetchMock.mockResolvedValueOnce(new Response('<html>Bad gateway</html>', { status: 503 }));
    await expect(client.checkHealth()).rejects.toMatchObject({ code: 'invalid_health_response' });
  });
});
