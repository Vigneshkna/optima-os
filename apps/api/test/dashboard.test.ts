import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DASHBOARD_MAX_BYTES } from '../src/routes/dashboard.ts';
import { bearer, buildTestApp, FIXED_NOW, TOKENS, type TestApp } from './helpers/app.ts';
import { link, seed } from './helpers/seed.ts';

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
  t.memory.now = () => FIXED_NOW;
});
afterEach(async () => {
  await t.cleanup();
});

function dashboard(token = TOKENS.owner) {
  return t.app.request('/api/dashboard', { headers: bearer(token) });
}

function event(state: string, tier: 'standard' | 'private_health', updated_at = FIXED_NOW) {
  t.memory.events.push({
    id: crypto.randomUUID(),
    sha256: crypto.randomUUID(),
    source_device: 'iPhone',
    event_type: 'audio_meeting',
    privacy_tier: tier,
    processing_state: state,
    result_node_id: null,
    updated_at,
  });
}

const ANY_ID = expect.any(String) as unknown as string;

describe('GET /api/dashboard', () => {
  beforeEach(() => {
    seed(t, { type: 'task', title: 'Later task' });
    seed(t, { type: 'task', title: 'Overdue task', payload: { due: '2026-12-01' } });
    seed(t, { type: 'task', title: 'Call oncologist', privacy_tier: 'private_health' });
    seed(t, { type: 'task', title: 'Done task', status: 'done' });
    seed(t, { type: 'meeting', title: 'Design sync' });
    seed(t, { type: 'meeting', title: 'Old sync', at: new Date('2026-11-01T00:00:00Z') });
    const idea = seed(t, { type: 'idea', title: 'Suggested', status: 'proposed' });
    const meeting = seed(t, {
      type: 'meeting',
      title: 'Therapy',
      privacy_tier: 'personal_private',
    });
    link(t, idea, meeting, 'relates_to', 'personal_private', 'proposed');
    event('queued', 'standard');
    event('processing', 'standard');
    event('failed', 'standard');
    event('failed', 'standard', new Date('2026-10-01T00:00:00Z'));
    event('queued', 'private_health');
  });

  it('returns a compact widget payload across the token tiers', async () => {
    const res = await dashboard();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      date: '2026-12-18',
      generated_at: FIXED_NOW.toISOString(),
      open_task_count: 3,
      tasks: [
        { id: ANY_ID, title: 'Overdue task', due: '2026-12-01', overdue: true },
        { id: ANY_ID, title: 'Later task', due: null, overdue: false },
        { id: ANY_ID, title: 'Call oncologist', due: null, overdue: false },
      ],
      moms: [
        { id: ANY_ID, title: 'Design sync', created_at: FIXED_NOW.toISOString() },
        { id: ANY_ID, title: 'Therapy', created_at: FIXED_NOW.toISOString() },
      ],
      ingest: { queued: 2, processing: 1, failed: 1 },
      proposed_count: 2,
    });
  });

  it('counts and lists only the tiers a standard token holds', async () => {
    const text = await (await dashboard(TOKENS.standard)).text();
    expect(JSON.parse(text)).toMatchObject({
      open_task_count: 2,
      ingest: { queued: 1, processing: 1, failed: 1 },
      proposed_count: 1,
    });
    expect(text).not.toMatch(/oncologist|Therapy/);
  });

  it('stays under 5 KB even with many long, multi-byte titles', async () => {
    for (let i = 0; i < 300; i += 1) {
      seed(t, { type: 'task', title: `🚀 ${'ü'.repeat(400)} ${i}` });
      seed(t, { type: 'meeting', title: `会议 ${'界'.repeat(400)} ${i}` });
    }
    const res = await dashboard();
    const bytes = Buffer.byteLength(await res.text(), 'utf8');
    expect(bytes).toBeLessThan(DASHBOARD_MAX_BYTES);
    expect(bytes).toBeLessThan(5_000);
  });

  it('requires the dashboard scope and is empty for a token without tiers', async () => {
    expect((await dashboard(TOKENS.briefingOnly)).status).toBe(403);
    expect(await (await dashboard(TOKENS.noTiers)).json()).toMatchObject({
      open_task_count: 0,
      tasks: [],
      moms: [],
      ingest: { queued: 0, processing: 0, failed: 0 },
      proposed_count: 0,
    });
  });
});
