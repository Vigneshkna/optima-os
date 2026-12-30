import { PolicyGuard } from '@optima/privacy-router';
import { z } from 'zod';
import {
  isRateLimitError,
  ProviderConfigError,
  ProviderOutputError,
  RateLimitExhaustedError,
  remoteDestination,
} from './errors.ts';
import { createGeminiClient, type GeminiClientLike } from './gemini-client.ts';
import { buildMeetingExtractionPrompt, MEETING_EXTRACTION_SYSTEM_PROMPT } from './prompts.ts';
import { meetingExtractionSchema, parseJsonWithSchema } from './schemas.ts';
import type {
  LlmProvider,
  MeetingExtractionInput,
  MeetingExtractionResult,
  RemoteAiDestination,
} from './types.ts';

export const DEFAULT_GEMINI_FALLBACK_MODELS: readonly string[] = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
];

export interface GeminiLlmProviderOptions {
  apiKey?: string;
  client?: GeminiClientLike;
  fallbackModels?: readonly string[];
  destination?: RemoteAiDestination;
  policyGuard?: PolicyGuard;
}

export function parseFallbackModels(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') {
    return [...DEFAULT_GEMINI_FALLBACK_MODELS];
  }
  const models = raw
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '');
  return models.length > 0 ? models : [...DEFAULT_GEMINI_FALLBACK_MODELS];
}

const MEETING_EXTRACTION_JSON_SCHEMA = z.toJSONSchema(meetingExtractionSchema);

export class GeminiLlmProvider implements LlmProvider {
  readonly name = 'gemini-llm';
  readonly destination: RemoteAiDestination;
  readonly #client: GeminiClientLike;
  readonly #models: readonly string[];
  readonly #policyGuard: PolicyGuard;

  constructor(options: GeminiLlmProviderOptions) {
    if (options.client !== undefined) {
      this.#client = options.client;
    } else if (options.apiKey !== undefined && options.apiKey.trim() !== '') {
      this.#client = createGeminiClient(options.apiKey.trim());
    } else {
      throw new ProviderConfigError(
        'gemini-llm',
        'GEMINI_API_KEY is required when no Gemini client is injected',
      );
    }

    const models = (options.fallbackModels ?? DEFAULT_GEMINI_FALLBACK_MODELS)
      .map((m) => m.trim())
      .filter((m) => m !== '');
    if (models.length === 0) {
      throw new ProviderConfigError(
        'gemini-llm',
        'At least one Gemini LLM model must be configured',
      );
    }
    this.#models = models;
    this.destination = remoteDestination(this.name, options.destination);
    this.#policyGuard = options.policyGuard ?? new PolicyGuard();
  }

  async extractMeeting(input: MeetingExtractionInput): Promise<MeetingExtractionResult> {
    return this.#policyGuard.route(
      { tiers: [input.privacy_tier], destination: this.destination },
      async () => {
        const prompt = buildMeetingExtractionPrompt(input);
        const attempted: string[] = [];
        let lastRateLimitError: unknown;

        for (const model of this.#models) {
          attempted.push(model);
          try {
            const response = await this.#client.models.generateContent({
              model,
              contents: prompt,
              config: {
                systemInstruction: MEETING_EXTRACTION_SYSTEM_PROMPT,
                responseMimeType: 'application/json',
                responseJsonSchema: MEETING_EXTRACTION_JSON_SCHEMA,
                temperature: 0.1,
              },
            });

            if (response.text === undefined || response.text.trim() === '') {
              throw new ProviderOutputError(
                this.name,
                `Model "${model}" returned an empty response body`,
              );
            }

            const extraction = parseJsonWithSchema(
              this.name,
              response.text,
              meetingExtractionSchema,
            );
            return { extraction, model };
          } catch (error) {
            if (isRateLimitError(error)) {
              lastRateLimitError = error;
              continue;
            }
            throw error;
          }
        }

        throw new RateLimitExhaustedError(this.name, attempted, lastRateLimitError);
      },
    );
  }
}
