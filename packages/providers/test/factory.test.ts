import { PrivacyPolicyError } from '@optima/privacy-router';
import { describe, expect, it, vi } from 'vitest';
import {
  CloudflareWorkersAiEmbeddingProvider,
  createProvidersFromEnv,
  GeminiEmbeddingProvider,
  GeminiLlmProvider,
  GeminiTranscribeProvider,
  ProviderConfigError,
  type GeminiClientLike,
} from '../src/index.ts';

function createStubGeminiClient(): GeminiClientLike {
  return {
    files: {
      upload: vi.fn() as GeminiClientLike['files']['upload'],
      delete: vi.fn() as GeminiClientLike['files']['delete'],
    },
    interactions: {
      create: vi.fn() as GeminiClientLike['interactions']['create'],
    },
    models: {
      generateContent: vi.fn() as GeminiClientLike['models']['generateContent'],
      embedContent: vi.fn() as GeminiClientLike['models']['embedContent'],
    },
  };
}

describe('createProvidersFromEnv', () => {
  it('selects Gemini + Cloudflare(with Gemini fallback) by default and enforces PolicyGuard across all providers', async () => {
    const geminiClient = createStubGeminiClient();
    const fetchMock = vi.fn();

    const bundle = createProvidersFromEnv(
      {
        GEMINI_API_KEY: 'test-gemini-key',
        CLOUDFLARE_ACCOUNT_ID: 'acc-1',
        CLOUDFLARE_API_TOKEN: 'cf-token',
        LLM_FALLBACK_MODELS: 'gemini-2.5-flash,gemini-2.0-flash',
      },
      { geminiClient, fetch: fetchMock },
    );

    expect(bundle.stt.name).toBe('gemini-transcribe');
    expect(bundle.llm.name).toBe('gemini-llm');
    expect(bundle.embedding.name).toBe('cloudflare-workers-ai-embedding+gemini-embedding');

    await expect(
      bundle.stt.transcribe({
        audioPath: '/tmp/a.m4a',
        mimeType: 'audio/m4a',
        privacy_tier: 'personal_private',
      }),
    ).rejects.toBeInstanceOf(PrivacyPolicyError);

    await expect(
      bundle.llm.extractMeeting({
        transcript: 'Private medical record',
        privacy_tier: 'private_health',
      }),
    ).rejects.toBeInstanceOf(PrivacyPolicyError);

    await expect(
      bundle.embedding.embed({
        texts: ['Salary details'],
        privacy_tier: 'financial',
      }),
    ).rejects.toBeInstanceOf(PrivacyPolicyError);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('switches to local Ollama + local Whisper via env vars', () => {
    const bundle = createProvidersFromEnv({
      STT_PROVIDER: 'local_whisper',
      LLM_PROVIDER: 'ollama',
      EMBEDDING_PROVIDER: 'gemini',
      GEMINI_API_KEY: 'test-key',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434',
      OLLAMA_MODEL: 'llama3.2',
    });

    expect(bundle.stt.name).toBe('local-whisper');
    expect(bundle.stt.destination).toBe('local');
    expect(bundle.llm.name).toBe('ollama-llm');
    expect(bundle.llm.destination).toBe('local');
    expect(bundle.embedding.name).toBe('gemini-embedding');
  });

  it('throws ProviderConfigError on invalid provider selection or missing credentials', () => {
    expect(() =>
      createProvidersFromEnv({
        LLM_PROVIDER: 'invalid_provider',
      }),
    ).toThrow(ProviderConfigError);

    expect(() =>
      createProvidersFromEnv({
        STT_PROVIDER: 'local_whisper',
        LLM_PROVIDER: 'ollama',
        EMBEDDING_PROVIDER: 'auto',
      }),
    ).toThrow(ProviderConfigError);
  });

  it('refuses to let remote adapters masquerade as local (privacy-router bypass)', () => {
    const client = createStubGeminiClient();
    // Simulates an untyped caller: `local` would make PolicyGuard approve financial data.
    const destination = 'local' as never;
    const remoteAdapters = [
      () => new GeminiTranscribeProvider({ client, destination }),
      () => new GeminiLlmProvider({ client, destination }),
      () => new GeminiEmbeddingProvider({ client, destination }),
      () =>
        new CloudflareWorkersAiEmbeddingProvider({ accountId: 'a', apiToken: 't', destination }),
    ];
    for (const create of remoteAdapters) expect(create).toThrow(ProviderConfigError);
  });
});
