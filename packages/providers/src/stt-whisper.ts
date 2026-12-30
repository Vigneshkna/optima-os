import { PolicyGuard, type AiDestination } from '@optima/privacy-router';
import { ProviderNotImplementedError } from './errors.ts';
import type { SttProvider, TranscribeInput, TranscribeResult } from './types.ts';

export interface LocalWhisperProviderOptions {
  endpointUrl?: string;
  model?: string;
  policyGuard?: PolicyGuard;
}

/**
 * Local Whisper STT stub (always `destination: 'local'`).
 * Enforces privacy-tier validation via `PolicyGuard` and provides a clean drop-in adapter point
 * for self-hosted `whisper.cpp` / `faster-whisper` HTTP servers.
 */
export class LocalWhisperProvider implements SttProvider {
  readonly name = 'local-whisper';
  readonly destination: AiDestination = 'local';
  readonly endpointUrl: string;
  readonly model: string;
  readonly #policyGuard: PolicyGuard;

  constructor(options: LocalWhisperProviderOptions = {}) {
    this.endpointUrl = options.endpointUrl ?? 'http://127.0.0.1:8080/inference';
    this.model = options.model ?? 'whisper-large-v3-turbo';
    this.#policyGuard = options.policyGuard ?? new PolicyGuard();
  }

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    return this.#policyGuard.route(
      { tiers: [input.privacy_tier], destination: this.destination },
      () =>
        Promise.reject(
          new ProviderNotImplementedError(
            this.name,
            `LocalWhisperProvider is a stub (configured endpoint: ${this.endpointUrl}, model: ${this.model}). Wire a local whisper.cpp or faster-whisper server to enable local STT.`,
          ),
        ),
    );
  }
}
