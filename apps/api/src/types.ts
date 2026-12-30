import type { DatabaseHealth } from '@optima/core-schema';
import type { FieldCipher, PolicyGuard } from '@optima/privacy-router';
import type { AuthContext, TokenRegistry } from './auth/registry.ts';
import type { CorsOptions } from './middleware/cors.ts';
import type { Store } from './store/types.ts';

export interface AppLogger {
  error(message: string, error?: unknown): void;
}

export interface AudioOptions {
  /** Directory for raw uploads; files are named `<uuid>.<ext>` and temp files live in `tmp/`. */
  storageDir: string;
  maxUploadBytes: number;
}

export interface AppDeps {
  checkHealth: () => Promise<DatabaseHealth>;
  healthTimeoutMs: number;
  logger?: AppLogger;
  tokens: TokenRegistry;
  store: Store;
  cipher: FieldCipher;
  policyGuard: PolicyGuard;
  audio: AudioOptions;
  timeZone: string;
  encryptWorkConfidential?: boolean;
  /** Browser CORS allowlist; omitted means no cross-origin browser access. */
  cors?: CorsOptions;
  now?: () => Date;
}

/** Fully-resolved dependencies handed to route modules. */
export interface ServiceDeps extends Omit<AppDeps, 'logger' | 'now'> {
  logger: AppLogger;
  now: () => Date;
}

export interface AppEnv {
  Variables: { auth: AuthContext };
}
