-- 0002_day_node_unique.sql — Phase 1, Slice 2.
-- Exactly one `day_node` per calendar date (title = 'YYYY-MM-DD') so concurrent captures can
-- upsert the day anchor with ON CONFLICT instead of racing to create duplicates.

CREATE UNIQUE INDEX IF NOT EXISTS nodes_day_node_title_uidx
  ON nodes (title) WHERE type = 'day_node';
