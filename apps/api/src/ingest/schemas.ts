import { privacyTierSchema } from '@optima/core-schema';
import { z } from 'zod';

export const sha256Schema = z
  .string()
  .regex(/^[0-9a-fA-F]{64}$/, 'must be a 64-character hex SHA-256 digest')
  .transform((value) => value.toLowerCase());

export const sourceDeviceSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N} ._:@()'’-]+$/u, 'contains unsupported characters');

export const AUDIO_EVENT_TYPES = ['audio_meeting', 'quick_voice'] as const;

export const audioMetaSchema = z.object({
  source_device: sourceDeviceSchema.default('unknown'),
  privacy_tier: privacyTierSchema.default('standard'),
  event_type: z.enum(AUDIO_EVENT_TYPES).default('audio_meeting'),
});

export type AudioMeta = z.infer<typeof audioMetaSchema>;

export function issuesOf(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}
