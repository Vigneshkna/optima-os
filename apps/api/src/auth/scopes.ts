import { PRIVACY_TIERS, type PrivacyTier } from '@optima/core-schema';
import { z } from 'zod';

/**
 * Route capabilities a token may hold. `graph` covers `GET /api/graph` and speaker renames,
 * `dashboard` the widget payload, and `export` the Obsidian vault delta.
 */
export const CAPABILITY_SCOPES = [
  'ingest',
  'reminders',
  'briefing',
  'graph',
  'dashboard',
  'export',
] as const;
export type CapabilityScope = (typeof CAPABILITY_SCOPES)[number];

/** Privacy-tier scopes: a token can only read/write data of tiers it explicitly holds. */
export const TIER_SCOPES = PRIVACY_TIERS.map((tier) => `tier:${tier}` as const);
export type TierScope = `tier:${PrivacyTier}`;

export type Scope = CapabilityScope | TierScope;

export function tierScope(tier: PrivacyTier): TierScope {
  return `tier:${tier}`;
}

const scopeSchema = z.enum([...CAPABILITY_SCOPES, ...TIER_SCOPES]);

export const apiTokenSchema = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'name must be 1-40 chars of [A-Za-z0-9_-]'),
  token: z
    .string()
    .min(32, 'token must be at least 32 characters (use `openssl rand -hex 32`)')
    .max(512)
    .regex(/^[\x21-\x7e]+$/, 'token must be printable ASCII without spaces'),
  scopes: z.array(scopeSchema).min(1),
});

export type ApiTokenConfig = z.infer<typeof apiTokenSchema>;

export const apiTokensSchema = z
  .array(apiTokenSchema)
  .min(1, 'configure at least one API token')
  .superRefine((tokens, ctx) => {
    if (new Set(tokens.map((t) => t.name)).size !== tokens.length) {
      ctx.addIssue({ code: 'custom', message: 'token names must be unique' });
    }
    if (new Set(tokens.map((t) => t.token)).size !== tokens.length) {
      ctx.addIssue({ code: 'custom', message: 'token values must be unique' });
    }
  });
