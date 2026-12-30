import { PRIVACY_TIERS, type PrivacyTier } from '@optima/core-schema';

export const AI_DESTINATIONS = ['free_cloud', 'paid_zero_retention', 'local'] as const;
export type AiDestination = (typeof AI_DESTINATIONS)[number];

export function isAiDestination(value: unknown): value is AiDestination {
  return typeof value === 'string' && (AI_DESTINATIONS as readonly string[]).includes(value);
}

/** Tiers whose `content_md` / `payload_json` are always AES-256-GCM encrypted at rest. */
export const ENCRYPTED_TIERS = [
  'personal_private',
  'private_health',
  'financial',
] as const satisfies readonly PrivacyTier[];

export interface EncryptionPolicyOptions {
  /** SPEC §5: `work_confidential` encryption is optional and controlled via env. */
  encryptWorkConfidential?: boolean;
}

const STRICTNESS: Record<PrivacyTier, number> = {
  standard: 0,
  work_confidential: 1,
  personal_private: 2,
  private_health: 3,
  financial: 4,
};

export function isPrivacyTier(value: unknown): value is PrivacyTier {
  return typeof value === 'string' && (PRIVACY_TIERS as readonly string[]).includes(value);
}

export function requiresEncryption(
  tier: PrivacyTier,
  options: EncryptionPolicyOptions = {},
): boolean {
  if (tier === 'work_confidential') return options.encryptWorkConfidential === true;
  return (ENCRYPTED_TIERS as readonly PrivacyTier[]).includes(tier);
}

/** Returns the most restrictive tier in a mixed payload (`standard` when empty). */
export function strictestTier(tiers: Iterable<PrivacyTier>): PrivacyTier {
  let strictest: PrivacyTier = 'standard';
  for (const tier of tiers) {
    if (STRICTNESS[tier] > STRICTNESS[strictest]) strictest = tier;
  }
  return strictest;
}
