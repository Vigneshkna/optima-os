import type { FieldCipher } from '@optima/privacy-router';
import { renderBackup } from './backup.ts';
import { VaultGraph } from './graph.ts';
import { renderNote } from './notes.ts';
import { ExportScopeError, ScopedNodeOpener, scopeSnapshot, type OpenedNode } from './scope.ts';
import type { GraphSnapshot, RenderOptions, VaultFile } from './types.ts';

export interface RenderedVault {
  /** Markdown notes followed by `_backups/optima-graph.json`. */
  files: VaultFile[];
  /** In-scope nodes that could not be decrypted (kept, still sealed, in the backup only). */
  skipped: string[];
}

/**
 * Renders the graph into Obsidian notes plus a restorable JSON backup. Nodes, edges, and links
 * outside `options.tiers` are dropped before any decryption happens.
 */
export function renderVault(
  snapshot: GraphSnapshot,
  cipher: FieldCipher,
  options: RenderOptions,
): RenderedVault {
  const scoped = scopeSnapshot(snapshot.nodes, snapshot.edges, options.tiers);
  const opener = new ScopedNodeOpener(cipher, options.tiers);
  const opened = new Map<string, OpenedNode>();
  const skipped: string[] = [];
  for (const node of scoped.nodes) {
    try {
      opened.set(node.id, opener.open(node));
    } catch (error) {
      if (error instanceof ExportScopeError) throw error;
      skipped.push(node.id);
    }
  }
  const graph = new VaultGraph(opened, scoped.edges, options.timeZone);
  const files: VaultFile[] = [];
  for (const node of opened.values()) {
    if (graph.pathOf(node.node.id)) files.push(renderNote(graph, node));
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  files.push(renderBackup(scoped, options.tiers, options.now));
  return { files, skipped };
}

/** Files changed strictly after `since` (all files when `since` is undefined). */
export function selectDelta(files: readonly VaultFile[], since: Date | undefined): VaultFile[] {
  if (since === undefined) return [...files];
  return files.filter((f) => f.modified_at.getTime() > since.getTime());
}
