import { PolicyGuard, type AiDestination } from '@optima/privacy-router';
import { ProviderConfigError, ProviderError, ProviderOutputError } from './errors.ts';
import { buildMeetingExtractionPrompt, MEETING_EXTRACTION_SYSTEM_PROMPT } from './prompts.ts';
import {
  meetingExtractionSchema,
  openAiChatCompletionResponseSchema,
  parseJsonWithSchema,
} from './schemas.ts';
import type { LlmProvider, MeetingExtractionInput, MeetingExtractionResult } from './types.ts';

export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
export const DEFAULT_OLLAMA_MODEL = 'qwen2.5:7b-instruct';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface OllamaLlmProviderOptions {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  fetch?: FetchLike;
  policyGuard?: PolicyGuard;
}

/**
 * Local OpenAI-compatible LLM adapter (Ollama / llama.cpp / vLLM).
 * Runs with `destination: 'local'`, so `personal_private`, `private_health`, and `financial`
 * tiers are permitted by `PolicyGuard`.
 */
export class OllamaLlmProvider implements LlmProvider {
  readonly name = 'ollama-llm';
  readonly destination: AiDestination = 'local';
  readonly #baseUrl: string;
  readonly #model: string;
  readonly #apiKey: string | undefined;
  readonly #fetch: FetchLike;
  readonly #policyGuard: PolicyGuard;

  constructor(options: OllamaLlmProviderOptions = {}) {
    const rawBase = (options.baseUrl ?? DEFAULT_OLLAMA_BASE_URL).trim();
    if (rawBase === '') {
      throw new ProviderConfigError('ollama-llm', 'OLLAMA_BASE_URL must not be empty');
    }
    this.#baseUrl = rawBase.replace(/\/+$/, '');
    this.#model = (options.model ?? DEFAULT_OLLAMA_MODEL).trim();
    if (this.#model === '') {
      throw new ProviderConfigError('ollama-llm', 'OLLAMA_MODEL must not be empty');
    }
    this.#apiKey = options.apiKey;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#policyGuard = options.policyGuard ?? new PolicyGuard();
  }

  async extractMeeting(input: MeetingExtractionInput): Promise<MeetingExtractionResult> {
    return this.#policyGuard.route(
      { tiers: [input.privacy_tier], destination: this.destination },
      async () => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (this.#apiKey !== undefined && this.#apiKey.trim() !== '') {
          headers.Authorization = `Bearer ${this.#apiKey.trim()}`;
        }

        const response = await this.#fetch(`${this.#baseUrl}/v1/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: this.#model,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: MEETING_EXTRACTION_SYSTEM_PROMPT },
              { role: 'user', content: buildMeetingExtractionPrompt(input) },
            ],
          }),
        });

        if (!response.ok) {
          throw new ProviderError(this.name, `Ollama endpoint returned HTTP ${response.status}`, {
            statusCode: response.status,
          });
        }

        const rawJson: unknown = await response.json();
        const envelope = openAiChatCompletionResponseSchema.safeParse(rawJson);
        if (!envelope.success) {
          throw new ProviderOutputError(
            this.name,
            'Ollama response did not match OpenAI chat completion shape',
            { cause: envelope.error, zodError: envelope.error },
          );
        }

        const content = envelope.data.choices[0]?.message.content;
        if (content === undefined || content === null || content.trim() === '') {
          throw new ProviderOutputError(this.name, 'Ollama returned empty assistant content');
        }

        const extraction = parseJsonWithSchema(this.name, content, meetingExtractionSchema);
        return {
          extraction,
          model: envelope.data.model ?? this.#model,
        };
      },
    );
  }
}
