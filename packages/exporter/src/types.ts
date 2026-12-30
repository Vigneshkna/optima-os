import type { EdgeRow, NodeRow, PrivacyTier } from '@optima/core-schema';

/** A `nodes` row exactly as stored (sensitive tiers still sealed); embeddings are never exported. */
export type GraphNode = Omit<NodeRow, 'embedding'>;

export type GraphEdge = EdgeRow;

/** Tier-filtered read of the graph. Encrypted nodes are still sealed at this point. */
export interface GraphSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** One file of the rendered vault, addressed by a validated vault-relative POSIX path. */
export interface VaultFile {
  path: string;
  content: string;
  /** Node rendered into this file (`null` for the JSON backup). Lets sync clients follow renames. */
  node_id: string | null;
  /** Latest change among every node/edge that contributed to this file. */
  modified_at: Date;
}

export interface ExportBatch {
  files: readonly VaultFile[];
  /** ISO timestamp the batch was rendered at; becomes the next `since` cursor. */
  cursor: string;
  /** True when `files` is the complete vault (not a delta), so stale exported notes may be pruned. */
  full: boolean;
}

export interface ExportResult {
  written: number;
  pruned: number;
  committed: boolean;
  commit?: string;
}

/** Destination for rendered vault files (Git repo, local folder, cloud drive, ...). */
export interface ExportAdapter {
  readonly name: string;
  write(batch: ExportBatch): Promise<ExportResult>;
}

export interface RenderOptions {
  /** Tiers the caller is authorized for; everything else is excluded and never decrypted. */
  tiers: readonly PrivacyTier[];
  /** IANA zone used to derive note dates. */
  timeZone: string;
  /** Render time, recorded in the backup. */
  now: Date;
}
