import type { DbClient, PrivacyTier, Queryable } from '@optima/core-schema';
import { loadGraph, type GraphNode } from '@optima/exporter';
import { SpeakerRenameError } from '../lib/speaker-rename.ts';
import type {
  DashboardSnapshot,
  SpeakerPlanner,
  SpeakerRenamePlan,
  StoredNode,
  Store,
} from './types.ts';

const STORED_COLUMNS = `n.id, n.type, n.title, n.payload_json, n.is_encrypted, n.privacy_tier,
  n.external_ref, n.created_at`;
const GRAPH_COLUMNS = `n.id, n.type, n.title, n.content_md, n.payload_json, n.is_encrypted,
  n.privacy_tier, n.status, n.created_by, n.confidence, n.valid_from, n.valid_to,
  n.external_ref, n.created_at, n.updated_at`;

async function applyPlan(tx: Queryable, plan: SpeakerRenamePlan): Promise<void> {
  const person = plan.newPerson;
  if (person) {
    await tx.query(
      `INSERT INTO nodes (id, type, title, content_md, payload_json, is_encrypted, privacy_tier, status)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
      [
        person.id,
        person.type,
        person.title,
        person.content_md,
        JSON.stringify(person.payload_json),
        person.is_encrypted,
        person.privacy_tier,
        person.status,
      ],
    );
  }
  for (const r of plan.rewrites) {
    await tx.query(
      `UPDATE nodes SET title = $2, content_md = $3, payload_json = $4::jsonb WHERE id = $1`,
      [r.id, r.title, r.content_md, JSON.stringify(r.payload_json)],
    );
  }
  for (const e of plan.edges) {
    await tx.query(
      `INSERT INTO edges (source_id, target_id, relation, privacy_tier, confidence)
       SELECT $1, $2, $3, $4, $5
        WHERE NOT EXISTS (
          SELECT 1 FROM edges WHERE source_id = $1 AND target_id = $2 AND relation = $3
             AND status IN ('active', 'proposed'))`,
      [e.source_id, e.target_id, e.relation, e.privacy_tier, e.confidence],
    );
  }
}

/** Graph, dashboard, and speaker-rename queries for `createPgStore`. */
export function createPgGraphStore(
  db: DbClient,
): Pick<Store, 'getDashboardSnapshot' | 'loadGraph' | 'renameSpeaker'> {
  return {
    async getDashboardSnapshot({ tiers, meetingsSince, failedSince }): Promise<DashboardSnapshot> {
      const tierList = [...tiers];
      const meetings = await db.query<StoredNode>(
        `SELECT ${STORED_COLUMNS} FROM nodes n
          WHERE n.type = 'meeting' AND n.status IN ('active', 'done')
            AND n.created_at >= $2 AND n.privacy_tier = ANY($1::privacy_tier[])
          ORDER BY n.created_at DESC
          LIMIT 3`,
        [tierList, meetingsSince],
      );
      const ingest = await db.query<{ queued: number; processing: number; failed: number }>(
        `SELECT count(*) FILTER (WHERE processing_state = 'queued')::int AS queued,
                count(*) FILTER (WHERE processing_state = 'processing')::int AS processing,
                count(*) FILTER (WHERE processing_state = 'failed' AND updated_at >= $2)::int AS failed
           FROM ingest_events WHERE privacy_tier = ANY($1::privacy_tier[])`,
        [tierList, failedSince],
      );
      const proposed = await db.query<{ count: number }>(
        `SELECT ((SELECT count(*) FROM nodes
                   WHERE status = 'proposed' AND privacy_tier = ANY($1::privacy_tier[]))
               + (SELECT count(*) FROM edges e
                    JOIN nodes s ON s.id = e.source_id JOIN nodes t ON t.id = e.target_id
                   WHERE e.status = 'proposed' AND e.privacy_tier = ANY($1::privacy_tier[])
                     AND s.privacy_tier = ANY($1::privacy_tier[])
                     AND t.privacy_tier = ANY($1::privacy_tier[])))::int AS count`,
        [tierList],
      );
      return {
        meetings: meetings.rows,
        ingest: ingest.rows[0] ?? { queued: 0, processing: 0, failed: 0 },
        proposed: proposed.rows[0]?.count ?? 0,
      };
    },

    loadGraph(tiers) {
      if (tiers.length === 0) return Promise.resolve({ nodes: [], edges: [] });
      return db.transaction(async (tx) => {
        await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        return loadGraph(tx, tiers);
      });
    },

    renameSpeaker<T>(meetingId: string, tiers: readonly PrivacyTier[], planner: SpeakerPlanner<T>) {
      return db.transaction(async (tx): Promise<T | null> => {
        const tierList = [...tiers];
        const meeting = await tx.query<GraphNode>(
          `SELECT ${GRAPH_COLUMNS} FROM nodes n
            WHERE n.id = $1 AND n.type = 'meeting' AND n.privacy_tier = ANY($2::privacy_tier[])
            FOR UPDATE`,
          [meetingId, tierList],
        );
        const row = meeting.rows[0];
        if (!row) return null;
        const links = await tx.query<{
          id: string;
          privacy_tier: PrivacyTier;
          link_tier: PrivacyTier;
        }>(
          `SELECT n.id, n.privacy_tier, e.privacy_tier AS link_tier
             FROM edges e JOIN nodes n ON n.id = e.source_id
            WHERE n.type = 'task' AND e.target_id = $1 AND e.relation = 'belongs_to'
              AND e.status IN ('active', 'done')
            ORDER BY n.created_at, n.id, e.id
            FOR UPDATE`,
          [meetingId],
        );
        for (const link of links.rows) {
          for (const tier of [link.link_tier, link.privacy_tier]) {
            if (!tiers.includes(tier)) throw new SpeakerRenameError(403, 'forbidden', tier);
          }
        }
        const tasks = await tx.query<GraphNode>(
          `SELECT ${GRAPH_COLUMNS} FROM nodes n
            WHERE n.id = ANY($1::uuid[]) AND n.privacy_tier = ANY($2::privacy_tier[])
            ORDER BY n.created_at, n.id`,
          [links.rows.map((link) => link.id), tierList],
        );
        const people = await tx.query<GraphNode>(
          `SELECT ${GRAPH_COLUMNS} FROM nodes n
            WHERE n.type = 'person' AND n.status = 'active' AND n.valid_to IS NULL
              AND n.privacy_tier = ANY($1::privacy_tier[])
            ORDER BY n.created_at, n.id
            FOR UPDATE`,
          [tierList],
        );
        const { plan, result } = planner({ meeting: row, tasks: tasks.rows, people: people.rows });
        await applyPlan(tx, plan);
        return result;
      });
    },
  };
}
