const MAX_MESSAGE_LENGTH = 300;

// Credential shapes that SDK/transport errors can echo. Quantifiers are bounded to keep matching linear.
const SECRET_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/AIza[\w-]{35}/g, '[REDACTED]'],
  [/\b(bearer)\s+[\w.~+/=-]+/gi, '$1 [REDACTED]'],
  [/\b([\w-]{0,32}(?:key|token|secret|password|signature)=)[^\s&#"',;]+/gi, '$1[REDACTED]'],
  [/\b([a-z][\w+.-]{0,31}:\/\/)[^\s/?#@]{1,256}@/gi, '$1[REDACTED]@'],
];

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function httpStatus(error: unknown): number | undefined {
  for (const key of ['status', 'statusCode']) {
    const value = field(error, key);
    if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value < 600) {
      return value;
    }
  }
  return undefined;
}

function errorCode(error: unknown): string | number | undefined {
  const code = field(error, 'code');
  if (typeof code === 'number' && Number.isInteger(code)) return code;
  if (typeof code === 'string' && /^[\w.-]{1,64}$/.test(code)) return code;
  return undefined;
}

/** Flattens to one line (no log forging), redacts credentials, then truncates. */
function clean(text: string, maxLength: number): string {
  let safe = text.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();
  for (const [pattern, replacement] of SECRET_PATTERNS) safe = safe.replace(pattern, replacement);
  return safe.length > maxLength ? `${safe.slice(0, maxLength)}…` : safe;
}

/**
 * One-line `key=value` summary of a processing failure for container logs. Reads only the error
 * name, HTTP status, code (falling back to the cause's, e.g. `fetch failed` → `ECONNREFUSED`), and
 * a redacted, truncated message. The error object, stack, cause messages, and request/response
 * bodies are never read because they can carry transcripts, prompts, or credentials.
 */
export function describeError(error: unknown): string {
  const fields = [`name=${error instanceof Error ? clean(error.name, 64) : typeof error}`];
  const status = httpStatus(error);
  if (status !== undefined) fields.push(`status=${status}`);
  const code = errorCode(error) ?? errorCode(field(error, 'cause'));
  if (code !== undefined) fields.push(`code=${code}`);
  if (error instanceof Error) {
    const message = clean(error.message, MAX_MESSAGE_LENGTH);
    if (message !== '') fields.push(`message=${message}`);
  }
  return fields.join(' ');
}
