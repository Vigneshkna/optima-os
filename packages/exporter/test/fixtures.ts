import { randomBytes, randomUUID } from 'node:crypto';
import type { JsonObject, PrivacyTier } from '@optima/core-schema';
import { createFieldCipher, sealNode, type FieldCipher } from '@optima/privacy-router';
import { parse } from 'yaml';
import type { GraphEdge, GraphNode } from '../src/types.ts';

export const T0 = new Date('2026-12-18T03:00:00Z');

export function testCipher(): FieldCipher {
  return createFieldCipher(randomBytes(32));
}

interface NodeSpec {
  type: GraphNode['type'];
  title: string;
  content_md?: string | null;
  payload?: JsonObject;
  privacy_tier?: PrivacyTier;
  status?: GraphNode['status'];
  updated_at?: Date;
  created_at?: Date;
}

/** Builds a stored node, sealing it exactly like the API/worker do for encrypted tiers. */
export function node(cipher: FieldCipher, spec: NodeSpec): GraphNode {
  const id = randomUUID();
  const tier = spec.privacy_tier ?? 'standard';
  const sealed = sealNode(
    {
      id,
      type: spec.type,
      title: spec.title,
      content_md: spec.content_md ?? null,
      payload: spec.payload ?? {},
      privacy_tier: tier,
      status: spec.status ?? 'active',
      day: '2026-12-18',
    },
    cipher,
    {},
  );
  return {
    ...sealed,
    payload_json: sealed.payload_json,
    created_by: 'user',
    confidence: 1,
    valid_from: spec.created_at ?? T0,
    valid_to: null,
    external_ref: null,
    created_at: spec.created_at ?? T0,
    updated_at: spec.updated_at ?? spec.created_at ?? T0,
  };
}

export function edge(
  source: GraphNode,
  target: GraphNode,
  relation: string,
  extra: Partial<GraphEdge> = {},
): GraphEdge {
  return {
    id: randomUUID(),
    source_id: source.id,
    target_id: target.id,
    relation,
    weight: 1,
    privacy_tier: source.privacy_tier,
    status: 'active',
    created_by: 'user',
    confidence: 1,
    valid_from: T0,
    valid_to: null,
    created_at: T0,
    ...extra,
  };
}

/** Splits a note into its parsed YAML frontmatter and Markdown body. */
export function splitNote(content: string): { data: Record<string, unknown>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(content);
  if (!match) throw new Error('note has no frontmatter block');
  const data: unknown = parse(match[1] ?? '', { strict: true, uniqueKeys: true });
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error('frontmatter is not a mapping');
  }
  return { data: data as Record<string, unknown>, body: match[2] ?? '' };
}

export function wikiLinkTargets(text: string): string[] {
  return [...text.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1] ?? '');
}
