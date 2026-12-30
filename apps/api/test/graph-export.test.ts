import { createFieldCipher } from '@optima/privacy-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { DELTA_OVERLAP_MS, HELUMI_CURSOR_KEY } from '../src/routes/export.ts';
import { baseDeps, bearer, buildTestApp, FIXED_NOW, TOKENS, type TestApp } from './helpers/app.ts';
import { link, seed } from './helpers/seed.ts';

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
  t.memory.now = () => FIXED_NOW;
});
afterEach(async () => {
  await t.cleanup();
});

function seedGraph() {
  const day = seed(t, { type: 'day_node', title: '2026-12-18', payload: { date: '2026-12-18' } });
  const project = seed(t, { type: 'project', title: 'Optima OS' });
  const meeting = seed(t, { type: 'meeting', title: 'Design sync', content_md: 'Ship it.' });
  const task = seed(t, { type: 'task', title: 'Write exporter', payload: { due: '2026-12-20' } });
  const bill = seed(t, {
    type: 'financial_entry',
    title: 'Electricity bill',
    content_md: 'INR 4,200',
    privacy_tier: 'financial',
  });
  const therapy = seed(t, {
    type: 'idea',
    title: 'Therapy journaling',
    privacy_tier: 'personal_private',
  });
  link(t, meeting, day, 'occurred_on');
  link(t, bill, day, 'occurred_on');
  link(t, meeting, project, 'relates_to');
  link(t, task, meeting, 'belongs_to');
  link(t, meeting, bill, 'relates_to', 'financial');
  link(t, therapy, meeting, 'inspired_by', 'personal_private');
  return { day, project, meeting, task, bill, therapy };
}

interface GraphBody {
  nodes: { id: string; title: string; type: string; privacy_tier: string; matched: boolean }[];
  edges: { source_id: string; target_id: string; relation: string; privacy_tier: string }[];
  truncated: boolean;
}

function getGraph(token = TOKENS.owner, query = '') {
  return t.app.request(`/api/graph${query}`, { headers: bearer(token) });
}

it.each(['/api/graph', '/api/export/delta'])(
  'filters before decrypting even if the store overreturns on %s',
  async (route) => {
    const { meeting, project } = seedGraph();
    seed(t, { type: 'idea', title: 'Health journal', privacy_tier: 'private_health' });
    link(t, meeting, project, 'hidden_relation', 'private_health');
    const snapshot = await t.memory.loadGraph([
      'standard',
      'financial',
      'personal_private',
      'private_health',
    ]);
    vi.spyOn(t.memory, 'loadGraph').mockResolvedValue(snapshot);
    const cipher = createFieldCipher(t.key);
    const decrypt = vi.spyOn(cipher, 'decryptJson');
    const open = vi.spyOn(cipher, 'openText');
    const app = createApp(baseDeps({ store: t.memory, cipher }));
    const response = await app.request(route, { headers: bearer(TOKENS.standard) });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).toContain('Design sync');
    expect(text).not.toContain('hidden_relation');
    for (const n of snapshot.nodes.filter((n) => n.is_encrypted)) expect(text).not.toContain(n.id);
    expect(decrypt).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  },
);

describe('GET /api/graph', () => {
  it('returns decrypted titles for every tier the owner token holds', async () => {
    const g = seedGraph();
    const res = await getGraph();
    expect(res.status).toBe(200);
    const body = (await res.json()) as GraphBody;
    expect(body.nodes.map((n) => n.title).sort()).toEqual([
      '2026-12-18',
      'Design sync',
      'Electricity bill',
      'Optima OS',
      'Therapy journaling',
      'Write exporter',
    ]);
    expect(body.edges).toHaveLength(6);
    expect(body.edges).toContainEqual(
      expect.objectContaining({
        source_id: g.meeting.id,
        target_id: g.bill.id,
        privacy_tier: 'financial',
      }),
    );
  });

  it('never exposes out-of-scope nodes, edges, labels, or ciphertext to a standard token', async () => {
    const g = seedGraph();
    const res = await getGraph(TOKENS.standard);
    const text = await res.text();
    const body = JSON.parse(text) as GraphBody;
    expect(body.nodes.map((n) => n.privacy_tier)).toEqual(Array(4).fill('standard'));
    expect(body.edges.every((e) => e.privacy_tier === 'standard')).toBe(true);
    expect(text).not.toMatch(/Electricity|Therapy|Financial entry|Idea ·|enc:v1|"ct"|"iv"/);
    expect(text).not.toContain(g.bill.id);
    expect(text).not.toContain(g.therapy.id);
  });

  it('filters by query and node type, returning 1-hop context neighbors', async () => {
    const g = seedGraph();
    const body = (await (await getGraph(TOKENS.standard, '?q=design')).json()) as GraphBody;
    expect(body.nodes.find((n) => n.matched)?.id).toBe(g.meeting.id);
    expect(
      body.nodes
        .filter((n) => !n.matched)
        .map((n) => n.title)
        .sort(),
    ).toEqual(['2026-12-18', 'Optima OS', 'Write exporter']);
    const typed = (await (
      await getGraph(TOKENS.owner, '?type=financial_entry,project&limit=2')
    ).json()) as GraphBody;
    expect(typed.nodes.map((n) => n.title).sort()).toEqual(['Electricity bill', 'Optima OS']);
    expect(typed.truncated).toBe(true);
    // Encrypted titles are searchable only after scoped decryption.
    const secret = (await (await getGraph(TOKENS.owner, '?q=electricity')).json()) as GraphBody;
    expect(secret.nodes.filter((n) => n.matched).map((n) => n.id)).toEqual([g.bill.id]);
    const hidden = (await (await getGraph(TOKENS.standard, '?q=electricity')).json()) as GraphBody;
    expect(hidden.nodes).toEqual([]);
  });

  it.each([
    ['unknown type', '?type=spaceship'],
    ['limit too large', '?limit=99999'],
    ['unknown param', '?tier=financial'],
  ])('returns 400 for %s', async (_l, query) => {
    expect((await getGraph(TOKENS.owner, query)).status).toBe(400);
  });

  it('requires the graph scope and returns nothing for a token without tiers', async () => {
    seedGraph();
    expect((await getGraph(TOKENS.briefingOnly)).status).toBe(403);
    expect(await (await getGraph(TOKENS.noTiers)).json()).toEqual({
      nodes: [],
      edges: [],
      truncated: false,
    });
    expect((await t.app.request('/api/graph')).status).toBe(401);
  });
});

interface DeltaBody {
  cursor: string;
  since: string | null;
  full: boolean;
  files: { path: string; content: string; node_id: string | null; modified_at: string }[];
}

function delta(token = TOKENS.owner, query = '') {
  return t.app.request(`/api/export/delta${query}`, { headers: bearer(token) });
}

describe('GET /api/export/delta', () => {
  it('does not advance the cursor past an undecryptable in-scope note', async () => {
    const { bill } = seedGraph();
    bill.payload_json = {};
    const response = await t.app.request('/api/export/delta', { headers: bearer(TOKENS.owner) });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'export_incomplete' });
    expect(t.memory.cursors.has(HELUMI_CURSOR_KEY)).toBe(false);
  });

  it('exports the full scoped vault with decrypted sensitive notes for the owner', async () => {
    seedGraph();
    const res = await delta();
    expect(res.status).toBe(200);
    const body = (await res.json()) as DeltaBody;
    expect(body.full).toBe(true);
    expect(body.files.map((f) => f.path)).toEqual([
      'Daily/2026-12-18.md',
      'Finance/2026-12-18 Electricity bill.md',
      'Ideas/Therapy journaling.md',
      'Meetings/2026-12-18 Design sync.md',
      'Projects/Optima OS.md',
      '_backups/optima-graph.json',
    ]);
    const finance = body.files.find((f) => f.path.startsWith('Finance/'));
    expect(finance?.content).toContain('INR 4,200');
    const meeting = body.files.find((f) => f.path.startsWith('Meetings/'))?.content ?? '';
    expect(meeting).toContain('project: "[[Optima OS]]"');
    expect(meeting).toContain('- [ ] Write exporter (due 2026-12-20)');
    const backup = body.files.at(-1)?.content ?? '';
    expect(backup).not.toMatch(/Electricity|Therapy/);
    const cursor = new Date(FIXED_NOW.getTime() - DELTA_OVERLAP_MS).toISOString();
    expect(body.cursor).toBe(cursor);
    expect(t.memory.cursors.get(HELUMI_CURSOR_KEY)).toBe(cursor);
  });

  it('refuses to decrypt or export tiers the token does not hold', async () => {
    seedGraph();
    const text = await (await delta(TOKENS.standard)).text();
    const body = JSON.parse(text) as DeltaBody;
    expect(body.files.map((f) => f.path)).toEqual([
      'Daily/2026-12-18.md',
      'Meetings/2026-12-18 Design sync.md',
      'Projects/Optima OS.md',
      '_backups/optima-graph.json',
    ]);
    expect(text).not.toMatch(/Electricity|4,200|Therapy|"financial"|"personal_private"|enc:v1/);
  });

  it('returns only notes touched after `since`, including notes that link to a changed node', async () => {
    const g = seedGraph();
    const later = new Date(FIXED_NOW.getTime() + 60_000);
    t.memory.now = () => later;
    const project = t.memory.nodes.find((n) => n.id === g.project.id);
    if (project) Object.assign(project, { title: 'Optima OS v2', updated_at: later });

    const body = (await (
      await delta(TOKENS.standard, `?since=${FIXED_NOW.toISOString()}`)
    ).json()) as DeltaBody;
    expect(body.full).toBe(false);
    expect(body.files.map((f) => f.path)).toEqual([
      'Meetings/2026-12-18 Design sync.md',
      'Projects/Optima OS v2.md',
      '_backups/optima-graph.json',
    ]);
    expect(body.files[0]?.content).toContain('project: "[[Optima OS v2]]"');
    // A cursor never moves backwards, even when the overlap window reaches before `since`.
    expect(body.cursor).toBe(FIXED_NOW.toISOString());

    const none = (await (
      await delta(TOKENS.standard, `?since=${later.toISOString()}`)
    ).json()) as DeltaBody;
    expect(none.files).toEqual([]);
  });

  it('validates `since` and requires the export scope', async () => {
    expect((await delta(TOKENS.owner, '?since=yesterday')).status).toBe(400);
    expect((await delta(TOKENS.briefingOnly)).status).toBe(403);
    const empty = (await (await delta(TOKENS.noTiers)).json()) as DeltaBody;
    expect(empty.files.map((f) => f.path)).toEqual(['_backups/optima-graph.json']);
  });
});
