import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseHealth } from '@optima/core-schema';
import { createFieldCipher, PolicyGuard } from '@optima/privacy-router';
import { createApp, type AppDeps } from '../../src/app.ts';
import { TokenRegistry } from '../../src/auth/registry.ts';
import type { ApiTokenConfig, Scope } from '../../src/auth/scopes.ts';
import { ensureStorageDirs, tmpDirFor } from '../../src/ingest/upload.ts';
import { MemoryStore } from './memory-store.ts';

const ALL_TIERS = [
  'tier:standard',
  'tier:work_confidential',
  'tier:personal_private',
  'tier:private_health',
  'tier:financial',
] as const satisfies Scope[];

function token(name: string, scopes: Scope[]): ApiTokenConfig {
  return { name, token: randomBytes(32).toString('hex'), scopes };
}

export const TOKENS = {
  owner: token('owner', [
    'ingest',
    'reminders',
    'briefing',
    'graph',
    'dashboard',
    'export',
    ...ALL_TIERS,
  ]),
  standard: token('standard', [
    'ingest',
    'reminders',
    'briefing',
    'graph',
    'dashboard',
    'export',
    'tier:standard',
  ]),
  briefingOnly: token('briefing-only', ['briefing', 'tier:standard']),
  noTiers: token('no-tiers', ['briefing', 'graph', 'dashboard', 'export']),
} as const;

export function bearer(t: ApiTokenConfig): Record<string, string> {
  return { Authorization: `Bearer ${t.token}` };
}

export const healthy: DatabaseHealth = { postgres: true, pgvector: true, pgvectorVersion: '0.8.1' };

/** 08:30 in Asia/Kolkata on 2026-12-18. */
export const FIXED_NOW = new Date('2026-12-18T03:00:00Z');

export interface TestApp {
  app: ReturnType<typeof createApp>;
  memory: MemoryStore;
  storageDir: string;
  key: Buffer;
  cleanup: () => Promise<void>;
}

/** Complete `AppDeps` backed by an in-memory store; storage is only touched by audio tests. */
export function baseDeps(overrides: Partial<AppDeps> = {}, key: Buffer = randomBytes(32)): AppDeps {
  return {
    checkHealth: () => Promise.resolve(healthy),
    healthTimeoutMs: 1_000,
    logger: { error: () => undefined },
    tokens: new TokenRegistry(Object.values(TOKENS)),
    store: new MemoryStore(),
    cipher: createFieldCipher(key),
    policyGuard: new PolicyGuard(),
    audio: { storageDir: path.join(tmpdir(), 'optima-unused'), maxUploadBytes: 64 * 1024 },
    timeZone: 'Asia/Kolkata',
    now: () => FIXED_NOW,
    ...overrides,
  };
}

export async function buildTestApp(overrides: Partial<AppDeps> = {}): Promise<TestApp> {
  const storageDir = await mkdtemp(path.join(tmpdir(), 'optima-audio-'));
  await ensureStorageDirs(storageDir);
  const key = randomBytes(32);
  const memory = new MemoryStore();
  const app = createApp(
    baseDeps(
      { store: memory, audio: { storageDir, maxUploadBytes: 64 * 1024 }, ...overrides },
      key,
    ),
  );
  return {
    app,
    memory,
    storageDir,
    key,
    cleanup: () => rm(storageDir, { recursive: true, force: true }),
  };
}

/** Minimal byte sequences that pass the magic-byte sniffer for each allowlisted format. */
export function fakeAudio(ext: 'm4a' | 'wav' | 'mp3' = 'm4a', bodyBytes = 2048): Buffer {
  const header = {
    m4a: Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A ', 'latin1')]),
    wav: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]),
    mp3: Buffer.from('ID3\x04\x00', 'latin1'),
  }[ext];
  return Buffer.concat([header, randomBytes(bodyBytes)]);
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Files in the storage dir (`stored`) and its temp dir (`temp`). */
export async function listStorage(
  storageDir: string,
): Promise<{ stored: string[]; temp: string[] }> {
  const stored = (await readdir(storageDir)).filter((f) => f !== 'tmp');
  const temp = await readdir(tmpDirFor(storageDir));
  return { stored, temp };
}
