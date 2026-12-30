import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** HTTPS only (Cloudflare Tunnel), except plain HTTP to loopback for local development. */
const apiUrlSchema = z
  .url()
  .transform((raw) => new URL(raw))
  .refine((u) => u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)), {
    error: 'must be https:// (http:// is allowed only for localhost)',
  })
  .refine((u) => u.username === '' && u.password === '' && u.search === '' && u.hash === '', {
    error: 'must not contain credentials, a query, or a fragment',
  });

const keychainName = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);

export const syncEnvSchema = z.object({
  OPTIMA_API_URL: apiUrlSchema,
  OPTIMA_VAULT_DIR: z
    .string()
    .min(1)
    .refine((p) => path.isAbsolute(p), 'must be an absolute path'),
  /** Prefer the Keychain; a raw env token is supported for testing and non-macOS hosts. */
  OPTIMA_SYNC_TOKEN: z
    .string()
    .min(32)
    .max(512)
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
  OPTIMA_SYNC_KEYCHAIN_SERVICE: keychainName.default('optima-vault-sync'),
  OPTIMA_SYNC_KEYCHAIN_ACCOUNT: keychainName.default('optima'),
  OPTIMA_SYNC_STATE_FILE: z
    .string()
    .refine((p) => path.isAbsolute(p), 'must be an absolute path')
    .default(
      path.join(homedir(), 'Library', 'Application Support', 'Optima', 'vault-sync-state.json'),
    ),
  OPTIMA_SYNC_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(120_000),
});

export type SyncEnv = z.infer<typeof syncEnvSchema>;

export function parseSyncEnv(source: NodeJS.ProcessEnv): SyncEnv {
  const result = syncEnvSchema.safeParse(source);
  if (!result.success) {
    // Paths + messages only; values may contain the token.
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid mac-vault-sync environment: ${details}`);
  }
  return result.data;
}

const run = promisify(execFile);

/** Reads the Bearer token from the macOS login Keychain (`security` CLI, argument array only). */
export async function readKeychainToken(service: string, account: string): Promise<string> {
  const { stdout } = await run('/usr/bin/security', [
    'find-generic-password',
    '-s',
    keychainName.parse(service),
    '-a',
    keychainName.parse(account),
    '-w',
  ]);
  const token = stdout.trim();
  if (!/^[\x21-\x7e]{32,512}$/.test(token))
    throw new Error('Keychain token is missing or malformed');
  return token;
}
