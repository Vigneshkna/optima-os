import type { JsonObject, PrivacyTier } from '@optima/core-schema';
import { nodeAad, openNode, type FieldCipher } from '@optima/privacy-router';
import type { GraphEdge, GraphNode } from './types.ts';

/** Thrown when code tries to open a node whose tier the caller's scope does not include. */
export class ExportScopeError extends Error {
  override name = 'ExportScopeError';
  readonly tier: PrivacyTier;

  constructor(tier: PrivacyTier) {
    super(`privacy tier "${tier}" is outside the authorized scope`);
    this.tier = tier;
  }
}

/** A node with its plaintext resolved for an authorized caller. */
export interface OpenedNode {
  node: GraphNode;
  title: string;
  content_md: string | null;
  payload: JsonObject;
}

/**
 * Decrypts nodes only for tiers the caller is authorized for. Out-of-scope tiers throw before
 * the cipher is ever touched, so a mis-filtered row can never leak plaintext.
 */
export class ScopedNodeOpener {
  readonly #cipher: FieldCipher;
  readonly #tiers: ReadonlySet<PrivacyTier>;

  constructor(cipher: FieldCipher, tiers: readonly PrivacyTier[]) {
    this.#cipher = cipher;
    this.#tiers = new Set(tiers);
  }

  allows(tier: PrivacyTier): boolean {
    return this.#tiers.has(tier);
  }

  open(node: GraphNode): OpenedNode {
    if (!this.allows(node.privacy_tier)) throw new ExportScopeError(node.privacy_tier);
    const { title, payload } = openNode(node, this.#cipher);
    const content_md =
      node.is_encrypted && node.content_md !== null
        ? this.#cipher.openText(node.content_md, nodeAad(node.id, 'content_md'))
        : node.content_md;
    return { node, title, content_md, payload };
  }
}

/** Keeps only in-scope nodes and edges whose own tier and both endpoints are in scope. */
export function scopeSnapshot(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  tiers: readonly PrivacyTier[],
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const allowed = new Set(tiers);
  const scopedNodes = nodes.filter((n) => allowed.has(n.privacy_tier));
  const ids = new Set(scopedNodes.map((n) => n.id));
  const scopedEdges = edges.filter(
    (e) => allowed.has(e.privacy_tier) && ids.has(e.source_id) && ids.has(e.target_id),
  );
  return { nodes: scopedNodes, edges: scopedEdges };
}
