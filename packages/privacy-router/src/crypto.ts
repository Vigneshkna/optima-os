import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { JsonValue } from '@optima/core-schema';
import { z } from 'zod';
import { FieldCryptoError, MasterKeyError } from './errors.ts';
import { MASTER_KEY_BYTES } from './key.ts';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const TEXT_PREFIX = 'enc:v1:';

const b64url = z.string().regex(/^[A-Za-z0-9_-]*$/);

/** JSON-serializable envelope stored in `payload_json` when `is_encrypted = true`. */
export const encryptedEnvelopeSchema = z.strictObject({
  v: z.literal(1),
  alg: z.literal('A256GCM'),
  iv: b64url,
  tag: b64url,
  ct: b64url,
});

export type EncryptedEnvelope = z.infer<typeof encryptedEnvelopeSchema>;

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  return encryptedEnvelopeSchema.safeParse(value).success;
}

/** True when a TEXT column value is a sealed envelope produced by `FieldCipher.sealText`. */
export function isSealedText(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(TEXT_PREFIX);
}

export interface FieldCipher {
  /** Encrypts with a fresh random 12-byte IV; `aad` binds the ciphertext to its record/field. */
  encrypt(plaintext: string, aad?: string): EncryptedEnvelope;
  decrypt(envelope: unknown, aad?: string): string;
  encryptJson(value: JsonValue, aad?: string): EncryptedEnvelope;
  decryptJson(envelope: unknown, aad?: string): JsonValue;
  /** Compact `enc:v1:<iv>.<tag>.<ct>` form for TEXT columns such as `content_md`. */
  sealText(plaintext: string, aad?: string): string;
  openText(sealed: string, aad?: string): string;
}

/**
 * Creates an AES-256-GCM field cipher. The key is copied into a closure — it is never exposed
 * as a property, so it cannot leak through `JSON.stringify` or `util.inspect`.
 */
export function createFieldCipher(masterKey: Uint8Array): FieldCipher {
  if (masterKey.length !== MASTER_KEY_BYTES) {
    throw new MasterKeyError('AES-256-GCM requires a 32-byte key');
  }
  const key = Buffer.from(masterKey);

  function encrypt(plaintext: string, aad?: string): EncryptedEnvelope {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
    if (aad !== undefined) cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return {
      v: 1,
      alg: 'A256GCM',
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      ct: ct.toString('base64url'),
    };
  }

  function decrypt(envelope: unknown, aad?: string): string {
    const parsed = encryptedEnvelopeSchema.safeParse(envelope);
    if (!parsed.success) throw new FieldCryptoError('Malformed encrypted envelope');
    const iv = Buffer.from(parsed.data.iv, 'base64url');
    const tag = Buffer.from(parsed.data.tag, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new FieldCryptoError('Malformed encrypted envelope');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      if (aad !== undefined) decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(tag);
      const ct = Buffer.from(parsed.data.ct, 'base64url');
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
    } catch {
      throw new FieldCryptoError('Decryption failed (wrong key, AAD, or tampered data)');
    }
  }

  return {
    encrypt,
    decrypt,
    encryptJson: (value, aad) => encrypt(JSON.stringify(value), aad),
    decryptJson(envelope, aad) {
      const plaintext = decrypt(envelope, aad);
      try {
        return JSON.parse(plaintext) as JsonValue;
      } catch {
        // SyntaxError messages quote the input, which here is decrypted plaintext.
        throw new FieldCryptoError('Malformed decrypted JSON payload');
      }
    },
    sealText(plaintext, aad) {
      const { iv, tag, ct } = encrypt(plaintext, aad);
      return `${TEXT_PREFIX}${iv}.${tag}.${ct}`;
    },
    openText(sealed, aad) {
      if (!sealed.startsWith(TEXT_PREFIX)) throw new FieldCryptoError('Not a sealed value');
      const [iv, tag, ct, ...rest] = sealed.slice(TEXT_PREFIX.length).split('.');
      if (rest.length > 0) throw new FieldCryptoError('Malformed sealed value');
      return decrypt({ v: 1, alg: 'A256GCM', iv, tag, ct }, aad);
    },
  };
}
