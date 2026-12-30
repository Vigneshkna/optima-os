import { GoogleGenAI } from '@google/genai';

export interface GeminiUploadedFile {
  name?: string | undefined;
  uri?: string | undefined;
  mimeType?: string | undefined;
}

export interface GeminiWordInfoAnnotation {
  type: 'word_info';
  text?: string | undefined;
  speaker?: string | undefined;
  start_offset?: string | undefined;
  end_offset?: string | undefined;
  language_code?: string | undefined;
}

export interface GeminiInteractionTextContent {
  type: 'text';
  text: string;
  annotations?: readonly (GeminiWordInfoAnnotation | { type: string })[] | undefined;
}

export interface GeminiInteractionStep {
  type: string;
  content?: readonly (GeminiInteractionTextContent | { type: string })[] | undefined;
}

export interface GeminiInteractionResponse {
  output_text?: string | undefined;
  steps?: readonly GeminiInteractionStep[] | undefined;
}

export interface GeminiTranscriptionRequest {
  model: string;
  input: readonly {
    type: 'audio';
    uri: string;
    mime_type: string;
  }[];
  generation_config: {
    transcription_config: {
      mode:
        | {
            type: 'verbatim';
            diarization_mode?: 'speaker';
          }
        | 'verbatim';
      custom_vocabulary?: string[];
      language_codes?: string[];
    };
  };
}

export interface GeminiGenerateContentRequest {
  model: string;
  contents: string;
  config?: {
    systemInstruction?: string;
    responseMimeType?: string;
    responseJsonSchema?: unknown;
    temperature?: number;
  };
}

export interface GeminiGenerateContentResponse {
  text?: string | undefined;
}

export interface GeminiEmbedContentRequest {
  model: string;
  contents: string[];
  config?: {
    outputDimensionality?: number;
  };
}

export interface GeminiEmbedContentResponse {
  embeddings?: readonly { values?: readonly number[] | undefined }[] | undefined;
}

/**
 * Narrow structural contract over `@google/genai`'s `GoogleGenAI` client so production code uses
 * the real SDK with `httpOptions: { apiVersion: 'v1beta' }` and tests can inject strict mocks.
 */
export interface GeminiClientLike {
  files: {
    upload(params: { file: string; config?: { mimeType?: string } }): Promise<GeminiUploadedFile>;
    delete(params: { name: string }): Promise<unknown>;
  };
  interactions: {
    create(params: GeminiTranscriptionRequest): Promise<GeminiInteractionResponse>;
  };
  models: {
    generateContent(params: GeminiGenerateContentRequest): Promise<GeminiGenerateContentResponse>;
    embedContent(params: GeminiEmbedContentRequest): Promise<GeminiEmbedContentResponse>;
  };
}

export function createGeminiClient(apiKey: string): GeminiClientLike {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });
  return {
    files: {
      upload: (params) => ai.files.upload(params),
      delete: (params) => ai.files.delete(params),
    },
    interactions: {
      create: (params) =>
        ai.interactions.create({
          model: params.model,
          input: [...params.input],
          generation_config: params.generation_config,
        }),
    },
    models: {
      generateContent: (params) => ai.models.generateContent(params),
      embedContent: (params) => ai.models.embedContent(params),
    },
  };
}
