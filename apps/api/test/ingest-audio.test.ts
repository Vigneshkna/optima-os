import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RAW_AUDIO_TTL_MS } from '../src/ingest/audio.ts';
import {
  bearer,
  buildTestApp,
  fakeAudio,
  FIXED_NOW,
  listStorage,
  sha256Hex,
  TOKENS,
  type TestApp,
} from './helpers/app.ts';

const UUID_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(m4a|wav|mp3)$/;

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.cleanup();
});

function postBinary(body: Buffer, headers: Record<string, string> = {}) {
  return t.app.request('/api/ingest', {
    method: 'POST',
    headers: { ...bearer(TOKENS.owner), 'Content-Type': 'audio/x-m4a', ...headers },
    body,
  });
}

function postMultipart(
  audio: Buffer,
  sha: string,
  filename = 'memo.m4a',
  extra?: (f: FormData) => void,
) {
  const form = new FormData();
  form.append('source_device', 'iPhone 18');
  form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/x-m4a' }), filename);
  extra?.(form);
  return t.app.request('/api/ingest', {
    method: 'POST',
    headers: { ...bearer(TOKENS.owner), 'X-File-SHA256': sha },
    body: form,
  });
}

describe('POST /api/ingest — binary audio', () => {
  it('streams a valid .m4a to a UUID file and returns 202 queued with a 7-day expiry', async () => {
    const audio = fakeAudio('m4a');
    const sha = sha256Hex(audio);
    const res = await postBinary(audio, {
      'X-File-SHA256': sha.toUpperCase(),
      'X-Source-Device': 'iPhone 18',
      'X-Event-Type': 'audio_meeting',
    });

    expect(res.status).toBe(202);
    const body = (await res.json()) as {
      verified_sha256: string;
      event_id: string;
      status: string;
    };
    expect(body).toEqual({ verified_sha256: sha, event_id: body.event_id, status: 'queued' });
    expect(body.event_id).toMatch(/^[0-9a-f-]{36}$/);

    const { stored, temp } = await listStorage(t.storageDir);
    expect(temp).toEqual([]);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(UUID_FILE);
    expect(stored[0]).toMatch(/\.m4a$/);

    const event = t.memory.events[0];
    expect(event).toMatchObject({
      id: body.event_id,
      sha256: sha,
      source_device: 'iPhone 18',
      event_type: 'audio_meeting',
      privacy_tier: 'standard',
      processing_state: 'queued',
    });
    expect(event?.raw_path).toBe(path.join(t.storageDir, stored[0] ?? ''));
    expect(event?.raw_expires_at?.getTime()).toBe(FIXED_NOW.getTime() + RAW_AUDIO_TTL_MS);
    expect(await readFile(event?.raw_path ?? '')).toEqual(audio);
  });

  it.each(['wav', 'mp3'] as const)('accepts allowlisted %s uploads', async (ext) => {
    const audio = fakeAudio(ext);
    const mime = ext === 'wav' ? 'audio/wav' : 'audio/mpeg';
    const res = await postBinary(audio, {
      'Content-Type': mime,
      'X-File-SHA256': sha256Hex(audio),
    });
    expect(res.status).toBe(202);
    const { stored } = await listStorage(t.storageDir);
    expect(stored[0]).toMatch(new RegExp(`\\.${ext}$`));
  });

  it('returns 400 and deletes the temp file when the hash was tampered with', async () => {
    const audio = fakeAudio();
    const res = await postBinary(audio, { 'X-File-SHA256': sha256Hex(Buffer.from('other')) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'sha256_mismatch' });
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
    expect(t.memory.events).toHaveLength(0);
  });

  it('returns 200 duplicate for an already-ingested hash and keeps only one file', async () => {
    const audio = fakeAudio();
    const sha = sha256Hex(audio);
    expect((await postBinary(audio, { 'X-File-SHA256': sha })).status).toBe(202);

    const again = await postBinary(audio, { 'X-File-SHA256': sha });
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ verified_sha256: sha, status: 'duplicate' });
    const { stored, temp } = await listStorage(t.storageDir);
    expect(stored).toHaveLength(1);
    expect(temp).toEqual([]);
    expect(t.memory.events).toHaveLength(1);
  });

  it.each([
    ['missing', {}, 'missing_sha256'],
    ['malformed', { 'X-File-SHA256': 'abc123' }, 'invalid_sha256'],
  ])('returns 400 when X-File-SHA256 is %s', async (_label, headers, error) => {
    const res = await postBinary(fakeAudio(), headers);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('returns 413 and removes the partial file when the stream exceeds the cap', async () => {
    const audio = fakeAudio('m4a', 70 * 1024);
    const res = await postBinary(audio, { 'X-File-SHA256': sha256Hex(audio) });
    expect(res.status).toBe(413);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('returns 413 up front when Content-Length exceeds the cap', async () => {
    const audio = fakeAudio('m4a', 128);
    const res = await postBinary(audio, {
      'X-File-SHA256': sha256Hex(audio),
      'Content-Length': String(10 * 1024 * 1024),
    });
    expect(res.status).toBe(413);
  });

  it('returns 415 for non-allowlisted media types', async () => {
    const res = await postBinary(fakeAudio(), {
      'Content-Type': 'video/quicktime',
      'X-File-SHA256': sha256Hex('x'),
    });
    expect(res.status).toBe(415);
  });

  it('returns 415 and cleans up when bytes do not match the declared format', async () => {
    const notAudio = Buffer.from('#!/bin/sh\nrm -rf /\n');
    const res = await postBinary(notAudio, { 'X-File-SHA256': sha256Hex(notAudio) });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: 'audio_format_mismatch' });
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('returns 400 for invalid metadata headers', async () => {
    const audio = fakeAudio();
    const res = await postBinary(audio, {
      'X-File-SHA256': sha256Hex(audio),
      'X-Privacy-Tier': 'secret',
    });
    expect(res.status).toBe(400);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('removes the stored file and returns 500 when persisting the event fails', async () => {
    vi.spyOn(t.memory, 'insertAudioEvent').mockRejectedValueOnce(new Error('db down'));
    const audio = fakeAudio();
    const res = await postBinary(audio, { 'X-File-SHA256': sha256Hex(audio) });
    expect(res.status).toBe(500);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });
});

describe('POST /api/ingest — multipart audio', () => {
  it('ignores the client filename for storage (no path traversal) and returns 202', async () => {
    const audio = fakeAudio();
    const sha = sha256Hex(audio);
    const res = await postMultipart(audio, sha, '../../../etc/cron.d/evil.m4a', (f) => {
      f.append('privacy_tier', 'personal_private');
    });
    expect(res.status).toBe(202);
    const { stored, temp } = await listStorage(t.storageDir);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(UUID_FILE);
    expect(temp).toEqual([]);
    expect(t.memory.events[0]).toMatchObject({
      sha256: sha,
      source_device: 'iPhone 18',
      privacy_tier: 'personal_private',
    });
  });

  it('returns 400 and deletes the temp file on hash mismatch', async () => {
    const res = await postMultipart(fakeAudio(), sha256Hex('tampered'));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'sha256_mismatch' });
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('rejects a second file part and cleans up', async () => {
    const audio = fakeAudio();
    const res = await postMultipart(audio, sha256Hex(audio), 'a.m4a', (f) => {
      f.append('file', new Blob([new Uint8Array(audio)]), 'b.m4a');
    });
    expect(res.status).toBe(400);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('rejects a form without a file part', async () => {
    const form = new FormData();
    form.append('source_device', 'iPhone');
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'X-File-SHA256': sha256Hex('x') },
      body: form,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'missing_file' });
  });

  it('rejects a non-allowlisted file extension', async () => {
    const audio = fakeAudio();
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(audio)], { type: 'application/x-sh' }),
      'payload.sh',
    );
    const res = await t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'X-File-SHA256': sha256Hex(audio) },
      body: form,
    });
    expect(res.status).toBe(415);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });

  it('returns 413 and cleans up an oversized file part', async () => {
    const audio = fakeAudio('m4a', 70 * 1024);
    const res = await postMultipart(audio, sha256Hex(audio));
    expect(res.status).toBe(413);
    expect(await listStorage(t.storageDir)).toEqual({ stored: [], temp: [] });
  });
});
