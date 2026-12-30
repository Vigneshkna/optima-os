import { MasterKeyError } from './errors.ts';

export const MASTER_KEY_BYTES = 32;

const HEX_KEY = /^[0-9a-fA-F]{64}$/;
const BASE64_KEY = /^[A-Za-z0-9+/_-]{43}={0,1}$/;

/**
 * Parses `OPTIMA_MASTER_KEY` into exactly 32 bytes. Accepts 64 hex characters
 * (`openssl rand -hex 32`) or base64/base64url (`openssl rand -base64 32`).
 * Error messages never echo the supplied value.
 */
export function parseMasterKey(raw: string | undefined): Buffer {
  const value = raw?.trim() ?? '';
  if (value === '') {
    throw new MasterKeyError(
      'OPTIMA_MASTER_KEY is required (generate with `openssl rand -hex 32`)',
    );
  }

  let key: Buffer;
  if (HEX_KEY.test(value)) {
    key = Buffer.from(value, 'hex');
  } else if (BASE64_KEY.test(value)) {
    key = Buffer.from(value.replaceAll('-', '+').replaceAll('_', '/'), 'base64');
  } else {
    throw new MasterKeyError(
      'OPTIMA_MASTER_KEY must encode exactly 32 bytes as 64 hex chars or base64',
    );
  }

  if (key.length !== MASTER_KEY_BYTES) {
    throw new MasterKeyError('OPTIMA_MASTER_KEY must decode to exactly 32 bytes');
  }
  if (key.every((byte) => byte === key[0])) {
    throw new MasterKeyError('OPTIMA_MASTER_KEY is degenerate (all bytes identical)');
  }
  return key;
}
