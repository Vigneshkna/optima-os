import { createFieldCipher, PolicyGuard, PrivacyPolicyError } from '@optima/privacy-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeAad } from '../src/lib/node-codec.ts';
import { bearer, buildTestApp, sha256Hex, TOKENS, type TestApp } from './helpers/app.ts';

let t: TestApp;
beforeEach(async () => {
  t = await buildTestApp();
});
afterEach(async () => {
  await t.cleanup();
});

function capture(body: unknown, token = TOKENS.owner) {
  return t.app.request('/api/ingest', {
    method: 'POST',
    headers: { ...bearer(token), 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

interface CaptureBody {
  verified_sha256: string;
  node_id: string;
  status: string;
  node_type: string;
  privacy_tier: string;
  actions: unknown[];
}

describe('POST /api/ingest — JSON quick capture', () => {
  it('stores a standard idea in plaintext and links it to the local day_node', async () => {
    const res = await capture({
      content: 'Solar-powered garden sensor',
      node_type: 'idea',
      source_device: 'iPhone',
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as CaptureBody;
    expect(body).toMatchObject({
      verified_sha256: sha256Hex('Solar-powered garden sensor'),
      status: 'created',
      node_type: 'idea',
      privacy_tier: 'standard',
      actions: [],
    });

    const node = t.memory.nodes.find((n) => n.id === body.node_id);
    expect(node).toMatchObject({
      title: 'Solar-powered garden sensor',
      content_md: 'Solar-powered garden sensor',
      is_encrypted: false,
    });
    // FIXED_NOW is 08:30 IST on 2026-12-18.
    const day = t.memory.nodes.find((n) => n.type === 'day_node');
    expect(day?.title).toBe('2026-12-18');
    expect(t.memory.edges).toContainEqual(
      expect.objectContaining({
        source_id: body.node_id,
        target_id: day?.id,
        relation: 'occurred_on',
      }),
    );
  });

  it.each([
    [
      'financial_entry forced to financial',
      { node_type: 'financial_entry', privacy_tier: 'standard' },
      'financial',
    ],
    ['private_health thought', { privacy_tier: 'private_health' }, 'private_health'],
    ['personal_private thought', { privacy_tier: 'personal_private' }, 'personal_private'],
  ])('encrypts %s at rest with AES-256-GCM bound to the node id', async (_l, extra, tier) => {
    const secret = 'Paid cardiologist 4200 INR, BP 150/95';
    const res = await capture({ content: secret, source_device: 'iPhone', ...extra });
    expect(res.status).toBe(201);
    const body = (await res.json()) as CaptureBody;
    expect(body.privacy_tier).toBe(tier);

    const node = t.memory.nodes.find((n) => n.id === body.node_id);
    expect(node?.is_encrypted).toBe(true);
    expect(node?.privacy_tier).toBe(tier);
    expect(JSON.stringify(node)).not.toMatch(/cardiologist|4200|150\/95/);
    expect(node?.title).not.toContain('cardiologist');
    expect(node?.content_md).toMatch(/^enc:v1:/);
    expect(node?.payload_json).toMatchObject({ v: 1, alg: 'A256GCM' });

    const cipher = createFieldCipher(t.key);
    expect(cipher.openText(node?.content_md ?? '', nodeAad(body.node_id, 'content_md'))).toBe(
      secret,
    );
    expect(
      cipher.decryptJson(node?.payload_json, nodeAad(body.node_id, 'payload_json')),
    ).toMatchObject({
      title: secret,
      source_device: 'iPhone',
    });
  });

  it('leaves work_confidential plaintext by default and encrypts it when enabled', async () => {
    const res = await capture({
      content: 'Q3 roadmap',
      privacy_tier: 'work_confidential',
      source_device: 'mac',
    });
    const { node_id } = (await res.json()) as CaptureBody;
    expect(t.memory.nodes.find((n) => n.id === node_id)?.is_encrypted).toBe(false);

    const strict = await buildTestApp({ encryptWorkConfidential: true });
    const res2 = await strict.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Q3 roadmap',
        privacy_tier: 'work_confidential',
        source_device: 'mac',
      }),
    });
    const created = (await res2.json()) as CaptureBody;
    expect(strict.memory.nodes.find((n) => n.id === created.node_id)?.is_encrypted).toBe(true);
    await strict.cleanup();
  });

  it('returns structured Reminders actions from the local intent router', async () => {
    const res = await capture({
      transcript: 'Remind me to call the plumber tomorrow\nAsk about the water heater',
      source_device: 'iPhone',
    });
    const body = (await res.json()) as CaptureBody;
    expect(body.node_type).toBe('task');
    expect(body.actions).toEqual([
      {
        op: 'create',
        title: 'call the plumber',
        due: '2026-12-19',
        notes: 'Ask about the water heater',
      },
    ]);
    expect(t.memory.nodes.find((n) => n.id === body.node_id)?.title).toBe('call the plumber');
  });

  it('emits a complete action that matches an open reminder', async () => {
    const res = await capture({
      content: 'Done: buy milk',
      open_reminders: ['Buy milk', 'Pay rent'],
      source_device: 'iPhone',
    });
    const body = (await res.json()) as CaptureBody;
    expect(body.actions).toEqual([{ op: 'complete', title: 'Buy milk', match_title: 'Buy milk' }]);
  });

  it('is idempotent on a client-supplied sha256', async () => {
    const content = 'Idea: weekly review ritual';
    const payload = { content, sha256: sha256Hex(content), source_device: 'iPhone' };
    const first = (await (await capture(payload)).json()) as CaptureBody;
    const again = await capture(payload);
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({
      verified_sha256: sha256Hex(content),
      status: 'duplicate',
      node_id: first.node_id,
      actions: [],
    });
    expect(t.memory.nodes.filter((n) => n.type !== 'day_node')).toHaveLength(1);
  });

  it('does not reveal a duplicate node id outside the caller tier scope', async () => {
    const content = 'Salary credited';
    const sha256 = sha256Hex(content);
    await capture({ content, sha256, node_type: 'financial_entry', source_device: 'iPhone' });
    const probe = await capture({ content, sha256, source_device: 'iPhone' }, TOKENS.standard);
    expect(probe.status).toBe(200);
    expect(await probe.json()).toEqual({
      verified_sha256: sha256,
      status: 'duplicate',
      actions: [],
    });
  });

  it('returns 400 when the supplied sha256 does not match the text', async () => {
    const res = await capture({
      content: 'hello',
      sha256: sha256Hex('tampered'),
      source_device: 'x',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'sha256_mismatch' });
    expect(t.memory.nodes).toHaveLength(0);
  });

  it.each([
    ['invalid JSON', '{not json', 'invalid_json'],
    ['missing text', { source_device: 'x' }, 'invalid_request'],
    ['missing source_device', { content: 'x' }, 'invalid_request'],
    ['unknown field', { content: 'x', source_device: 'x', admin: true }, 'invalid_request'],
    ['bad tier', { content: 'x', source_device: 'x', privacy_tier: 'secret' }, 'invalid_request'],
    [
      'bad node_type',
      { content: 'x', source_device: 'x', node_type: 'meeting' },
      'invalid_request',
    ],
  ])('returns 400 for %s', async (_l, body, error) => {
    const res = await capture(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error });
  });

  it('returns 413 for oversized JSON bodies', async () => {
    const res = await capture({ content: 'x'.repeat(1_100_000), source_device: 'x' });
    expect(res.status).toBe(413);
  });

  it('fails closed without persisting when the privacy policy guard rejects routing', async () => {
    class DenyAll extends PolicyGuard {
      override assertAllowed(): void {
        throw new PrivacyPolicyError('financial', 'local', 'test deny');
      }
    }
    const denied = await buildTestApp({ policyGuard: new DenyAll() });
    const res = await denied.app.request('/api/ingest', {
      method: 'POST',
      headers: { ...bearer(TOKENS.owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'rent 900',
        node_type: 'financial_entry',
        source_device: 'x',
      }),
    });
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('rent');
    expect(denied.memory.nodes).toHaveLength(0);
    await denied.cleanup();
  });
});
