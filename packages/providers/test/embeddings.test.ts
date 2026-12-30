import { PolicyGuard, PrivacyPolicyError } from '@optima/privacy-router';
import { describe, expect, it, vi } from 'vitest';
import {
  CloudflareWorkersAiEmbeddingProvider,
  EMBEDDING_DIMENSIONS,
  FallbackEmbeddingProvider,
  GeminiEmbeddingProvider,
  ProviderOutputError,
  type GeminiClientLike,
} from '../src/index.ts';

function makeVector(dimensions = EMBEDDING_DIMENSIONS, fill = 0.05): number[] {
  return Array.from({ length: dimensions }, () => fill);
}

function createMockGeminiClient(): {
  client: GeminiClientLike;
  embedContent: ReturnType<typeof vi.fn>;
} {
  const embedContent = vi.fn();
  const client: GeminiClientLike = {
    files: {
      upload: vi.fn() as GeminiClientLike['files']['upload'],
      delete: vi.fn() as GeminiClientLike['files']['delete'],
    },
    interactions: {
      create: vi.fn() as GeminiClientLike['interactions']['create'],
    },
    models: {
      generateContent: vi.fn() as GeminiClientLike['models']['generateContent'],
      embedContent: embedContent as GeminiClientLike['models']['embedContent'],
    },
  };
  return { client, embedContent };
}

describe('CloudflareWorkersAiEmbeddingProvider', () => {
  it('calls @cf/baai/bge-m3 and returns 1024-dim vectors matching pgvector', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          result: { shape: [1, 1024], data: [makeVector(1024, 0.125)] },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const provider = new CloudflareWorkersAiEmbeddingProvider({
      accountId: 'acc-123',
      apiToken: 'cf-secret-token',
      fetch: fetchMock,
    });

    const result = await provider.embed({
      texts: ['Optima OS universal graph'],
      privacy_tier: 'standard',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.cloudflare.com/client/v4/accounts/acc-123/ai/run/@cf/baai/bge-m3',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer cf-secret-token',
        }) as Record<string, string>,
      }),
    );
    expect(result.dimensions).toBe(1024);
    expect(result.vectors).toHaveLength(1);
    expect(result.vectors[0]).toHaveLength(1024);
  });

  it('rejects mismatched vector dimensions', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          result: { shape: [1, 768], data: [makeVector(768)] },
        }),
        { status: 200 },
      ),
    );

    const provider = new CloudflareWorkersAiEmbeddingProvider({
      accountId: 'acc-123',
      apiToken: 'cf-secret-token',
      fetch: fetchMock,
    });

    await expect(
      provider.embed({ texts: ['hello'], privacy_tier: 'standard' }),
    ).rejects.toBeInstanceOf(ProviderOutputError);
  });

  it.each(['work_confidential', 'personal_private', 'private_health', 'financial'] as const)(
    'blocks %s tier with PrivacyPolicyError before calling Cloudflare',
    async (tier) => {
      const fetchMock = vi.fn();
      const provider = new CloudflareWorkersAiEmbeddingProvider({
        accountId: 'acc-123',
        apiToken: 'cf-secret-token',
        fetch: fetchMock,
      });

      await expect(
        provider.embed({ texts: ['private text'], privacy_tier: tier }),
      ).rejects.toBeInstanceOf(PrivacyPolicyError);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('GeminiEmbeddingProvider & FallbackEmbeddingProvider', () => {
  it('falls back from Cloudflare to Gemini on Cloudflare HTTP error while matching 1024 dimensions', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('rate limited', { status: 429 }));
    const { client, embedContent } = createMockGeminiClient();
    embedContent.mockResolvedValue({
      embeddings: [{ values: makeVector(1024, 0.25) }],
    });

    const primary = new CloudflareWorkersAiEmbeddingProvider({
      accountId: 'acc-123',
      apiToken: 'cf-token',
      fetch: fetchMock,
    });
    const fallback = new GeminiEmbeddingProvider({ client });
    const combined = new FallbackEmbeddingProvider(primary, fallback);

    const result = await combined.embed({
      texts: ['meeting summary'],
      privacy_tier: 'standard',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(embedContent).toHaveBeenCalledWith({
      model: 'gemini-embedding-001',
      contents: ['meeting summary'],
      config: { outputDimensionality: 1024 },
    });
    expect(result.vectors[0]).toHaveLength(1024);
  });

  it('never falls back on PrivacyPolicyError', async () => {
    const fetchMock = vi.fn();
    const { client, embedContent } = createMockGeminiClient();

    const primary = new CloudflareWorkersAiEmbeddingProvider({
      accountId: 'acc-123',
      apiToken: 'cf-token',
      fetch: fetchMock,
    });
    const fallback = new GeminiEmbeddingProvider({ client });
    const combined = new FallbackEmbeddingProvider(primary, fallback);

    await expect(
      combined.embed({ texts: ['bank balance'], privacy_tier: 'financial' }),
    ).rejects.toBeInstanceOf(PrivacyPolicyError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(embedContent).not.toHaveBeenCalled();
  });

  it('reports the least-trusted destination so pre-flight checks cover the fallback', () => {
    const fetchMock = vi.fn();
    const { client, embedContent } = createMockGeminiClient();
    const combined = new FallbackEmbeddingProvider(
      new CloudflareWorkersAiEmbeddingProvider({
        accountId: 'acc-123',
        apiToken: 'cf-token',
        destination: 'paid_zero_retention',
        fetch: fetchMock,
      }),
      new GeminiEmbeddingProvider({ client }),
    );

    expect(combined.destination).toBe('free_cloud');
    expect(() => {
      new PolicyGuard({ paidZeroRetentionOptIn: ['personal_private'] }).assertAllowed(
        'personal_private',
        combined.destination,
      );
    }).toThrow(PrivacyPolicyError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(embedContent).not.toHaveBeenCalled();
  });
});
