import { createFieldCipher, openNode, nodeAad } from '@optima/privacy-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bearer, buildTestApp, FIXED_NOW, TOKENS, type TestApp } from './helpers/app.ts';
import type { MemoryNode } from './helpers/memory-store.ts';
import { link, seed } from './helpers/seed.ts';

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
  t.memory.now = () => FIXED_NOW;
});
afterEach(async () => {
  await t.cleanup();
});

const TRANSCRIPT = [
  '[0s] Speaker 1: Welcome everyone.',
  "[3s] Speaker 2: I'll ship the exporter.",
  '[9s] Speaker 20: Sounds good, speaker 2.',
].join('\n');

function seedMeeting(tier: 'standard' | 'personal_private' = 'personal_private') {
  const meeting = seed(t, {
    type: 'meeting',
    title: 'Sync with Speaker 2',
    content_md: '- Speaker 2 will ship the exporter.\n- Speaker 20 reviews.',
    privacy_tier: tier,
    payload: {
      transcript: TRANSCRIPT,
      decisions: ['Speaker 2 owns Slice 4'],
      proposed_edges: [{ source_title: 'Sync with Speaker 2', target_title: 'Optima' }],
      speaker_resolutions: [
        { speaker_label: 'Speaker 1', resolved_name: 'Vignesh', confidence: 0.9 },
        { speaker_label: 'Speaker 2', resolved_name: 'Pri', confidence: 0.4 },
      ],
    },
  });
  const ship = seed(t, {
    type: 'task',
    title: 'Ship exporter',
    content_md: 'Owner: Speaker 2',
    privacy_tier: tier,
    payload: {
      op: 'create',
      assignee: 'Speaker 2',
      notes: 'Owner: Speaker 2',
      match_title: 'Ask Speaker 2',
    },
  });
  const other = seed(t, {
    type: 'task',
    title: 'Book room',
    privacy_tier: tier,
    payload: { op: 'create', assignee: 'Speaker 1' },
  });
  link(t, ship, meeting, 'belongs_to');
  link(t, other, meeting, 'belongs_to');
  const priya = seed(t, {
    type: 'person',
    title: 'Priya',
    privacy_tier: tier,
    payload: { aliases: [] },
  });
  return { meeting, ship, other, priya };
}

function rename(id: string, body: unknown, token = TOKENS.owner) {
  return t.app.request(`/api/nodes/${id}/speaker`, {
    method: 'PATCH',
    headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function open(node: MemoryNode | undefined) {
  if (!node) throw new Error('missing node');
  const cipher = createFieldCipher(t.key);
  const { title, payload } = openNode(node, cipher);
  const content =
    node.is_encrypted && node.content_md !== null
      ? cipher.openText(node.content_md, nodeAad(node.id, 'content_md'))
      : node.content_md;
  return { title, payload, content };
}

const find = (id: string) => t.memory.nodes.find((n) => n.id === id);

describe('PATCH /api/nodes/:id/speaker', () => {
  it('renames the label across transcript, MoM, tasks, aliases, and edges atomically (encrypted tier)', async () => {
    const s = seedMeeting();
    const res = await rename(s.meeting.id, { label: 'Speaker 2', person_id: s.priya.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      meeting_id: s.meeting.id,
      label: 'Speaker 2',
      person: { id: s.priya.id, name: 'Priya', created: false },
      replacements: 9,
      tasks_updated: [s.ship.id],
      aliases_added: ['Pri'],
    });

    const meeting = open(find(s.meeting.id));
    expect(meeting.title).toBe('Sync with Priya');
    expect(meeting.payload.transcript).toBe(
      [
        '[0s] Speaker 1: Welcome everyone.',
        "[3s] Priya: I'll ship the exporter.",
        '[9s] Speaker 20: Sounds good, Priya.',
      ].join('\n'),
    );
    expect(meeting.content).toBe('- Priya will ship the exporter.\n- Speaker 20 reviews.');
    expect(meeting.payload.decisions).toEqual(['Priya owns Slice 4']);
    expect(meeting.payload.proposed_edges).toEqual([
      { source_title: 'Sync with Priya', target_title: 'Optima' },
    ]);
    expect(meeting.payload.speaker_resolutions).toEqual([
      { speaker_label: 'Speaker 1', resolved_name: 'Vignesh', confidence: 0.9 },
      { speaker_label: 'Speaker 2', resolved_name: 'Priya', confidence: 1 },
    ]);
    expect(open(find(s.ship.id))).toMatchObject({
      content: 'Owner: Priya',
      payload: { assignee: 'Priya', notes: 'Owner: Priya', match_title: 'Ask Priya' },
    });
    expect(open(find(s.other.id)).payload.assignee).toBe('Speaker 1');
    expect(open(find(s.priya.id)).payload.aliases).toEqual(['Pri']);

    // Still sealed at rest: neutral title, no plaintext names in the stored row.
    const stored = find(s.meeting.id);
    expect(stored?.is_encrypted).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(/Priya|ship the exporter/);
    expect(t.memory.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source_id: s.meeting.id,
          target_id: s.priya.id,
          relation: 'mentions',
        }),
        expect.objectContaining({
          source_id: s.ship.id,
          target_id: s.priya.id,
          relation: 'assigned_to',
        }),
      ]),
    );

    // The rename flows into the Obsidian export.
    const delta = (await (
      await t.app.request('/api/export/delta', { headers: bearer(TOKENS.owner) })
    ).json()) as {
      files: { path: string; content: string }[];
    };
    const note = delta.files.find((f) => f.path === 'Meetings/2026-12-18 Sync with Priya.md');
    expect(note?.content).toContain('- [ ] Ship exporter — [[Priya]]');
    expect(note?.content).not.toMatch(/Speaker 2\b/);
  });

  it('creates a new person in the meeting tier when the name is unknown, and reuses it after', async () => {
    const s = seedMeeting('standard');
    const res = await rename(s.meeting.id, { label: 'Speaker 2', name: 'Arjun' }, TOKENS.standard);
    const body = (await res.json()) as { person: { id: string; created: boolean } };
    expect(body.person.created).toBe(true);
    expect(find(body.person.id)).toMatchObject({
      type: 'person',
      title: 'Arjun',
      privacy_tier: 'standard',
      payload_json: { aliases: ['Pri'] },
    });
    const again = await rename(
      s.meeting.id,
      { label: 'Speaker 1', name: 'arjun' },
      TOKENS.standard,
    );
    expect(((await again.json()) as { person: { id: string } }).person.id).toBe(body.person.id);
    expect(t.memory.nodes.filter((n) => n.type === 'person' && n.title === 'Arjun')).toHaveLength(
      1,
    );
  });

  it('keeps private speaker aliases off a shared standard person', async () => {
    const { meeting } = seedMeeting();
    const person = seed(t, { type: 'person', title: 'Sam' });
    const res = await rename(meeting.id, { label: 'Speaker 2', person_id: person.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ aliases_added: [] });
    for (const route of ['/api/graph', '/api/export/delta']) {
      const response = await t.app.request(route, { headers: bearer(TOKENS.standard) });
      expect(await response.text()).not.toContain('Pri');
    }
  });

  it('rolls back rather than copying a private speaker into a standard task', async () => {
    const { meeting, priya } = seedMeeting();
    const task = seed(t, { type: 'task', title: 'Ask Speaker 2' });
    link(t, task, meeting, 'belongs_to');
    const before = JSON.stringify(t.memory.nodes);
    expect((await rename(meeting.id, { label: 'Speaker 2', person_id: priya.id })).status).toBe(
      409,
    );
    expect(JSON.stringify(t.memory.nodes)).toBe(before);
  });

  it('changes nothing when any linked task is outside the token scope', async () => {
    const s = seedMeeting('standard');
    const secret = seed(t, {
      type: 'task',
      title: 'Pay Speaker 2 invoice',
      privacy_tier: 'financial',
      payload: { assignee: 'Speaker 2' },
    });
    link(t, secret, s.meeting, 'belongs_to', 'financial');
    const before = JSON.stringify({ nodes: t.memory.nodes, edges: t.memory.edges });
    const res = await rename(s.meeting.id, { label: 'Speaker 2', name: 'Priya' }, TOKENS.standard);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', required_scope: 'tier:financial' });
    expect(JSON.stringify({ nodes: t.memory.nodes, edges: t.memory.edges })).toBe(before);
  });

  it('hides meetings outside the token tiers and rejects unknown labels', async () => {
    const s = seedMeeting('personal_private');
    expect(
      (await rename(s.meeting.id, { label: 'Speaker 2', name: 'X' }, TOKENS.standard)).status,
    ).toBe(404);
    const missing = await rename(s.meeting.id, { label: 'Speaker 7', name: 'X' });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'label_not_found' });
  });

  it('refuses to copy a stricter-tier person name into a less protected meeting', async () => {
    const s = seedMeeting('standard');
    const secret = seed(t, { type: 'person', title: 'Dr. Rao', privacy_tier: 'private_health' });
    const res = await rename(s.meeting.id, { label: 'Speaker 2', person_id: secret.id });
    expect(res.status).toBe(409);
    expect(open(find(s.meeting.id)).payload.transcript).toBe(TRANSCRIPT);
  });

  it.each([
    ['non-uuid id', 'not-a-uuid', { label: 'Speaker 2', name: 'X' }],
    ['bad label', null, { label: 'Bob', name: 'X' }],
    ['missing target', null, { label: 'Speaker 2' }],
    ['unknown field', null, { label: 'Speaker 2', name: 'X', privacy_tier: 'standard' }],
  ])('returns 400 for %s', async (_l, id, body) => {
    const s = seedMeeting('standard');
    expect((await rename(id ?? s.meeting.id, body)).status).toBe(400);
  });

  it('requires the graph scope', async () => {
    const s = seedMeeting('standard');
    expect(
      (await rename(s.meeting.id, { label: 'Speaker 2', name: 'X' }, TOKENS.briefingOnly)).status,
    ).toBe(403);
  });
});
