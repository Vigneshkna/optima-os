import { randomUUID } from 'node:crypto';
import { createDbClient, runMigrations } from '@optima/core-schema';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPgStore } from '../src/store/pg-store.ts';
import { bearer, buildTestApp, TOKENS, type TestApp } from './helpers/app.ts';

// Runs only against a disposable database (rows in the Optima tables are TRUNCATED), e.g.
// TEST_DATABASE_URL=postgres://optima:<pw>@localhost:5432/optima_test pnpm test
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Slice 4 against real PostgreSQL + pgvector', () => {
  const db = createDbClient({ connectionString: url ?? '', applicationName: 'optima-api-it4' });
  const store = createPgStore(db);
  let t: TestApp;

  beforeAll(async () => {
    await runMigrations(db.pool);
  });
  beforeEach(async () => {
    await db.query('TRUNCATE nodes, edges, ingest_events, sync_cursors CASCADE');
    t = await buildTestApp({ store });
  });
  afterEach(async () => {
    await t.cleanup();
  });
  afterAll(async () => {
    await db.close();
  });

  function capture(body: Record<string, unknown>) {
    return t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_device: 'iPhone', ...body }),
    });
  }

  async function insertMeeting(tier: string, transcript: string): Promise<string> {
    const id = randomUUID();
    await db.query(
      `INSERT INTO nodes (id, type, title, payload_json, privacy_tier)
       VALUES ($1, 'meeting', 'Sync', $2::jsonb, $3)`,
      [id, JSON.stringify({ transcript }), tier],
    );
    return id;
  }

  it('graph + delta: loads only scoped rows and records the Helumi cursor', async () => {
    expect((await capture({ content: 'Garden robot', node_type: 'idea' })).status).toBe(201);
    expect(
      (await capture({ content: 'Rent 2026-12-20', node_type: 'financial_entry' })).status,
    ).toBe(201);

    const owner = await store.loadGraph(['standard', 'financial']);
    expect(owner.nodes.map((n) => n.type).sort()).toEqual(['day_node', 'financial_entry', 'idea']);
    expect(owner.edges).toHaveLength(2);
    const standard = await store.loadGraph(['standard']);
    expect(standard.nodes.map((n) => n.type).sort()).toEqual(['day_node', 'idea']);
    expect(standard.edges.every((e) => e.privacy_tier === 'standard')).toBe(true);

    const res = await t.app.request('/api/export/delta', { headers: bearer(TOKENS.standard) });
    const text = await res.text();
    expect(text).toContain('Ideas/Garden robot.md');
    expect(text).not.toMatch(/Rent|Finance\//);
    const { rows } = await db.query<{ cursor_value: string }>(
      `SELECT cursor_value FROM sync_cursors WHERE key = 'obsidian_helumi'`,
    );
    expect(rows[0]?.cursor_value).toBe((JSON.parse(text) as { cursor: string }).cursor);
  });

  it('speaker rename commits all changes together', async () => {
    const meetingId = await insertMeeting('standard', 'Speaker 2: hello');
    const taskId = randomUUID();
    await db.query(
      `INSERT INTO nodes (id, type, title, payload_json)
       VALUES ($1, 'task', 'Ask Speaker 2', '{"assignee":"Speaker 2"}')`,
      [taskId],
    );
    await db.query(
      `INSERT INTO edges (source_id, target_id, relation, privacy_tier)
       VALUES ($1, $2, 'belongs_to', 'financial')`,
      [taskId, meetingId],
    );
    const request = (token: typeof TOKENS.owner) =>
      t.app.request(`/api/nodes/${meetingId}/speaker`, {
        method: 'PATCH',
        headers: { ...bearer(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Speaker 2', name: 'Priya' }),
      });
    expect((await request(TOKENS.standard)).status).toBe(403);
    await db.query(`UPDATE edges SET privacy_tier = 'standard' WHERE source_id = $1`, [taskId]);
    const res = await request(TOKENS.standard);
    expect(res.status).toBe(200);
    const task = await db.query(
      `SELECT title, payload_json->>'assignee' AS assignee FROM nodes WHERE id = $1`,
      [taskId],
    );
    expect(task.rows).toEqual([{ title: 'Ask Priya', assignee: 'Priya' }]);
    const { rows } = await db.query<{ transcript: string }>(
      `SELECT payload_json->>'transcript' AS transcript FROM nodes WHERE id = $1`,
      [meetingId],
    );
    expect(rows[0]?.transcript).toBe('Priya: hello');
    const people = await db.query(`SELECT 1 FROM nodes WHERE type = 'person' AND title = 'Priya'`);
    expect(people.rowCount).toBe(1);
    const edges = await db.query(
      `SELECT 1 FROM edges WHERE source_id = $1 AND relation = 'mentions'`,
      [meetingId],
    );
    expect(edges.rowCount).toBe(1);
  });

  it('speaker rename rolls back every write when applying the plan fails part-way', async () => {
    const meetingId = await insertMeeting('standard', 'Speaker 2: hello');
    await expect(
      store.renameSpeaker(meetingId, ['standard'], (ctx) => ({
        plan: {
          rewrites: [{ id: ctx.meeting.id, title: 'Changed', content_md: null, payload_json: {} }],
          newPerson: null,
          // Dangling FK: fails after the rewrite has already been executed.
          edges: [
            {
              source_id: ctx.meeting.id,
              target_id: randomUUID(),
              relation: 'mentions',
              privacy_tier: 'standard',
              confidence: 1,
            },
          ],
        },
        result: null,
      })),
    ).rejects.toThrow();
    const { rows } = await db.query<{ title: string }>(`SELECT title FROM nodes WHERE id = $1`, [
      meetingId,
    ]);
    expect(rows[0]?.title).toBe('Sync');
  });

  it('dashboard counts queued/failed ingests and proposals within tiers', async () => {
    await db.query(
      `INSERT INTO ingest_events (sha256, source_device, event_type, privacy_tier, processing_state)
       VALUES (repeat('a', 64), 'iPhone', 'audio_meeting', 'standard', 'queued'),
              (repeat('b', 64), 'iPhone', 'audio_meeting', 'standard', 'failed'),
              (repeat('c', 64), 'iPhone', 'audio_meeting', 'financial', 'queued')`,
    );
    await db.query(
      `INSERT INTO nodes (type, title, status, privacy_tier) VALUES
         ('idea', 'p1', 'proposed', 'standard'), ('idea', 'p2', 'proposed', 'financial')`,
    );
    const snap = await store.getDashboardSnapshot({
      tiers: ['standard'],
      meetingsSince: new Date(0),
      failedSince: new Date(0),
    });
    expect(snap).toEqual({
      meetings: [],
      ingest: { queued: 1, processing: 0, failed: 1 },
      proposed: 1,
    });
  });
});
