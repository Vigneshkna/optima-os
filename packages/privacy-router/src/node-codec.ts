import type { JsonObject, JsonValue, NodeRow, NodeType, PrivacyTier } from '@optima/core-schema';
import type { FieldCipher } from './crypto.ts';
import { requiresEncryption } from './tiers.ts';

type EncryptedField = 'content_md' | 'payload_json';

/** AAD binds each ciphertext to its node id + column so envelopes cannot be swapped. */
export function nodeAad(nodeId: string, field: EncryptedField): string {
  return `optima:nodes:${nodeId}:${field}`;
}

const TYPE_LABELS: Record<NodeType, string> = {
  meeting: 'Meeting',
  task: 'Task',
  idea: 'Idea',
  project: 'Project',
  plan: 'Plan',
  person: 'Person',
  financial_entry: 'Financial entry',
  thought: 'Thought',
  wellbeing_log: 'Well-being log',
  insight: 'Insight',
  day_node: 'Day',
  tool_ref: 'Tool',
};

export interface PlainNode {
  id: string;
  type: NodeType;
  title: string;
  content_md: string | null;
  payload: JsonObject;
  privacy_tier: PrivacyTier;
  status: NodeRow['status'];
  day: string;
}

/**
 * Produces the at-rest form of a node. For encrypted tiers `content_md` and `payload_json` are
 * AES-256-GCM sealed and the plaintext `title` is replaced by a neutral label; the real title
 * lives inside the encrypted payload.
 */
export function sealNode(
  node: PlainNode,
  cipher: FieldCipher,
  options: { encryptWorkConfidential?: boolean },
): Omit<PlainNode, 'day' | 'payload'> & Pick<NodeRow, 'payload_json' | 'is_encrypted'> {
  const base = {
    id: node.id,
    type: node.type,
    privacy_tier: node.privacy_tier,
    status: node.status,
  };
  if (!requiresEncryption(node.privacy_tier, options)) {
    return {
      ...base,
      title: node.title,
      content_md: node.content_md,
      payload_json: node.payload,
      is_encrypted: false,
    };
  }
  return {
    ...base,
    title: `${TYPE_LABELS[node.type]} · ${node.day}`,
    content_md:
      node.content_md === null
        ? null
        : cipher.sealText(node.content_md, nodeAad(node.id, 'content_md')),
    payload_json: cipher.encryptJson(
      { ...node.payload, title: node.title },
      nodeAad(node.id, 'payload_json'),
    ),
    is_encrypted: true,
  };
}

function asObject(value: JsonValue): JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
}

/** Decrypts (when needed) a stored node's payload and resolves its real title. */
export function openNode(
  node: Pick<NodeRow, 'id' | 'title' | 'is_encrypted'> & { payload_json: JsonValue },
  cipher: FieldCipher,
): { title: string; payload: JsonObject } {
  if (!node.is_encrypted) return { title: node.title, payload: asObject(node.payload_json) };
  const payload = asObject(cipher.decryptJson(node.payload_json, nodeAad(node.id, 'payload_json')));
  const title = typeof payload.title === 'string' ? payload.title : node.title;
  return { title, payload };
}
