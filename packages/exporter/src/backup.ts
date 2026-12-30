import {
  createdBySourceSchema,
  nodeTypeSchema,
  privacyTierSchema,
  recordStatusSchema,
  type JsonObject,
  type PrivacyTier,
} from '@optima/core-schema';
import { z } from 'zod';
import { BACKUP_PATH } from './paths.ts';
import type { GraphSnapshot, VaultFile } from './types.ts';

export const BACKUP_FORMAT = 'optima-graph';
export const BACKUP_VERSION = 1;

const jsonValue: z.ZodType<JsonObject[string]> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValue),
    z.record(z.string(), jsonValue),
  ]),
);
const timestamp = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

const backupNodeSchema = z.strictObject({
  id: z.uuid(),
  type: nodeTypeSchema,
  title: z.string(),
  content_md: z.string().nullable(),
  payload_json: z.record(z.string(), jsonValue),
  is_encrypted: z.boolean(),
  privacy_tier: privacyTierSchema,
  status: recordStatusSchema,
  created_by: createdBySourceSchema,
  confidence: z.number().min(0).max(1),
  valid_from: timestamp,
  valid_to: timestamp.nullable(),
  external_ref: z.string().nullable(),
  created_at: timestamp,
  updated_at: timestamp,
});

const backupEdgeSchema = z.strictObject({
  id: z.uuid(),
  source_id: z.uuid(),
  target_id: z.uuid(),
  relation: z.string().min(1),
  weight: z.number(),
  privacy_tier: privacyTierSchema,
  status: recordStatusSchema,
  created_by: createdBySourceSchema,
  confidence: z.number().min(0).max(1),
  valid_from: timestamp,
  valid_to: timestamp.nullable(),
  created_at: timestamp,
});

/**
 * `_backups/optima-graph.json`: every in-scope row exactly as stored, so it can be re-inserted
 * verbatim. Sensitive tiers stay AES-256-GCM sealed (restorable with `OPTIMA_MASTER_KEY`);
 * embeddings are omitted and can be regenerated.
 */
export const graphBackupSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  exported_at: timestamp,
  tiers: z.array(privacyTierSchema),
  nodes: z.array(backupNodeSchema),
  edges: z.array(backupEdgeSchema),
});

export type GraphBackup = z.infer<typeof graphBackupSchema>;

export function parseGraphBackup(json: string): GraphBackup {
  return graphBackupSchema.parse(JSON.parse(json));
}

export function renderBackup(
  snapshot: GraphSnapshot,
  tiers: readonly PrivacyTier[],
  now: Date,
): VaultFile {
  let modified = new Date(0);
  const touch = (d: Date) => {
    if (d.getTime() > modified.getTime()) modified = d;
  };
  for (const n of snapshot.nodes) touch(n.updated_at);
  for (const e of snapshot.edges) touch(e.created_at);
  const nodes = snapshot.nodes.map((n) => ({
    id: n.id,
    type: n.type,
    title: n.title,
    content_md: n.content_md,
    payload_json: n.payload_json,
    is_encrypted: n.is_encrypted,
    privacy_tier: n.privacy_tier,
    status: n.status,
    created_by: n.created_by,
    confidence: n.confidence,
    valid_from: n.valid_from,
    valid_to: n.valid_to,
    external_ref: n.external_ref,
    created_at: n.created_at,
    updated_at: n.updated_at,
  }));
  const body = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: now,
    tiers: [...tiers],
    nodes,
    edges: snapshot.edges.map((e) => ({
      id: e.id,
      source_id: e.source_id,
      target_id: e.target_id,
      relation: e.relation,
      weight: e.weight,
      privacy_tier: e.privacy_tier,
      status: e.status,
      created_by: e.created_by,
      confidence: e.confidence,
      valid_from: e.valid_from,
      valid_to: e.valid_to,
      created_at: e.created_at,
    })),
  };
  return {
    path: BACKUP_PATH,
    content: `${JSON.stringify(body, null, 2)}\n`,
    node_id: null,
    modified_at: modified,
  };
}
