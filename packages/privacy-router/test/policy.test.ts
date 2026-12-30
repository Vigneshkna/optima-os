import type { PrivacyTier } from '@optima/core-schema';
import { describe, expect, it, vi } from 'vitest';
import {
  evaluateRouting,
  PolicyGuard,
  PrivacyPolicyError,
  strictestTier,
  type AiDestination,
} from '../src/index.ts';

const guard = new PolicyGuard();

describe('PolicyGuard — SPEC §5 matrix (defaults)', () => {
  const cases: [PrivacyTier, AiDestination, boolean][] = [
    ['standard', 'free_cloud', true],
    ['standard', 'paid_zero_retention', true],
    ['standard', 'local', true],
    ['work_confidential', 'free_cloud', false],
    ['work_confidential', 'paid_zero_retention', true],
    ['work_confidential', 'local', true],
    ['personal_private', 'free_cloud', false],
    ['personal_private', 'paid_zero_retention', false],
    ['personal_private', 'local', true],
    ['private_health', 'free_cloud', false],
    ['private_health', 'paid_zero_retention', false],
    ['private_health', 'local', true],
    ['financial', 'free_cloud', false],
    ['financial', 'paid_zero_retention', false],
    ['financial', 'local', true],
  ];

  it.each(cases)('%s -> %s allowed=%s', (tier, destination, allowed) => {
    expect(guard.isAllowed(tier, destination)).toBe(allowed);
    if (allowed) {
      expect(() => {
        guard.assertAllowed(tier, destination);
      }).not.toThrow();
    } else {
      expect(() => {
        guard.assertAllowed(tier, destination);
      }).toThrow(PrivacyPolicyError);
    }
  });
});

describe('PrivacyPolicyError', () => {
  it.each(['financial', 'private_health', 'personal_private'] as const)(
    'is thrown when %s is routed to free cloud AI, carrying tier + destination only',
    (tier) => {
      let caught: unknown;
      try {
        guard.assertAllowed(tier, 'free_cloud');
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(PrivacyPolicyError);
      expect(caught).toMatchObject({ name: 'PrivacyPolicyError', tier, destination: 'free_cloud' });
    },
  );

  it('blocks a mixed payload if any tier is disallowed', () => {
    expect(() => {
      guard.assertAllowed(['standard', 'financial'], 'free_cloud');
    }).toThrow(PrivacyPolicyError);
  });

  it('fails closed for unknown tiers on every destination, including local', () => {
    const unknownTier = 'top_secret' as unknown as PrivacyTier;
    for (const destination of ['free_cloud', 'paid_zero_retention', 'local'] as const) {
      expect(evaluateRouting(unknownTier, destination).allowed).toBe(false);
      expect(guard.isAllowed(unknownTier, destination)).toBe(false);
      expect(() => {
        guard.assertAllowed([unknownTier], destination);
      }).toThrow(PrivacyPolicyError);
    }
  });

  it.each(['openai', 'LOCAL', '', 'local ', null, undefined, 42])(
    'fails closed for unknown destination %j even for standard data',
    (destination) => {
      expect(evaluateRouting('standard', destination)).toEqual({
        allowed: false,
        reason: 'unknown AI destination',
      });
      const untyped = destination as unknown as AiDestination;
      expect(guard.isAllowed('standard', untyped)).toBe(false);
      expect(() => {
        guard.assertAllowed('standard', untyped);
      }).toThrow(PrivacyPolicyError);
    },
  );

  it('rejects an empty tier list instead of allowing an undeclared payload', () => {
    for (const destination of ['free_cloud', 'local'] as const) {
      expect(() => {
        guard.assertAllowed([], destination);
      }).toThrow(PrivacyPolicyError);
    }
  });
});

describe('PolicyGuard options', () => {
  it('allows paid zero-retention only for explicitly opted-in tiers', () => {
    const optedIn = new PolicyGuard({ paidZeroRetentionOptIn: ['personal_private'] });
    expect(optedIn.isAllowed('personal_private', 'paid_zero_retention')).toBe(true);
    expect(optedIn.isAllowed('private_health', 'paid_zero_retention')).toBe(false);
    expect(optedIn.isAllowed('personal_private', 'free_cloud')).toBe(false);
  });

  it('refuses to ever opt financial data in to remote AI', () => {
    expect(() => new PolicyGuard({ paidZeroRetentionOptIn: ['financial'] })).toThrow(
      PrivacyPolicyError,
    );
  });

  it('allows work_confidential on free cloud only when explicitly enabled', () => {
    const relaxed = new PolicyGuard({ allowWorkConfidentialOnFreeCloud: true });
    expect(relaxed.isAllowed('work_confidential', 'free_cloud')).toBe(true);
    expect(relaxed.isAllowed('financial', 'free_cloud')).toBe(false);
  });

  it('is not affected by later mutation of the opt-in array', () => {
    const optIn: PrivacyTier[] = [];
    const g = new PolicyGuard({ paidZeroRetentionOptIn: optIn });
    optIn.push('private_health');
    expect(g.isAllowed('private_health', 'paid_zero_retention')).toBe(false);
  });
});

describe('PolicyGuard.route', () => {
  it('never invokes the sender for a blocked payload', async () => {
    const send = vi.fn(() => Promise.resolve('sent'));
    await expect(
      guard.route({ tiers: ['private_health'], destination: 'free_cloud' }, send),
    ).rejects.toBeInstanceOf(PrivacyPolicyError);
    expect(send).not.toHaveBeenCalled();
  });

  it('never invokes the sender for an empty tier list', async () => {
    const send = vi.fn(() => Promise.resolve('sent'));
    await expect(guard.route({ tiers: [], destination: 'local' }, send)).rejects.toBeInstanceOf(
      PrivacyPolicyError,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('invokes the sender for an allowed payload', async () => {
    const send = vi.fn(() => Promise.resolve('sent'));
    await expect(
      guard.route({ tiers: ['standard'], destination: 'free_cloud' }, send),
    ).resolves.toBe('sent');
    expect(send).toHaveBeenCalledOnce();
  });
});

describe('strictestTier', () => {
  it('picks the most restrictive tier', () => {
    expect(strictestTier([])).toBe('standard');
    expect(strictestTier(['standard', 'private_health', 'work_confidential'])).toBe(
      'private_health',
    );
    expect(strictestTier(['financial', 'personal_private'])).toBe('financial');
  });
});
