import { randomUUID } from 'node:crypto';
import type { CreatedBySource, PrivacyTier, RecordStatus } from '@optima/core-schema';
import type { GraphEdge, GraphNode, GraphSnapshot } from '@optima/exporter';
import { SpeakerRenameError } from '../../src/lib/speaker-rename.ts';
import type {
  AudioInsertResult,
  BriefingSnapshot,
  CaptureInput,
  CaptureResult,
  DashboardSnapshot,
  NewAudioEvent,
  NewIngestEvent,
  NewNode,
  SpeakerPlanner,
  StoredNode,
  Store,
  TaskCompletion,
} from '../../src/store/types.ts';

export interface MemoryNode extends NewNode {
  external_ref: string | null;
  created_at: Date;
  updated_at: Date;
  created_by: CreatedBySource;
  confidence: number;
  valid_from: Date;
  valid_to: Date | null;
}

export interface MemoryEdge {
  id?: string;
  source_id: string;
  target_id: string;
  relation: string;
  status: RecordStatus;
  privacy_tier: PrivacyTier;
  confidence?: number;
  created_at?: Date;
}

export interface MemoryEvent extends NewIngestEvent {
  id: string;
  raw_path?: string;
  raw_expires_at?: Date;
  processing_state: string;
  result_node_id: string | null;
  updated_at?: Date;
}

/** In-memory `Store` double mirroring the SQL semantics of `createPgStore`. */
export class MemoryStore implements Store {
  nodes: MemoryNode[] = [];
  edges: MemoryEdge[] = [];
  events: MemoryEvent[] = [];
  cursors = new Map<string, string>();
  /** Clock used for `updated_at` / edge `created_at` (PostgreSQL uses `now()`). */
  now: () => Date = () => new Date();

  addNode(node: Partial<MemoryNode> & Pick<NewNode, 'id' | 'type' | 'title'>): MemoryNode {
    const at = node.created_at ?? this.now();
    const full: MemoryNode = {
      content_md: null,
      payload_json: {},
      is_encrypted: false,
      privacy_tier: 'standard',
      status: 'active',
      external_ref: null,
      created_by: 'user',
      confidence: 1,
      valid_from: at,
      valid_to: null,
      created_at: at,
      updated_at: at,
      ...node,
    };
    this.nodes.push(full);
    return full;
  }

  addEdge(edge: MemoryEdge): void {
    this.edges.push({ created_at: this.now(), ...edge });
  }

  insertAudioEvent(event: NewAudioEvent): Promise<AudioInsertResult> {
    if (this.events.some((e) => e.sha256 === event.sha256)) {
      return Promise.resolve({ inserted: false });
    }
    const id = crypto.randomUUID();
    this.events.push({ ...event, id, processing_state: 'queued', result_node_id: null });
    return Promise.resolve({ inserted: true, id });
  }

  captureNode(input: CaptureInput): Promise<CaptureResult> {
    if (input.ingest) {
      const existing = this.events.find((e) => e.sha256 === input.ingest?.sha256);
      if (existing) {
        return Promise.resolve({
          status: 'duplicate',
          node_id: existing.result_node_id,
          privacy_tier: existing.privacy_tier,
        });
      }
    }
    let day = this.nodes.find((n) => n.type === 'day_node' && n.title === input.day);
    day ??= this.addNode({
      id: crypto.randomUUID(),
      type: 'day_node',
      title: input.day,
      payload_json: { date: input.day },
    });
    this.addNode({ ...input.node });
    this.addEdge({
      source_id: input.node.id,
      target_id: day.id,
      relation: 'occurred_on',
      status: 'active',
      privacy_tier: input.node.privacy_tier,
    });
    if (input.ingest) {
      this.events.push({
        ...input.ingest,
        id: crypto.randomUUID(),
        processing_state: 'completed',
        result_node_id: input.node.id,
      });
    }
    return Promise.resolve({ status: 'created', node_id: input.node.id, day_node_id: day.id });
  }

  private project(n: MemoryNode): StoredNode {
    return {
      id: n.id,
      type: n.type,
      title: n.title,
      payload_json: n.payload_json,
      is_encrypted: n.is_encrypted,
      privacy_tier: n.privacy_tier,
      external_ref: n.external_ref,
      created_at: n.created_at,
    };
  }

  listOpenTasks(tiers: readonly PrivacyTier[]): Promise<StoredNode[]> {
    return Promise.resolve(
      this.nodes
        .filter((n) => n.type === 'task' && n.status === 'active' && tiers.includes(n.privacy_tier))
        .map((n) => this.project(n)),
    );
  }

  completeTasks(completions: readonly TaskCompletion[]) {
    const ids = new Set(completions.map((c) => c.id));
    for (const c of completions) {
      const node = this.nodes.find((n) => n.id === c.id && n.status === 'active');
      if (!node) continue;
      node.status = 'done';
      node.external_ref ??= c.external_ref ?? null;
      node.updated_at = this.now();
    }
    const targets = new Set<string>();
    for (const e of this.edges) {
      if (e.relation === 'blocks' && ids.has(e.source_id) && e.status === 'active') {
        e.status = 'done';
        targets.add(e.target_id);
      }
    }
    const unblocked = this.nodes.filter(
      (n) =>
        targets.has(n.id) &&
        n.status === 'active' &&
        !this.edges.some(
          (e) =>
            e.target_id === n.id &&
            e.relation === 'blocks' &&
            e.status === 'active' &&
            this.nodes.find((b) => b.id === e.source_id)?.status === 'active',
        ),
    );
    return Promise.resolve(unblocked.map((n) => ({ id: n.id, privacy_tier: n.privacy_tier })));
  }

  setSyncCursor(key: string, value: string): Promise<void> {
    this.cursors.set(key, value);
    return Promise.resolve();
  }

  getBriefingSnapshot(options: {
    tiers: readonly PrivacyTier[];
    meetingsSince: Date;
  }): Promise<BriefingSnapshot> {
    const inTier = (n: MemoryNode) => options.tiers.includes(n.privacy_tier);
    const meetingFor = (id: string): StoredNode | null => {
      const meeting = this.edges
        .filter(
          (e) =>
            e.status === 'active' &&
            options.tiers.includes(e.privacy_tier) &&
            (e.source_id === id || e.target_id === id),
        )
        .map((e) =>
          this.nodes.find((m) => m.id === (e.source_id === id ? e.target_id : e.source_id)),
        )
        .filter((m): m is MemoryNode => m?.type === 'meeting' && inTier(m))
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0];
      return meeting ? this.project(meeting) : null;
    };
    return Promise.resolve({
      tasks: this.nodes
        .filter((n) => n.type === 'task' && n.status === 'active' && inTier(n))
        .map((n) => ({ ...this.project(n), meeting: meetingFor(n.id) })),
      meetings: this.nodes
        .filter((n) => n.type === 'meeting' && inTier(n) && n.created_at >= options.meetingsSince)
        .map((n) => this.project(n)),
      financial: options.tiers.includes('financial')
        ? this.nodes
            .filter((n) => n.type === 'financial_entry' && n.status === 'active')
            .map((n) => this.project(n))
        : [],
    });
  }

  getDashboardSnapshot(options: {
    tiers: readonly PrivacyTier[];
    meetingsSince: Date;
    failedSince: Date;
  }): Promise<DashboardSnapshot> {
    const inTier = (tier: PrivacyTier) => options.tiers.includes(tier);
    const events = this.events.filter((e) => inTier(e.privacy_tier));
    const state = (s: string) => events.filter((e) => e.processing_state === s);
    const graph = this.#graph(options.tiers);
    return Promise.resolve({
      meetings: this.nodes
        .filter(
          (n) =>
            n.type === 'meeting' &&
            (n.status === 'active' || n.status === 'done') &&
            inTier(n.privacy_tier) &&
            n.created_at >= options.meetingsSince,
        )
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(0, 3)
        .map((n) => this.project(n)),
      ingest: {
        queued: state('queued').length,
        processing: state('processing').length,
        failed: state('failed').filter((e) => (e.updated_at ?? new Date(0)) >= options.failedSince)
          .length,
      },
      proposed:
        graph.nodes.filter((n) => n.status === 'proposed').length +
        graph.edges.filter((e) => e.status === 'proposed').length,
    });
  }

  #graphNode(n: MemoryNode): GraphNode {
    return { ...n, payload_json: structuredClone(n.payload_json) };
  }

  #graphEdge(e: MemoryEdge): GraphEdge {
    e.id ??= randomUUID();
    const at = e.created_at ?? new Date(0);
    return {
      id: e.id,
      source_id: e.source_id,
      target_id: e.target_id,
      relation: e.relation,
      weight: 1,
      privacy_tier: e.privacy_tier,
      status: e.status,
      created_by: 'user',
      confidence: e.confidence ?? 1,
      valid_from: at,
      valid_to: null,
      created_at: at,
    };
  }

  #graph(tiers: readonly PrivacyTier[]): GraphSnapshot {
    const nodes = this.nodes.filter((n) => tiers.includes(n.privacy_tier));
    const ids = new Set(nodes.map((n) => n.id));
    return {
      nodes: nodes.map((n) => this.#graphNode(n)),
      edges: this.edges
        .filter(
          (e) => tiers.includes(e.privacy_tier) && ids.has(e.source_id) && ids.has(e.target_id),
        )
        .map((e) => this.#graphEdge(e)),
    };
  }

  loadGraph(tiers: readonly PrivacyTier[]): Promise<GraphSnapshot> {
    return Promise.resolve(this.#graph(tiers));
  }

  /** Plans against a snapshot and applies only if planning succeeds (mirrors the SQL transaction). */
  renameSpeaker<T>(
    meetingId: string,
    tiers: readonly PrivacyTier[],
    planner: SpeakerPlanner<T>,
  ): Promise<T | null> {
    const meeting = this.nodes.find(
      (n) => n.id === meetingId && n.type === 'meeting' && tiers.includes(n.privacy_tier),
    );
    if (!meeting) return Promise.resolve(null);
    const taskIds = new Set(
      this.edges
        .filter(
          (e) =>
            e.target_id === meetingId &&
            e.relation === 'belongs_to' &&
            (e.status === 'active' || e.status === 'done'),
        )
        .map((e) => {
          if (!tiers.includes(e.privacy_tier))
            throw new SpeakerRenameError(403, 'forbidden', e.privacy_tier);
          return e.source_id;
        }),
    );
    const { plan, result } = planner({
      meeting: this.#graphNode(meeting),
      tasks: this.nodes
        .filter((n) => n.type === 'task' && taskIds.has(n.id))
        .map((n) => this.#graphNode(n)),
      people: this.nodes
        .filter(
          (n) =>
            n.type === 'person' &&
            n.status === 'active' &&
            n.valid_to === null &&
            tiers.includes(n.privacy_tier),
        )
        .map((n) => this.#graphNode(n)),
    });
    const now = this.now();
    if (plan.newPerson) this.addNode({ ...plan.newPerson, created_at: now });
    for (const r of plan.rewrites) {
      const node = this.nodes.find((n) => n.id === r.id);
      if (!node) continue;
      Object.assign(node, {
        title: r.title,
        content_md: r.content_md,
        payload_json: r.payload_json,
        updated_at: now,
      });
    }
    for (const e of plan.edges) {
      const exists = this.edges.some(
        (x) =>
          x.source_id === e.source_id &&
          x.target_id === e.target_id &&
          x.relation === e.relation &&
          (x.status === 'active' || x.status === 'proposed'),
      );
      if (!exists) this.addEdge({ ...e, status: 'active' });
    }
    return Promise.resolve(result);
  }
}
