import { privacyTierSchema, type PrivacyTier } from '@optima/core-schema';
import { PolicyGuard } from '@optima/privacy-router';
import { z } from 'zod';
import {
  CloudflareWorkersAiEmbeddingProvider,
  DEFAULT_CLOUDFLARE_EMBEDDING_MODEL,
} from './embed-cloudflare.ts';
import {
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  FallbackEmbeddingProvider,
  GeminiEmbeddingProvider,
} from './embed-gemini.ts';
import { ProviderConfigError } from './errors.ts';
import type { GeminiClientLike } from './gemini-client.ts';
import { GeminiLlmProvider, parseFallbackModels } from './llm-gemini.ts';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  OllamaLlmProvider,
  type FetchLike,
} from './llm-ollama.ts';
import { DEFAULT_GEMINI_TRANSCRIBE_MODEL, GeminiTranscribeProvider } from './stt-gemini.ts';
import { LocalWhisperProvider } from './stt-whisper.ts';
import type { EmbeddingProvider, LlmProvider, SttProvider } from './types.ts';

const booleanEnvSchema = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const optionalNonEmptyString = z
  .string()
  .optional()
  .transform((v) => {
    const trimmed = v?.trim();
    return trimmed !== undefined && trimmed !== '' ? trimmed : undefined;
  });

export const providerEnvSchema = z.object({
  STT_PROVIDER: z.enum(['gemini', 'local_whisper']).default('gemini'),
  LLM_PROVIDER: z.enum(['gemini', 'ollama']).default('gemini'),
  EMBEDDING_PROVIDER: z.enum(['auto', 'cloudflare', 'gemini']).default('auto'),

  GEMINI_API_KEY: optionalNonEmptyString,
  GEMINI_TRANSCRIBE_MODEL: optionalNonEmptyString,
  LLM_FALLBACK_MODELS: optionalNonEmptyString,
  GEMINI_EMBEDDING_MODEL: optionalNonEmptyString,

  CLOUDFLARE_ACCOUNT_ID: optionalNonEmptyString,
  CLOUDFLARE_API_TOKEN: optionalNonEmptyString,
  CLOUDFLARE_EMBEDDING_MODEL: optionalNonEmptyString,

  OLLAMA_BASE_URL: optionalNonEmptyString,
  OLLAMA_MODEL: optionalNonEmptyString,
  OLLAMA_API_KEY: optionalNonEmptyString,

  LOCAL_WHISPER_URL: optionalNonEmptyString,
  LOCAL_WHISPER_MODEL: optionalNonEmptyString,

  ALLOW_WORK_CONFIDENTIAL_FREE_CLOUD: booleanEnvSchema,
  PAID_ZERO_RETENTION_OPT_IN_TIERS: optionalNonEmptyString,
});

export type ProviderEnv = z.infer<typeof providerEnvSchema>;

export interface ProviderFactoryDependencies {
  policyGuard?: PolicyGuard;
  geminiClient?: GeminiClientLike;
  fetch?: FetchLike;
}

export interface ProviderBundle {
  stt: SttProvider;
  llm: LlmProvider;
  embedding: EmbeddingProvider;
  policyGuard: PolicyGuard;
}

function parseOptInTiers(raw: string | undefined): PrivacyTier[] {
  if (raw === undefined) return [];
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
  return parts.map((part) => privacyTierSchema.parse(part));
}

export function parseProviderEnv(env: Record<string, string | undefined>): ProviderEnv {
  const result = providerEnvSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new ProviderConfigError('provider-factory', `Invalid provider env: ${details}`, {
      cause: result.error,
    });
  }
  return result.data;
}

export function createPolicyGuardFromEnv(env: ProviderEnv): PolicyGuard {
  return new PolicyGuard({
    allowWorkConfidentialOnFreeCloud: env.ALLOW_WORK_CONFIDENTIAL_FREE_CLOUD,
    paidZeroRetentionOptIn: parseOptInTiers(env.PAID_ZERO_RETENTION_OPT_IN_TIERS),
  });
}

export function createSttProvider(
  env: ProviderEnv,
  deps: ProviderFactoryDependencies = {},
): SttProvider {
  const policyGuard = deps.policyGuard ?? createPolicyGuardFromEnv(env);
  switch (env.STT_PROVIDER) {
    case 'gemini':
      return new GeminiTranscribeProvider({
        ...(env.GEMINI_API_KEY !== undefined ? { apiKey: env.GEMINI_API_KEY } : {}),
        ...(deps.geminiClient !== undefined ? { client: deps.geminiClient } : {}),
        model: env.GEMINI_TRANSCRIBE_MODEL ?? DEFAULT_GEMINI_TRANSCRIBE_MODEL,
        policyGuard,
      });
    case 'local_whisper':
      return new LocalWhisperProvider({
        ...(env.LOCAL_WHISPER_URL !== undefined ? { endpointUrl: env.LOCAL_WHISPER_URL } : {}),
        ...(env.LOCAL_WHISPER_MODEL !== undefined ? { model: env.LOCAL_WHISPER_MODEL } : {}),
        policyGuard,
      });
  }
}

export function createLlmProvider(
  env: ProviderEnv,
  deps: ProviderFactoryDependencies = {},
): LlmProvider {
  const policyGuard = deps.policyGuard ?? createPolicyGuardFromEnv(env);
  switch (env.LLM_PROVIDER) {
    case 'gemini':
      return new GeminiLlmProvider({
        ...(env.GEMINI_API_KEY !== undefined ? { apiKey: env.GEMINI_API_KEY } : {}),
        ...(deps.geminiClient !== undefined ? { client: deps.geminiClient } : {}),
        fallbackModels: parseFallbackModels(env.LLM_FALLBACK_MODELS),
        policyGuard,
      });
    case 'ollama':
      return new OllamaLlmProvider({
        baseUrl: env.OLLAMA_BASE_URL ?? DEFAULT_OLLAMA_BASE_URL,
        model: env.OLLAMA_MODEL ?? DEFAULT_OLLAMA_MODEL,
        ...(env.OLLAMA_API_KEY !== undefined ? { apiKey: env.OLLAMA_API_KEY } : {}),
        ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
        policyGuard,
      });
  }
}

export function createEmbeddingProvider(
  env: ProviderEnv,
  deps: ProviderFactoryDependencies = {},
): EmbeddingProvider {
  const policyGuard = deps.policyGuard ?? createPolicyGuardFromEnv(env);
  const hasCloudflare =
    env.CLOUDFLARE_ACCOUNT_ID !== undefined && env.CLOUDFLARE_API_TOKEN !== undefined;
  const hasGemini = env.GEMINI_API_KEY !== undefined || deps.geminiClient !== undefined;

  const makeCloudflare = (): CloudflareWorkersAiEmbeddingProvider => {
    if (env.CLOUDFLARE_ACCOUNT_ID === undefined || env.CLOUDFLARE_API_TOKEN === undefined) {
      throw new ProviderConfigError(
        'cloudflare-workers-ai-embedding',
        'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for Cloudflare embeddings',
      );
    }
    return new CloudflareWorkersAiEmbeddingProvider({
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      apiToken: env.CLOUDFLARE_API_TOKEN,
      model: env.CLOUDFLARE_EMBEDDING_MODEL ?? DEFAULT_CLOUDFLARE_EMBEDDING_MODEL,
      ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}),
      policyGuard,
    });
  };

  const makeGemini = (): GeminiEmbeddingProvider =>
    new GeminiEmbeddingProvider({
      ...(env.GEMINI_API_KEY !== undefined ? { apiKey: env.GEMINI_API_KEY } : {}),
      ...(deps.geminiClient !== undefined ? { client: deps.geminiClient } : {}),
      model: env.GEMINI_EMBEDDING_MODEL ?? DEFAULT_GEMINI_EMBEDDING_MODEL,
      policyGuard,
    });

  switch (env.EMBEDDING_PROVIDER) {
    case 'cloudflare':
      return makeCloudflare();
    case 'gemini':
      return makeGemini();
    case 'auto':
      if (hasCloudflare && hasGemini) {
        return new FallbackEmbeddingProvider(makeCloudflare(), makeGemini());
      }
      if (hasCloudflare) return makeCloudflare();
      if (hasGemini) return makeGemini();
      throw new ProviderConfigError(
        'provider-factory',
        'Configure CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN and/or GEMINI_API_KEY for embeddings',
      );
  }
}

/**
 * Builds the full provider bundle from `process.env` (or an injected env map), sharing a single
 * `PolicyGuard` instance so every outbound AI call enforces privacy-tier routing.
 */
export function createProvidersFromEnv(
  rawEnv: Record<string, string | undefined> = process.env,
  deps: ProviderFactoryDependencies = {},
): ProviderBundle {
  const env = parseProviderEnv(rawEnv);
  const policyGuard = deps.policyGuard ?? createPolicyGuardFromEnv(env);
  const sharedDeps: ProviderFactoryDependencies = { ...deps, policyGuard };
  return {
    stt: createSttProvider(env, sharedDeps),
    llm: createLlmProvider(env, sharedDeps),
    embedding: createEmbeddingProvider(env, sharedDeps),
    policyGuard,
  };
}
