import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isSafeVaultPath, UnsafeVaultPathError, vaultPathKey } from '@optima/exporter/paths';
import { removeVaultFile, writeVaultFiles } from '@optima/exporter/vault-fs';
import { z } from 'zod';

const MAX_FILE_CHARS = 20 * 1024 * 1024;
const MAX_FILES = 50_000;

const vaultPath = z.string().refine(isSafeVaultPath, 'unsafe vault path');

export const deltaResponseSchema = z.object({
  cursor: z.iso.datetime({ offset: true }),
  files: z
    .array(
      z.object({
        // Validated separately so a traversal attempt yields a dedicated, non-echoing error.
        path: z.string().max(1024),
        content: z.string().max(MAX_FILE_CHARS),
        node_id: z.uuid().nullable(),
        modified_at: z.iso.datetime({ offset: true }),
      }),
    )
    .max(MAX_FILES),
});

const stateSchema = z.strictObject({
  cursor: z.iso.datetime({ offset: true }).nullable(),
  /** node_id -> vault path last written for it, so renamed notes replace their old file. */
  files: z.record(z.uuid(), vaultPath),
});

export type SyncState = z.infer<typeof stateSchema>;

const EMPTY_STATE: SyncState = { cursor: null, files: {} };

export interface SyncOptions {
  apiUrl: URL;
  token: string;
  vaultDir: string;
  stateFile: string;
  timeoutMs: number;
  fetch?: typeof fetch;
  log?: (message: string) => void;
}

export interface SyncSummary {
  written: number;
  removed: number;
  cursor: string;
  full: boolean;
}

export async function readState(stateFile: string, log: (m: string) => void): Promise<SyncState> {
  let raw: string;
  try {
    raw = await readFile(stateFile, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_STATE;
    throw error;
  }
  try {
    return stateSchema.parse(JSON.parse(raw));
  } catch {
    // Re-syncing everything is always safe (writes are idempotent), so start fresh.
    log('[vault-sync] state file is invalid; performing a full sync');
    return EMPTY_STATE;
  }
}

async function writeState(stateFile: string, state: SyncState): Promise<void> {
  const dir = path.dirname(stateFile);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `.${path.basename(stateFile)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    });
    await rename(tmp, stateFile);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * One sync pass: fetch the delta since the persisted cursor, validate every path, write files
 * atomically into the vault, drop files of renamed notes, then persist the new cursor. Nothing
 * is written (and the cursor is not advanced) if the response is invalid or any path is unsafe.
 */
export async function runSync(options: SyncOptions): Promise<SyncSummary> {
  const log = options.log ?? (() => undefined);
  const doFetch = options.fetch ?? fetch;
  const state = await readState(options.stateFile, log);

  const url = new URL(
    'api/export/delta',
    options.apiUrl.href.endsWith('/') ? options.apiUrl : `${options.apiUrl.href}/`,
  );
  if (state.cursor) url.searchParams.set('since', state.cursor);
  const res = await doFetch(url, {
    headers: { Authorization: `Bearer ${options.token}`, Accept: 'application/json' },
    // Never forward the Bearer token to a redirect target.
    redirect: 'error',
    signal: AbortSignal.timeout(options.timeoutMs),
  });
  if (!res.ok) throw new Error(`delta request failed with HTTP ${res.status}`);

  const delta = deltaResponseSchema.parse(await res.json());
  if (state.cursor && Date.parse(delta.cursor) < Date.parse(state.cursor))
    throw new Error('delta cursor precedes the saved cursor');
  const seen = new Map<string, string>();
  const ids = new Set<string>();
  for (const file of delta.files) {
    const key = vaultPathKey(file.path);
    if (!isSafeVaultPath(file.path) || seen.has(key)) throw new UnsafeVaultPathError();
    seen.set(key, file.path);
    if (file.node_id !== null) {
      if (ids.has(file.node_id)) throw new Error('duplicate node in vault delta');
      ids.add(file.node_id);
    }
  }

  const files: SyncState['files'] = {};
  const stale: string[] = [];
  // A reused filename no longer belongs to the previous node, even across separate deltas.
  for (const [id, previous] of Object.entries(state.files)) {
    const replacement = seen.get(vaultPathKey(previous));
    if (replacement === undefined && !ids.has(id)) files[id] = previous;
    else if (replacement !== previous) stale.push(previous);
  }
  for (const file of delta.files) {
    if (file.node_id === null) continue;
    files[file.node_id] = file.path;
  }
  const written = await writeVaultFiles(options.vaultDir, delta.files);
  let removed = 0;
  for (const previous of stale) {
    if (await removeVaultFile(options.vaultDir, previous, seen.get(vaultPathKey(previous))))
      removed += 1;
  }
  await writeState(options.stateFile, { cursor: delta.cursor, files });
  return { written, removed, cursor: delta.cursor, full: state.cursor === null };
}
