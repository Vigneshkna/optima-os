import { PolicyGuard } from '@optima/privacy-router';
import {
  ProviderConfigError,
  ProviderError,
  ProviderOutputError,
  remoteDestination,
} from './errors.ts';
import type { FetchLike } from './llm-ollama.ts';
import { cloudflareEmbeddingResponseSchema } from './schemas.ts';
import {
  EMBEDDING_DIMENSIONS,
  type EmbedInput,
  type EmbeddingProvider,
  type EmbedResult,
  type RemoteAiDestination,
} from './types.ts';

export const DEFAULT_CLOUDFLARE_EMBEDDING_MODEL = '@cf/baai/bge-m3';
export const DEFAULT_CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';

export interface CloudflareWorkersAiEmbeddingProviderOptions {
  accountId: string;
  apiToken: string;
  model?: string;
  apiBaseUrl?: string;
  destination?: RemoteAiDestination;
  fetch?: FetchLike;
  policyGuard?: PolicyGuard;
}

export function validateEmbeddingVectors(
  provider: string,
  vectors: readonly (readonly number[])[],
  expectedCount: number,
  expectedDimensions: number,
): number[][] {
  if (vectors.length !== expectedCount) {
    throw new ProviderOutputError(
      provider,
      `Expected ${expectedCount} embedding vector(s), received ${vectors.length}`,
    );
  }
  return vectors.map((vec, index) => {
    if (vec.length !== expectedDimensions) {
      throw new ProviderOutputError(
        provider,
        `Embedding vector[${index}] has ${vec.length} dimensions; expected ${expectedDimensions}`,
      );
    }
    const copy: number[] = [];
    for (const value of vec) {
      if (!Number.isFinite(value)) {
        throw new ProviderOutputError(
          provider,
          `Embedding vector[${index}] contains non-finite numeric value`,
        );
      }
      copy.push(value);
    }
    return copy;
  });
}

export class CloudflareWorkersAiEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'cloudflare-workers-ai-embedding';
  readonly destination: RemoteAiDestination;
  readonly #accountId: string;
  readonly #apiToken: string;
  readonly #model: string;
  readonly #apiBaseUrl: string;
  readonly #fetch: FetchLike;
  readonly #policyGuard: PolicyGuard;

  constructor(options: CloudflareWorkersAiEmbeddingProviderOptions) {
    if (options.accountId.trim() === '') {
      throw new ProviderConfigError(
        'cloudflare-workers-ai-embedding',
        'CLOUDFLARE_ACCOUNT_ID is required',
      );
    }
    if (options.apiToken.trim() === '') {
      throw new ProviderConfigError(
        'cloudflare-workers-ai-embedding',
        'CLOUDFLARE_API_TOKEN is required',
      );
    }
    this.#accountId = options.accountId.trim();
    this.#apiToken = options.apiToken.trim();
    this.#model = (options.model ?? DEFAULT_CLOUDFLARE_EMBEDDING_MODEL).trim();
    this.#apiBaseUrl = (options.apiBaseUrl ?? DEFAULT_CLOUDFLARE_API_BASE).replace(/\/+$/, '');
    this.destination = remoteDestination(this.name, options.destination);
    this.#fetch = options.fetch ?? globalThis.fetch;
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

        const url = `${this.#apiBaseUrl}/accounts/${encodeURIComponent(this.#accountId)}/ai/run/${this.#model}`;
        const response = await this.#fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.#apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: [...input.texts],
          }),
        });

        if (!response.ok) {
          throw new ProviderError(
            this.name,
            `Cloudflare Workers AI returned HTTP ${response.status}`,
            { statusCode: response.status },
          );
        }

        const rawJson: unknown = await response.json();
        const parsed = cloudflareEmbeddingResponseSchema.safeParse(rawJson);
        if (!parsed.success) {
          throw new ProviderOutputError(
            this.name,
            'Cloudflare Workers AI returned an unexpected response envelope',
            { cause: parsed.error, zodError: parsed.error },
          );
        }

        if (!parsed.data.success || parsed.data.result?.data === undefined) {
          const message =
            parsed.data.errors?.map((e) => e.message).join('; ') ??
            'Cloudflare Workers AI embedding request failed';
          throw new ProviderError(this.name, message);
        }

        const vectors = validateEmbeddingVectors(
          this.name,
          parsed.data.result.data,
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
