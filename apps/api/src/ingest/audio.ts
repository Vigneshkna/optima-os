import { randomUUID } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { Context } from 'hono';
import type { PrivacyTier } from '@optima/core-schema';
import { forbiddenTier, hasTier } from '../auth/middleware.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';
import {
  extensionForFilename,
  extensionForMime,
  sniffAudio,
  type AudioExtension,
} from './audio-format.ts';
import { MultipartError, parseMultipartAudio } from './multipart.ts';
import { audioMetaSchema, issuesOf, sha256Schema } from './schemas.ts';
import { streamToTempFile, UploadTooLargeError, type StreamedUpload } from './upload.ts';

export const RAW_AUDIO_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Allowance for boundaries, part headers, and metadata fields on top of the file cap. */
export const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;

/** Raised from the multipart field hook when the declared tier is outside the token's scope. */
class TierOutOfScopeError extends Error {
  override name = 'TierOutOfScopeError';
  readonly tier: PrivacyTier;
  constructor(tier: PrivacyTier) {
    super('privacy tier outside token scope');
    this.tier = tier;
  }
}
const META_FIELDS = ['source_device', 'privacy_tier', 'event_type'] as const;

function headerMeta(c: Context<AppEnv>): Record<string, string> {
  const meta: Record<string, string> = {};
  const headers = {
    source_device: 'X-Source-Device',
    privacy_tier: 'X-Privacy-Tier',
    event_type: 'X-Event-Type',
  } as const;
  for (const field of META_FIELDS) {
    const value = c.req.header(headers[field]);
    if (value !== undefined) meta[field] = value;
  }
  return meta;
}

function uploadErrorResponse(c: Context<AppEnv>, error: unknown, maxBytes: number) {
  if (error instanceof UploadTooLargeError) {
    return c.json({ error: 'payload_too_large', max_bytes: maxBytes }, 413);
  }
  if (error instanceof MultipartError) return c.json({ error: error.code }, 400);
  if (error instanceof TierOutOfScopeError) return forbiddenTier(c, error.tier);
  throw error;
}

/**
 * Binary or multipart audio ingest (SPEC §6). The body is streamed to a temp file while hashed;
 * every non-success exit deletes it. Only a verified, sniffed file is renamed to `<uuid>.<ext>`.
 */
export async function handleAudioIngest(c: Context<AppEnv>, deps: ServiceDeps): Promise<Response> {
  const rawClaim = c.req.header('X-File-SHA256');
  const claim = sha256Schema.safeParse(rawClaim);
  if (!claim.success) {
    return c.json({ error: rawClaim === undefined ? 'missing_sha256' : 'invalid_sha256' }, 400);
  }

  const { storageDir, maxUploadBytes } = deps.audio;
  const contentType = c.req.header('Content-Type') ?? '';
  const isMultipart = contentType.toLowerCase().startsWith('multipart/form-data');
  const declared = Number(c.req.header('Content-Length') ?? NaN);
  const limit = maxUploadBytes + (isMultipart ? MULTIPART_OVERHEAD_BYTES : 0);
  if (Number.isFinite(declared) && declared > limit) {
    return c.json({ error: 'payload_too_large', max_bytes: maxUploadBytes }, 413);
  }

  const fromHeaders = headerMeta(c);
  let upload: StreamedUpload;
  let ext: AudioExtension | null;
  let rawMeta: Record<string, string> = fromHeaders;
  const body = c.req.raw.body;

  if (!isMultipart) {
    ext = extensionForMime(contentType);
    if (!ext) return c.json({ error: 'unsupported_media_type' }, 415);
    const early = audioMetaSchema.safeParse(fromHeaders);
    if (!early.success)
      return c.json({ error: 'invalid_metadata', issues: issuesOf(early.error) }, 400);
    // Refuse out-of-scope tiers before accepting a single byte.
    if (!hasTier(c, early.data.privacy_tier)) return forbiddenTier(c, early.data.privacy_tier);
    if (!body) return c.json({ error: 'empty_upload' }, 400);
    try {
      upload = await streamToTempFile(Readable.fromWeb(body as NodeWebReadableStream<Uint8Array>), {
        storageDir,
        maxBytes: maxUploadBytes,
      });
    } catch (error) {
      return uploadErrorResponse(c, error, maxUploadBytes);
    }
  } else {
    if (fromHeaders.privacy_tier !== undefined) {
      const tier = audioMetaSchema.shape.privacy_tier.safeParse(fromHeaders.privacy_tier);
      if (tier.success && !hasTier(c, tier.data)) return forbiddenTier(c, tier.data);
    }
    try {
      const parsed = await parseMultipartAudio(c.req.raw, {
        storageDir,
        maxBytes: maxUploadBytes,
        maxTotalBytes: maxUploadBytes + MULTIPART_OVERHEAD_BYTES,
        onField: (name, value) => {
          if (name !== 'privacy_tier') return;
          const tier = audioMetaSchema.shape.privacy_tier.safeParse(value);
          if (tier.success && !hasTier(c, tier.data)) throw new TierOutOfScopeError(tier.data);
        },
      });
      upload = parsed.upload;
      ext = extensionForFilename(parsed.filename) ?? extensionForMime(parsed.mimeType);
      const fieldMeta = Object.fromEntries(
        META_FIELDS.flatMap((f) => (parsed.fields[f] === undefined ? [] : [[f, parsed.fields[f]]])),
      ) as Record<string, string>;
      rawMeta = { ...fromHeaders, ...fieldMeta };
    } catch (error) {
      return uploadErrorResponse(c, error, maxUploadBytes);
    }
  }

  try {
    const meta = audioMetaSchema.safeParse(rawMeta);
    if (!meta.success)
      return c.json({ error: 'invalid_metadata', issues: issuesOf(meta.error) }, 400);
    if (!hasTier(c, meta.data.privacy_tier)) return forbiddenTier(c, meta.data.privacy_tier);
    if (upload.bytes === 0) return c.json({ error: 'empty_upload' }, 400);
    if (upload.sha256 !== claim.data) return c.json({ error: 'sha256_mismatch' }, 400);
    if (!ext) return c.json({ error: 'unsupported_media_type' }, 415);
    if (sniffAudio(upload.head) !== ext) return c.json({ error: 'audio_format_mismatch' }, 415);

    // The stored name is server-generated; client filenames never reach the filesystem.
    const finalPath = path.join(storageDir, `${randomUUID()}.${ext}`);
    await rename(upload.tmpPath, finalPath);
    try {
      const result = await deps.store.insertAudioEvent({
        sha256: upload.sha256,
        source_device: meta.data.source_device,
        event_type: meta.data.event_type,
        privacy_tier: meta.data.privacy_tier,
        raw_path: finalPath,
        raw_expires_at: new Date(deps.now().getTime() + RAW_AUDIO_TTL_MS),
      });
      if (!result.inserted) {
        await rm(finalPath, { force: true });
        return c.json({ verified_sha256: upload.sha256, status: 'duplicate' }, 200);
      }
      return c.json({ verified_sha256: upload.sha256, event_id: result.id, status: 'queued' }, 202);
    } catch (error) {
      await rm(finalPath, { force: true });
      throw error;
    }
  } finally {
    // No-op once renamed; otherwise removes the rejected temp file.
    await rm(upload.tmpPath, { force: true });
  }
}
