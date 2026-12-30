import { useMemo, useState } from 'react';
import {
  extractUnassignedSpeakers,
  isEncryptedTier,
  NODE_TYPE_META,
  PRIVACY_TIER_META,
} from '../lib/node-meta.ts';
import type { GraphEdge, GraphNode } from '../types.ts';
import { SafeMarkdown } from './SafeMarkdown.tsx';

export interface NodeDetailDrawerProps {
  node: GraphNode | null;
  allNodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  variant?: 'overlay' | 'docked';
  rewardPulse?: boolean;
  onClose: () => void;
  onSelectNode: (nodeId: string) => void;
  onRequestSpeakerRename: (meeting: GraphNode, label: string) => void;
}

function formatIsoDate(iso: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function NodeDetailDrawer({
  node,
  allNodes,
  edges,
  variant = 'overlay',
  rewardPulse = false,
  onClose,
  onSelectNode,
  onRequestSpeakerRename,
}: NodeDetailDrawerProps) {
  const [customSpeakerNumber, setCustomSpeakerNumber] = useState('1');

  const neighbors = useMemo(() => {
    if (!node) return [];
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const items: { edge: GraphEdge; target: GraphNode; direction: 'out' | 'in' }[] = [];
    for (const edge of edges) {
      if (edge.source_id === node.id) {
        const target = byId.get(edge.target_id);
        if (target) items.push({ edge, target, direction: 'out' });
      } else if (edge.target_id === node.id) {
        const target = byId.get(edge.source_id);
        if (target) items.push({ edge, target, direction: 'in' });
      }
    }
    return items;
  }, [node, allNodes, edges]);

  const unassignedSpeakers = useMemo(() => (node ? extractUnassignedSpeakers(node) : []), [node]);

  if (!node) {
    if (variant === 'docked') {
      return (
        <aside
          aria-label="Node inspector placeholder"
          className="card card-white flex h-full min-h-[460px] flex-col justify-between"
        >
          <div>
            <span className="tag text-[10px]">NODE INSPECTOR</span>
            <h2 className="mt-4 text-xl font-bold leading-snug text-nb-black">
              Select any node to inspect its context.
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-nb-black">
              Click a meeting, task, idea, or person on the graph or in the list to read its MoM,
              verify provenance, rename speakers in 1 tap, or traverse 1-hop links.
            </p>
          </div>
          <div className="border-t-4 border-nb-black pt-4 font-mono text-xs font-bold tracking-wider text-nb-black uppercase">
            {allNodes.length} NODES · {edges.length} EDGES READY
          </div>
        </aside>
      );
    }
    return null;
  }

  const typeMeta = NODE_TYPE_META[node.type];
  const tierMeta = PRIVACY_TIER_META[node.privacy_tier];
  const isLocked = node.locked === true;
  const encryptedTier = isEncryptedTier(node.privacy_tier);

  const containerClass =
    variant === 'docked'
      ? 'card card-white h-full min-w-0 overflow-y-auto'
      : 'fixed inset-x-0 bottom-0 z-30 max-h-[84dvh] min-w-0 overflow-y-auto border-t-4 border-nb-black bg-nb-white p-5 text-nb-black safe-bottom';

  return (
    <aside
      aria-label="Node details"
      data-testid="node-detail-drawer"
      data-pulse={rewardPulse ? 'true' : undefined}
      className={containerClass}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-bold">
            <span className={`px-2 py-0.5 uppercase ${typeMeta.badgeClass}`}>{typeMeta.label}</span>
            <span className={`px-2 py-0.5 uppercase ${tierMeta.badgeClass}`}>
              {isLocked || encryptedTier ? 'SEALED · ' : ''}
              {tierMeta.label}
            </span>
            <span className="border-2 border-nb-black bg-nb-paper px-2 py-0.5 text-nb-black uppercase">
              {node.status}
            </span>
          </div>
          <h2 className="mt-3 break-words text-lg font-bold leading-snug text-nb-black [overflow-wrap:anywhere]">
            {node.title}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close node details"
          className="button min-h-[44px] min-w-[44px] shrink-0 px-3 py-2 font-mono text-xs uppercase"
        >
          Close
        </button>
      </div>

      {isLocked && (
        <div
          role="status"
          className="mt-4 border-4 border-nb-black bg-nb-paper p-3.5 text-xs text-nb-black shadow-[4px_4px_0_#000000]"
        >
          <p className="tag text-[10px]">LOCKED ENCRYPTED TIER</p>
          <p className="mt-2 leading-relaxed text-nb-black">
            Your active Bearer token does not include the{' '}
            <code className="border-2 border-nb-black bg-nb-yellow px-1 py-0.5 font-mono font-bold text-nb-black">
              tier:{node.privacy_tier}
            </code>{' '}
            scope. Decrypted content stays sealed on the server.
          </p>
        </div>
      )}

      {!isLocked && (
        <section className="mt-4">
          <h3 className="tag text-[10px]">
            {node.type === 'meeting' ? 'MINUTES OF MEETING / NOTES' : 'CONTENT'}
          </h3>
          {node.content_md ? (
            <div className="mt-2.5 border-3 border-nb-black bg-nb-paper p-4">
              <SafeMarkdown content={node.content_md} />
            </div>
          ) : (
            <p className="mt-2.5 border-3 border-nb-black bg-nb-paper p-3.5 text-xs text-nb-black">
              Summary metadata only. Open the Obsidian vault backup or full transcript for complete
              markdown content.
            </p>
          )}
        </section>
      )}

      {node.type === 'meeting' && !isLocked && (
        <section className="mt-5 border-4 border-nb-black bg-nb-yellow p-4 text-nb-black shadow-[4px_4px_0_#000000]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="tag text-[10px]">SPEAKER REASSIGNMENT</h3>
            <span className="font-mono text-[10px] font-bold text-nb-black uppercase">
              1-TAP RENAME
            </span>
          </div>
          {unassignedSpeakers.length > 0 ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {unassignedSpeakers.map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    onRequestSpeakerRename(node, label);
                  }}
                  className="button min-h-[44px] px-3.5 py-2 font-mono text-xs uppercase"
                >
                  Rename {label}
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label
                htmlFor="manual-speaker-num"
                className="font-mono text-xs font-bold text-nb-black"
              >
                Speaker #
              </label>
              <input
                id="manual-speaker-num"
                type="number"
                min={1}
                max={99}
                value={customSpeakerNumber}
                onChange={(e) => {
                  setCustomSpeakerNumber(e.target.value);
                }}
                className="input min-h-[44px] w-20 px-2.5 py-2 text-base md:text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  const n = Number.parseInt(customSpeakerNumber, 10);
                  const safeNum = Number.isInteger(n) && n >= 1 && n <= 999 ? n : 1;
                  onRequestSpeakerRename(node, `Speaker ${safeNum}`);
                }}
                className="button min-h-[44px] px-3.5 py-2 font-mono text-xs uppercase"
              >
                Rename Speaker
              </button>
            </div>
          )}
        </section>
      )}

      <section className="mt-5">
        <h3 className="tag text-[10px]">1-HOP CONNECTED NODES ({neighbors.length})</h3>
        {neighbors.length === 0 ? (
          <p className="mt-2 text-xs text-nb-black">No linked nodes in the current graph view.</p>
        ) : (
          <ul className="mt-2.5 flex flex-wrap gap-2">
            {neighbors.map(({ edge, target, direction }) => {
              const targetMeta = NODE_TYPE_META[target.type];
              return (
                <li key={edge.id} className="max-w-full">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectNode(target.id);
                    }}
                    className="nb-focus inline-flex min-h-[44px] max-w-full items-center gap-2 border-3 border-nb-black bg-nb-paper px-3 py-2 text-xs font-bold text-nb-black shadow-[3px_3px_0_#000000] hover:bg-nb-yellow"
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 border border-nb-black"
                      style={{ backgroundColor: targetMeta.color }}
                      aria-hidden="true"
                    />
                    <span className="max-w-[160px] truncate">{target.title}</span>
                    <span className="shrink-0 font-mono text-[10px] uppercase">
                      {direction === 'out' ? `→ ${edge.relation}` : `← ${edge.relation}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-5 border-t-4 border-nb-black pt-4">
        <h3 className="tag text-[10px]">PROVENANCE</h3>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs text-nb-black">
          <div>
            <dt className="font-mono text-[10px] font-bold uppercase">Created by</dt>
            <dd className="mt-0.5 font-mono font-bold">{node.created_by}</dd>
          </div>
          <div>
            <dt className="font-mono text-[10px] font-bold uppercase">Confidence</dt>
            <dd className="mt-0.5 font-mono font-bold">
              <span className="highlight">{Math.round(node.confidence * 100)}%</span>
            </dd>
          </div>
          <div>
            <dt className="font-mono text-[10px] font-bold uppercase">Valid from</dt>
            <dd className="mt-0.5">{formatIsoDate(node.valid_from)}</dd>
          </div>
          <div>
            <dt className="font-mono text-[10px] font-bold uppercase">Valid to</dt>
            <dd className="mt-0.5">{formatIsoDate(node.valid_to)}</dd>
          </div>
        </dl>
      </section>
    </aside>
  );
}
