import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MULTIPART_OVERHEAD_BYTES } from '../src/ingest/audio.ts';
import { parseMultipartAudio } from '../src/ingest/multipart.ts';
import {
  bearer,
  buildTestApp,
  fakeAudio,
  listStorage,
  sha256Hex,
  TOKENS,
  type TestApp,
} from './helpers/app.ts';

const BOUNDARY = 'optimaTestBoundary';
const CHUNK = new Uint8Array(64 * 1024).fill(0x61);
const MAX_UPLOAD = 64 * 1024; // matches buildTestApp
/** Node/web streams read a few chunks ahead of the consumer before an abort lands. */
const READ_AHEAD = 4 * CHUNK.length;

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.cleanup();
});

const enc = (s: string) => new TextEncoder().encode(s);

function fieldPart(name: string, value: string): Uint8Array {
  return enc(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
}

function fileHeader(filename = 'memo.m4a'): Uint8Array {
  return enc(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      'Content-Type: audio/x-m4a\r\n\r\n',
  );
}

/**
 * A chunked body (no Content-Length) that yields `head` parts and then repeats CHUNK forever.
 * `pulled()` reports how many bytes the server actually consumed before giving up.
 */
function endlessBody(head: Uint8Array[]) {
  let pulled = 0;
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = i < head.length ? head[i++] : CHUNK;
      if (!next) return;
      pulled += next.length;
      controller.enqueue(next);
    },
  });
  return { stream, pulled: () => pulled };
}

function postStream(stream: ReadableStream<Uint8Array>, token = TOKENS.owner) {
  const request = new Request('http://localhost/api/ingest', {
    method: 'POST',
    headers: {
      ...bearer(token),
      'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
      'X-File-SHA256': sha256Hex('irrelevant'),
    },
    body: stream,
    duplex: 'half',
  });
  expect(request.headers.get('content-length')).toBeNull();
  return t.app.request(request);
}

describe('multipart raw byte cap (no Content-Length)', () => {
  it('returns 413 when an endless preamble exceeds maxBytes + overhead', async () => {
    // Bytes before the first boundary are ignored by busboy, so only a raw meter can stop them.
    const body = endlessBody([]);
    const res = await postStream(body.stream);
    expect(res.status).toBe(413);
    expect(body.pulled()).toBeGreaterThan(MAX_UPLOAD + MULTIPART_OVERHEAD_BYTES);
    expect(body.pulled()).toBeLessThanOrEqual(MAX_UPLOAD + MULTIPART_OVERHEAD_BYTES + READ_AHEAD);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('returns 413 and removes the temp file for an endless file part', async () => {
    const body = endlessBody([fieldPart('source_device', 'iPhone'), fileHeader()]);
    const res = await postStream(body.stream);
    expect(res.status).toBe(413);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });
});

describe('multipart early field validation', () => {
  it('returns 403 for an out-of-scope privacy_tier field before streaming the file', async () => {
    const body = endlessBody([fieldPart('privacy_tier', 'financial'), fileHeader()]);
    const res = await postStream(body.stream, TOKENS.standard);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', required_scope: 'tier:financial' });
    // Without early validation the file would stream to its cap and answer 413 instead of 403.
    expect(body.pulled()).toBeLessThanOrEqual(READ_AHEAD);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('still accepts an in-scope privacy_tier field placed before the file', async () => {
    const audio = fakeAudio();
    const form = new FormData();
    form.append('privacy_tier', 'standard');
    form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/x-m4a' }), 'a.m4a');
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.standard), 'X-File-SHA256': sha256Hex(audio) },
      body: form,
    });
    expect(res.status).toBe(202);
  });

  it('collects fields into a null-prototype object', async () => {
    const audio = fakeAudio();
    const form = new FormData();
    form.append('__proto__', 'polluted');
    form.append('constructor', 'x');
    form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/x-m4a' }), 'a.m4a');
    const parsed = await parseMultipartAudio(
      new Request('http://localhost/', { method: 'POST', body: form }),
      { storageDir: t.storageDir, maxBytes: MAX_UPLOAD, maxTotalBytes: MAX_UPLOAD * 2 },
    );
    expect(Object.getPrototypeOf(parsed.fields)).toBeNull();
    expect(Object.keys(parsed.fields)).toEqual(['__proto__', 'constructor']);
    expect(parsed.fields.__proto__).toBe('polluted');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
