import { createDbClient, runMigrations } from '@optima/core-schema';
import { createFieldCipher } from '@optima/privacy-router';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RAW_AUDIO_TTL_MS } from '../src/ingest/audio.ts';
import { nodeAad, sealNode } from '../src/lib/node-codec.ts';
import { createPgStore } from '../src/store/pg-store.ts';
import {
  bearer,
  buildTestApp,
  fakeAudio,
  FIXED_NOW,
  listStorage,
  sha256Hex,
  TOKENS,
  type TestApp,
} from './helpers/app.ts';

// Runs only against a disposable database (rows in the Optima tables are TRUNCATED), e.g.
// TEST_DATABASE_URL=postgres://optima:<pw>@localhost:5432/optima_test pnpm test
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('Slice 2 against real PostgreSQL + pgvector', () => {
  const db = createDbClient({ connectionString: url ?? '', applicationName: 'optima-api-it' });
  let t: TestApp;

  beforeAll(async () => {
    await runMigrations(db.pool);
  });
  beforeEach(async () => {
    await db.query('TRUNCATE nodes, edges, ingest_events, sync_cursors CASCADE');
    t = await buildTestApp({ store: createPgStore(db) });
  });
  afterEach(async () => {
    await t.cleanup();
  });
  afterAll(async () => {
    await db.close();
  });

  function postAudio(audio: Buffer, sha: string) {
    return t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'Content-Type': 'audio/x-m4a', 'X-File-SHA256': sha },
      body: audio,
    });
  }

  function capture(body: Record<string, unknown>) {
    return t.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_device: 'iPhone', ...body }),
    });
  }

  it('audio: 202 queued with raw_expires_at = now + 7 days, 200 on duplicate, 400 on tamper', async () => {
    const audio = fakeAudio();
    const sha = sha256Hex(audio);
    const first = await postAudio(audio, sha);
    expect(first.status).toBe(202);
    const { event_id } = (await first.json()) as { event_id: string };

    const { rows } = await db.query<{
      processing_state: string;
      raw_expires_at: Date;
      raw_path: string;
    }>('SELECT processing_state, raw_expires_at, raw_path FROM ingest_events WHERE id = $1', [
      event_id,
    ]);
    expect(rows[0]?.processing_state).toBe('queued');
    expect(rows[0]?.raw_expires_at.getTime()).toBe(FIXED_NOW.getTime() + RAW_AUDIO_TTL_MS);

    const dup = await postAudio(audio, sha);
    expect(dup.status).toBe(200);
    expect(await dup.json()).toEqual({ verified_sha256: sha, status: 'duplicate' });

    const tampered = await postAudio(fakeAudio(), sha);
    expect(tampered.status).toBe(400);

    const count = await db.query<{ n: string }>('SELECT count(*) AS n FROM ingest_events');
    expect(count.rows[0]?.n).toBe('1');
    expect((await listStorage(t.storageDir)).stored).toHaveLength(1);
  });

  it.each([
    ['financial', { node_type: 'financial_entry' }],
    ['private_health', { privacy_tier: 'private_health' }],
  ])('%s captures are AES-256-GCM encrypted in the database', async (tier, extra) => {
    const secret = 'Insulin 12 units; pharmacy bill 3150 INR';
    const res = await capture({ content: secret, ...extra });
    const { node_id } = (await res.json()) as { node_id: string };

    const { rows } = await db.query<{
      row: string;
      is_encrypted: boolean;
      privacy_tier: string;
      content_md: string;
      payload_json: unknown;
    }>(
      `SELECT n::text AS row, is_encrypted, privacy_tier, content_md, payload_json
         FROM nodes n WHERE id = $1`,
      [node_id],
    );
    const row = rows[0];
    expect(row).toMatchObject({ is_encrypted: true, privacy_tier: tier });
    expect(row?.row).not.toMatch(/Insulin|3150|pharmacy/);
    expect(row?.content_md).toMatch(/^enc:v1:/);

    const cipher = createFieldCipher(t.key);
    expect(cipher.openText(row?.content_md ?? '', nodeAad(node_id, 'content_md'))).toBe(secret);
    expect(cipher.decryptJson(row?.payload_json, nodeAad(node_id, 'payload_json'))).toMatchObject({
      title: secret,
    });
  });

  it('links every capture to a single day_node and is idempotent on sha256', async () => {
    const content = 'Idea: neighbourhood tool library';
    const sha256 = sha256Hex(content);
    const created = (await (await capture({ content, sha256 })).json()) as { node_id: string };
    await capture({ content: 'Another thought' });
    const dup = await capture({ content, sha256 });
    expect(dup.status).toBe(200);
    expect(await dup.json()).toMatchObject({ status: 'duplicate', node_id: created.node_id });

    const days = await db.query<{ id: string }>(
      `SELECT id FROM nodes WHERE type = 'day_node' AND title = '2026-12-18'`,
    );
    expect(days.rows).toHaveLength(1);
    const edges = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM edges WHERE relation = 'occurred_on' AND target_id = $1`,
      [days.rows[0]?.id],
    );
    expect(edges.rows[0]?.n).toBe('2');
    const ev = await db.query<{ result_node_id: string; processing_state: string }>(
      'SELECT result_node_id, processing_state FROM ingest_events WHERE sha256 = $1',
      [sha256],
    );
    expect(ev.rows[0]).toEqual({ result_node_id: created.node_id, processing_state: 'completed' });
  });

  it('reminders sync completes tasks, resolves blockers, and stores the cursor', async () => {
    const visa = (
      (await (await capture({ content: 'todo: Get visa' })).json()) as { node_id: string }
    ).node_id;
    const flights = (
      (await (await capture({ content: 'todo: Book flights' })).json()) as { node_id: string }
    ).node_id;
    await db.query(`INSERT INTO edges (source_id, target_id, relation) VALUES ($1, $2, 'blocks')`, [
      visa,
      flights,
    ]);

    const res = await t.app.request('/api/sync/reminders', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: [{ id: 'R-9', title: 'get visa' }] }),
    });
    expect(await res.json()).toMatchObject({
      completed: [{ node_id: visa, matched_by: 'title' }],
      unblocked: [{ node_id: flights }],
    });

    const node = await db.query<{ status: string; external_ref: string }>(
      'SELECT status, external_ref FROM nodes WHERE id = $1',
      [visa],
    );
    expect(node.rows[0]).toEqual({ status: 'done', external_ref: 'R-9' });
    const edge = await db.query<{ status: string; valid_to: Date | null }>(
      `SELECT status, valid_to FROM edges WHERE relation = 'blocks'`,
    );
    expect(edge.rows[0]?.status).toBe('done');
    expect(edge.rows[0]?.valid_to).toBeInstanceOf(Date);
    const cursor = await db.query(`SELECT 1 FROM sync_cursors WHERE key = 'apple_reminders'`);
    expect(cursor.rows).toHaveLength(1);
  });

  it('briefing reads open tasks and due financial entries from the database', async () => {
    await capture({ content: 'todo: Renew passport 2026-12-19' });
    await capture({ content: 'Water bill due 2026-12-21', node_type: 'financial_entry' });
    const res = await t.app.request('/api/briefing', { headers: bearer(TOKENS.owner) });
    expect(await res.json()).toMatchObject({
      open_tasks: [{ title: 'Renew passport', due: '2026-12-19' }],
      financial_reminders: [{ title: 'Water bill', due: '2026-12-21' }],
    });
  });

  it('briefing: linked meetings respect the edge tier and show decrypted titles', async () => {
    const task = (
      (await (await capture({ content: 'todo: Prepare notes' })).json()) as { node_id: string }
    ).node_id;
    const id = crypto.randomUUID();
    const sealed = sealNode(
      {
        id,
        type: 'meeting',
        title: 'Divorce lawyer consult',
        content_md: null,
        payload: {},
        privacy_tier: 'personal_private',
        status: 'active',
        day: '2026-12-18',
      },
      createFieldCipher(t.key),
      {},
    );
    await db.query(
      `INSERT INTO nodes (id, type, title, payload_json, is_encrypted, privacy_tier)
       VALUES ($1, 'meeting', $2, $3::jsonb, true, 'personal_private')`,
      [id, sealed.title, JSON.stringify(sealed.payload_json)],
    );
    const standardMeeting = await db.query<{ id: string }>(
      `INSERT INTO nodes (type, title, created_at) VALUES ('meeting', 'Leaky sync', now() - interval '1 hour')
       RETURNING id`,
    );
    await db.query(
      `INSERT INTO edges (source_id, target_id, relation, privacy_tier)
       VALUES ($1, $2, 'mentions', 'personal_private'), ($1, $3, 'mentions', 'financial')`,
      [task, id, standardMeeting.rows[0]?.id],
    );

    const titleFor = async (token: typeof TOKENS.owner) => {
      const res = await t.app.request('/api/briefing', { headers: bearer(token) });
      const body = (await res.json()) as {
        open_tasks: { node_id: string; meeting_title: string | null }[];
      };
      return body.open_tasks.find((x) => x.node_id === task)?.meeting_title;
    };
    // Owner holds personal_private: newest linked meeting is the encrypted one, decrypted.
    expect(await titleFor(TOKENS.owner)).toBe('Divorce lawyer consult');
    // Standard token: the encrypted meeting is out of tier, and the standard meeting is only
    // reachable through a `financial` edge, so nothing is linked.
    expect(await titleFor(TOKENS.standard)).toBeNull();
  });
});
