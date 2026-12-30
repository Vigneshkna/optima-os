import { PolicyGuard } from '@optima/privacy-router';
import { ProviderConfigError, ProviderError, remoteDestination } from './errors.ts';
import {
  createGeminiClient,
  type GeminiClientLike,
  type GeminiInteractionResponse,
  type GeminiWordInfoAnnotation,
} from './gemini-client.ts';
import {
  MAX_CUSTOM_VOCABULARY,
  MAX_DIARIZATION_CHUNK_SECONDS,
  type RemoteAiDestination,
  type SpeakerSegment,
  type SttProvider,
  type TranscribeInput,
  type TranscribeResult,
} from './types.ts';

export const DEFAULT_GEMINI_TRANSCRIBE_MODEL = 'gemini-transcribe-1';

export interface GeminiTranscribeProviderOptions {
  apiKey?: string;
  client?: GeminiClientLike;
  model?: string;
  destination?: RemoteAiDestination;
  policyGuard?: PolicyGuard;
}

/** Remote delete attempts before giving up; Gemini auto-expires files after 48h as a last resort. */
const DELETE_ATTEMPTS = 3;

/** Deduplicates, trims, and caps custom vocabulary at 1,000 terms. */
export function normalizeCustomVocabulary(terms: readonly string[] | undefined): string[] {
  if (terms === undefined || terms.length === 0) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of terms) {
    const trimmed = raw.trim();
    if (trimmed === '' || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= MAX_CUSTOM_VOCABULARY) break;
  }
  return result;
}

function formatSpeakerLabel(raw: string): string {
  const spkMatch = /^spk_(\d+)$/i.exec(raw.trim());
  if (spkMatch?.[1] !== undefined) {
    return `Speaker ${spkMatch[1]}`;
  }
  return raw.trim();
}

function isWordInfoAnnotation(annotation: {
  type: string;
}): annotation is GeminiWordInfoAnnotation {
  return annotation.type === 'word_info';
}

function extractTranscriptFromInteraction(response: GeminiInteractionResponse): {
  transcript: string;
  segments: SpeakerSegment[];
} {
  const textChunks: string[] = [];
  const wordInfos: GeminiWordInfoAnnotation[] = [];

  for (const step of response.steps ?? []) {
    if (step.type !== 'model_output') continue;
    for (const item of step.content ?? []) {
      if (item.type !== 'text' || !('text' in item)) continue;
      if (item.text.trim() !== '') {
        textChunks.push(item.text);
      }
      for (const annotation of item.annotations ?? []) {
        if (isWordInfoAnnotation(annotation)) {
          wordInfos.push(annotation);
        }
      }
    }
  }

  const segments: SpeakerSegment[] = [];
  for (const word of wordInfos) {
    const text = word.text?.trim();
    if (text === undefined || text === '') continue;
    const speaker = word.speaker !== undefined ? formatSpeakerLabel(word.speaker) : 'Speaker 1';
    const previous = segments.at(-1);
    if (previous?.speaker === speaker) {
      previous.text = `${previous.text} ${text}`;
      if (word.end_offset !== undefined) previous.endOffset = word.end_offset;
    } else {
      const seg: SpeakerSegment = { speaker, text };
      if (word.start_offset !== undefined) seg.startOffset = word.start_offset;
      if (word.end_offset !== undefined) seg.endOffset = word.end_offset;
      if (word.language_code !== undefined) seg.languageCode = word.language_code;
      segments.push(seg);
    }
  }

  const hasSpeakerLabels = wordInfos.some(
    (w) => w.speaker !== undefined && w.speaker.trim() !== '',
  );
  if (hasSpeakerLabels && segments.length > 0) {
    const diarized = segments.map((s) => `${s.speaker}: ${s.text}`).join('\n');
    return { transcript: diarized, segments };
  }

  const plainText = (response.output_text ?? textChunks.join('\n')).trim();
  return { transcript: plainText, segments: [] };
}

export class GeminiTranscribeProvider implements SttProvider {
  readonly name = 'gemini-transcribe';
  readonly destination: RemoteAiDestination;
  readonly #client: GeminiClientLike;
  readonly #model: string;
  readonly #policyGuard: PolicyGuard;

  constructor(options: GeminiTranscribeProviderOptions) {
    if (options.client !== undefined) {
      this.#client = options.client;
    } else if (options.apiKey !== undefined && options.apiKey.trim() !== '') {
      this.#client = createGeminiClient(options.apiKey.trim());
    } else {
      throw new ProviderConfigError(
        'gemini-transcribe',
        'GEMINI_API_KEY is required when no Gemini client is injected',
      );
    }
    this.#model = options.model ?? DEFAULT_GEMINI_TRANSCRIBE_MODEL;
    this.destination = remoteDestination(this.name, options.destination);
    this.#policyGuard = options.policyGuard ?? new PolicyGuard();
  }

  async transcribe(input: TranscribeInput): Promise<TranscribeResult> {
    return this.#policyGuard.route(
      { tiers: [input.privacy_tier], destination: this.destination },
      async () => {
        const uploaded = await this.#client.files.upload({
          file: input.audioPath,
          config: { mimeType: input.mimeType },
        });

        const uploadedName = uploaded.name;
        const uploadedUri = uploaded.uri;
        if (uploadedUri === undefined || uploadedUri.trim() === '') {
          if (uploadedName !== undefined && uploadedName.trim() !== '') {
            await this.#safeDeleteFile(uploadedName);
          }
          throw new ProviderError(this.name, 'Gemini Files API upload did not return a file URI');
        }

        try {
          const enableDiarization =
            input.durationSeconds === undefined ||
            input.durationSeconds <= MAX_DIARIZATION_CHUNK_SECONDS;

          const customVocabulary = normalizeCustomVocabulary(input.customVocabulary);
          const transcriptionConfig: {
            mode: { type: 'verbatim'; diarization_mode?: 'speaker' };
            custom_vocabulary?: string[];
            language_codes?: string[];
          } = {
            mode: enableDiarization
              ? { type: 'verbatim', diarization_mode: 'speaker' }
              : { type: 'verbatim' },
          };

          if (customVocabulary.length > 0) {
            transcriptionConfig.custom_vocabulary = customVocabulary;
          }
          if (input.languageCodes !== undefined && input.languageCodes.length > 0) {
            transcriptionConfig.language_codes = [...input.languageCodes];
          }

          const interaction = await this.#client.interactions.create({
            model: this.#model,
            input: [
              {
                type: 'audio',
                uri: uploadedUri,
                mime_type: input.mimeType,
              },
            ],
            generation_config: {
              transcription_config: transcriptionConfig,
            },
          });

          const { transcript, segments } = extractTranscriptFromInteraction(interaction);
          if (transcript === '') {
            throw new ProviderError(this.name, 'Gemini transcription returned empty transcript');
          }

          return {
            transcript,
            segments,
            model: this.#model,
          };
        } finally {
          if (uploadedName !== undefined && uploadedName.trim() !== '') {
            await this.#safeDeleteFile(uploadedName);
          }
        }
      },
    );
  }

  /** Retries remote cleanup; a delete failure never masks the primary result or error. */
  async #safeDeleteFile(name: string): Promise<void> {
    for (let attempt = 1; attempt <= DELETE_ATTEMPTS; attempt++) {
      try {
        await this.#client.files.delete({ name });
        return;
      } catch {
        // Retry below; the error may contain request details, so it is never logged.
      }
    }
    console.error(`[${this.name}] failed to delete remote Gemini file ${name}`);
  }
}
