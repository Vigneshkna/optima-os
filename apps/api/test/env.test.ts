import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseApiEnv } from '../src/env.ts';

const KEY = randomBytes(32).toString('hex');
const TOKEN = randomBytes(32).toString('hex');
const required = {
  OPTIMA_MASTER_KEY: KEY,
  OPTIMA_API_TOKENS: JSON.stringify([
    { name: 'iphone', token: TOKEN, scopes: ['ingest', 'tier:standard'] },
  ]),
};

describe('parseApiEnv', () => {
  it('applies defaults for optional settings', () => {
    const env = parseApiEnv({ DATABASE_URL: 'postgres://u:p@localhost:5432/optima', ...required });
    expect(env).toMatchObject({
      HOST: '0.0.0.0',
      PORT: 8787,
      MIGRATE_ON_BOOT: true,
      HEALTH_TIMEOUT_MS: 2000,
      AUDIO_STORAGE_DIR: './data/audio',
      MAX_UPLOAD_BYTES: 100_000_000,
      OPTIMA_TIMEZONE: 'UTC',
      ENCRYPT_WORK_CONFIDENTIAL: false,
      CORS_ALLOWED_ORIGINS: [],
      CORS_ALLOW_PAGES_PREVIEWS: false,
    });
    expect(env.OPTIMA_MASTER_KEY.toString('hex')).toBe(KEY);
    expect(env.OPTIMA_API_TOKENS[0]?.scopes).toEqual(['ingest', 'tier:standard']);
  });

  it('parses MIGRATE_ON_BOOT=false and a custom port', () => {
    const env = parseApiEnv({
      DATABASE_URL: 'postgresql://u:p@db/optima',
      ...required,
      MIGRATE_ON_BOOT: 'false',
      PORT: '9000',
    });
    expect(env.MIGRATE_ON_BOOT).toBe(false);
    expect(env.PORT).toBe(9000);
  });

  it('rejects a non-postgres DATABASE_URL without echoing its value', () => {
    const run = () => parseApiEnv({ DATABASE_URL: 'mysql://root:topsecret@db/x', ...required });
    expect(run).toThrow(/DATABASE_URL/);
    expect(run).not.toThrow(/topsecret/);
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => parseApiEnv({})).toThrow(/DATABASE_URL/);
  });

  it('parses a comma-separated CORS allowlist of exact origins', () => {
    const env = parseApiEnv({
      DATABASE_URL: 'postgres://u:p@db/o',
      ...required,
      CORS_ALLOWED_ORIGINS: ' https://app.example.com , http://localhost:5173,',
      CORS_ALLOW_PAGES_PREVIEWS: 'true',
    });
    expect(env.CORS_ALLOWED_ORIGINS).toEqual(['https://app.example.com', 'http://localhost:5173']);
    expect(env.CORS_ALLOW_PAGES_PREVIEWS).toBe(true);
  });

  it('rejects wildcard, trailing-slash, path, or non-http CORS origins', () => {
    for (const bad of ['*', 'https://app.example.com/', 'https://app.example.com/x', 'ftp://a.b']) {
      expect(() =>
        parseApiEnv({
          DATABASE_URL: 'postgres://u:p@db/o',
          ...required,
          CORS_ALLOWED_ORIGINS: bad,
        }),
      ).toThrow(/CORS_ALLOWED_ORIGINS/);
    }
  });

  it('rejects a 24-byte master key without echoing it', () => {
    const weak = randomBytes(24).toString('hex');
    const run = () =>
      parseApiEnv({ DATABASE_URL: 'postgres://u:p@db/o', ...required, OPTIMA_MASTER_KEY: weak });
    expect(run).toThrow(/OPTIMA_MASTER_KEY/);
    expect(run).not.toThrow(weak);
  });

  it('rejects missing, malformed, short, or unknown-scope tokens without echoing them', () => {
    const base = { DATABASE_URL: 'postgres://u:p@db/o', OPTIMA_MASTER_KEY: KEY };
    expect(() => parseApiEnv(base)).toThrow(/OPTIMA_API_TOKENS/);
    expect(() => parseApiEnv({ ...base, OPTIMA_API_TOKENS: 'not json' })).toThrow(/JSON array/);
    const short = JSON.stringify([{ name: 'a', token: 'shortsecret', scopes: ['ingest'] }]);
    const runShort = () => parseApiEnv({ ...base, OPTIMA_API_TOKENS: short });
    expect(runShort).toThrow(/at least 32/);
    expect(runShort).not.toThrow(/shortsecret/);
    const badScope = JSON.stringify([{ name: 'a', token: TOKEN, scopes: ['admin'] }]);
    expect(() => parseApiEnv({ ...base, OPTIMA_API_TOKENS: badScope })).toThrow(/scopes/);
    const dup = JSON.stringify([
      { name: 'a', token: TOKEN, scopes: ['ingest'] },
      { name: 'b', token: TOKEN, scopes: ['ingest'] },
    ]);
    expect(() => parseApiEnv({ ...base, OPTIMA_API_TOKENS: dup })).toThrow(/unique/);
  });
});
