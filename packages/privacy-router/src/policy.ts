import type { PrivacyTier } from '@optima/core-schema';
import { PrivacyPolicyError } from './errors.ts';
import { isAiDestination, isPrivacyTier, type AiDestination } from './tiers.ts';

export interface PolicyGuardOptions {
  /**
   * Tiers the owner explicitly opted in to paid zero-retention AI (SPEC §5 "Opt-in only").
   * `financial` can never be opted in.
   */
  paidZeroRetentionOptIn?: readonly PrivacyTier[];
  /** SPEC §5: `work_confidential` is blocked on free cloud AI by default. */
  allowWorkConfidentialOnFreeCloud?: boolean;
}

export type RoutingDecision = { allowed: true } | { allowed: false; reason: string };

/**
 * Pure evaluation of the SPEC §5 privacy-tier enforcement matrix. Inputs are validated at runtime
 * (callers may be untyped): unknown destinations and unknown tiers always fail closed.
 */
export function evaluateRouting(
  tier: unknown,
  destination: unknown,
  options: PolicyGuardOptions = {},
): RoutingDecision {
  if (!isAiDestination(destination)) return { allowed: false, reason: 'unknown AI destination' };
  if (!isPrivacyTier(tier)) return { allowed: false, reason: 'unknown privacy tier' };
  if (destination === 'local' || tier === 'standard') return { allowed: true };

  switch (tier) {
    case 'work_confidential':
      return destination === 'free_cloud' && options.allowWorkConfidentialOnFreeCloud !== true
        ? { allowed: false, reason: 'work_confidential is blocked on free cloud AI by default' }
        : { allowed: true };
    case 'personal_private':
    case 'private_health':
      if (destination === 'free_cloud') {
        return { allowed: false, reason: `${tier} must never reach free cloud AI` };
      }
      return options.paidZeroRetentionOptIn?.includes(tier) === true
        ? { allowed: true }
        : { allowed: false, reason: `${tier} requires explicit paid zero-retention opt-in` };
    case 'financial':
      return { allowed: false, reason: 'financial data is restricted to local processing' };
  }
}

export interface PrivacyRoutedRequest {
  /** Every tier present in the outbound payload (mixed payloads must list all of them). */
  tiers: readonly PrivacyTier[];
  destination: AiDestination;
}

export class PolicyGuard {
  readonly #options: PolicyGuardOptions;

  constructor(options: PolicyGuardOptions = {}) {
    if (options.paidZeroRetentionOptIn?.includes('financial') === true) {
      throw new PrivacyPolicyError(
        'financial',
        'paid_zero_retention',
        'financial data can never be opted in to remote AI',
      );
    }
    this.#options = {
      ...options,
      paidZeroRetentionOptIn: [...(options.paidZeroRetentionOptIn ?? [])],
    };
  }

  isAllowed(tier: PrivacyTier, destination: AiDestination): boolean {
    return evaluateRouting(tier, destination, this.#options).allowed;
  }

  /**
   * Throws `PrivacyPolicyError` if any tier in the payload may not go to `destination`.
   * An empty tier list is rejected: an undeclared payload must never be routed.
   */
  assertAllowed(tiers: PrivacyTier | readonly PrivacyTier[], destination: AiDestination): void {
    const list: readonly unknown[] = typeof tiers === 'string' ? [tiers] : tiers;
    // Untyped callers may pass anything; stringify for the error without trusting the type.
    const rawDestination: unknown = destination;
    const target = String(rawDestination);
    if (list.length === 0) {
      throw new PrivacyPolicyError('(none)', target, 'no privacy tiers declared');
    }
    for (const tier of list) {
      const decision = evaluateRouting(tier, destination, this.#options);
      if (!decision.allowed) {
        throw new PrivacyPolicyError(String(tier), target, decision.reason);
      }
    }
  }

  /** Runs `send` only after the policy check passes, so blocked payloads never leave the process. */
  async route<T>(request: PrivacyRoutedRequest, send: () => Promise<T>): Promise<T> {
    this.assertAllowed(request.tiers, request.destination);
    return send();
  }
}
