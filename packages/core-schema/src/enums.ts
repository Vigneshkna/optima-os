import { z } from 'zod';

// Must stay in sync with the enum definitions in migrations/0001_init.sql
// (verified against the live database in test/schema.integration.test.ts).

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

export const RECORD_STATUSES = ['proposed', 'active', 'done', 'archived', 'superseded'] as const;

export const CREATED_BY_SOURCES = ['user', 'ai_extracted', 'ai_inferred'] as const;

export const PROCESSING_STATES = ['queued', 'processing', 'completed', 'failed'] as const;

export const privacyTierSchema = z.enum(PRIVACY_TIERS);
export const nodeTypeSchema = z.enum(NODE_TYPES);
export const recordStatusSchema = z.enum(RECORD_STATUSES);
export const createdBySourceSchema = z.enum(CREATED_BY_SOURCES);
export const processingStateSchema = z.enum(PROCESSING_STATES);

export type PrivacyTier = z.infer<typeof privacyTierSchema>;
export type NodeType = z.infer<typeof nodeTypeSchema>;
export type RecordStatus = z.infer<typeof recordStatusSchema>;
export type CreatedBySource = z.infer<typeof createdBySourceSchema>;
export type ProcessingState = z.infer<typeof processingStateSchema>;
