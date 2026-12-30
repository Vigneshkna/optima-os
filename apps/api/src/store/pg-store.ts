import { upsertDayNode, type DbClient, type PrivacyTier } from '@optima/core-schema';
import { createPgGraphStore } from './pg-graph-store.ts';
import type {
  AudioInsertResult,
  BriefingSnapshot,
  BriefingTask,
  CaptureInput,
  CaptureResult,
  NewAudioEvent,
  StoredNode,
  Store,
  TaskCompletion,
} from './types.ts';

const NODE_COLUMNS = `n.id, n.type, n.title, n.payload_json, n.is_encrypted, n.privacy_tier,
  n.external_ref, n.created_at`;

type MeetingColumns = {
  [K in keyof StoredNode as `meeting_${K}`]: StoredNode[K] | null;
};

function linkedMeeting(row: MeetingColumns): StoredNode | null {
  if (
    row.meeting_id === null ||
    row.meeting_type === null ||
    row.meeting_title === null ||
    row.meeting_is_encrypted === null ||
    row.meeting_privacy_tier === null ||
    row.meeting_created_at === null
  ) {
    return null;
  }
  return {
    id: row.meeting_id,
    type: row.meeting_type,
    title: row.meeting_title,
    payload_json: row.meeting_payload_json,
    is_encrypted: row.meeting_is_encrypted,
    privacy_tier: row.meeting_privacy_tier,
    external_ref: row.meeting_external_ref,
    created_at: row.meeting_created_at,
  };
}

export function createPgStore(db: DbClient): Store {
  return {
    ...createPgGraphStore(db),

    async insertAudioEvent(event: NewAudioEvent): Promise<AudioInsertResult> {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO ingest_events
           (sha256, source_device, event_type, privacy_tier, raw_path, raw_expires_at,
            processing_state)
         VALUES ($1, $2, $3, $4, $5, $6, 'queued')
         ON CONFLICT (sha256) DO NOTHING
         RETURNING id`,
        [
          event.sha256,
          event.source_device,
          event.event_type,
          event.privacy_tier,
          event.raw_path,
          event.raw_expires_at,
        ],
      );
      const id = rows[0]?.id;
      return id ? { inserted: true, id } : { inserted: false };
    },

    captureNode(input: CaptureInput): Promise<CaptureResult> {
      return db.transaction(async (tx) => {
        let eventId: string | undefined;
        if (input.ingest) {
          const ev = input.ingest;
          // ON CONFLICT waits for a concurrent insert of the same hash, so retries are idempotent.
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO ingest_events
               (sha256, source_device, event_type, privacy_tier, processing_state)
             VALUES ($1, $2, $3, $4, 'completed')
             ON CONFLICT (sha256) DO NOTHING
             RETURNING id`,
            [ev.sha256, ev.source_device, ev.event_type, ev.privacy_tier],
          );
          eventId = rows[0]?.id;
          if (!eventId) {
            const existing = await tx.query<{
              result_node_id: string | null;
              privacy_tier: PrivacyTier;
            }>(`SELECT result_node_id, privacy_tier FROM ingest_events WHERE sha256 = $1`, [
              ev.sha256,
            ]);
            const row = existing.rows[0];
            return {
              status: 'duplicate',
              node_id: row?.result_node_id ?? null,
              privacy_tier: row?.privacy_tier ?? 'standard',
            };
          }
        }

        const dayNodeId = await upsertDayNode(tx, input.day);
        const n = input.node;
        await tx.query(
          `INSERT INTO nodes
             (id, type, title, content_md, payload_json, is_encrypted, privacy_tier, status)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)`,
          [
            n.id,
            n.type,
            n.title,
            n.content_md,
            JSON.stringify(n.payload_json),
            n.is_encrypted,
            n.privacy_tier,
            n.status,
          ],
        );
        await tx.query(
          `INSERT INTO edges (source_id, target_id, relation, privacy_tier)
           VALUES ($1, $2, 'occurred_on', $3)`,
          [n.id, dayNodeId, n.privacy_tier],
        );
        if (eventId) {
          await tx.query(`UPDATE ingest_events SET result_node_id = $2 WHERE id = $1`, [
            eventId,
            n.id,
          ]);
        }
        return { status: 'created', node_id: n.id, day_node_id: dayNodeId };
      });
    },

    async listOpenTasks(tiers) {
      const { rows } = await db.query<StoredNode>(
        `SELECT ${NODE_COLUMNS} FROM nodes n
          WHERE n.type = 'task' AND n.status = 'active'
            AND n.privacy_tier = ANY($1::privacy_tier[])
          ORDER BY n.created_at ASC
          LIMIT 2000`,
        [[...tiers]],
      );
      return rows;
    },

    completeTasks(completions: readonly TaskCompletion[]) {
      return db.transaction(async (tx) => {
        const ids = completions.map((c) => c.id);
        await tx.query(
          `UPDATE nodes SET status = 'done', external_ref = COALESCE(nodes.external_ref, c.ref)
             FROM unnest($1::uuid[], $2::text[]) AS c(id, ref)
            WHERE nodes.id = c.id AND nodes.type = 'task' AND nodes.status = 'active'`,
          [ids, completions.map((c) => c.external_ref ?? null)],
        );
        const resolved = await tx.query<{ target_id: string }>(
          `UPDATE edges SET status = 'done', valid_to = GREATEST(now(), valid_from)
            WHERE relation = 'blocks' AND source_id = ANY($1::uuid[])
              AND status IN ('active', 'proposed')
            RETURNING target_id`,
          [ids],
        );
        const targets = [...new Set(resolved.rows.map((r) => r.target_id))];
        if (targets.length === 0) return [];
        const { rows } = await tx.query<{ id: string; privacy_tier: PrivacyTier }>(
          `SELECT n.id, n.privacy_tier FROM nodes n
            WHERE n.id = ANY($1::uuid[]) AND n.status IN ('active', 'proposed')
              AND NOT EXISTS (
                SELECT 1 FROM edges e JOIN nodes b ON b.id = e.source_id
                 WHERE e.target_id = n.id AND e.relation = 'blocks' AND e.status = 'active'
                   AND b.status IN ('active', 'proposed'))`,
          [targets],
        );
        return rows;
      });
    },

    async setSyncCursor(key, value) {
      await db.query(
        `INSERT INTO sync_cursors (key, cursor_value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET cursor_value = EXCLUDED.cursor_value`,
        [key, value],
      );
    },

    async getBriefingSnapshot({ tiers, meetingsSince }): Promise<BriefingSnapshot> {
      const tierList = [...tiers];
      // Both the meeting node and the linking edge must be within the caller's tiers.
      const tasks = await db.query<StoredNode & MeetingColumns>(
        `SELECT ${NODE_COLUMNS},
                lm.id AS meeting_id, lm.type AS meeting_type, lm.title AS meeting_title,
                lm.payload_json AS meeting_payload_json, lm.is_encrypted AS meeting_is_encrypted,
                lm.privacy_tier AS meeting_privacy_tier, lm.external_ref AS meeting_external_ref,
                lm.created_at AS meeting_created_at
           FROM nodes n
           LEFT JOIN LATERAL (
             SELECT m.* FROM edges e
               JOIN nodes m ON m.id = CASE WHEN e.source_id = n.id THEN e.target_id
                                           ELSE e.source_id END
              WHERE (e.source_id = n.id OR e.target_id = n.id) AND e.status = 'active'
                AND e.privacy_tier = ANY($1::privacy_tier[])
                AND m.type = 'meeting' AND m.privacy_tier = ANY($1::privacy_tier[])
              ORDER BY m.created_at DESC LIMIT 1
           ) lm ON true
          WHERE n.type = 'task' AND n.status = 'active'
            AND n.privacy_tier = ANY($1::privacy_tier[])
          ORDER BY n.created_at DESC
          LIMIT 200`,
        [tierList],
      );
      const meetings = await db.query<StoredNode>(
        `SELECT ${NODE_COLUMNS} FROM nodes n
          WHERE n.type = 'meeting' AND n.status IN ('active', 'done')
            AND n.created_at >= $2 AND n.privacy_tier = ANY($1::privacy_tier[])
          ORDER BY n.created_at DESC
          LIMIT 5`,
        [tierList, meetingsSince],
      );
      const financial = tiers.includes('financial')
        ? (
            await db.query<StoredNode>(
              `SELECT ${NODE_COLUMNS} FROM nodes n
                WHERE n.type = 'financial_entry' AND n.status = 'active'
                  AND n.privacy_tier = 'financial'
                ORDER BY n.created_at DESC
                LIMIT 200`,
            )
          ).rows
        : [];
      const taskRows: BriefingTask[] = tasks.rows.map((row) => ({
        id: row.id,
        type: row.type,
        title: row.title,
        payload_json: row.payload_json,
        is_encrypted: row.is_encrypted,
        privacy_tier: row.privacy_tier,
        external_ref: row.external_ref,
        created_at: row.created_at,
        meeting: linkedMeeting(row),
      }));
      return { tasks: taskRows, meetings: meetings.rows, financial };
    },
  };
}
