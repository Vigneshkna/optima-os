import { cors } from 'hono/cors';
import type { MiddlewareHandler } from 'hono';

export interface CorsOptions {
  /** Exact browser origins (scheme://host[:port]) allowed to call the API. */
  allowedOrigins: readonly string[];
  /** Also allow Cloudflare Pages preview deployments (`https://<branch>.optima-os.pages.dev`). */
  allowPagesPreviews: boolean;
}

const PAGES_PREVIEW_ORIGIN = /^https:\/\/[a-z0-9-]+\.optima-os\.pages\.dev$/;

/**
 * Must be mounted BEFORE Bearer auth: browsers send `OPTIONS` preflights without the
 * `Authorization` header, and this middleware answers them with `204` directly.
 * Unlisted origins get no `Access-Control-Allow-Origin`, so the browser blocks the response.
 */
export function optimaCors(options: CorsOptions): MiddlewareHandler {
  const allowed = new Set(options.allowedOrigins);
  return cors({
    origin: (origin) => {
      if (!origin) return null;
      if (allowed.has(origin)) return origin;
      if (options.allowPagesPreviews && PAGES_PREVIEW_ORIGIN.test(origin)) return origin;
      return null;
    },
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'X-File-SHA256'],
    maxAge: 86_400,
    // Bearer tokens, never cross-site cookies.
    credentials: false,
  });
}
