import { renderVault, selectDelta } from '@optima/exporter';
import type { Hono } from 'hono';
import { z } from 'zod';
import { requireScope } from '../auth/middleware.ts';
import { issuesOf } from '../ingest/schemas.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';

export const HELUMI_CURSOR_KEY = 'obsidian_helumi';
/**
 * The next cursor trails the render start so rows committed by transactions that began before
 * the snapshot (their `updated_at` is their transaction start) are re-sent rather than missed.
 * Writes are idempotent, so the overlap only costs a few re-sent files.
 */
export const DELTA_OVERLAP_MS = 5 * 60 * 1000;

const deltaQuerySchema = z.strictObject({
  since: z.iso.datetime({ offset: true }).optional(),
});

/**
 * `GET /api/export/delta?since=<iso>` — Obsidian notes (and the JSON backup) changed after
 * `since`, rendered only from tiers the token holds. Omitting `since` returns the full vault.
 */
export function registerExportRoutes(app: Hono<AppEnv>, deps: ServiceDeps): void {
  app.get('/api/export/delta', requireScope('export'), async (c) => {
    const parsed = deltaQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: 'invalid_request', issues: issuesOf(parsed.error) }, 400);
    }
    const since = parsed.data.since === undefined ? undefined : new Date(parsed.data.since);
    const { tiers } = c.var.auth;
    const startedAt = deps.now();

    if (tiers.length > 0) deps.policyGuard.assertAllowed(tiers, 'local');
    const snapshot =
      tiers.length > 0 ? await deps.store.loadGraph(tiers) : { nodes: [], edges: [] };
    const vault = renderVault(snapshot, deps.cipher, {
      tiers,
      timeZone: deps.timeZone,
      now: startedAt,
    });
    for (const id of vault.skipped)
      deps.logger.error(`[export] could not decrypt node ${id}; aborting delta`);
    if (vault.skipped.length > 0) return c.json({ error: 'export_incomplete' }, 500);
    const files = selectDelta(vault.files, since);

    const trailing = startedAt.getTime() - DELTA_OVERLAP_MS;
    const cursor = new Date(Math.max(trailing, since?.getTime() ?? trailing)).toISOString();
    await deps.store.setSyncCursor(HELUMI_CURSOR_KEY, cursor);

    return c.json({
      cursor,
      since: since?.toISOString() ?? null,
      full: since === undefined,
      files: files.map((f) => ({
        path: f.path,
        content: f.content,
        node_id: f.node_id,
        modified_at: f.modified_at.toISOString(),
      })),
    });
  });
}
