import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requireScope } from '../auth/middleware.ts';
import { handleAudioIngest } from '../ingest/audio.ts';
import { handleQuickCapture } from '../ingest/quick-capture.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';

export const JSON_BODY_LIMIT_BYTES = 1024 * 1024;

const jsonLimit = bodyLimit({
  maxSize: JSON_BODY_LIMIT_BYTES,
  onError: (c) => c.json({ error: 'payload_too_large', max_bytes: JSON_BODY_LIMIT_BYTES }, 413),
});

function isJson(contentType: string | undefined): boolean {
  return /^application\/(?:[\w.+-]+\+)?json\b/i.test(contentType ?? '');
}

/** POST /api/ingest — JSON quick capture or binary/multipart audio, chosen by Content-Type. */
export function registerIngestRoutes(app: Hono<AppEnv>, deps: ServiceDeps): void {
  app.post(
    '/api/ingest',
    requireScope('ingest'),
    async (c, next) => (isJson(c.req.header('Content-Type')) ? jsonLimit(c, next) : next()),
    (c) =>
      isJson(c.req.header('Content-Type'))
        ? handleQuickCapture(c, deps)
        : handleAudioIngest(c, deps),
  );
}
