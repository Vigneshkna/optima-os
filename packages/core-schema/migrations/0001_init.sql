-- 0001_init.sql — Optima OS universal graph schema (Phase 1, Slice 1).
-- Idempotent: every statement is guarded so re-running it is a no-op.
-- Requires PostgreSQL 17 + pgvector (image: pgvector/pgvector:pg17).

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'privacy_tier') THEN
    CREATE TYPE privacy_tier AS ENUM (
      'standard', 'work_confidential', 'personal_private', 'private_health', 'financial'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'node_type') THEN
    CREATE TYPE node_type AS ENUM (
      'meeting', 'task', 'idea', 'project', 'plan', 'person', 'financial_entry',
      'thought', 'wellbeing_log', 'insight', 'day_node', 'tool_ref'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'record_status') THEN
    CREATE TYPE record_status AS ENUM (
      'proposed', 'active', 'done', 'archived', 'superseded'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'created_by_source') THEN
    CREATE TYPE created_by_source AS ENUM (
      'user', 'ai_extracted', 'ai_inferred'
    );
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION optima_set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- ---------------------------------------------------------------------------
-- 1. nodes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS nodes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type          node_type NOT NULL,
  title         TEXT NOT NULL,
  content_md    TEXT NULL,
  payload_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_encrypted  BOOLEAN NOT NULL DEFAULT false,
  embedding     vector(1024) NULL,
  privacy_tier  privacy_tier NOT NULL DEFAULT 'standard',
  status        record_status NOT NULL DEFAULT 'active',
  created_by    created_by_source NOT NULL DEFAULT 'user',
  confidence    REAL NOT NULL DEFAULT 1.0,
  valid_from    TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_to      TIMESTAMPTZ NULL,
  external_ref  TEXT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT nodes_confidence_range CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT nodes_valid_range CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS nodes_type_status_idx ON nodes (type, status);
CREATE INDEX IF NOT EXISTS nodes_privacy_tier_idx ON nodes (privacy_tier);
CREATE INDEX IF NOT EXISTS nodes_updated_at_idx ON nodes (updated_at);
CREATE INDEX IF NOT EXISTS nodes_external_ref_idx ON nodes (external_ref)
  WHERE external_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS nodes_embedding_hnsw_idx ON nodes
  USING hnsw (embedding vector_cosine_ops);

CREATE OR REPLACE TRIGGER nodes_set_updated_at
  BEFORE UPDATE ON nodes
  FOR EACH ROW EXECUTE FUNCTION optima_set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. edges
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS edges (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     UUID NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  target_id     UUID NOT NULL REFERENCES nodes (id) ON DELETE CASCADE,
  relation      TEXT NOT NULL,
  weight        REAL NOT NULL DEFAULT 1.0,
  privacy_tier  privacy_tier NOT NULL DEFAULT 'standard',
  status        record_status NOT NULL DEFAULT 'active',
  created_by    created_by_source NOT NULL DEFAULT 'user',
  confidence    REAL NOT NULL DEFAULT 1.0,
  valid_from    TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_to      TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT edges_confidence_range CHECK (confidence >= 0 AND confidence <= 1),
  CONSTRAINT edges_valid_range CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS edges_source_id_idx ON edges (source_id);
CREATE INDEX IF NOT EXISTS edges_target_id_idx ON edges (target_id);
CREATE INDEX IF NOT EXISTS edges_relation_idx ON edges (relation);
CREATE INDEX IF NOT EXISTS edges_status_idx ON edges (status);

-- ---------------------------------------------------------------------------
-- 3. ingest_events
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ingest_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sha256            TEXT NOT NULL UNIQUE,
  source_device     TEXT NOT NULL,
  event_type        TEXT NOT NULL,
  privacy_tier      privacy_tier NOT NULL DEFAULT 'standard',
  raw_path          TEXT NULL,
  raw_expires_at    TIMESTAMPTZ NULL,
  processing_state  TEXT NOT NULL,
  error_message     TEXT NULL,
  result_node_id    UUID NULL REFERENCES nodes (id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ingest_events_sha256_format CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT ingest_events_processing_state_valid
    CHECK (processing_state IN ('queued', 'processing', 'completed', 'failed'))
);

CREATE INDEX IF NOT EXISTS ingest_events_processing_state_idx
  ON ingest_events (processing_state, created_at);
CREATE INDEX IF NOT EXISTS ingest_events_raw_expiry_idx
  ON ingest_events (raw_expires_at) WHERE raw_path IS NOT NULL;

CREATE OR REPLACE TRIGGER ingest_events_set_updated_at
  BEFORE UPDATE ON ingest_events
  FOR EACH ROW EXECUTE FUNCTION optima_set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. telemetry_series
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS telemetry_series (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recorded_date  DATE NOT NULL,
  domain         TEXT NOT NULL,
  metric         TEXT NOT NULL,
  value          DOUBLE PRECISION NOT NULL,
  unit           TEXT NOT NULL,
  meta_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
  privacy_tier   privacy_tier NOT NULL,
  source         TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS telemetry_series_daily_uidx
  ON telemetry_series (recorded_date, domain, metric, source);

-- ---------------------------------------------------------------------------
-- 5. sync_cursors
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_cursors (
  key           TEXT PRIMARY KEY,
  cursor_value  TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE TRIGGER sync_cursors_set_updated_at
  BEFORE UPDATE ON sync_cursors
  FOR EACH ROW EXECUTE FUNCTION optima_set_updated_at();
