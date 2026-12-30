import { rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import busboy from 'busboy';
import { streamToTempFile, UploadTooLargeError, type StreamedUpload } from './upload.ts';

export class MultipartError extends Error {
  override name = 'MultipartError';
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export interface MultipartAudio {
  upload: StreamedUpload;
  filename: string;
  mimeType: string;
  fields: Record<string, string>;
}

export interface MultipartOptions {
  storageDir: string;
  /** Cap on the file part itself. */
  maxBytes: number;
  /** Cap on the whole raw body (file + boundaries + fields), enforced without Content-Length. */
  maxTotalBytes: number;
  /**
   * Called for each text field as it arrives. Throwing aborts the upload with that error, so a
   * field sent before the `file` part can reject the request before any audio touches disk.
   */
  onField?: (name: string, value: string) => void;
}

const FILE_FIELD = 'file';

function byteMeter(maxTotalBytes: number): Transform {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;
      if (total > maxTotalBytes) {
        callback(new UploadTooLargeError(`multipart body exceeds ${maxTotalBytes} bytes`));
        return;
      }
      callback(null, chunk);
    },
  });
}

/**
 * Streams a `multipart/form-data` body with exactly one `file` part straight to disk (via
 * busboy, never buffering the file). Small text fields are collected alongside it.
 */
export function parseMultipartAudio(
  request: Request,
  options: MultipartOptions,
): Promise<MultipartAudio> {
  const body = request.body;
  if (!body) return Promise.reject(new MultipartError('missing_file'));

  return new Promise<MultipartAudio>((resolve, reject) => {
    // Null prototype: client-chosen names like `__proto__` cannot reach Object.prototype.
    const fields = Object.create(null) as Record<string, string>;
    let filePromise:
      Promise<MultipartAudio['upload'] & { filename: string; mimeType: string }> | undefined;
    let fileStream: Readable | undefined;
    let settled = false;

    const input = Readable.fromWeb(body as NodeWebReadableStream<Uint8Array>);
    const meter = byteMeter(options.maxTotalBytes);
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      input.unpipe();
      input.destroy();
      meter.unpipe();
      meter.destroy();
      // Ends an in-flight file pipeline so streamToTempFile removes its partial file.
      fileStream?.destroy();
      const reason = error instanceof Error ? error : new MultipartError('invalid_multipart');
      if (!filePromise) {
        reject(reason);
        return;
      }
      // Reject only after the temp file is gone (it may be complete if a later part failed).
      filePromise
        .then(
          (f) => rm(f.tmpPath, { force: true }),
          () => undefined,
        )
        .finally(() => {
          reject(reason);
        });
    };

    let bb: busboy.Busboy;
    try {
      bb = busboy({
        headers: { 'content-type': request.headers.get('content-type') ?? '' },
        limits: {
          files: 1,
          fields: 10,
          parts: 11,
          fieldSize: 1024,
          fileSize: options.maxBytes + 1,
        },
      });
    } catch {
      reject(new MultipartError('invalid_multipart'));
      return;
    }

    bb.on('field', (name, value, info) => {
      if (settled) return;
      if (info.nameTruncated || info.valueTruncated) {
        fail(new MultipartError('field_too_large'));
        return;
      }
      try {
        options.onField?.(name, value);
      } catch (error) {
        fail(error);
        return;
      }
      fields[name] = value;
    });
    bb.on('file', (name, stream, info) => {
      // busboy may still emit buffered parts after an abort; never start writing them.
      if (settled) {
        stream.resume();
        return;
      }
      if (name !== FILE_FIELD || filePromise) {
        stream.resume();
        fail(new MultipartError('unexpected_file_field'));
        return;
      }
      fileStream = stream;
      const pending = streamToTempFile(stream, options).then((upload) => ({
        ...upload,
        filename: info.filename ?? '',
        mimeType: info.mimeType,
      }));
      filePromise = pending;
      pending.catch(fail);
    });
    bb.on('filesLimit', () => {
      fail(new MultipartError('too_many_files'));
    });
    bb.on('fieldsLimit', () => {
      fail(new MultipartError('too_many_fields'));
    });
    bb.on('partsLimit', () => {
      fail(new MultipartError('too_many_parts'));
    });
    bb.on('error', () => {
      fail(new MultipartError('invalid_multipart'));
    });
    bb.on('close', () => {
      if (settled) return;
      if (!filePromise) {
        fail(new MultipartError('missing_file'));
        return;
      }
      filePromise.then(({ filename, mimeType, ...upload }) => {
        if (settled) return;
        settled = true;
        resolve({ upload, filename, mimeType, fields });
      }, fail);
    });

    input.on('error', fail);
    meter.on('error', fail);
    input.pipe(meter).pipe(bb);
  });
}
