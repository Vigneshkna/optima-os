import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSyncEnv } from '../src/config.ts';
import { runSync, type SyncOptions } from '../src/sync.ts';

const TOKEN = 'a'.repeat(64);
const NODE = '11111111-1111-4111-8111-111111111111';
let root: string;
let vault: string;
let stateFile: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'optima-vault-sync-'));
  vault = path.join(root, 'Vault');
  stateFile = path.join(root, 'state', 'vault-sync-state.json');
  await writeFile(path.join(root, 'placeholder'), '');
  await mkdir(vault);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

interface FakeFile {
  path: string;
  content?: string;
  node_id?: string | null;
}

function respond(cursor: string, files: FakeFile[], status = 200) {
  const body = {
    cursor,
    since: null,
    full: false,
    files: files.map((f) => ({
      path: f.path,
      content: f.content ?? `# ${f.path}\n`,
      node_id: f.node_id ?? null,
      modified_at: cursor,
    })),
  };
  return vi.fn<typeof fetch>(() => Promise.resolve(Response.json(body, { status })));
}

function href(input: unknown): string {
  return input instanceof URL ? input.href : '';
}

function options(fetchImpl: typeof fetch): SyncOptions {
  return {
    apiUrl: new URL('https://optima.example.com'),
    token: TOKEN,
    vaultDir: vault,
    stateFile,
    timeoutMs: 5_000,
    fetch: fetchImpl,
  };
}

async function listVault(): Promise<string[]> {
  const entries = await readdir(vault, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => path.relative(vault, path.join(e.parentPath, e.name)))
    .sort();
}

describe('runSync', () => {
  it('does not rewind the cursor or overwrite newer notes with a stale response', async () => {
    const note = { path: 'People/Sam.md', node_id: NODE };
    await runSync(options(respond('2026-12-18T04:00:00Z', [{ ...note, content: 'new' }])));
    const before = await readFile(stateFile, 'utf8');
    const stale = respond('2026-12-18T03:00:00Z', [{ ...note, content: 'old' }]);
    await expect(runSync(options(stale))).rejects.toThrow(/cursor/);
    expect(await readFile(path.join(vault, note.path), 'utf8')).toBe('new');
    expect(await readFile(stateFile, 'utf8')).toBe(before);
  });

  it('does not remove a path reassigned to another node in a prior delta', async () => {
    const cursor = '2026-12-18T04:00:00Z';
    const original = { path: 'People/Sam.md', node_id: NODE };
    await runSync(options(respond(cursor, [original])));
    await runSync(options(respond(cursor, [{ ...original, node_id: crypto.randomUUID() }])));
    await runSync(options(respond(cursor, [{ ...original, path: 'People/Sam Lee.md' }])));
    expect(await listVault()).toEqual(['People/Sam Lee.md', 'People/Sam.md']);
  });

  it('preflights every folder before replacing notes or advancing state', async () => {
    const note = { path: 'Daily/Today.md', content: 'original', node_id: NODE };
    await runSync(options(respond('2026-12-18T03:00:00Z', [note])));
    const before = await readFile(stateFile, 'utf8');
    await symlink(root, path.join(vault, 'People'));
    const next = respond('2026-12-18T04:00:00Z', [
      { ...note, content: 'changed' },
      { path: 'People/Sam.md' },
    ]);
    await expect(runSync(options(next))).rejects.toThrow(/real directory/);
    expect(await readFile(path.join(vault, note.path), 'utf8')).toBe('original');
    expect(await readFile(stateFile, 'utf8')).toBe(before);
    expect(await readdir(root)).not.toContain('Sam.md');
  });

  it('rejects paths that collide on a case-insensitive, Unicode-normalizing vault', async () => {
    const next = respond('2026-12-18T04:00:00Z', [
      { path: 'People/Ren\u00e9.md' },
      { path: 'People/RENE\u0301.md' },
    ]);
    await expect(runSync(options(next))).rejects.toThrow(/unsafe vault path/);
    expect(await listVault()).toEqual([]);
  });

  it('retains the replacement on a case-only rename', async () => {
    for (const name of ['sam', 'Sam']) {
      await runSync(
        options(
          respond('2026-12-18T04:00:00Z', [
            { path: `People/${name}.md`, node_id: NODE, content: name },
          ]),
        ),
      );
    }
    expect(await readFile(path.join(vault, 'People/Sam.md'), 'utf8')).toBe('Sam');
    expect(await listVault()).toHaveLength(1);
  });

  it('writes delta files atomically, persists the cursor, and sends it on the next run', async () => {
    const first = respond('2026-12-18T03:00:00.000Z', [
      { path: 'Daily/2026-12-18.md', content: '# Day\n' },
      { path: 'People/Priya.md', node_id: NODE },
      { path: '_backups/optima-graph.json', content: '{}\n' },
    ]);
    expect(await runSync(options(first))).toEqual({
      written: 3,
      removed: 0,
      cursor: '2026-12-18T03:00:00.000Z',
      full: true,
    });
    const [url, init] = first.mock.calls[0] ?? [];
    expect(href(url)).toBe('https://optima.example.com/api/export/delta');
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
    expect(init?.redirect).toBe('error');
    expect(await listVault()).toEqual([
      'Daily/2026-12-18.md',
      'People/Priya.md',
      '_backups/optima-graph.json',
    ]);
    expect(await readFile(path.join(vault, 'Daily/2026-12-18.md'), 'utf8')).toBe('# Day\n');
    expect(JSON.parse(await readFile(stateFile, 'utf8'))).toEqual({
      cursor: '2026-12-18T03:00:00.000Z',
      files: { [NODE]: 'People/Priya.md' },
    });

    // Renamed note: the old file is replaced, and the stored cursor is sent as `since`.
    const second = respond('2026-12-18T04:00:00.000Z', [
      { path: 'People/Priya Raman.md', node_id: NODE },
    ]);
    expect(await runSync(options(second))).toMatchObject({ written: 1, removed: 1, full: false });
    expect(href(second.mock.calls[0]?.[0])).toBe(
      'https://optima.example.com/api/export/delta?since=2026-12-18T03%3A00%3A00.000Z',
    );
    expect(await listVault()).toContain('People/Priya Raman.md');
    expect(await listVault()).not.toContain('People/Priya.md');
  });

  it.each([
    ['parent traversal', '../../escape.md'],
    ['nested traversal', 'Daily/../../escape.md'],
    ['absolute path', '/etc/passwd.md'],
    ['backslash traversal', 'Daily\\..\\..\\escape.md'],
    ['unknown folder', 'Secrets/keys.md'],
    ['hidden file', 'Daily/.obsidian.md'],
    ['nested folder', 'Daily/sub/note.md'],
    ['non-markdown', 'Daily/run.sh'],
    ['NUL byte', 'Daily/a\u0000.md'],
  ])('rejects %s without writing anything or advancing the cursor', async (_label, bad) => {
    const fetchImpl = respond('2026-12-18T03:00:00.000Z', [
      { path: 'Daily/2026-12-18.md' },
      { path: bad },
    ]);
    await expect(runSync(options(fetchImpl))).rejects.toThrow(/unsafe vault path/);
    expect(await listVault()).toEqual([]);
    await expect(readFile(stateFile)).rejects.toThrow();
    expect(await readdir(root)).not.toContain('escape.md');
  });

  it('ignores a tampered state file instead of deleting paths outside the vault', async () => {
    await mkdir(path.dirname(stateFile));
    await writeFile(
      stateFile,
      JSON.stringify({ cursor: null, files: { [NODE]: '../placeholder' } }),
    );
    const fetchImpl = respond('2026-12-18T03:00:00.000Z', [
      { path: 'People/Priya.md', node_id: NODE },
    ]);
    expect(await runSync(options(fetchImpl))).toMatchObject({ written: 1, removed: 0 });
    expect(await readdir(root)).toContain('placeholder');
  });

  it('fails on HTTP errors without touching the vault or state', async () => {
    const fetchImpl = respond('2026-12-18T03:00:00.000Z', [], 401);
    await expect(runSync(options(fetchImpl))).rejects.toThrow('HTTP 401');
    await expect(readFile(stateFile)).rejects.toThrow();
  });
});

describe('parseSyncEnv', () => {
  const base = {
    OPTIMA_API_URL: 'https://optima.example.com',
    OPTIMA_VAULT_DIR: '/Users/me/Vault',
  };

  it('accepts https and loopback http, with Keychain defaults', () => {
    expect(parseSyncEnv(base)).toMatchObject({
      OPTIMA_SYNC_KEYCHAIN_SERVICE: 'optima-vault-sync',
      OPTIMA_SYNC_TIMEOUT_MS: 120_000,
    });
    expect(
      parseSyncEnv({ ...base, OPTIMA_API_URL: 'http://localhost:8787' }).OPTIMA_API_URL.port,
    ).toBe('8787');
  });

  it.each([
    ['plain http to a remote host', { OPTIMA_API_URL: 'http://optima.example.com' }],
    ['credentials in the URL', { OPTIMA_API_URL: 'https://u:p@optima.example.com' }],
    ['relative vault dir', { OPTIMA_VAULT_DIR: 'Vault' }],
    ['short token', { OPTIMA_SYNC_TOKEN: 'short' }],
  ])('rejects %s without echoing values', (_label, override) => {
    expect(() => parseSyncEnv({ ...base, ...override })).toThrow(
      /Invalid mac-vault-sync environment/,
    );
    expect(() => parseSyncEnv({ ...base, ...override })).not.toThrow(/u:p|short/);
  });
});
