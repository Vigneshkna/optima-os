import { nodeTypeSchema, type NodeType } from '@optima/core-schema';
import { ScopedNodeOpener, scopeSnapshot, type GraphEdge, type OpenedNode } from '@optima/exporter';
import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { forbiddenTier, requireScope } from '../auth/middleware.ts';
import { issuesOf } from '../ingest/schemas.ts';
import { localDate } from '../lib/day.ts';
import {
  planSpeakerRename,
  SpeakerRenameError,
  speakerRenameSchema,
} from '../lib/speaker-rename.ts';
import { normalizeTitle } from '../lib/text.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';

export const graphQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(200).optional(),
  /** One or more comma-separated node types. */
  type: z
    .string()
    .transform((raw) =>
      raw
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t !== ''),
    )
    .pipe(z.array(nodeTypeSchema).min(1).max(12))
    .optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(500),
});

function aliasesOf(opened: OpenedNode): string[] {
  const raw = opened.payload.aliases;
  return Array.isArray(raw) ? raw.filter((a): a is string => typeof a === 'string') : [];
}

function edgeView(e: GraphEdge) {
  return {
    id: e.id,
    source_id: e.source_id,
    target_id: e.target_id,
    relation: e.relation,
    weight: e.weight,
    privacy_tier: e.privacy_tier,
    status: e.status,
    created_by: e.created_by,
    confidence: e.confidence,
    valid_from: e.valid_from.toISOString(),
    valid_to: e.valid_to?.toISOString() ?? null,
    created_at: e.created_at.toISOString(),
  };
}

/** `GET /api/graph` and `PATCH /api/nodes/:id/speaker`, both gated by the `graph` scope. */
export function registerGraphRoutes(app: Hono<AppEnv>, deps: ServiceDeps): void {
  app.get('/api/graph', requireScope('graph'), async (c) => {
    const parsed = graphQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return c.json({ error: 'invalid_request', issues: issuesOf(parsed.error) }, 400);
    }
    const { q, type, limit } = parsed.data;
    const { tiers } = c.var.auth;
    if (tiers.length === 0) return c.json({ nodes: [], edges: [], truncated: false });
    deps.policyGuard.assertAllowed(tiers, 'local');

    // Defense in depth: re-filter by scope even though the store already did.
    const snapshot = await deps.store.loadGraph(tiers);
    const scoped = scopeSnapshot(snapshot.nodes, snapshot.edges, tiers);
    const opener = new ScopedNodeOpener(deps.cipher, tiers);
    const opened = new Map<string, OpenedNode>();
    for (const node of scoped.nodes) {
      try {
        opened.set(node.id, opener.open(node));
      } catch {
        deps.logger.error(`[graph] could not decrypt node ${node.id}; skipped`);
      }
    }

    const types = type ? new Set<NodeType>(type) : null;
    const needle = q === undefined ? null : normalizeTitle(q);
    const isMatch = (o: OpenedNode) =>
      (types === null || types.has(o.node.type)) &&
      (needle === null ||
        [o.title, ...aliasesOf(o)].some((t) => normalizeTitle(t).includes(needle)));
    const byRecency = (a: OpenedNode, b: OpenedNode) =>
      b.node.updated_at.getTime() - a.node.updated_at.getTime();
    const matched = [...opened.values()].filter(isMatch).sort(byRecency);
    const filtered = types !== null || needle !== null;

    const chosen = new Map<string, { o: OpenedNode; matched: boolean }>();
    for (const o of matched) chosen.set(o.node.id, { o, matched: true });
    if (filtered) {
      // Include 1-hop neighbors so a search result renders with its context.
      for (const e of scoped.edges) {
        for (const [from, to] of [
          [e.source_id, e.target_id],
          [e.target_id, e.source_id],
        ] as const) {
          const neighbor = opened.get(to);
          if (chosen.get(from)?.matched === true && neighbor && !chosen.has(to)) {
            chosen.set(to, { o: neighbor, matched: false });
          }
        }
      }
    }
    const ordered = [...chosen.values()].sort((a, b) => Number(b.matched) - Number(a.matched));
    const kept = ordered.slice(0, limit);
    const keptIds = new Set(kept.map((k) => k.o.node.id));
    const nodes = kept.map(({ o, matched: isMatched }) => ({
      id: o.node.id,
      type: o.node.type,
      title: o.title,
      aliases: aliasesOf(o),
      privacy_tier: o.node.privacy_tier,
      status: o.node.status,
      created_by: o.node.created_by,
      confidence: o.node.confidence,
      valid_from: o.node.valid_from.toISOString(),
      valid_to: o.node.valid_to?.toISOString() ?? null,
      created_at: o.node.created_at.toISOString(),
      updated_at: o.node.updated_at.toISOString(),
      matched: isMatched,
    }));
    const edges = scoped.edges
      .filter((e) => keptIds.has(e.source_id) && keptIds.has(e.target_id))
      .map(edgeView);
    return c.json({ nodes, edges, truncated: ordered.length > kept.length });
  });

  app.patch(
    '/api/nodes/:id/speaker',
    requireScope('graph'),
    bodyLimit({ maxSize: 8 * 1024, onError: (c) => c.json({ error: 'payload_too_large' }, 413) }),
    async (c) => {
      const id = z.uuid().safeParse(c.req.param('id'));
      if (!id.success)
        return c.json(
          { error: 'invalid_request', issues: [{ path: 'id', message: 'must be a UUID' }] },
          400,
        );
      let raw: unknown;
      try {
        raw = await c.req.json();
      } catch {
        return c.json({ error: 'invalid_json' }, 400);
      }
      const parsed = speakerRenameSchema.safeParse(raw);
      if (!parsed.success) {
        return c.json({ error: 'invalid_request', issues: issuesOf(parsed.error) }, 400);
      }
      const { tiers } = c.var.auth;
      if (tiers.length === 0) return c.json({ error: 'not_found' }, 404);
      deps.policyGuard.assertAllowed(tiers, 'local');
      try {
        const result = await deps.store.renameSpeaker(id.data, tiers, (context) =>
          planSpeakerRename(context, parsed.data, {
            cipher: deps.cipher,
            tiers,
            day: localDate(deps.now(), deps.timeZone),
            encryptWorkConfidential: deps.encryptWorkConfidential === true,
          }),
        );
        // Meetings outside the token tiers are indistinguishable from missing ones.
        return result === null ? c.json({ error: 'not_found' }, 404) : c.json(result);
      } catch (error) {
        if (!(error instanceof SpeakerRenameError)) throw error;
        if (error.status === 403 && error.tier) return forbiddenTier(c, error.tier);
        return c.json({ error: error.code }, error.status);
      }
    },
  );
}
