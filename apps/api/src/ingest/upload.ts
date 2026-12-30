import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SNIFF_BYTES } from './audio-format.ts';

export class UploadTooLargeError extends Error {
  override name = 'UploadTooLargeError';
}

export interface StreamedUpload {
  tmpPath: string;
  sha256: string;
  bytes: number;
  head: Buffer;
}

export function tmpDirFor(storageDir: string): string {
  return path.join(storageDir, 'tmp');
}

export async function ensureStorageDirs(storageDir: string): Promise<void> {
  await mkdir(tmpDirFor(storageDir), { recursive: true, mode: 0o700 });
}

/**
 * Streams `source` to `<storageDir>/tmp/<uuid>.part`, computing SHA-256 and enforcing `maxBytes`
 * on the fly. The body is never buffered in memory. Any failure removes the partial file.
 */
export async function streamToTempFile(
  source: Readable,
  options: { storageDir: string; maxBytes: number },
): Promise<StreamedUpload> {
  const tmpPath = path.join(tmpDirFor(options.storageDir), `${randomUUID()}.part`);
  const hash = createHash('sha256');
  let bytes = 0;
  let head = Buffer.alloc(0);

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > options.maxBytes) {
        callback(new UploadTooLargeError(`upload exceeds ${options.maxBytes} bytes`));
        return;
      }
      if (head.length < SNIFF_BYTES) {
        head = Buffer.concat([head, chunk.subarray(0, SNIFF_BYTES - head.length)]);
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(source, meter, createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 }));
  } catch (error) {
    await rm(tmpPath, { force: true });
    throw error;
  }
  return { tmpPath, sha256: hash.digest('hex'), bytes, head };
}
