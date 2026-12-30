import type { NodeType } from '@optima/core-schema';

export const VAULT_FOLDERS = [
  'Daily',
  'Meetings',
  'Projects',
  'Ideas',
  'People',
  'Finance',
] as const;
export type VaultFolder = (typeof VAULT_FOLDERS)[number];

export const BACKUP_DIR = '_backups';
export const BACKUP_PATH = `${BACKUP_DIR}/optima-graph.json`;

/** Every directory the exporter may write into (relative to the vault root). */
export const MANAGED_DIRS: readonly string[] = [...VAULT_FOLDERS, BACKUP_DIR];

/** Leaves room for a ` (xxxxxxxx)` collision suffix and `.md` within a 255-byte file name. */
const STEM_MAX_BYTES = 200;
const FILE_NAME_MAX_BYTES = 255;
const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Node types that get their own note; others appear only inside related notes. */
export function folderFor(type: NodeType): VaultFolder | null {
  switch (type) {
    case 'day_node':
      return 'Daily';
    case 'meeting':
      return 'Meetings';
    case 'project':
    case 'plan':
      return 'Projects';
    case 'idea':
    case 'thought':
    case 'insight':
      return 'Ideas';
    case 'person':
      return 'People';
    case 'financial_entry':
      return 'Finance';
    case 'task':
    case 'wellbeing_log':
    case 'tool_ref':
      return null;
  }
}

// Path separators, Windows/macOS-reserved characters, and Obsidian link syntax (`#^[]|`).
// eslint-disable-next-line no-control-regex
const UNSAFE_STEM_CHARS = /[\u0000-\u001f\u007f/\\:*?"<>|#^[\]]/u;
// eslint-disable-next-line no-control-regex
const UNSAFE_STEM_CHARS_GLOBAL = /[\u0000-\u001f\u007f/\\:*?"<>|#^[\]]+/gu;

/** Turns a title into a safe, WikiLink-compatible file stem (no extension). */
export function sanitizeStem(title: string): string {
  const cleaned = title
    .normalize('NFC')
    .replace(UNSAFE_STEM_CHARS_GLOBAL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '');
  // Cut on grapheme boundaries (never splitting an emoji) within the filesystem byte budget.
  let truncated = '';
  for (const { segment } of GRAPHEMES.segment(cleaned)) {
    if (Buffer.byteLength(truncated + segment, 'utf8') > STEM_MAX_BYTES) break;
    truncated += segment;
  }
  truncated = truncated.replace(/[\s.]+$/, '');
  return truncated === '' ? 'Untitled' : truncated;
}

function isSafeStem(stem: string): boolean {
  return (
    stem.length > 0 &&
    stem.isWellFormed() &&
    Buffer.byteLength(`${stem}.md`, 'utf8') <= FILE_NAME_MAX_BYTES &&
    !UNSAFE_STEM_CHARS.test(stem) &&
    !stem.startsWith('.') &&
    !/[\s.]$/.test(stem) &&
    stem.trim() === stem
  );
}

/** Compare vault names consistently across Unicode-normalizing, case-insensitive volumes. */
export function vaultPathKey(value: string): string {
  return value.normalize('NFC').toLowerCase();
}

/**
 * True only for `<VaultFolder>/<safe stem>.md` or the exact backup path. Rejects absolute paths,
 * `..`/`.` segments, backslashes, NUL/control characters, hidden files, and unknown folders.
 */
export function isSafeVaultPath(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false;
  if (candidate === BACKUP_PATH) return true;
  const parts = candidate.split('/');
  if (parts.length !== 2) return false;
  const [folder, file] = parts as [string, string];
  if (!(VAULT_FOLDERS as readonly string[]).includes(folder)) return false;
  if (!file.endsWith('.md')) return false;
  return isSafeStem(file.slice(0, -3));
}

export class UnsafeVaultPathError extends Error {
  override name = 'UnsafeVaultPathError';

  constructor() {
    // The offending path is deliberately not echoed (it is attacker-controlled input).
    super('refusing unsafe vault path');
  }
}

export function assertSafeVaultPath(candidate: unknown): asserts candidate is string {
  if (!isSafeVaultPath(candidate)) throw new UnsafeVaultPathError();
}
