import { randomUUID } from 'node:crypto';
import type { JsonObject, NodeType, PrivacyTier, RecordStatus } from '@optima/core-schema';
import { createFieldCipher, sealNode } from '@optima/privacy-router';
import type { MemoryNode } from './memory-store.ts';
import type { TestApp } from './app.ts';

export interface SeedSpec {
  type: NodeType;
  title: string;
  content_md?: string | null;
  payload?: JsonObject;
  privacy_tier?: PrivacyTier;
  status?: RecordStatus;
  at?: Date;
}

/** Inserts a node into the memory store, sealed exactly as the API/worker persist it. */
export function seed(t: TestApp, spec: SeedSpec): MemoryNode {
  const sealed = sealNode(
    {
      id: randomUUID(),
      type: spec.type,
      title: spec.title,
      content_md: spec.content_md ?? null,
      payload: spec.payload ?? {},
      privacy_tier: spec.privacy_tier ?? 'standard',
      status: spec.status ?? 'active',
      day: '2026-12-18',
    },
    createFieldCipher(t.key),
    {},
  );
  return t.memory.addNode({ ...sealed, ...(spec.at ? { created_at: spec.at } : {}) });
}

export function link(
  t: TestApp,
  source: MemoryNode,
  target: MemoryNode,
  relation: string,
  tier: PrivacyTier = source.privacy_tier,
  status: RecordStatus = 'active',
): void {
  t.memory.addEdge({
    source_id: source.id,
    target_id: target.id,
    relation,
    status,
    privacy_tier: tier,
  });
}
