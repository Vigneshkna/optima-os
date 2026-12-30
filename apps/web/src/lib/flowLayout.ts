import type { GraphNode, NodeType } from '../types.ts';

export interface FlowPosition {
  x: number;
  y: number;
}

const LANE_ORDER: Record<NodeType, number> = {
  day_node: 0,
  meeting: 1,
  plan: 1,
  insight: 1,
  task: 2,
  idea: 2,
  project: 3,
  person: 3,
  tool_ref: 3,
  financial_entry: 4,
  wellbeing_log: 4,
  thought: 4,
};

const COLUMN_GAP = 300;
const ROW_GAP = 148;
const START_X = 48;
const START_Y = 48;

// Locale-independent ordering so every browser/device produces identical coordinates.
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Deterministic column-lane layout grouped by `node_type` so PostgreSQL graph nodes
 * never overlap at `(0, 0)` and zero external layout SaaS is required.
 */
export function computeFlowLayout(nodes: readonly GraphNode[]): Map<string, FlowPosition> {
  const lanes = new Map<number, GraphNode[]>();

  for (const node of nodes) {
    const lane = LANE_ORDER[node.type];
    const bucket = lanes.get(lane);
    if (bucket) {
      bucket.push(node);
    } else {
      lanes.set(lane, [node]);
    }
  }

  const activeLaneIndices = [...lanes.keys()].sort((a, b) => a - b);
  const positions = new Map<string, FlowPosition>();

  activeLaneIndices.forEach((laneIdx, colIdx) => {
    const laneNodes = [...(lanes.get(laneIdx) ?? [])].sort(
      (a, b) =>
        compareCodeUnits(a.type, b.type) ||
        compareCodeUnits(a.title, b.title) ||
        compareCodeUnits(a.id, b.id),
    );
    const x = START_X + colIdx * COLUMN_GAP;
    laneNodes.forEach((node, rowIdx) => {
      positions.set(node.id, {
        x,
        y: START_Y + rowIdx * ROW_GAP,
      });
    });
  });

  return positions;
}
