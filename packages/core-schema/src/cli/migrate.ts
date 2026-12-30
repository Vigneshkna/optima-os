import { createDbClient } from '../client.ts';
import { databaseEnvSchema } from '../env.ts';
import { runMigrations } from '../migrate.ts';

const env = databaseEnvSchema.safeParse(process.env);
if (!env.success) {
  console.error(
    '[migrate] invalid environment:',
    env.error.issues.map((i) => i.message).join('; '),
  );
  process.exit(1);
}

const db = createDbClient({
  connectionString: env.data.DATABASE_URL,
  maxConnections: 1,
  applicationName: 'optima-migrate',
});

try {
  const result = await runMigrations(db.pool, {
    logger: {
      info: (m) => {
        console.log(`[migrate] ${m}`);
      },
    },
  });
  console.log(
    `[migrate] done: ${result.applied.length} applied, ${result.skipped.length} already up to date`,
  );
} catch (error) {
  console.error('[migrate] failed:', error);
  process.exitCode = 1;
} finally {
  await db.close();
}
