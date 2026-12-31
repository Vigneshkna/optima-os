import { z } from 'zod';

export const PRIVACY_TIERS = [
  'standard',
  'work_confidential',
  'personal_private',
  'private_health',
  'financial',
] as const;

export const NODE_TYPES = [
  'meeting',
  'task',
  'idea',
  'project',
  'plan',
  'person',
  'financial_entry',
  'thought',
  'wellbeing_log',
  'insight',
  'day_node',
  'tool_ref',
] as const;

export const QUICK_CAPTURE_NODE_TYPES = [
  'idea',
  'task',
  'thought',
  'project',
  'financial_entry',
] as const;

export const RECORD_STATUSES = ['proposed', 'active', 'done', 'archived', 'superseded'] as const;
export const CREATED_BY_SOURCES = ['user', 'ai_extracted', 'ai_inferred'] as const;

export const privacyTierSchema = z.enum(PRIVACY_TIERS);
export const nodeTypeSchema = z.enum(NODE_TYPES);
export const quickCaptureNodeTypeSchema = z.enum(QUICK_CAPTURE_NODE_TYPES);
export const recordStatusSchema = z.enum(RECORD_STATUSES);
export const createdBySourceSchema = z.enum(CREATED_BY_SOURCES);

export type PrivacyTier = z.infer<typeof privacyTierSchema>;
export type NodeType = z.infer<typeof nodeTypeSchema>;
export type QuickCaptureNodeType = z.infer<typeof quickCaptureNodeTypeSchema>;
export type RecordStatus = z.infer<typeof recordStatusSchema>;
export type CreatedBySource = z.infer<typeof createdBySourceSchema>;

export const graphNodeSchema = z.object({
  id: z.string(),
  type: nodeTypeSchema,
  title: z.string(),
  aliases: z.array(z.string()).default([]),
  content_md: z.string().nullable().optional(),
  unassigned_speakers: z.array(z.string()).optional(),
  locked: z.boolean().optional(),
  privacy_tier: privacyTierSchema,
  status: recordStatusSchema,
  created_by: createdBySourceSchema,
  confidence: z.number().min(0).max(1),
  valid_from: z.string(),
  valid_to: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  matched: z.boolean().default(true),
});

export const graphEdgeSchema = z.object({
  id: z.string(),
  source_id: z.string(),
  target_id: z.string(),
  relation: z.string(),
  weight: z.number().default(1),
  privacy_tier: privacyTierSchema,
  status: recordStatusSchema,
  created_by: createdBySourceSchema,
  confidence: z.number().min(0).max(1),
  valid_from: z.string(),
  valid_to: z.string().nullable(),
  created_at: z.string(),
});

export const graphResponseSchema = z.object({
  nodes: z.array(graphNodeSchema),
  edges: z.array(graphEdgeSchema),
  truncated: z.boolean().default(false),
});

export const healthResponseSchema = z.object({
  ok: z.boolean(),
  pgvector: z.boolean(),
});

export const dashboardResponseSchema = z.object({
  date: z.string(),
  generated_at: z.string(),
  open_task_count: z.number().int().nonnegative(),
  tasks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      due: z.string().nullable(),
      overdue: z.boolean(),
    }),
  ),
  moms: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      created_at: z.string(),
    }),
  ),
  ingest: z.object({
    queued: z.number().int().nonnegative(),
    processing: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  proposed_count: z.number().int().nonnegative(),
});

export const speakerRenameResponseSchema = z.object({
  meeting_id: z.string(),
  label: z.string(),
  person: z.object({
    id: z.string(),
    name: z.string(),
    created: z.boolean(),
  }),
  replacements: z.number().int().nonnegative(),
  tasks_updated: z.array(z.string()),
  aliases_added: z.array(z.string()),
});

export const reminderActionSchema = z.object({
  op: z.enum(['create', 'complete', 'update']),
  title: z.string(),
  match_title: z.string().optional(),
  due: z.string().optional(),
  notes: z.string().optional(),
});

export const quickCaptureResponseSchema = z.object({
  verified_sha256: z.string(),
  node_id: z.string().optional(),
  status: z.enum(['created', 'duplicate']),
  node_type: nodeTypeSchema.optional(),
  privacy_tier: privacyTierSchema.optional(),
  actions: z.array(reminderActionSchema).default([]),
});

export type GraphNode = z.infer<typeof graphNodeSchema>;
export type GraphEdge = z.infer<typeof graphEdgeSchema>;
export type GraphResponse = z.infer<typeof graphResponseSchema>;
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>;
export type SpeakerRenameResponse = z.infer<typeof speakerRenameResponseSchema>;
export type QuickCaptureResponse = z.infer<typeof quickCaptureResponseSchema>;

export interface AppSettings {
  apiBaseUrl: string;
  bearerToken: string;
  previewMode?: boolean;
}

export interface QuickCaptureInput {
  content: string;
  node_type: QuickCaptureNodeType;
  privacy_tier: PrivacyTier;
}

export interface SpeakerRenameInput {
  label: string;
  person_id?: string;
  name?: string;
}

export interface ConnectionTestResult {
  healthOk: boolean;
  pgvector: boolean;
  healthDetail: string;
  dashboardOk: boolean;
  dashboardDetail: string;
  openTaskCount?: number;
}
