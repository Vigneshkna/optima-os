import type {
  CreatedBySource,
  NodeType,
  PrivacyTier,
  ProcessingState,
  RecordStatus,
} from './enums.ts';

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = Record<string, JsonValue>;

/** Row shape of `nodes` as returned by node-postgres (pgvector columns arrive as text). */
export interface NodeRow {
  id: string;
  type: NodeType;
  title: string;
  content_md: string | null;
  payload_json: JsonObject;
  is_encrypted: boolean;
  embedding: string | null;
  privacy_tier: PrivacyTier;
  status: RecordStatus;
  created_by: CreatedBySource;
  confidence: number;
  valid_from: Date;
  valid_to: Date | null;
  external_ref: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface EdgeRow {
  id: string;
  source_id: string;
  target_id: string;
  relation: string;
  weight: number;
  privacy_tier: PrivacyTier;
  status: RecordStatus;
  created_by: CreatedBySource;
  confidence: number;
  valid_from: Date;
  valid_to: Date | null;
  created_at: Date;
}

export interface IngestEventRow {
  id: string;
  sha256: string;
  source_device: string;
  event_type: string;
  privacy_tier: PrivacyTier;
  raw_path: string | null;
  raw_expires_at: Date | null;
  processing_state: ProcessingState;
  error_message: string | null;
  result_node_id: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface TelemetrySeriesRow {
  id: string;
  /** DATE columns are returned as `YYYY-MM-DD` strings (see client type parser). */
  recorded_date: string;
  domain: string;
  metric: string;
  value: number;
  unit: string;
  meta_json: JsonObject;
  privacy_tier: PrivacyTier;
  source: string;
  created_at: Date;
}

export interface SyncCursorRow {
  key: string;
  cursor_value: string;
  updated_at: Date;
}

export interface Tables {
  nodes: NodeRow;
  edges: EdgeRow;
  ingest_events: IngestEventRow;
  telemetry_series: TelemetrySeriesRow;
  sync_cursors: SyncCursorRow;
}

export type TableName = keyof Tables;

export const TABLE_NAMES = [
  'nodes',
  'edges',
  'ingest_events',
  'telemetry_series',
  'sync_cursors',
] as const satisfies readonly TableName[];
