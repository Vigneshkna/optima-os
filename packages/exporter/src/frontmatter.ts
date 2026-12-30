/** A calendar day rendered as an unquoted YAML/Obsidian `Date` property. */
export interface CalendarDay {
  day: string;
}

export type FrontmatterValue =
  string | number | boolean | Date | CalendarDay | readonly string[] | null | undefined;

const KEY = /^[a-z][a-z0-9_]*$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * JSON string literals are valid YAML 1.2 double-quoted scalars, so every string is emitted via
 * `JSON.stringify`: WikiLinks, colons, `#`, quotes, and newlines can never break the document.
 */
function quote(value: string): string {
  return JSON.stringify(value);
}

function isCalendarDay(value: FrontmatterValue): value is CalendarDay {
  return typeof value === 'object' && value !== null && 'day' in value;
}

function scalar(value: Exclude<FrontmatterValue, readonly string[] | null | undefined>): string {
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('frontmatter numbers must be finite');
    return String(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (isCalendarDay(value)) {
    if (!ISO_DAY.test(value.day)) throw new Error('calendar days must be YYYY-MM-DD');
    return value.day;
  }
  throw new Error('unsupported frontmatter value');
}

/**
 * Serializes a flat Obsidian properties block: scalars and lists of strings only (no nested maps).
 * `null`, `undefined`, and empty lists are omitted.
 */
export function renderFrontmatter(
  entries: readonly (readonly [string, FrontmatterValue])[],
): string {
  const lines = ['---'];
  const seen = new Set<string>();
  for (const [key, value] of entries) {
    if (!KEY.test(key)) throw new Error(`invalid frontmatter key: ${key}`);
    if (seen.has(key)) throw new Error(`duplicate frontmatter key: ${key}`);
    seen.add(key);
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      const items = value as readonly string[];
      if (items.length === 0) continue;
      lines.push(`${key}:`, ...items.map((item) => `  - ${quote(item)}`));
      continue;
    }
    lines.push(
      `${key}: ${scalar(value as Exclude<FrontmatterValue, readonly string[] | null | undefined>)}`,
    );
  }
  lines.push('---');
  return lines.join('\n');
}

/** Obsidian tag: letters, digits, `_`, `-`, `/`; must contain a non-digit; no leading `#`. */
export function toTag(raw: string): string | null {
  const tag = raw
    .normalize('NFKC')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_/-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-/]+|[-/]+$/g, '')
    .slice(0, 64);
  return tag !== '' && /[^\d/]/.test(tag) ? tag : null;
}
