import { nodeTypeSchema } from '@optima/core-schema';
import { z } from 'zod';
import { ProviderOutputError } from './errors.ts';

export const EDGE_RELATIONS = [
  'mentions',
  'assigned_to',
  'blocks',
  'belongs_to',
  'inspired_by',
  'impacts',
  'occurred_on',
  'supersedes',
  'relates_to',
] as const;

export const edgeRelationSchema = z.enum(EDGE_RELATIONS);

export const speakerResolutionSchema = z.object({
  speaker_label: z.string().min(1),
  resolved_name: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

export const taskActionSchema = z.object({
  op: z.enum(['create', 'complete', 'update']),
  title: z.string().min(1).max(200),
  match_title: z.string().min(1).max(200).optional(),
  assignee: z.string().min(1).max(120).optional(),
  due: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'due must be YYYY-MM-DD')
    .optional(),
  notes: z.string().max(1000).optional(),
  confidence: z.number().min(0).max(1).default(0.9),
});

export const proposedEdgeSchema = z.object({
  source_title: z.string().min(1).max(200),
  target_title: z.string().min(1).max(200),
  target_type: nodeTypeSchema.default('project'),
  relation: edgeRelationSchema,
  confidence: z.number().min(0).max(1),
});

/**
 * 1-pass structured meeting extraction output: Minutes of Meeting, speaker-to-name resolution,
 * Apple Reminders task actions, and proposed graph edges.
 */
export const meetingExtractionSchema = z.object({
  title: z.string().min(1).max(200),
  summary_md: z.string().min(1),
  decisions: z.array(z.string().min(1)).default([]),
  speaker_resolutions: z.array(speakerResolutionSchema).default([]),
  tasks: z.array(taskActionSchema).default([]),
  proposed_edges: z.array(proposedEdgeSchema).default([]),
  tags: z.array(z.string().min(1).max(64)).default([]),
});

export type SpeakerResolution = z.infer<typeof speakerResolutionSchema>;
export type TaskAction = z.infer<typeof taskActionSchema>;
export type ProposedEdge = z.infer<typeof proposedEdgeSchema>;
export type MeetingExtraction = z.infer<typeof meetingExtractionSchema>;

export const cloudflareEmbeddingResponseSchema = z.object({
  success: z.boolean(),
  result: z
    .object({
      shape: z.array(z.number()).optional(),
      data: z.array(z.array(z.number())).optional(),
    })
    .optional(),
  errors: z
    .array(
      z.object({
        code: z.number().optional(),
        message: z.string(),
      }),
    )
    .optional(),
});

export const openAiChatCompletionResponseSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1),
});

/** Strips optional ```json ... ``` fences some local/cloud models wrap around JSON output. */
function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return fenced?.[1] !== undefined ? fenced[1].trim() : trimmed;
}

export function parseJsonWithSchema<T>(provider: string, rawText: string, schema: z.ZodType<T>): T {
  const cleaned = stripCodeFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    throw new ProviderOutputError(provider, 'Model returned malformed JSON', { cause: error });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new ProviderOutputError(
      provider,
      `Model JSON failed schema validation: ${result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
      { cause: result.error, zodError: result.error },
    );
  }
  return result.data;
}
