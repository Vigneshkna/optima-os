import { createHash, timingSafeEqual } from 'node:crypto';
import type { PrivacyTier } from '@optima/core-schema';
import { PRIVACY_TIERS } from '@optima/core-schema';
import { tierScope, type ApiTokenConfig, type Scope } from './scopes.ts';

export interface AuthContext {
  tokenName: string;
  scopes: ReadonlySet<Scope>;
  /** Privacy tiers this token may read/write. */
  tiers: readonly PrivacyTier[];
}

interface RegisteredToken {
  digest: Buffer;
  context: AuthContext;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Holds SHA-256 digests of configured tokens (never the raw values) and authenticates presented
 * tokens with `timingSafeEqual`. Digesting first gives equal-length inputs, and every registered
 * token is compared on every call so timing does not reveal which (if any) token matched.
 */
export class TokenRegistry {
  readonly #tokens: RegisteredToken[];

  constructor(tokens: readonly ApiTokenConfig[]) {
    this.#tokens = tokens.map((t) => {
      const scopes = new Set<Scope>(t.scopes);
      return {
        digest: digest(t.token),
        context: {
          tokenName: t.name,
          scopes,
          tiers: PRIVACY_TIERS.filter((tier) => scopes.has(tierScope(tier))),
        },
      };
    });
  }

  authenticate(presented: string): AuthContext | null {
    const candidate = digest(presented);
    let match: AuthContext | null = null;
    for (const token of this.#tokens) {
      if (timingSafeEqual(candidate, token.digest)) match = token.context;
    }
    return match;
  }
}
