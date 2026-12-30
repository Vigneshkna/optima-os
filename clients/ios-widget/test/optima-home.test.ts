import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Runs the unmodified Scriptable script (`optima-home.js`) against an in-memory fake of the
 * Scriptable runtime, exercising it exactly as iOS does when the Home Screen widget refreshes.
 */
const SOURCE = readFileSync(path.resolve(import.meta.dirname, '../optima-home.js'), 'utf8');

const API = 'https://api.optima.test';
const PWA = 'https://app.optima.test';
const TOKEN = 't'.repeat(64);
const CACHE_PATH = '/documents/optima-dashboard-cache.json';
const KEYS = { api: 'optima.api_url', pwa: 'optima.pwa_url', token: 'optima.bearer_token' };

const DASHBOARD = {
  date: '2026-12-18',
  generated_at: '2026-12-18T04:00:00.000Z',
  open_task_count: 2,
  tasks: [{ id: 't1', title: 'Renew passport', due: '2026-12-20', overdue: false }],
  moms: [{ id: 'm1', title: 'Q1 Roadmap Review', created_at: '2026-12-17T10:00:00.000Z' }],
  ingest: { queued: 1, processing: 0, failed: 0 },
  proposed_count: 3,
};

type FakeResponse = { status: number; body: string } | 'offline';

interface Runtime {
  keychain: Map<string, string>;
  keychainThrows: boolean;
  files: Map<string, string>;
  response: FakeResponse;
  requests: { url: string; headers: Record<string, string> }[];
  widget: FakeWidget | null;
  /** When set, the script runs inside the Scriptable app (menu sheet + setup prompt). */
  inApp?: { sheetChoice: number; fields: string[] };
}

class FakeColor {
  readonly hex: string;
  constructor(hex: string) {
    this.hex = hex;
  }
}

class FakeWidget {
  readonly texts: string[];
  readonly stacks: FakeWidget[] = [];
  url = '';
  backgroundColor: FakeColor | null = null;
  borderColor: FakeColor | null = null;
  borderWidth = 0;

  constructor(texts: string[] = []) {
    this.texts = texts;
  }

  addText(text: string) {
    this.texts.push(text);
    return { text, font: null, textColor: null, lineLimit: 0 };
  }

  addStack() {
    const stack = new FakeWidget(this.texts);
    this.stacks.push(stack);
    return stack;
  }

  addSpacer() {
    // Layout only.
  }

  setPadding() {
    // Layout only.
  }

  layoutHorizontally() {
    // Layout only.
  }

  centerAlignContent() {
    // Layout only.
  }
}

function createRuntime(overrides: Partial<Runtime> = {}): Runtime {
  return {
    keychain: new Map([
      [KEYS.api, API],
      [KEYS.pwa, PWA],
      [KEYS.token, TOKEN],
    ]),
    keychainThrows: false,
    files: new Map(),
    response: { status: 200, body: JSON.stringify(DASHBOARD) },
    requests: [],
    widget: null,
    ...overrides,
  };
}

function cacheOf(payload: unknown): string {
  return JSON.stringify({ cached_at: '2026-12-17T08:15:00.000Z', payload });
}

type AsyncScript = (...globals: unknown[]) => Promise<void>;
type AsyncScriptConstructor = new (...paramsAndBody: string[]) => AsyncScript;

async function runWidget(rt: Runtime): Promise<FakeWidget> {
  const keychainGuard = () => {
    if (rt.keychainThrows) throw new Error('Keychain item unavailable');
  };
  const Keychain = {
    contains: (key: string) => {
      keychainGuard();
      return rt.keychain.has(key);
    },
    get: (key: string) => {
      keychainGuard();
      const value = rt.keychain.get(key);
      if (value === undefined) throw new Error(`No Keychain item ${key}`);
      return value;
    },
    set: (key: string, value: string) => rt.keychain.set(key, value),
    remove: (key: string) => rt.keychain.delete(key),
  };

  class Request {
    url: string;
    method = 'GET';
    timeoutInterval = 60;
    headers: Record<string, string> = {};
    onRedirect: unknown = null;
    response: { statusCode: number } | null = null;

    constructor(url: string) {
      this.url = url;
    }

    load() {
      rt.requests.push({ url: this.url, headers: { ...this.headers } });
      const res = rt.response;
      if (res === 'offline') {
        return Promise.reject(new Error('The Internet connection appears to be offline.'));
      }
      this.response = { statusCode: res.status };
      return Promise.resolve({ toRawString: () => res.body });
    }
  }

  const fileManager = {
    documentsDirectory: () => '/documents',
    joinPath: (dir: string, name: string) => `${dir}/${name}`,
    fileExists: (p: string) => rt.files.has(p),
    readString: (p: string) => rt.files.get(p) ?? '',
    writeString: (p: string, s: string) => rt.files.set(p, s),
    remove: (p: string) => rt.files.delete(p),
  };

  const inApp = rt.inApp;
  const noop = () => undefined;
  class Alert {
    title = '';
    message = '';
    constructor() {
      if (!inApp) throw new Error('Home Screen widget runs must never prompt');
    }
    // Text fields and actions only matter through `textFieldValue` / `presentSheet` below.
    addTextField = noop;
    addSecureTextField = noop;
    addAction = noop;
    addCancelAction = noop;
    addDestructiveAction = noop;
    presentSheet() {
      return Promise.resolve(inApp?.sheetChoice ?? -1);
    }
    presentAlert() {
      return Promise.resolve(0);
    }
    textFieldValue(index: number) {
      return inApp?.fields[index] ?? '';
    }
  }
  const present = function (this: FakeWidget) {
    rt.widget = this;
    return Promise.resolve();
  };
  Object.assign(FakeWidget.prototype, { presentMedium: present, presentLarge: present });

  const globals: Record<string, unknown> = {
    Keychain,
    Request,
    FileManager: { local: () => fileManager },
    ListWidget: FakeWidget,
    Color: FakeColor,
    Font: new Proxy({}, { get: () => () => ({}) }),
    Alert,
    Script: {
      setWidget: (widget: FakeWidget) => {
        rt.widget = widget;
      },
      complete: () => undefined,
    },
    config: inApp ? { runsInWidget: false } : { runsInWidget: true, widgetFamily: 'medium' },
  };

  const AsyncScriptCtor = (async () => {
    // Only used for its constructor.
  }).constructor as unknown as AsyncScriptConstructor;
  const script = new AsyncScriptCtor(...Object.keys(globals), SOURCE);
  await script(...Object.values(globals));

  if (!rt.widget) throw new Error('Script.setWidget was never called');
  return rt.widget;
}

describe('optima-home.js Scriptable widget', () => {
  it('renders the live dashboard with an exact Bearer header and caches it for offline use', async () => {
    const rt = createRuntime();
    const widget = await runWidget(rt);

    expect(rt.requests).toEqual([
      {
        url: `${API}/api/dashboard`,
        headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json' },
      },
    ]);
    expect(widget.texts).toContain('Renew passport');
    expect(widget.texts).toContain('2 OPEN');
    expect(widget.texts.some((t) => t.startsWith('CACHED'))).toBe(false);
    expect(widget.url).toBe(PWA);
    expect(widget.backgroundColor?.hex).toBe('#FFFBEB');
    expect(widget.borderColor?.hex).toBe('#000000');
    expect(widget.borderWidth).toBe(3);
    expect(widget.stacks[0]?.backgroundColor?.hex).toBe('#FFEB3B');
    const cached = JSON.parse(rt.files.get(CACHE_PATH) ?? '{}') as { payload?: unknown };
    expect(cached.payload).toEqual(DASHBOARD);
  });

  it.each([
    ['all Keychain keys are missing', { keychain: new Map<string, string>() }],
    ['only the token is missing', { keychain: new Map([[KEYS.api, API]]) }],
    ['the Keychain read throws', { keychainThrows: true }],
    // Bearer tokens must never travel over plain HTTP to a non-loopback host.
    [
      'the stored API URL is plain http',
      {
        keychain: new Map([
          [KEYS.api, 'http://api.optima.test'],
          [KEYS.token, TOKEN],
        ]),
      },
    ],
  ] as const)('shows setup guidance without any request when %s', async (_case, overrides) => {
    const rt = createRuntime(overrides);
    const widget = await runWidget(rt);

    expect(rt.requests).toHaveLength(0);
    expect(widget.texts).toContain('Optima OS Setup Needed');
  });

  it.each([
    [401, 'Optima Token Rejected (401)'],
    [403, 'Optima Token Missing Scope (403)'],
  ])('on HTTP %i shows a token error and purges cached private data', async (status, title) => {
    const rt = createRuntime({
      response: { status, body: JSON.stringify({ error: 'unauthorized' }) },
      files: new Map([[CACHE_PATH, cacheOf(DASHBOARD)]]),
    });
    const widget = await runWidget(rt);

    expect(widget.texts).toContain(title);
    expect(widget.texts).not.toContain('Renew passport');
    expect(rt.files.has(CACHE_PATH)).toBe(false);
  });

  it.each([
    ['HTTP 500', { status: 500, body: JSON.stringify({ error: 'internal_error' }) }],
    ['an HTML 502 from the tunnel', { status: 502, body: '<html>Bad gateway</html>' }],
    ['a 200 with a non-dashboard body', { status: 200, body: '<html>Access login</html>' }],
    ['the device being offline', 'offline'],
  ] as const)('falls back to the offline cache on %s', async (_case, response) => {
    const cache = cacheOf(DASHBOARD);
    const rt = createRuntime({ response, files: new Map([[CACHE_PATH, cache]]) });
    const widget = await runWidget(rt);

    expect(widget.texts).toContain('Renew passport');
    expect(widget.texts.some((t) => t.startsWith('CACHED'))).toBe(true);
    // Error bodies are never written over the last good snapshot.
    expect(rt.files.get(CACHE_PATH)).toBe(cache);
  });

  it('purges the previous offline cache when Keychain credentials are replaced in-app', async () => {
    const rt = createRuntime({
      response: 'offline',
      files: new Map([[CACHE_PATH, cacheOf(DASHBOARD)]]),
      // Menu index 2 = "Update Keychain Settings", then a new token is entered.
      inApp: { sheetChoice: 2, fields: [API, PWA, 'n'.repeat(64)] },
    });
    const widget = await runWidget(rt);

    expect(rt.keychain.get(KEYS.token)).toBe('n'.repeat(64));
    expect(rt.files.has(CACHE_PATH)).toBe(false);
    expect(widget.texts).not.toContain('Renew passport');
    expect(widget.texts).toContain('Optima OS Offline');
  });

  it('keeps the offline cache when the same credentials are re-saved in-app', async () => {
    const cache = cacheOf(DASHBOARD);
    const rt = createRuntime({
      response: 'offline',
      files: new Map([[CACHE_PATH, cache]]),
      inApp: { sheetChoice: 2, fields: [API, PWA, TOKEN] },
    });
    const widget = await runWidget(rt);

    expect(rt.files.get(CACHE_PATH)).toBe(cache);
    expect(widget.texts).toContain('Renew passport');
  });

  it.each([
    ['HTTP 500', { status: 500, body: '{}' }, 'Optima API Error (500)'],
    ['the device being offline', 'offline', 'Optima OS Offline'],
  ] as const)('explains %s when no usable cache exists', async (_case, response, title) => {
    for (const files of [
      new Map<string, string>(),
      new Map([[CACHE_PATH, '{not json']]),
      new Map([[CACHE_PATH, cacheOf({ error: 'unauthorized' })]]),
    ]) {
      const rt = createRuntime({ response, files });
      const widget = await runWidget(rt);
      expect(widget.texts).toContain(title);
    }
  });
});
