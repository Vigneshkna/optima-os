import { databaseUrlSchema } from '@optima/core-schema';
import { parseMasterKey } from '@optima/privacy-router';
import { z } from 'zod';
import { apiTokensSchema } from './auth/scopes.ts';

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** True for an exact `http(s)://host[:port]` origin — no wildcard, path, or trailing slash. */
function isExactOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
}

const corsOriginsSchema = z
  .string()
  .default('')
  .transform((raw) =>
    raw
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(
    z.array(
      z
        .string()
        .refine(isExactOrigin, 'must be exact origins like https://app.example.com (no * or /)'),
    ),
  );

export const apiEnvSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(8787),
  MIGRATE_ON_BOOT: z.stringbool().default(true),
  HEALTH_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(2_000),
  OPTIMA_MASTER_KEY: z.string().transform((raw, ctx) => {
    try {
      return parseMasterKey(raw);
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: (error as Error).message });
      return z.NEVER;
    }
  }),
  OPTIMA_API_TOKENS: z
    .string()
    .transform((raw, ctx) => {
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        ctx.addIssue({ code: 'custom', message: 'must be a JSON array of token objects' });
        return z.NEVER;
      }
    })
    .pipe(apiTokensSchema),
  AUDIO_STORAGE_DIR: z.string().min(1).default('./data/audio'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1).max(500_000_000).default(100_000_000),
  OPTIMA_TIMEZONE: z.string().refine(isValidTimeZone, 'must be an IANA time zone').default('UTC'),
  ENCRYPT_WORK_CONFIDENTIAL: z.stringbool().default(false),
  CORS_ALLOWED_ORIGINS: corsOriginsSchema,
  CORS_ALLOW_PAGES_PREVIEWS: z.stringbool().default(false),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function parseApiEnv(source: NodeJS.ProcessEnv): ApiEnv {
  const result = apiEnvSchema.safeParse(source);
  if (!result.success) {
    // Report only paths + messages; never echo values (they may contain credentials).
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid API environment: ${details}`);
  }
  return result.data;
}
