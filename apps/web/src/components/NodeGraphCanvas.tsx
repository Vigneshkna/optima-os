import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type EdgeTypes,
  type NodeTypes,
  type ReactFlowInstance,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { computeFlowLayout } from '../lib/flowLayout.ts';
import { NODE_TYPE_META } from '../lib/node-meta.ts';
import { useMediaQuery } from '../lib/use-media-query.ts';
import type { GraphEdge, GraphNode } from '../types.ts';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { OptimaFlowEdge, type OptimaFlowEdgeType } from './OptimaFlowEdge.tsx';
import { OptimaFlowNode, type OptimaFlowNodeType } from './OptimaFlowNode.tsx';

export interface NodeGraphCanvasProps {
  nodes: readonly GraphNode[];
  edges: readonly GraphEdge[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  /** Offered in the crash fallback so the Accessible List View stays usable. */
  onFallbackToList?: () => void;
}

const NODE_TYPES: NodeTypes = {
  optimaNode: OptimaFlowNode,
};

const EDGE_TYPES: EdgeTypes = {
  optimaEdge: OptimaFlowEdge,
};

export function NodeGraphCanvas({ onFallbackToList, ...stageProps }: NodeGraphCanvasProps) {
  return (
    <ErrorBoundary
      fallback={(reset) => (
        <div
          role="alert"
          className="card card-white flex min-h-[460px] flex-col items-center justify-center p-6 text-center"
        >
          <p className="text-base font-bold text-nb-black">The graph view failed to render.</p>
          <p className="mt-2 text-sm text-nb-black">
            Your nodes are intact. Retry the graph or browse them in the Accessible List View.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={reset} className="button px-4 py-2 text-xs uppercase">
              Retry Graph
            </button>
            {onFallbackToList && (
              <button
                type="button"
                onClick={onFallbackToList}
                className="button button-primary px-4 py-2 text-xs uppercase"
              >
                Open List View
              </button>
            )}
          </div>
        </div>
      )}
    >
      <FlowStage {...stageProps} />
    </ErrorBoundary>
  );
}

function FlowStage({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
}: Omit<NodeGraphCanvasProps, 'onFallbackToList'>) {
  const prefersReducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)', false);
  const instanceRef = useRef<ReactFlowInstance<OptimaFlowNodeType, OptimaFlowEdgeType> | null>(
    null,
  );
  const userPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());

  const neighborIds = useMemo(() => {
    const neighbors = new Set<string>();
    if (!selectedNodeId) return neighbors;
    neighbors.add(selectedNodeId);
    for (const edge of edges) {
      if (edge.source_id === selectedNodeId) neighbors.add(edge.target_id);
      if (edge.target_id === selectedNodeId) neighbors.add(edge.source_id);
    }
    return neighbors;
  }, [edges, selectedNodeId]);

  const layoutPositions = useMemo(() => computeFlowLayout(nodes), [nodes]);

  const computedFlowNodes = useMemo<OptimaFlowNodeType[]>(() => {
    return nodes.map((node) => {
      const saved = userPositionsRef.current.get(node.id);
      const position = saved ?? layoutPositions.get(node.id) ?? { x: 48, y: 48 };
      const isSelected = node.id === selectedNodeId;
      const isDimmed = selectedNodeId !== null && !neighborIds.has(node.id);
      return {
        id: node.id,
        type: 'optimaNode',
        position,
        selected: isSelected,
        data: {
          graphNode: node,
          isSelected,
          isDimmed,
          onSelect: onSelectNode,
        },
      };
    });
  }, [layoutPositions, neighborIds, nodes, onSelectNode, selectedNodeId]);

  const computedFlowEdges = useMemo<OptimaFlowEdgeType[]>(() => {
    const nodeIds = new Set(nodes.map((n) => n.id));
    return edges
      .filter((e) => nodeIds.has(e.source_id) && nodeIds.has(e.target_id))
      .map((edge) => {
        const isHighlighted =
          selectedNodeId !== null &&
          (edge.source_id === selectedNodeId || edge.target_id === selectedNodeId);
        const isDimmed = selectedNodeId !== null && !isHighlighted;
        return {
          id: edge.id,
          type: 'optimaEdge',
          source: edge.source_id,
          target: edge.target_id,
          animated: isHighlighted && !prefersReducedMotion,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: isHighlighted ? '#2196F3' : '#000000',
            width: 18,
            height: 18,
          },
          data: {
            relation: edge.relation,
            isHighlighted,
            isDimmed,
          },
        };
      });
  }, [edges, nodes, prefersReducedMotion, selectedNodeId]);

  const [flowNodes, setFlowNodes, onNodesChange] =
    useNodesState<OptimaFlowNodeType>(computedFlowNodes);
  const [flowEdges, setFlowEdges, onEdgesChange] =
    useEdgesState<OptimaFlowEdgeType>(computedFlowEdges);

  useEffect(() => {
    setFlowNodes(computedFlowNodes);
  }, [computedFlowNodes, setFlowNodes]);

  useEffect(() => {
    setFlowEdges(computedFlowEdges);
  }, [computedFlowEdges, setFlowEdges]);

  const handleNodeDragStop = useCallback((_event: unknown, node: OptimaFlowNodeType) => {
    userPositionsRef.current.set(node.id, { x: node.position.x, y: node.position.y });
  }, []);

  const handleResetLayout = useCallback(() => {
    userPositionsRef.current.clear();
    const fresh = computeFlowLayout(nodes);
    setFlowNodes((current) =>
      current.map((n) => ({
        ...n,
        position: fresh.get(n.id) ?? { x: 48, y: 48 },
      })),
    );
    void instanceRef.current?.fitView({
      padding: 0.2,
      duration: prefersReducedMotion ? 0 : 200,
    });
  }, [nodes, prefersReducedMotion, setFlowNodes]);

  const minimapNodeColor = useCallback((node: OptimaFlowNodeType) => {
    const graphNode = node.data.graphNode;
    if (graphNode.locked) return '#FFFFFF';
    return NODE_TYPE_META[graphNode.type].color;
  }, []);

  if (nodes.length === 0) {
    return (
      <div className="card card-white flex min-h-[460px] flex-col items-center justify-center p-6 text-center">
        <p className="text-base font-bold text-nb-black">No nodes match your current filter.</p>
        <p className="mt-2 text-sm text-nb-black">
          Clear the search bar or capture a new idea, task, or note.
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="node-graph-canvas"
      className="relative h-[65vh] min-h-[460px] w-full overflow-hidden border-4 border-nb-black bg-nb-paper shadow-[8px_8px_0_#000000] lg:h-[calc(100vh-220px)]"
    >
      <ReactFlow<OptimaFlowNodeType, OptimaFlowEdgeType>
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={handleNodeDragStop}
        onNodeClick={(_event, node) => {
          onSelectNode(node.id);
        }}
        onInit={(instance) => {
          instanceRef.current = instance;
        }}
        // Each node exposes one keyboard stop (its inner button); wrappers/edges stay out of the tab order.
        nodesFocusable={false}
        edgesFocusable={false}
        nodesConnectable={false}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        proOptions={{ hideAttribution: true }}
        minZoom={0.25}
        maxZoom={2}
      >
        <Background variant={BackgroundVariant.Dots} color="#000000" gap={24} size={1.5} />
        <Controls showInteractive={false} />
        <MiniMap
          nodeColor={minimapNodeColor}
          nodeStrokeColor="#000000"
          nodeStrokeWidth={3}
          maskColor="rgba(255, 251, 235, 0.7)"
        />
      </ReactFlow>

      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        <button
          type="button"
          aria-label="Reset graph layout"
          onClick={handleResetLayout}
          className="button button-primary min-h-[44px] px-3 py-2 text-xs uppercase"
        >
          Reset Layout
        </button>
      </div>

      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2 border-3 border-nb-black bg-nb-white px-3 py-1.5 font-mono text-[11px] font-bold text-nb-black uppercase shadow-[4px_4px_0_#000000]">
        <span className="highlight">{nodes.length} NODES</span>
        <span aria-hidden="true">/</span>
        <span>{edges.length} EDGES</span>
        <span className="hidden sm:inline">/ DRAG OR TAP TO INSPECT</span>
      </div>
    </div>
  );
}
