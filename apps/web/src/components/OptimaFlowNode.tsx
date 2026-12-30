import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { isEncryptedTier, NODE_TYPE_META } from '../lib/node-meta.ts';
import type { GraphNode } from '../types.ts';

export interface OptimaFlowNodeData extends Record<string, unknown> {
  graphNode: GraphNode;
  isSelected: boolean;
  isDimmed: boolean;
  onSelect: (id: string) => void;
}

export type OptimaFlowNodeType = Node<OptimaFlowNodeData, 'optimaNode'>;

function formatShortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function OptimaFlowNode({ data }: NodeProps<OptimaFlowNodeType>) {
  const { graphNode, isSelected, isDimmed, onSelect } = data;
  const meta = NODE_TYPE_META[graphNode.type];
  const isLocked = graphNode.locked === true;
  const isEncrypted = isEncryptedTier(graphNode.privacy_tier);
  const isDarkNode = graphNode.type === 'day_node' && !isLocked;

  const backgroundColor = isLocked ? '#FFFFFF' : meta.color;
  const textColor = isLocked ? '#000000' : meta.textColor;
  const borderWidth = isLocked ? 3 : meta.borderWidth;
  const tagText = isLocked ? 'LOCKED' : meta.tagLabel;

  return (
    <div
      data-testid={`flow-node-${graphNode.id}`}
      data-node-type={graphNode.type}
      style={{
        backgroundColor,
        color: textColor,
        borderWidth: `${borderWidth}px`,
        opacity: isDimmed ? 0.35 : 1,
      }}
      className={`flow-node relative text-left ${isSelected ? 'flow-node-selected' : ''}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        aria-label={`Connect into ${graphNode.title}`}
      />

      <button
        type="button"
        onClick={() => {
          onSelect(graphNode.id);
        }}
        className="nb-focus block w-full cursor-pointer text-left"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={
              isDarkNode
                ? 'inline-block border-2 border-nb-white bg-nb-yellow px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-nb-black uppercase'
                : 'tag px-1.5 py-0.5 text-[10px] tracking-wider'
            }
          >
            {tagText}
          </span>

          {(isLocked || isEncrypted) && (
            <span
              role="img"
              aria-label={
                isLocked
                  ? `Encrypted ${graphNode.privacy_tier} record out of scope`
                  : `Encrypted ${graphNode.privacy_tier} record`
              }
              title={isLocked ? 'Locked encrypted record' : 'Encrypted at rest'}
              className="inline-flex items-center border-2 border-nb-black bg-nb-white px-1 py-0.5 text-[10px] font-bold text-nb-black"
            >
              <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect x="3" y="7" width="10" height="7" stroke="#000000" strokeWidth="2" />
                <path d="M5 7V5a3 3 0 0 1 6 0v2" stroke="#000000" strokeWidth="2" />
              </svg>
            </span>
          )}
        </div>

        <p className="mt-2 line-clamp-2 break-words text-sm font-bold leading-tight [overflow-wrap:anywhere]">
          {graphNode.title}
        </p>

        <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[10px] font-bold uppercase">
          <span>{formatShortDate(graphNode.updated_at)}</span>
          <span>{Math.round(graphNode.confidence * 100)}%</span>
        </div>
      </button>

      <Handle
        type="source"
        position={Position.Right}
        aria-label={`Connect from ${graphNode.title}`}
      />
    </div>
  );
}
