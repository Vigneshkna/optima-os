import { parseSyncEnv, readKeychainToken } from './config.ts';
import { runSync } from './sync.ts';

// One-shot by design: launchd (StartInterval) schedules each run; the process exits when done.
try {
  const env = parseSyncEnv(process.env);
  const token =
    env.OPTIMA_SYNC_TOKEN ??
    (await readKeychainToken(env.OPTIMA_SYNC_KEYCHAIN_SERVICE, env.OPTIMA_SYNC_KEYCHAIN_ACCOUNT));
  const summary = await runSync({
    apiUrl: env.OPTIMA_API_URL,
    token,
    vaultDir: env.OPTIMA_VAULT_DIR,
    stateFile: env.OPTIMA_SYNC_STATE_FILE,
    timeoutMs: env.OPTIMA_SYNC_TIMEOUT_MS,
    log: (m) => {
      console.log(m);
    },
  });
  console.log(
    `[vault-sync] ${new Date().toISOString()} ${summary.full ? 'full' : 'delta'} sync: ` +
      `${summary.written} written, ${summary.removed} removed, cursor ${summary.cursor}`,
  );
} catch (error) {
  console.error(
    `[vault-sync] ${new Date().toISOString()} failed:`,
    error instanceof Error ? error.message : 'unknown error',
  );
  process.exitCode = 1;
}
