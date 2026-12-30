import type { PrivacyTier } from '@optima/core-schema';
import type { AiDestination } from '@optima/privacy-router';
import type { MeetingExtraction } from './schemas.ts';

/** Destinations a remote (Gemini / Cloudflare) adapter may declare; never `local`. */
export type RemoteAiDestination = Exclude<AiDestination, 'local'>;

/** Vector dimension matching `nodes.embedding vector(1024)` in core-schema. */
export const EMBEDDING_DIMENSIONS = 1024;

/** Maximum number of custom vocabulary terms accepted by `gemini-transcribe-1`. */
export const MAX_CUSTOM_VOCABULARY = 1000;

/** Maximum chunk duration (seconds) for 8-speaker diarization in `gemini-transcribe-1`. */
export const MAX_DIARIZATION_CHUNK_SECONDS = 900;

export type AudioMimeType = 'audio/m4a' | 'audio/mp4' | 'audio/wav' | 'audio/mp3' | 'audio/mpeg';

export interface SpeakerSegment {
  speaker: string;
  text: string;
  startOffset?: string;
  endOffset?: string;
  languageCode?: string;
}

export interface TranscribeInput {
  audioPath: string;
  mimeType: AudioMimeType;
  privacy_tier: PrivacyTier;
  /** Existing person names / aliases to bias speech recognition (capped at 1,000 terms). */
  customVocabulary?: readonly string[];
  /** Optional BCP-47 language hints (omitted = automatic detection). */
  languageCodes?: readonly string[];
  /** Chunk duration in seconds; diarization is enabled when `<= 900` (15 minutes) or omitted. */
  durationSeconds?: number;
}

export interface TranscribeResult {
  transcript: string;
  segments: SpeakerSegment[];
  model: string;
}

export interface SttProvider {
  readonly name: string;
  readonly destination: AiDestination;
  transcribe(input: TranscribeInput): Promise<TranscribeResult>;
}

export interface KnownPerson {
  name: string;
  aliases?: readonly string[];
}

export interface MeetingExtractionInput {
  transcript: string;
  privacy_tier: PrivacyTier;
  knownPeople?: readonly KnownPerson[];
  openReminders?: readonly string[];
  meetingDate?: string;
}

export interface MeetingExtractionResult {
  extraction: MeetingExtraction;
  model: string;
}

export interface LlmProvider {
  readonly name: string;
  readonly destination: AiDestination;
  extractMeeting(input: MeetingExtractionInput): Promise<MeetingExtractionResult>;
}

export interface EmbedInput {
  texts: readonly string[];
  privacy_tier: PrivacyTier;
  dimensions?: number;
}

export interface EmbedResult {
  vectors: number[][];
  dimensions: number;
  model: string;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly destination: AiDestination;
  embed(input: EmbedInput): Promise<EmbedResult>;
}
