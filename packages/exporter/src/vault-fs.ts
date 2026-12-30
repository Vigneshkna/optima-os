import { randomBytes } from 'node:crypto';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { assertSafeVaultPath, MANAGED_DIRS, VAULT_FOLDERS, vaultPathKey } from './paths.ts';

export interface VaultWrite {
  path: string;
  content: string;
}

/** Thrown when the vault layout would let a write escape the vault (e.g. a symlinked folder). */
export class VaultLayoutError extends Error {
  override name = 'VaultLayoutError';
}

async function resolveRoot(root: string): Promise<string> {
  const absolute = path.resolve(root);
  if (!(await lstat(absolute)).isDirectory())
    throw new VaultLayoutError('vault root must be a real directory');
  return realpath(absolute);
}

/** Creates (if needed) a managed folder directly under the root and refuses symlinked folders. */
async function ensureFolder(root: string, folder: string): Promise<string> {
  const dir = path.join(root, folder);
  await mkdir(dir, { recursive: false, mode: 0o700 }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const stat = await lstat(dir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new VaultLayoutError('vault folder must be a real directory');
  }
  return dir;
}

/** Writes via a temp file in the same directory + `rename`, so readers never see partial files. */
async function writeAtomic(dir: string, name: string, content: string): Promise<void> {
  const tmp = path.join(dir, `.${randomBytes(8).toString('hex')}.optima-tmp`);
  try {
    await writeFile(tmp, content, { encoding: 'utf8', flag: 'wx', mode: 0o600, flush: true });
    await rename(tmp, path.join(dir, name));
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * Validates every path first (nothing is written if any is unsafe), then writes each file
 * atomically under `root`. Returns the number of files written.
 */
export async function writeVaultFiles(root: string, files: readonly VaultWrite[]): Promise<number> {
  for (const file of files) assertSafeVaultPath(file.path);
  const realRoot = await resolveRoot(root);
  const folders = new Set(files.map((file) => path.dirname(file.path)));
  for (const folder of folders) await ensureFolder(realRoot, folder);
  for (const file of files)
    await writeAtomic(
      path.join(realRoot, path.dirname(file.path)),
      path.basename(file.path),
      file.content,
    );
  return files.length;
}

/** Removes a previously exported note; missing files are ignored. */
export async function removeVaultFile(
  root: string,
  relativePath: string,
  replacement?: string,
): Promise<boolean> {
  assertSafeVaultPath(relativePath);
  if (replacement !== undefined) assertSafeVaultPath(replacement);
  const realRoot = await resolveRoot(root);
  const [folder = '', name = ''] = relativePath.split('/');
  const dir = path.join(realRoot, folder);
  try {
    const dirStat = await lstat(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return false;
    const target = path.join(dir, name);
    const old = await lstat(target, { bigint: true });
    if (!old.isFile()) return false;
    if (replacement !== undefined) {
      // A case-only rename may already have replaced the same directory entry on APFS.
      const current = await lstat(path.join(realRoot, replacement), { bigint: true });
      if (old.dev === current.dev && old.ino === current.ino) return false;
    }
    await unlink(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

const EXPORTED_MARKER = /^---\n(?:[^\n]*\n)*?optima_id: "[0-9a-f-]{36}"\n/;

/**
 * Deletes `.md` notes in the managed folders that this exporter generated (frontmatter carries
 * `optima_id`) but that are no longer in `keep`. Hand-written notes are never touched.
 */
export async function pruneExportedNotes(root: string, keep: ReadonlySet<string>): Promise<number> {
  const realRoot = await resolveRoot(root);
  const keptPaths = new Set([...keep].map(vaultPathKey));
  let pruned = 0;
  for (const folder of VAULT_FOLDERS) {
    const dir = path.join(realRoot, folder);
    const dirStat = await lstat(dir).catch(() => null);
    if (!dirStat?.isDirectory() || dirStat.isSymbolicLink()) continue;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const relative = `${folder}/${entry.name}`;
      if (!entry.isFile() || !entry.name.endsWith('.md') || keptPaths.has(vaultPathKey(relative)))
        continue;
      const handle = await open(path.join(dir, entry.name), 'r');
      let head: string;
      try {
        const buffer = Buffer.alloc(2048);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
        head = buffer.subarray(0, bytesRead).toString('utf8');
      } finally {
        await handle.close();
      }
      if (EXPORTED_MARKER.test(head)) {
        await unlink(path.join(dir, entry.name));
        pruned += 1;
      }
    }
  }
  return pruned;
}

/** Managed folders that currently exist under `root` (for scoping VCS commands). */
export async function existingManagedDirs(root: string): Promise<string[]> {
  const realRoot = await resolveRoot(root);
  const found: string[] = [];
  for (const dir of MANAGED_DIRS) {
    const stat = await lstat(path.join(realRoot, dir)).catch(() => null);
    if (stat?.isDirectory() && !stat.isSymbolicLink()) found.push(dir);
  }
  return found;
}
