import { createHash, randomUUID } from 'node:crypto';
import { privacyTierSchema, type JsonObject, type PrivacyTier } from '@optima/core-schema';
import type { Context } from 'hono';
import { z } from 'zod';
import { forbiddenTier, hasTier } from '../auth/middleware.ts';
import { localDate } from '../lib/day.ts';
import { sealNode } from '../lib/node-codec.ts';
import type { CaptureInput } from '../store/types.ts';
import type { AppEnv, ServiceDeps } from '../types.ts';
import { QUICK_NODE_TYPES, routeIntent } from './intent-router.ts';
import { issuesOf, sha256Schema, sourceDeviceSchema } from './schemas.ts';

const textSchema = z.string().trim().min(1).max(100_000);

export const quickCaptureSchema = z
  .strictObject({
    transcript: textSchema.optional(),
    content: textSchema.optional(),
    node_type: z.enum(QUICK_NODE_TYPES).optional(),
    privacy_tier: privacyTierSchema.optional(),
    open_reminders: z.array(z.string().trim().min(1).max(500)).max(500).optional(),
    /** SHA-256 of the UTF-8 `transcript` (or `content` when no transcript). Enables idempotency. */
    sha256: sha256Schema.optional(),
    source_device: sourceDeviceSchema,
  })
  .refine((d) => d.transcript !== undefined || d.content !== undefined, {
    error: 'transcript or content is required',
    path: ['content'],
  });

/**
 * JSON quick-capture mode (SPEC §6): validates, enforces the tier scope, runs the local Intent
 * Router, encrypts sensitive tiers, and links the node to its `day_node`.
 */
export async function handleQuickCapture(c: Context<AppEnv>, deps: ServiceDeps): Promise<Response> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  const parsed = quickCaptureSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: 'invalid_request', issues: issuesOf(parsed.error) }, 400);
  }
  const input = parsed.data;
  const hashedText = input.transcript ?? input.content ?? '';
  const verified = createHash('sha256').update(hashedText, 'utf8').digest('hex');
  if (input.sha256 !== undefined && input.sha256 !== verified) {
    return c.json({ error: 'sha256_mismatch' }, 400);
  }

  // Financial entries are always `financial`, regardless of the declared tier.
  const tier: PrivacyTier =
    input.node_type === 'financial_entry' ? 'financial' : (input.privacy_tier ?? 'standard');
  if (!hasTier(c, tier)) return forbiddenTier(c, tier);

  const now = deps.now();
  const today = localDate(now, deps.timeZone);
  // The Slice 2 Intent Router is local; the guard documents and enforces that routing decision.
  deps.policyGuard.assertAllowed(tier, 'local');
  const intent = routeIntent({
    text: input.content ?? hashedText,
    today,
    ...(input.node_type ? { node_type: input.node_type } : {}),
    ...(input.open_reminders ? { open_reminders: input.open_reminders } : {}),
  });

  const eventType =
    intent.node_type === 'financial_entry'
      ? 'finance_entry'
      : input.transcript !== undefined
        ? 'quick_voice'
        : 'quick_text';
  const payload: JsonObject = {
    source_device: input.source_device,
    captured_at: now.toISOString(),
    event_type: eventType,
  };
  if (intent.due) payload.due = intent.due;
  if (input.transcript !== undefined && input.content !== undefined) {
    payload.transcript = input.transcript;
  }

  const node = sealNode(
    {
      id: randomUUID(),
      type: intent.node_type,
      title: intent.title,
      content_md: input.content ?? hashedText,
      payload,
      privacy_tier: tier,
      status: 'active',
      day: today,
    },
    deps.cipher,
    { encryptWorkConfidential: deps.encryptWorkConfidential === true },
  );

  const capture: CaptureInput = { node, day: today };
  if (input.sha256 !== undefined) {
    capture.ingest = {
      sha256: verified,
      source_device: input.source_device,
      event_type: eventType,
      privacy_tier: tier,
    };
  }
  const result = await deps.store.captureNode(capture);

  if (result.status === 'duplicate') {
    return c.json(
      {
        verified_sha256: verified,
        status: 'duplicate',
        // Never reveal an existing node id outside the caller's tier scope.
        ...(result.node_id && hasTier(c, result.privacy_tier) ? { node_id: result.node_id } : {}),
        actions: [],
      },
      200,
    );
  }
  return c.json(
    {
      verified_sha256: verified,
      node_id: result.node_id,
      status: 'created',
      node_type: intent.node_type,
      privacy_tier: tier,
      actions: intent.actions,
    },
    201,
  );
}
