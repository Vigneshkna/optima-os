import { randomUUID } from 'node:crypto';
import {
  upsertDayNode,
  type IngestEventRow,
  type NodeRow,
  type Queryable,
} from '@optima/core-schema';
import { openNode, sealNode, type FieldCipher, type PlainNode } from '@optima/privacy-router';
import type { MeetingExtraction } from '@optima/providers';
import { z } from 'zod';

export interface Storage {
  cipher: FieldCipher;
  encryptWorkConfidential: boolean;
}

export async function loadPeople(
  db: Queryable,
  tier: IngestEventRow['privacy_tier'],
  cipher: FieldCipher,
) {
  const { rows } = await db.query<Pick<NodeRow, 'id' | 'title' | 'payload_json' | 'is_encrypted'>>(
    `SELECT id,title,payload_json,is_encrypted FROM nodes
     WHERE type='person' AND privacy_tier=$1 AND status='active' AND valid_to IS NULL ORDER BY title,id`,
    [tier],
  );
  const ids = new Map<string, string | null>();
  const knownPeople = rows.map((row) => {
    const { title: name, payload } = openNode(row, cipher);
    const aliases = z.array(z.string()).default([]).parse(payload.aliases);
    for (const label of new Set([name, ...aliases])) {
      ids.set(label, ids.has(label) ? null : row.id);
    }
    return { name, aliases };
  });
  return { knownPeople, ids };
}

export async function saveGraph(
  tx: Queryable,
  storage: Storage,
  event: IngestEventRow,
  day: string,
  people: Map<string, string | null>,
  transcript: string,
  meeting: MeetingExtraction,
  vectors: number[][],
) {
  const { privacy_tier } = event;
  const dayId = await upsertDayNode(tx, day);
  const sources = new Map<string, string>();
  const linked = new Set<string>();
  async function link(
    source: string,
    target: string,
    relation: string,
    confidence = 1,
    proposed = false,
  ) {
    const key = `${source}:${target}:${relation}`;
    if (source === target || linked.has(key)) return;
    linked.add(key);
    await tx.query(
      `INSERT INTO edges (source_id,target_id,relation,privacy_tier,confidence,status,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,'ai_extracted')`,
      [source, target, relation, privacy_tier, confidence, proposed ? 'proposed' : 'active'],
    );
  }
  async function insert(
    fields: Pick<PlainNode, 'type' | 'title' | 'content_md' | 'payload' | 'status'>,
    index: number,
    confidence: number,
  ) {
    const node = sealNode(
      { ...fields, id: randomUUID(), day, privacy_tier },
      storage.cipher,
      storage,
    );
    await tx.query(
      `INSERT INTO nodes (id,type,title,content_md,payload_json,is_encrypted,privacy_tier,status,
      created_by,confidence,embedding) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ai_extracted',$9,$10::vector)`,
      [
        node.id,
        node.type,
        node.title,
        node.content_md,
        node.payload_json,
        node.is_encrypted,
        privacy_tier,
        node.status,
        confidence,
        JSON.stringify(vectors[index]),
      ],
    );
    sources.set(fields.title, node.id);
    await link(node.id, dayId, 'occurred_on');
    return node.id;
  }
  const { title, summary_md, tasks, ...metadata } = meeting;
  const meetingId = await insert(
    {
      type: 'meeting',
      title,
      content_md: summary_md,
      status: 'active',
      payload: { ...metadata, transcript },
    },
    0,
    1,
  );
  for (const speaker of meeting.speaker_resolutions) {
    const person = people.get(speaker.resolved_name);
    if (person) await link(meetingId, person, 'mentions', speaker.confidence);
  }
  for (const [index, task] of tasks.entries()) {
    const id = await insert(
      {
        type: 'task',
        title: task.title,
        content_md: task.notes ?? null,
        status: task.op === 'complete' ? 'done' : 'active',
        payload: {
          op: task.op,
          ...(task.assignee && { assignee: task.assignee }),
          ...(task.due && { due: task.due }),
          ...(task.match_title && { match_title: task.match_title }),
          ...(task.notes && { notes: task.notes }),
        },
      },
      index + 1,
      task.confidence,
    );
    await link(id, meetingId, 'belongs_to');
    const assignee = task.assignee && people.get(task.assignee);
    if (assignee) await link(id, assignee, 'assigned_to', task.confidence);
  }
  // Unresolved proposals remain in the meeting payload rather than fabricating entities.
  for (const edge of meeting.proposed_edges) {
    const source = sources.get(edge.source_title) ?? people.get(edge.source_title);
    if (!source) continue;
    let target = people.get(edge.target_title);
    if (edge.target_type !== 'person') {
      const matches = await tx.query<{ id: string }>(
        `SELECT id FROM nodes WHERE title=$1 AND type=$2
        AND privacy_tier=$3 AND status='active' AND valid_to IS NULL LIMIT 2`,
        [edge.target_title, edge.target_type, privacy_tier],
      );
      target = matches.rows.length === 1 ? matches.rows[0]?.id : undefined;
    }
    if (target) await link(source, target, edge.relation, edge.confidence, true);
  }
  const result = await tx.query(
    `UPDATE ingest_events SET processing_state='completed',result_node_id=$2,
    updated_at=now() WHERE id=$1 AND processing_state='processing'`,
    [event.id, meetingId],
  );
  if (result.rowCount !== 1) throw new Error('Audio claim lost');
}
