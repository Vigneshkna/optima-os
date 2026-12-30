import { createFieldCipher } from '@optima/privacy-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenRegistry } from '../src/auth/registry.ts';
import { sealNode } from '../src/lib/node-codec.ts';
import { REMINDERS_CURSOR_KEY } from '../src/routes/reminders.ts';
import { bearer, buildTestApp, FIXED_NOW, TOKENS, type TestApp } from './helpers/app.ts';

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.cleanup();
});

async function capture(body: Record<string, unknown>): Promise<string> {
  const res = await t.app.request('/api/ingest', {
    method: 'POST',
    headers: { ...bearer(TOKENS.owner), 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_device: 'iPhone', ...body }),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { node_id: string }).node_id;
}

function sync(body: unknown, token = TOKENS.owner) {
  return t.app.request('/api/sync/reminders', {
    method: 'POST',
    headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function briefing(token = TOKENS.owner, query = '') {
  return t.app.request(`/api/briefing${query}`, { headers: bearer(token) });
}

describe('POST /api/sync/reminders', () => {
  it('marks tasks done by external_ref or normalized title and records the cursor', async () => {
    const milk = await capture({ content: 'todo: Buy milk' });
    const rent = await capture({ content: 'todo: Pay rent' });
    const rentNode = t.memory.nodes.find((n) => n.id === rent);
    if (rentNode) rentNode.external_ref = 'R-RENT';

    const res = await sync({
      completed: [
        { id: 'R-RENT', title: 'renamed in Reminders', completed_at: '2026-12-18T02:00:00Z' },
        { id: 'R-MILK', title: '  buy MILK! ' },
        { title: 'Something unknown' },
      ],
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      completed: [
        { node_id: rent, title: 'Pay rent', matched_by: 'external_ref', reminder_id: 'R-RENT' },
        { node_id: milk, title: 'Buy milk', matched_by: 'title', reminder_id: 'R-MILK' },
      ],
      unmatched: [{ title: 'Something unknown' }],
      unblocked: [],
    });
    expect(t.memory.nodes.find((n) => n.id === milk)).toMatchObject({
      status: 'done',
      external_ref: 'R-MILK',
    });
    expect(t.memory.cursors.get(REMINDERS_CURSOR_KEY)).toBe('2026-12-18T02:00:00.000Z');
  });

  it('matches encrypted tasks by their decrypted title', async () => {
    const id = await capture({
      content: 'todo: Book therapy session',
      privacy_tier: 'personal_private',
    });
    const res = await sync({ completed: [{ title: 'Book therapy session' }] });
    expect(((await res.json()) as { completed: unknown[] }).completed).toHaveLength(1);
    expect(t.memory.nodes.find((n) => n.id === id)?.status).toBe('done');
  });

  it('never touches tasks outside the token tier scope', async () => {
    const id = await capture({
      content: 'todo: Book therapy session',
      privacy_tier: 'personal_private',
    });
    const res = await sync({ completed: [{ title: 'Book therapy session' }] }, TOKENS.standard);
    expect(await res.json()).toMatchObject({
      completed: [],
      unmatched: [{ title: 'Book therapy session' }],
    });
    expect(t.memory.nodes.find((n) => n.id === id)?.status).toBe('active');
  });

  it('resolves blockers and reports newly unblocked tasks', async () => {
    const blocker = await capture({ content: 'todo: Get visa' });
    const blocked = await capture({ content: 'todo: Book flights' });
    t.memory.edges.push({
      source_id: blocker,
      target_id: blocked,
      relation: 'blocks',
      status: 'active',
      privacy_tier: 'standard',
    });

    const res = await sync({ completed: [{ title: 'Get visa' }] });
    expect(await res.json()).toMatchObject({ unblocked: [{ node_id: blocked }] });
    expect(t.memory.edges.find((e) => e.relation === 'blocks')?.status).toBe('done');
  });

  it('uses the current time as cursor when no completed_at is supplied', async () => {
    await sync({ completed: [{ title: 'nothing' }] });
    expect(t.memory.cursors.get(REMINDERS_CURSOR_KEY)).toBe(FIXED_NOW.toISOString());
  });

  it.each([
    ['empty list', { completed: [] }],
    ['item without id or title', { completed: [{}] }],
    ['bad timestamp', { completed: [{ title: 'x', completed_at: 'yesterday' }] }],
  ])('returns 400 for %s', async (_l, body) => {
    expect((await sync(body)).status).toBe(400);
  });

  it('requires the reminders scope', async () => {
    const res = await sync({ completed: [{ title: 'x' }] }, TOKENS.briefingOnly);
    expect(res.status).toBe(403);
  });
});

interface Briefing {
  date: string;
  message: string;
  open_task_count: number;
  open_tasks: {
    node_id: string;
    title: string;
    due: string | null;
    overdue: boolean;
    meeting_title: string | null;
  }[];
  meetings: { title: string }[];
  financial_reminders: { title: string; due: string | null }[];
  recovery: { state: string } | null;
}

describe('GET /api/briefing', () => {
  beforeEach(async () => {
    await capture({ content: 'todo: Draft proposal 2026-12-17' });
    await capture({ content: 'todo: Plan weekend tomorrow' });
    await capture({ content: 'todo: Call oncologist', privacy_tier: 'private_health' });
    await capture({ content: 'Electricity bill due 2026-12-20', node_type: 'financial_entry' });
    await capture({ content: 'Car insurance due 2027-03-01', node_type: 'financial_entry' });
    const meeting = t.memory.addNode({
      id: crypto.randomUUID(),
      type: 'meeting',
      title: 'Design sync',
    });
    const proposal = t.memory.nodes.find((n) => n.title === 'Draft proposal');
    t.memory.edges.push({
      source_id: proposal?.id ?? '',
      target_id: meeting.id,
      relation: 'mentions',
      status: 'active',
      privacy_tier: 'standard',
    });
  });

  it('gives the owner a calm, prioritized kickoff across all scoped tiers', async () => {
    const res = await briefing();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Briefing;
    expect(body.date).toBe('2026-12-18');
    expect(body.open_task_count).toBe(3);
    expect(body.open_tasks.map((x) => x.title)).toEqual([
      'Draft proposal',
      'Plan weekend',
      'Call oncologist',
    ]);
    expect(body.open_tasks[0]).toMatchObject({
      due: '2026-12-17',
      overdue: true,
      meeting_title: 'Design sync',
    });
    expect(body.meetings).toEqual([expect.objectContaining({ title: 'Design sync' })]);
    expect(body.financial_reminders).toEqual([
      expect.objectContaining({ title: 'Electricity bill', due: '2026-12-20' }),
    ]);
    expect(body.recovery).toEqual({ state: 'unknown' });
    expect(body.message).toMatch(
      /^Good morning\. You have 3 open tasks; start with “Draft proposal”\./,
    );
    expect(body.message).toContain('1 payment due this week');
  });

  it('omits private tiers entirely for a standard-scoped token', async () => {
    const res = await briefing(TOKENS.standard);
    const text = await res.text();
    const body = JSON.parse(text) as Briefing;
    expect(body.open_task_count).toBe(2);
    expect(body.financial_reminders).toEqual([]);
    expect(body.recovery).toBeNull();
    expect(text).not.toMatch(/oncologist|Electricity|"private_health"|"financial"/);
  });

  it('accepts an explicit date and rejects malformed ones', async () => {
    expect(
      ((await (await briefing(TOKENS.owner, '?date=2026-12-25')).json()) as Briefing).date,
    ).toBe('2026-12-25');
    expect((await briefing(TOKENS.owner, '?date=2026-13-40')).status).toBe(400);
  });

  it('returns an empty briefing without touching the store for a token with no tier scopes', async () => {
    const read = vi.spyOn(t.memory, 'getBriefingSnapshot');
    const res = await briefing(TOKENS.noTiers);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Briefing;
    expect(body).toMatchObject({
      open_task_count: 0,
      open_tasks: [],
      meetings: [],
      financial_reminders: [],
      recovery: null,
    });
    expect(body.message).toContain('Nothing is pressing');
    expect(read).not.toHaveBeenCalled();
  });

  it('hides a linked meeting when the linking edge is outside the token tiers', async () => {
    const plan = t.memory.nodes.find((n) => n.title === 'Plan weekend');
    const offsite = t.memory.addNode({
      id: crypto.randomUUID(),
      type: 'meeting',
      title: 'Offsite',
    });
    t.memory.edges.push({
      source_id: plan?.id ?? '',
      target_id: offsite.id,
      relation: 'mentions',
      status: 'active',
      privacy_tier: 'financial',
    });

    const standard = (await (await briefing(TOKENS.standard)).json()) as Briefing;
    expect(standard.open_tasks.find((x) => x.title === 'Plan weekend')?.meeting_title).toBeNull();
    const owner = (await (await briefing()).json()) as Briefing;
    expect(owner.open_tasks.find((x) => x.title === 'Plan weekend')?.meeting_title).toBe('Offsite');
  });

  it('shows the decrypted title of an encrypted linked meeting', async () => {
    const id = crypto.randomUUID();
    const sealed = sealNode(
      {
        id,
        type: 'meeting',
        title: 'Couples therapy intake',
        content_md: null,
        payload: {},
        privacy_tier: 'personal_private',
        status: 'active',
        day: '2026-12-18',
      },
      createFieldCipher(t.key),
      {},
    );
    t.memory.addNode(sealed);
    const plan = t.memory.nodes.find((n) => n.title === 'Plan weekend');
    t.memory.edges.push({
      source_id: plan?.id ?? '',
      target_id: id,
      relation: 'mentions',
      status: 'active',
      privacy_tier: 'personal_private',
    });

    const owner = (await (await briefing()).json()) as Briefing;
    expect(sealed.title).not.toContain('therapy');
    expect(owner.open_tasks.find((x) => x.title === 'Plan weekend')?.meeting_title).toBe(
      'Couples therapy intake',
    );
    const standard = await (await briefing(TOKENS.standard)).text();
    expect(standard).not.toContain('therapy');
  });
});

describe('Cache-Control: no-store on authenticated error responses', () => {
  it.each([
    ['403 missing scope', () => sync({ completed: [{ title: 'x' }] }, TOKENS.briefingOnly), 403],
    ['400 invalid body', () => sync({ completed: [] }), 400],
    ['404 unknown route', () => t.app.request('/api/nope', { headers: bearer(TOKENS.owner) }), 404],
  ])('sets no-store on %s', async (_l, send, status) => {
    const res = await send();
    expect(res.status).toBe(status);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('sets no-store on a 500 raised before any route middleware completes', async () => {
    const throwing = {
      authenticate: () => {
        throw new Error('registry broken');
      },
    };
    const broken = await buildTestApp({ tokens: throwing as unknown as TokenRegistry });
    const res = await broken.app.request('/api/briefing', { headers: bearer(TOKENS.owner) });
    expect(res.status).toBe(500);
    expect(res.headers.get('cache-control')).toBe('no-store');
    await broken.cleanup();
  });

  it('sets no-store on 500 responses from a failing handler', async () => {
    vi.spyOn(t.memory, 'getBriefingSnapshot').mockRejectedValueOnce(new Error('db exploded'));
    const res = await briefing();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal_error' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
