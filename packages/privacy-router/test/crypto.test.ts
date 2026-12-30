import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  createFieldCipher,
  FieldCryptoError,
  isEncryptedEnvelope,
  isSealedText,
  MasterKeyError,
  parseMasterKey,
  requiresEncryption,
} from '../src/index.ts';

const key = randomBytes(32);
const cipher = createFieldCipher(key);

describe('parseMasterKey', () => {
  it('accepts 64 hex chars and base64/base64url encodings of 32 bytes', () => {
    expect(parseMasterKey(key.toString('hex')).equals(key)).toBe(true);
    expect(parseMasterKey(key.toString('base64')).equals(key)).toBe(true);
    expect(parseMasterKey(key.toString('base64url')).equals(key)).toBe(true);
  });

  it.each([
    ['missing', undefined],
    ['empty', '  '],
    ['24-byte hex', randomBytes(24).toString('hex')],
    ['16-byte base64', randomBytes(16).toString('base64')],
    ['garbage', 'not-a-key!'],
    ['degenerate', '00'.repeat(32)],
  ])('rejects a %s key without echoing it', (_label, raw) => {
    const run = () => parseMasterKey(raw);
    expect(run).toThrow(MasterKeyError);
    if (raw?.trim()) expect(run).not.toThrow(raw.trim());
  });
});

describe('createFieldCipher (AES-256-GCM)', () => {
  it('round-trips text and JSON', () => {
    expect(cipher.decrypt(cipher.encrypt('Paid rent ₹42,000'))).toBe('Paid rent ₹42,000');
    const json = { amount: 42000, tags: ['rent'], nested: { ok: true } };
    expect(cipher.decryptJson(cipher.encryptJson(json))).toEqual(json);
    expect(cipher.openText(cipher.sealText('hrv 41ms', 'aad'), 'aad')).toBe('hrv 41ms');
  });

  it('uses a fresh 12-byte IV and 16-byte tag per record', () => {
    const a = cipher.encrypt('same');
    const b = cipher.encrypt('same');
    expect(Buffer.from(a.iv, 'base64url')).toHaveLength(12);
    expect(Buffer.from(a.tag, 'base64url')).toHaveLength(16);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it('never stores plaintext in the envelope', () => {
    const envelope = cipher.encrypt('salary 9000 USD');
    expect(isEncryptedEnvelope(envelope)).toBe(true);
    expect(JSON.stringify(envelope)).not.toContain('salary');
    const sealed = cipher.sealText('salary 9000 USD');
    expect(isSealedText(sealed)).toBe(true);
    expect(sealed).not.toContain('salary');
  });

  it('rejects tampered ciphertext, tags, and IVs', () => {
    const envelope = cipher.encrypt('blood pressure 120/80');
    const flip = (s: string) => {
      const buf = Buffer.from(s, 'base64url');
      buf[0] = (buf[0] ?? 0) ^ 0x01;
      return buf.toString('base64url');
    };
    for (const field of ['ct', 'tag', 'iv'] as const) {
      expect(() => cipher.decrypt({ ...envelope, [field]: flip(envelope[field]) })).toThrow(
        FieldCryptoError,
      );
    }
  });

  it('binds ciphertext to its AAD so it cannot be swapped between records', () => {
    const envelope = cipher.encrypt('secret', 'nodes:a:content_md');
    expect(cipher.decrypt(envelope, 'nodes:a:content_md')).toBe('secret');
    expect(() => cipher.decrypt(envelope, 'nodes:b:content_md')).toThrow(FieldCryptoError);
    expect(() => cipher.decrypt(envelope)).toThrow(FieldCryptoError);
  });

  it('fails with a wrong key', () => {
    const other = createFieldCipher(randomBytes(32));
    expect(() => other.decrypt(cipher.encrypt('x'))).toThrow(FieldCryptoError);
  });

  it('rejects malformed envelopes and sealed values', () => {
    expect(() => cipher.decrypt({ v: 2 })).toThrow(FieldCryptoError);
    expect(() => cipher.decrypt('plain')).toThrow(FieldCryptoError);
    expect(() => cipher.openText('plain text')).toThrow(FieldCryptoError);
    expect(() => cipher.openText('enc:v1:a.b.c.d')).toThrow(FieldCryptoError);
  });

  it('decryptJson fails with a detail-free error that never echoes decrypted plaintext', () => {
    const envelope = cipher.encrypt('IBAN DE89370400440532013000 {not json', 'aad');
    let caught: unknown;
    try {
      cipher.decryptJson(envelope, 'aad');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FieldCryptoError);
    expect((caught as Error).message).toBe('Malformed decrypted JSON payload');
    expect(inspect(caught)).not.toMatch(/IBAN|DE89|not json/);
  });

  it('rejects non-32-byte keys', () => {
    expect(() => createFieldCipher(randomBytes(16))).toThrow(MasterKeyError);
  });

  it('does not expose the key through serialization or inspection', () => {
    const hex = key.toString('hex');
    expect(JSON.stringify(cipher)).not.toContain(hex);
    expect(inspect(cipher, { depth: 5, showHidden: true })).not.toContain(hex);
  });
});

describe('requiresEncryption', () => {
  it('encrypts personal_private, private_health, financial; work_confidential is opt-in', () => {
    expect(requiresEncryption('standard')).toBe(false);
    expect(requiresEncryption('work_confidential')).toBe(false);
    expect(requiresEncryption('work_confidential', { encryptWorkConfidential: true })).toBe(true);
    expect(requiresEncryption('personal_private')).toBe(true);
    expect(requiresEncryption('private_health')).toBe(true);
    expect(requiresEncryption('financial')).toBe(true);
  });
});
