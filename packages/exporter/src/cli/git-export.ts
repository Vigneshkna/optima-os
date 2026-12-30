import {
  createDbClient,
  databaseUrlSchema,
  privacyTierSchema,
  type PrivacyTier,
} from '@optima/core-schema';
import { createFieldCipher, parseMasterKey } from '@optima/privacy-router';
import { z } from 'zod';
import { GitExportAdapter } from '../git-adapter.ts';
import { loadGraph } from '../load.ts';
import { renderVault } from '../render.ts';

export const GIT_CURSOR_KEY = 'obsidian_git';

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const envSchema = z.object({
  DATABASE_URL: databaseUrlSchema,
  OPTIMA_MASTER_KEY: z.string().transform((raw, ctx) => {
    try {
      return parseMasterKey(raw);
    } catch (error) {
      ctx.addIssue({ code: 'custom', message: (error as Error).message });
      return z.NEVER;
    }
  }),
  OPTIMA_GIT_EXPORT_DIR: z.string().min(1),
  // Defaults to `standard` only: decrypted sensitive tiers must be an explicit opt-in.
  OPTIMA_GIT_EXPORT_TIERS: z
    .string()
    .default('standard')
    .transform((raw) =>
      raw
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t !== ''),
    )
    .pipe(z.array(privacyTierSchema).min(1)),
  OPTIMA_GIT_AUTHOR_NAME: z.string().default('Optima OS'),
  OPTIMA_GIT_AUTHOR_EMAIL: z.string().default('optima@localhost.localdomain'),
  OPTIMA_GIT_EXPORT_REMOTE: z.string().optional(),
  OPTIMA_GIT_EXPORT_BRANCH: z.string().optional(),
  OPTIMA_TIMEZONE: z.string().refine(isValidTimeZone, 'must be an IANA time zone').default('UTC'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  // Paths + messages only; never echo values (they may contain credentials).
  const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  console.error(`[export:git] invalid environment: ${details}`);
  process.exit(1);
}
const env = parsed.data;
const tiers: PrivacyTier[] = [...new Set(env.OPTIMA_GIT_EXPORT_TIERS)];

const adapter = new GitExportAdapter({
  repoDir: env.OPTIMA_GIT_EXPORT_DIR,
  authorName: env.OPTIMA_GIT_AUTHOR_NAME,
  authorEmail: env.OPTIMA_GIT_AUTHOR_EMAIL,
  ...(env.OPTIMA_GIT_EXPORT_REMOTE ? { remote: env.OPTIMA_GIT_EXPORT_REMOTE } : {}),
  ...(env.OPTIMA_GIT_EXPORT_BRANCH ? { branch: env.OPTIMA_GIT_EXPORT_BRANCH } : {}),
});
const db = createDbClient({ connectionString: env.DATABASE_URL, applicationName: 'optima-export' });

try {
  const now = new Date();
  const snapshot = await db.transaction(async (tx) => {
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    return loadGraph(tx, tiers);
  });
  const vault = renderVault(snapshot, createFieldCipher(env.OPTIMA_MASTER_KEY), {
    tiers,
    timeZone: env.OPTIMA_TIMEZONE,
    now,
  });
  const cursor = now.toISOString();
  const result = await adapter.write({ files: vault.files, cursor, full: true });
  await db.query(
    `INSERT INTO sync_cursors (key, cursor_value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET cursor_value = EXCLUDED.cursor_value`,
    [GIT_CURSOR_KEY, cursor],
  );
  console.log(
    `[export:git] ${result.written} written, ${result.pruned} pruned, ` +
      `${vault.skipped.length} undecryptable, ` +
      (result.committed ? `committed ${result.commit ?? ''}` : 'no changes'),
  );
} catch (error) {
  console.error('[export:git] failed:', error instanceof Error ? error.message : 'unknown error');
  process.exitCode = 1;
} finally {
  await db.close();
}
