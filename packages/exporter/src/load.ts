import type { PrivacyTier, Queryable } from '@optima/core-schema';
import type { GraphEdge, GraphNode, GraphSnapshot } from './types.ts';

const NODE_COLUMNS = `n.id, n.type, n.title, n.content_md, n.payload_json, n.is_encrypted,
  n.privacy_tier, n.status, n.created_by, n.confidence, n.valid_from, n.valid_to,
  n.external_ref, n.created_at, n.updated_at`;

/**
 * Reads every node of the given tiers and every edge whose own tier and both endpoints are within
 * them. Rows stay sealed; decryption happens later and only for authorized tiers. Run inside a
 * REPEATABLE READ transaction for a consistent snapshot.
 */
export async function loadGraph(
  db: Queryable,
  tiers: readonly PrivacyTier[],
): Promise<GraphSnapshot> {
  if (tiers.length === 0) return { nodes: [], edges: [] };
  const tierList = [...tiers];
  const nodes = await db.query<GraphNode>(
    `SELECT ${NODE_COLUMNS} FROM nodes n
      WHERE n.privacy_tier = ANY($1::privacy_tier[])
      ORDER BY n.created_at, n.id`,
    [tierList],
  );
  const edges = await db.query<GraphEdge>(
    `SELECT e.id, e.source_id, e.target_id, e.relation, e.weight, e.privacy_tier, e.status,
            e.created_by, e.confidence, e.valid_from, e.valid_to, e.created_at
       FROM edges e
       JOIN nodes s ON s.id = e.source_id
       JOIN nodes t ON t.id = e.target_id
      WHERE e.privacy_tier = ANY($1::privacy_tier[])
        AND s.privacy_tier = ANY($1::privacy_tier[])
        AND t.privacy_tier = ANY($1::privacy_tier[])
      ORDER BY e.created_at, e.id`,
    [tierList],
  );
  return { nodes: nodes.rows, edges: edges.rows };
}
