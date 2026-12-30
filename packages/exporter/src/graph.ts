import { localDate } from '@optima/core-schema';
import { folderFor, sanitizeStem, vaultPathKey } from './paths.ts';
import type { OpenedNode } from './scope.ts';
import type { GraphEdge } from './types.ts';

export interface Neighbor {
  edge: GraphEdge;
  other: OpenedNode;
  /** True when the current node is the edge `source_id`. */
  outgoing: boolean;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Edges that render as links; `proposed` AI suggestions stay in the JSON backup only. */
const LINKED_STATUSES = new Set<GraphEdge['status']>(['active', 'done']);

export function isoDay(value: unknown): string | undefined {
  return typeof value === 'string' && ISO_DAY.test(value) ? value : undefined;
}

/** Plain text that cannot open a WikiLink/embed or break a list line. */
export function escapeInline(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/([[\]])/g, '\\$1')
    .trim();
}

function byCreation(a: OpenedNode, b: OpenedNode): number {
  return (
    a.node.created_at.getTime() - b.node.created_at.getTime() || (a.node.id < b.node.id ? -1 : 1)
  );
}

/** Scoped, opened graph with deterministic file stems and WikiLink helpers. */
export class VaultGraph {
  readonly nodes: ReadonlyMap<string, OpenedNode>;
  readonly #adjacency = new Map<string, Neighbor[]>();
  readonly #days = new Map<string, { day: string; dayNodeId: string | null }>();
  readonly #stems = new Map<string, string>();

  constructor(
    nodes: ReadonlyMap<string, OpenedNode>,
    edges: readonly GraphEdge[],
    timeZone: string,
  ) {
    this.nodes = nodes;
    for (const edge of edges) {
      if (!LINKED_STATUSES.has(edge.status)) continue;
      const source = nodes.get(edge.source_id);
      const target = nodes.get(edge.target_id);
      if (!source || !target || source === target) continue;
      this.#push(source.node.id, { edge, other: target, outgoing: true });
      this.#push(target.node.id, { edge, other: source, outgoing: false });
    }
    for (const list of this.#adjacency.values()) {
      list.sort(
        (a, b) => a.other.title.localeCompare(b.other.title) || byCreation(a.other, b.other),
      );
    }
    const ordered = [...nodes.values()].sort(byCreation);
    for (const opened of ordered)
      this.#days.set(opened.node.id, this.#resolveDay(opened, timeZone));
    this.#assignStems(ordered);
  }

  #push(id: string, neighbor: Neighbor): void {
    const list = this.#adjacency.get(id);
    if (list) list.push(neighbor);
    else this.#adjacency.set(id, [neighbor]);
  }

  #resolveDay(opened: OpenedNode, timeZone: string): { day: string; dayNodeId: string | null } {
    const { node } = opened;
    if (node.type === 'day_node') {
      const day =
        isoDay(opened.title) ?? isoDay(opened.payload.date) ?? localDate(node.created_at, timeZone);
      return { day, dayNodeId: node.id };
    }
    const anchor = this.neighbors(node.id).find(
      (n) => n.outgoing && n.edge.relation === 'occurred_on' && n.other.node.type === 'day_node',
    );
    const anchorDay = anchor && (isoDay(anchor.other.title) ?? isoDay(anchor.other.payload.date));
    return anchor && anchorDay
      ? { day: anchorDay, dayNodeId: anchor.other.node.id }
      : { day: localDate(node.created_at, timeZone), dayNodeId: null };
  }

  /** Obsidian resolves links by basename case-insensitively, so stems are unique vault-wide. */
  #assignStems(ordered: readonly OpenedNode[]): void {
    const taken = new Set<string>();
    for (const opened of ordered) {
      if (!folderFor(opened.node.type)) continue;
      const day = this.dayOf(opened.node.id);
      const base =
        opened.node.type === 'day_node'
          ? day
          : opened.node.type === 'meeting' || opened.node.type === 'financial_entry'
            ? sanitizeStem(`${day} ${opened.title}`)
            : sanitizeStem(opened.title);
      let stem = base;
      if (taken.has(vaultPathKey(stem))) {
        const candidate = `${base} (${opened.node.id.slice(0, 8)})`;
        stem = candidate;
        for (let i = 2; taken.has(vaultPathKey(stem)); i++) stem = `${candidate} (${i})`;
      }
      taken.add(vaultPathKey(stem));
      this.#stems.set(opened.node.id, stem);
    }
  }

  neighbors(id: string): readonly Neighbor[] {
    return this.#adjacency.get(id) ?? [];
  }

  dayOf(id: string): string {
    const entry = this.#days.get(id);
    if (!entry) throw new Error('unknown node');
    return entry.day;
  }

  dayNodeOf(id: string): string | null {
    return this.#days.get(id)?.dayNodeId ?? null;
  }

  pathOf(id: string): string | null {
    const opened = this.nodes.get(id);
    const stem = this.#stems.get(id);
    const folder = opened && folderFor(opened.node.type);
    return folder && stem ? `${folder}/${stem}.md` : null;
  }

  /** `[[stem]]` or `[[stem|Title]]`; `null` for nodes without their own note. */
  link(id: string): string | null {
    const stem = this.#stems.get(id);
    const opened = this.nodes.get(id);
    if (!stem || !opened) return null;
    const alias = opened.title
      .replace(/[[\]|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return alias === '' || alias === stem ? `[[${stem}]]` : `[[${stem}|${alias}]]`;
  }

  /** A WikiLink when the node has a note, otherwise its escaped plain title. */
  label(id: string): string {
    const opened = this.nodes.get(id);
    return this.link(id) ?? escapeInline(opened?.title ?? '');
  }
}
