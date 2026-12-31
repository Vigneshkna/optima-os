import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  createDbClient,
  runMigrations,
  type IngestEventRow,
  type NodeRow,
} from '@optima/core-schema';
import { createFieldCipher, openNode, PolicyGuard } from '@optima/privacy-router';
import {
  meetingExtractionSchema,
  type ProviderBundle,
  type TranscribeInput,
} from '@optima/providers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanExpired } from '../src/audio.ts';
import { createWorker } from '../src/worker.ts';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('audio worker with PostgreSQL and FFmpeg', () => {
  const db = createDbClient({ connectionString: url ?? '' });
  let root: string;
  let raw: string;
  const transcribe = vi.fn(async ({ audioPath }: TranscribeInput) => {
    const text = audioPath.endsWith('0.m4a') ? 'First' : 'Second';
    await stat(audioPath);
    return {
      transcript: text,
      segments: [{ speaker: 'Speaker 1', text, startOffset: '1.5s', endOffset: '3s' }],
      model: 'mock',
    };
  });
  const extractMeeting = vi.fn(() =>
    Promise.resolve({
      model: 'mock',
      extraction: meetingExtractionSchema.parse({
        title: 'Weekly',
        summary_md: 'Minutes',
        speaker_resolutions: [
          { speaker_label: 'Speaker 1', resolved_name: 'Anne', confidence: 0.9 },
        ],
        tasks: [{ op: 'create', title: 'Publish', assignee: 'Ann' }],
        proposed_edges: [
          {
            source_title: 'Weekly',
            target_title: 'Release',
            target_type: 'project',
            relation: 'belongs_to',
            confidence: 0.8,
          },
        ],
      }),
    }),
  );
  const cloud = { name: 'mock', destination: 'free_cloud' } as const;
  const providers: ProviderBundle = {
    policyGuard: new PolicyGuard(),
    stt: { ...cloud, transcribe },
    llm: { ...cloud, extractMeeting },
    embedding: {
      ...cloud,
      embed: ({ texts }) =>
        Promise.resolve({
          vectors: texts.map(() => Array<number>(1024).fill(0.1)),
          dimensions: 1024,
          model: 'mock',
        }),
    },
  };
  const cipher = createFieldCipher(randomBytes(32));
  const worker = (bundle = providers) =>
    createWorker(db, bundle, {
      root,
      timeZone: 'Asia/Kolkata',
      cipher,
      encryptWorkConfidential: false,
    });
  beforeAll(async () => {
    await runMigrations(db.pool);
    root = await mkdtemp(join(tmpdir(), 'optima-worker-'));
    await promisify(execFile)('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=16000:cl=mono',
      '-t',
      '960',
      '-c:a',
      'aac',
      join(root, 'sample.m4a'),
    ]);
  }, 30000);
  afterAll(async () => {
    await db.close();
    if (root) await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    raw = join(root, `${randomUUID()}.m4a`);
    await copyFile(join(root, 'sample.m4a'), raw);
    await db.query('TRUNCATE nodes, edges, ingest_events CASCADE');
    await db.query(
      `INSERT INTO ingest_events (sha256,source_device,event_type,raw_path,processing_state,created_at,raw_expires_at)
      VALUES (repeat('a',64),'test','audio_meeting',$1,'queued','2026-10-01T20:00Z',now()+interval '7 days')`,
      [raw],
    );
  });
  const event = async () => {
    const [row] = (await db.query<IngestEventRow>('SELECT * FROM ingest_events')).rows;
    if (!row) throw new Error('Missing event');
    return row;
  };

  it('blocks disallowed audio before STT', async () => {
    await db.query("UPDATE ingest_events SET privacy_tier='financial'");
    await worker()();
    expect(transcribe).not.toHaveBeenCalled();
    expect(await event()).toMatchObject({
      processing_state: 'failed',
      error_message: 'Privacy policy denied processing',
    });
  });

  it('seals private transcripts and tasks when every provider is local', async () => {
    await db.query("UPDATE ingest_events SET privacy_tier='personal_private'");
    await worker({
      ...providers,
      stt: { ...providers.stt, destination: 'local' },
      llm: { ...providers.llm, destination: 'local' },
      embedding: { ...providers.embedding, destination: 'local' },
    })();
    const { rows } = await db.query<NodeRow>(
      "SELECT * FROM nodes WHERE type IN ('meeting','task') ORDER BY type",
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.privacy_tier).toBe('personal_private');
      expect(row.is_encrypted).toBe(true);
      expect(JSON.stringify(row)).not.toMatch(/Weekly|Publish|Minutes|Speaker 1/);
    }
    expect(rows.map((row) => openNode(row, cipher).title)).toEqual(['Weekly', 'Publish']);
  }, 30000);

  it('rejects traversal and symlinks without clearing the path', async () => {
    const link = join(root, `${randomUUID()}.m4a`);
    await symlink(raw, link);
    for (const path of [join(root, '..', `${randomUUID()}.m4a`), link]) {
      await db.query(
        "UPDATE ingest_events SET raw_path=$1, raw_expires_at=now()-interval '1 day'",
        [path],
      );
      await expect(cleanExpired(db, root)).rejects.toThrow();
      expect((await event()).raw_path).toBe(path);
    }
    expect((await stat(raw)).size).toBeGreaterThan(0);
  });

  it('sanitizes failures and leaves no partial graph', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    extractMeeting.mockRejectedValueOnce(
      Object.assign(new Error('models/gemini-2.5-flash is not found'), {
        name: 'ApiError',
        status: 404,
        cause: new Error('secret transcript'),
      }),
    );
    try {
      await worker()();
      const row = await event();
      expect(row).toMatchObject({
        processing_state: 'failed',
        error_message: 'Meeting extraction failed',
        result_node_id: null,
      });
      expect(log).toHaveBeenCalledExactlyOnceWith(
        '[worker]',
        row.id,
        'Meeting extraction failed',
        'name=ApiError status=404 message=models/gemini-2.5-flash is not found',
      );
    } finally {
      log.mockRestore();
    }
    expect((await db.query('SELECT id FROM nodes')).rows).toHaveLength(0);
  }, 30000);

  it('rolls back nodes, edges, and result_node_id atomically when the claim is lost', async () => {
    const extract = extractMeeting.getMockImplementation();
    if (!extract) throw new Error('Missing default extraction');
    extractMeeting.mockImplementationOnce(async () => {
      // Simulates a concurrent reset of the job while the LLM call is in flight.
      await db.query("UPDATE ingest_events SET processing_state='queued'");
      return extract();
    });
    await worker()();
    expect(await event()).toMatchObject({ processing_state: 'queued', result_node_id: null });
    expect((await db.query('SELECT id FROM nodes')).rows).toHaveLength(0);
    expect((await db.query('SELECT id FROM edges')).rows).toHaveLength(0);
  }, 30000);

  it('claims once, stitches 16 minutes, persists a graph, then removes only expired audio', async () => {
    await db.query(`INSERT INTO nodes (type,title,payload_json,privacy_tier) VALUES
      ('person','Anne','{"aliases":["Ann"]}','standard'),('person','Private','{}','personal_private'),
      ('project','Release','{}','standard'),('day_node','2026-10-02','{}','standard')`);
    const poll = worker();
    expect((await Promise.all([poll(), poll()])).sort()).toEqual([false, true]);
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(transcribe.mock.calls[0]?.[0].customVocabulary).toEqual(['Anne', 'Ann']);
    const first = transcribe.mock.calls[0]?.[0];
    if (!first) throw new Error('Missing first call');
    await expect(stat(first.audioPath)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(extractMeeting).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        knownPeople: [{ name: 'Anne', aliases: ['Ann'] }],
        meetingDate: '2026-10-02',
      }),
    );
    const nodes = await db.query<NodeRow>(
      "SELECT * FROM nodes WHERE type IN ('meeting','task') ORDER BY type",
    );
    expect(nodes.rows).toHaveLength(2);
    expect(nodes.rows.every((n) => n.embedding !== null)).toBe(true);
    expect(nodes.rows[0]).toMatchObject({
      content_md: 'Minutes',
      payload_json: {
        speaker_resolutions: [{ resolved_name: 'Anne' }],
      },
    });
    const transcript = nodes.rows[0]?.payload_json.transcript;
    expect(transcript).toMatch(/1\.5s.*Speaker 1.*First[\s\S]*901\.5s.*Speaker 1.*Second/);
    expect(extractMeeting).toHaveBeenCalledWith(expect.objectContaining({ transcript }));
    expect(await event()).toMatchObject({
      processing_state: 'completed',
      result_node_id: nodes.rows[0]?.id,
    });
    const days = await db.query("SELECT id FROM nodes WHERE type='day_node'");
    expect(days.rows).toHaveLength(1);
    const graph = async () =>
      (
        await db.query(`SELECT s.title AS source,relation,t.title AS target FROM edges
      JOIN nodes s ON source_id=s.id JOIN nodes t ON target_id=t.id ORDER BY edges.id`)
      ).rows;
    const edges = await graph();
    expect(edges).toEqual(
      expect.arrayContaining([
        { source: 'Weekly', relation: 'occurred_on', target: '2026-10-02' },
        { source: 'Publish', relation: 'occurred_on', target: '2026-10-02' },
        { source: 'Publish', relation: 'belongs_to', target: 'Weekly' },
        { source: 'Publish', relation: 'assigned_to', target: 'Anne' },
        { source: 'Weekly', relation: 'belongs_to', target: 'Release' },
      ]),
    );
    await cleanExpired(db, root);
    await stat(raw);
    await db.query(
      "UPDATE ingest_events SET raw_expires_at=now()-interval '8 days'+interval '7 days'",
    );
    await cleanExpired(db, root);
    await expect(stat(raw)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await event()).raw_path).toBeNull();
    expect(await graph()).toEqual(edges);
  }, 30000);
});
