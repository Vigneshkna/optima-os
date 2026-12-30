import {
  BaseEdge,
  EdgeLabelRenderer,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';

export interface OptimaFlowEdgeData extends Record<string, unknown> {
  relation: string;
  isHighlighted: boolean;
  isDimmed: boolean;
}

export type OptimaFlowEdgeType = Edge<OptimaFlowEdgeData, 'optimaEdge'>;

export function OptimaFlowEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  data,
}: EdgeProps<OptimaFlowEdgeType>) {
  const [edgePath, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 0,
  });

  const isHighlighted = data?.isHighlighted === true;
  const isDimmed = data?.isDimmed === true;
  const relationLabel = (data?.relation ?? '').replace(/_/g, ' ');

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        {...(markerEnd !== undefined ? { markerEnd } : {})}
        style={{
          stroke: isHighlighted ? '#2196F3' : '#000000',
          strokeWidth: isHighlighted ? 4 : 3,
          opacity: isDimmed ? 0.25 : 1,
        }}
      />
      {relationLabel !== '' && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'none',
              opacity: isDimmed ? 0.35 : 1,
            }}
            className={`border-2 border-nb-black px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
              isHighlighted ? 'bg-nb-blue text-nb-black' : 'bg-nb-white text-nb-black'
            }`}
          >
            {relationLabel}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
