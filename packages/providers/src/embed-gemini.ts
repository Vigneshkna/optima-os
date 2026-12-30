import { PolicyGuard, PrivacyPolicyError, type AiDestination } from '@optima/privacy-router';
import { validateEmbeddingVectors } from './embed-cloudflare.ts';
import { ProviderConfigError, ProviderOutputError, remoteDestination } from './errors.ts';
import { createGeminiClient, type GeminiClientLike } from './gemini-client.ts';
import {
  EMBEDDING_DIMENSIONS,
  type EmbedInput,
  type EmbeddingProvider,
  type EmbedResult,
  type RemoteAiDestination,
} from './types.ts';

export const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-001';

export interface GeminiEmbeddingProviderOptions {
  apiKey?: string;
  client?: GeminiClientLike;
  model?: string;
  destination?: RemoteAiDestination;
  policyGuard?: PolicyGuard;
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'gemini-embedding';
  readonly destination: RemoteAiDestination;
  readonly #client: GeminiClientLike;
  readonly #model: string;
  readonly #policyGuard: PolicyGuard;

  constructor(options: GeminiEmbeddingProviderOptions) {
    if (options.client !== undefined) {
      this.#client = options.client;
    } else if (options.apiKey !== undefined && options.apiKey.trim() !== '') {
      this.#client = createGeminiClient(options.apiKey.trim());
    } else {
      throw new ProviderConfigError(
        'gemini-embedding',
        'GEMINI_API_KEY is required when no Gemini client is injected',
      );
    }
    this.#model = options.model ?? DEFAULT_GEMINI_EMBEDDING_MODEL;
    this.destination = remoteDestination(this.name, options.destination);
    this.#policyGuard = options.policyGuard ?? new PolicyGuard();
  }

  async embed(input: EmbedInput): Promise<EmbedResult> {
    const dimensions = input.dimensions ?? EMBEDDING_DIMENSIONS;
    return this.#policyGuard.route(
      { tiers: [input.privacy_tier], destination: this.destination },
      async () => {
        if (input.texts.length === 0) {
          return { vectors: [], dimensions, model: this.#model };
        }

        const response = await this.#client.models.embedContent({
          model: this.#model,
          contents: [...input.texts],
          config: {
            outputDimensionality: dimensions,
          },
        });

        const rawEmbeddings = response.embeddings;
        if (rawEmbeddings === undefined) {
          throw new ProviderOutputError(this.name, 'Gemini embedContent returned no embeddings');
        }

        const rawVectors: (readonly number[])[] = rawEmbeddings.map((entry, idx) => {
          if (entry.values === undefined) {
            throw new ProviderOutputError(
              this.name,
              `Gemini embedContent entry[${idx}] is missing values`,
            );
          }
          return entry.values;
        });

        const vectors = validateEmbeddingVectors(
          this.name,
          rawVectors,
          input.texts.length,
          dimensions,
        );

        return {
          vectors,
          dimensions,
          model: this.#model,
        };
      },
    );
  }
}

/** Lower = less trusted; a combined provider must report its least-trusted destination. */
const TRUST: Record<AiDestination, number> = { free_cloud: 0, paid_zero_retention: 1, local: 2 };

/**
 * Wraps a primary `EmbeddingProvider` (e.g. Cloudflare Workers AI) with a secondary fallback
 * (e.g. Gemini Embeddings). Never falls back when `PrivacyPolicyError` is thrown.
 */
export class FallbackEmbeddingProvider implements EmbeddingProvider {
  readonly name: string;
  readonly destination: AiDestination;
  readonly #primary: EmbeddingProvider;
  readonly #fallback: EmbeddingProvider;

  constructor(primary: EmbeddingProvider, fallback: EmbeddingProvider) {
    this.#primary = primary;
    this.#fallback = fallback;
    this.name = `${primary.name}+${fallback.name}`;
    this.destination =
      TRUST[fallback.destination] < TRUST[primary.destination]
        ? fallback.destination
        : primary.destination;
  }

  async embed(input: EmbedInput): Promise<EmbedResult> {
    try {
      return await this.#primary.embed(input);
    } catch (error) {
      if (error instanceof PrivacyPolicyError) {
        throw error;
      }
      return this.#fallback.embed(input);
    }
  }
}
