import type {
  JsonObject,
  JsonValue,
  NodeType,
  PrivacyTier,
  RecordStatus,
} from '@optima/core-schema';
import type { GraphNode, GraphSnapshot } from '@optima/exporter';

/** Node fields exactly as persisted (already encrypted for sensitive tiers). */
export interface NewNode {
  id: string;
  type: NodeType;
  title: string;
  content_md: string | null;
  payload_json: JsonObject;
  is_encrypted: boolean;
  privacy_tier: PrivacyTier;
  status: RecordStatus;
}

export interface NewIngestEvent {
  sha256: string;
  source_device: string;
  event_type: string;
  privacy_tier: PrivacyTier;
}

export interface NewAudioEvent extends NewIngestEvent {
  raw_path: string;
  raw_expires_at: Date;
}

export type AudioInsertResult = { inserted: true; id: string } | { inserted: false };

export interface CaptureInput {
  node: NewNode;
  /** Local calendar date (`YYYY-MM-DD`) of the `day_node` this capture `occurred_on`. */
  day: string;
  /** Present only when the client asked for sha256 idempotency. */
  ingest?: NewIngestEvent;
}

export type CaptureResult =
  | { status: 'created'; node_id: string; day_node_id: string }
  | { status: 'duplicate'; node_id: string | null; privacy_tier: PrivacyTier };

/** Minimal node projection used by reminders sync and the briefing. */
export interface StoredNode {
  id: string;
  type: NodeType;
  title: string;
  payload_json: JsonValue;
  is_encrypted: boolean;
  privacy_tier: PrivacyTier;
  external_ref: string | null;
  created_at: Date;
}

export interface BriefingTask extends StoredNode {
  /**
   * Most recent meeting linked to the task, where both the meeting node and the linking edge are
   * within the caller's tiers. Returned raw so encrypted meetings can be decrypted by the caller.
   */
  meeting: StoredNode | null;
}

export interface TaskCompletion {
  id: string;
  /** Apple Reminder ID to remember on the task when it was matched by title. */
  external_ref?: string;
}

export interface BriefingSnapshot {
  tasks: BriefingTask[];
  meetings: StoredNode[];
  financial: StoredNode[];
}

export interface DashboardSnapshot {
  /** Most recent meetings (newest first) created since the requested instant. */
  meetings: StoredNode[];
  ingest: { queued: number; processing: number; failed: number };
  /** `proposed` nodes plus `proposed` edges awaiting approval. */
  proposed: number;
}

/** Rows locked for a speaker rename; every list is already limited to the caller's tiers. */
export interface SpeakerRenameContext {
  meeting: GraphNode;
  /** All linked tasks; refuse the rename if a task or its link is outside scope. */
  tasks: GraphNode[];
  /** Active `person` nodes within the caller's tiers. */
  people: GraphNode[];
}

/** New at-rest values for a node; sensitive tiers are already re-sealed. */
export interface NodeRewrite {
  id: string;
  title: string;
  content_md: string | null;
  payload_json: JsonObject;
}

export interface NewEdge {
  source_id: string;
  target_id: string;
  relation: string;
  privacy_tier: PrivacyTier;
  confidence: number;
}

export interface SpeakerRenamePlan {
  rewrites: NodeRewrite[];
  newPerson: NewNode | null;
  /** Inserted only when an identical active edge does not already exist. */
  edges: NewEdge[];
}

export type SpeakerPlanner<T> = (context: SpeakerRenameContext) => {
  plan: SpeakerRenamePlan;
  result: T;
};

/** Data-access boundary for the API. All tier filtering is passed in explicitly. */
export interface Store {
  insertAudioEvent(event: NewAudioEvent): Promise<AudioInsertResult>;
  captureNode(input: CaptureInput): Promise<CaptureResult>;
  listOpenTasks(tiers: readonly PrivacyTier[]): Promise<StoredNode[]>;
  /** Marks tasks done and resolves their outgoing `blocks` edges; returns now-unblocked nodes. */
  completeTasks(
    completions: readonly TaskCompletion[],
  ): Promise<{ id: string; privacy_tier: PrivacyTier }[]>;
  setSyncCursor(key: string, value: string): Promise<void>;
  getBriefingSnapshot(options: {
    tiers: readonly PrivacyTier[];
    meetingsSince: Date;
  }): Promise<BriefingSnapshot>;
  getDashboardSnapshot(options: {
    tiers: readonly PrivacyTier[];
    meetingsSince: Date;
    failedSince: Date;
  }): Promise<DashboardSnapshot>;
  /** Consistent, still-sealed read of every node/edge within `tiers` (edges: both endpoints too). */
  loadGraph(tiers: readonly PrivacyTier[]): Promise<GraphSnapshot>;
  /**
   * Locks the meeting (within `tiers`), its tasks, and candidate people, asks `planner` for the
   * changes, and applies them atomically. Returns `null` when the meeting is not visible.
   */
  renameSpeaker<T>(
    meetingId: string,
    tiers: readonly PrivacyTier[],
    planner: SpeakerPlanner<T>,
  ): Promise<T | null>;
}
