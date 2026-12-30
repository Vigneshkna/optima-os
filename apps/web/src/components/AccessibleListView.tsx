import { useMemo } from 'react';
import { isEncryptedTier, NODE_TYPE_META, PRIVACY_TIER_META } from '../lib/node-meta.ts';
import type { GraphEdge, GraphNode } from '../types.ts';

export interface AccessibleListViewProps {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
}

export function AccessibleListView({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
}: AccessibleListViewProps) {
  const linkCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const visible = new Set(nodes.map((n) => n.id));
    for (const edge of edges) {
      // Match the graph canvas: only count links whose both endpoints are in the current view.
      if (!visible.has(edge.source_id) || !visible.has(edge.target_id)) continue;
      counts.set(edge.source_id, (counts.get(edge.source_id) ?? 0) + 1);
      counts.set(edge.target_id, (counts.get(edge.target_id) ?? 0) + 1);
    }
    return counts;
  }, [edges, nodes]);

  if (nodes.length === 0) {
    return (
      <div className="card card-white flex min-h-[380px] flex-col items-center justify-center p-6 text-center">
        <p className="text-base font-bold text-nb-black">No matching nodes</p>
        <p className="mt-1.5 text-xs text-nb-black">
          Try clearing your search query or node type filters.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="accessible-list-view"
      className="border-4 border-nb-black bg-nb-white shadow-[8px_8px_0_#000000]"
    >
      <ul role="list" aria-label="Knowledge graph nodes" className="divide-y-3 divide-nb-black">
        {nodes.map((node) => {
          const typeMeta = NODE_TYPE_META[node.type];
          const tierMeta = PRIVACY_TIER_META[node.privacy_tier];
          const isSelected = node.id === selectedNodeId;
          const connections = linkCounts.get(node.id) ?? 0;
          const sealLabel =
            node.locked === true
              ? 'LOCKED · '
              : isEncryptedTier(node.privacy_tier)
                ? 'SEALED · '
                : '';

          return (
            <li key={node.id}>
              <button
                type="button"
                onClick={() => {
                  onSelectNode(node.id);
                }}
                aria-current={isSelected ? 'true' : undefined}
                className={`nb-focus flex w-full items-start justify-between gap-3 px-5 py-4 text-left text-nb-black ${
                  isSelected ? 'bg-nb-yellow' : 'bg-nb-white hover:bg-nb-paper'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="inline-block h-3 w-3 shrink-0 border-2 border-nb-black"
                      style={{ backgroundColor: typeMeta.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-sm font-bold tracking-tight text-nb-black uppercase">
                      {node.title}
                    </span>
                    {!node.matched && (
                      <span className="border-2 border-nb-black bg-nb-paper px-1.5 py-0.5 font-mono text-[10px] font-bold text-nb-black uppercase">
                        1-hop
                      </span>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] font-bold">
                    <span className={`px-2 py-0.5 uppercase ${typeMeta.badgeClass}`}>
                      {typeMeta.label}
                    </span>
                    <span className={`px-2 py-0.5 uppercase ${tierMeta.badgeClass}`}>
                      {sealLabel}
                      {tierMeta.label}
                    </span>
                    <span className="text-nb-black uppercase">{node.status}</span>
                    <span className="text-nb-black">
                      {connections} {connections === 1 ? 'link' : 'links'}
                    </span>
                  </div>
                </div>
                <span className="tag shrink-0 font-mono text-xs">
                  {Math.round(node.confidence * 100)}%
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
