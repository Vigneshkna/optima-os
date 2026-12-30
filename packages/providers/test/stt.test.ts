import { PrivacyPolicyError } from '@optima/privacy-router';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GEMINI_TRANSCRIBE_MODEL,
  GeminiTranscribeProvider,
  LocalWhisperProvider,
  MAX_CUSTOM_VOCABULARY,
  ProviderError,
  ProviderNotImplementedError,
  type GeminiClientLike,
  type GeminiTranscriptionRequest,
} from '../src/index.ts';

function createMockGeminiClient(): {
  client: GeminiClientLike;
  upload: ReturnType<typeof vi.fn>;
  deleteFile: ReturnType<typeof vi.fn>;
  createInteraction: ReturnType<typeof vi.fn>;
} {
  const upload = vi.fn();
  const deleteFile = vi.fn();
  const createInteraction = vi.fn();

  const client: GeminiClientLike = {
    files: {
      upload: upload as GeminiClientLike['files']['upload'],
      delete: deleteFile as GeminiClientLike['files']['delete'],
    },
    interactions: {
      create: createInteraction as GeminiClientLike['interactions']['create'],
    },
    models: {
      generateContent: vi.fn() as GeminiClientLike['models']['generateContent'],
      embedContent: vi.fn() as GeminiClientLike['models']['embedContent'],
    },
  };

  return { client, upload, deleteFile, createInteraction };
}

describe('GeminiTranscribeProvider', () => {
  it('uploads audio, passes verbatim + speaker diarization + custom_vocabulary (capped at 1000), and deletes remote file', async () => {
    const { client, upload, deleteFile, createInteraction } = createMockGeminiClient();
    upload.mockResolvedValue({
      name: 'files/audio-123',
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/audio-123',
      mimeType: 'audio/m4a',
    });
    deleteFile.mockResolvedValue({ type: 'file_deleted' });
    createInteraction.mockResolvedValue({
      steps: [
        {
          type: 'model_output',
          content: [
            {
              type: 'text',
              text: 'Hello Vignesh. Thanks Priya.',
              annotations: [
                { type: 'word_info', speaker: 'spk_1', text: 'Hello', start_offset: '0s' },
                { type: 'word_info', speaker: 'spk_1', text: 'Vignesh.', end_offset: '1.2s' },
                { type: 'word_info', speaker: 'spk_2', text: 'Thanks', start_offset: '1.5s' },
                { type: 'word_info', speaker: 'spk_2', text: 'Priya.', end_offset: '2.4s' },
              ],
            },
          ],
        },
      ],
    });

    const provider = new GeminiTranscribeProvider({ client });
    const hugeVocab = [
      'Vignesh',
      'Priya',
      'Vignesh', // duplicate should be deduped
      '   ', // blank should be ignored
      ...Array.from({ length: 1200 }, (_, i) => `Person_${i}`),
    ];

    const result = await provider.transcribe({
      audioPath: '/tmp/chunk-001.m4a',
      mimeType: 'audio/m4a',
      privacy_tier: 'standard',
      durationSeconds: 900,
      customVocabulary: hugeVocab,
    });

    expect(upload).toHaveBeenCalledWith({
      file: '/tmp/chunk-001.m4a',
      config: { mimeType: 'audio/m4a' },
    });

    const callArg = createInteraction.mock.calls[0]?.[0] as GeminiTranscriptionRequest;
    expect(callArg.model).toBe(DEFAULT_GEMINI_TRANSCRIBE_MODEL);
    expect(callArg.generation_config.transcription_config.mode).toEqual({
      type: 'verbatim',
      diarization_mode: 'speaker',
    });
    expect(callArg.generation_config.transcription_config.custom_vocabulary).toHaveLength(
      MAX_CUSTOM_VOCABULARY,
    );
    expect(callArg.generation_config.transcription_config.custom_vocabulary?.slice(0, 3)).toEqual([
      'Vignesh',
      'Priya',
      'Person_0',
    ]);

    expect(result.model).toBe('gemini-transcribe-1');
    expect(result.segments).toHaveLength(2);
    expect(result.transcript).toBe('Speaker 1: Hello Vignesh.\nSpeaker 2: Thanks Priya.');
    expect(deleteFile).toHaveBeenCalledWith({ name: 'files/audio-123' });
  });

  it('omits speaker diarization when chunk duration exceeds 15 minutes and cleans up remote file on error', async () => {
    const { client, upload, deleteFile, createInteraction } = createMockGeminiClient();
    upload.mockResolvedValue({
      name: 'files/audio-999',
      uri: 'https://generativelanguage.googleapis.com/v1beta/files/audio-999',
    });
    deleteFile.mockResolvedValue({});
    createInteraction.mockRejectedValue(new Error('Upstream transcription failure'));

    const provider = new GeminiTranscribeProvider({ client });

    await expect(
      provider.transcribe({
        audioPath: '/tmp/long.m4a',
        mimeType: 'audio/m4a',
        privacy_tier: 'standard',
        durationSeconds: 1200,
      }),
    ).rejects.toThrow('Upstream transcription failure');

    const callArg = createInteraction.mock.calls[0]?.[0] as GeminiTranscriptionRequest;
    expect(callArg.generation_config.transcription_config.mode).toEqual({ type: 'verbatim' });
    expect(deleteFile).toHaveBeenCalledWith({ name: 'files/audio-999' });
  });

  it('retries remote deletion and never lets a cleanup failure mask the transcript', async () => {
    const { client, upload, deleteFile, createInteraction } = createMockGeminiClient();
    upload.mockResolvedValue({ name: 'files/audio-retry', uri: 'https://example.test/f' });
    deleteFile.mockRejectedValueOnce(new Error('503')).mockResolvedValueOnce({});
    createInteraction.mockResolvedValue({ output_text: 'Plain transcript' });

    const result = await new GeminiTranscribeProvider({ client }).transcribe({
      audioPath: '/tmp/chunk.m4a',
      mimeType: 'audio/m4a',
      privacy_tier: 'standard',
    });

    expect(result.transcript).toBe('Plain transcript');
    expect(deleteFile).toHaveBeenCalledTimes(2);
  });

  it('surfaces the transcription error after bounded delete retries', async () => {
    const { client, upload, deleteFile, createInteraction } = createMockGeminiClient();
    upload.mockResolvedValue({ name: 'files/audio-stuck', uri: 'https://example.test/f' });
    deleteFile.mockRejectedValue(new Error('delete outage'));
    createInteraction.mockResolvedValue({ output_text: '   ' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(
        new GeminiTranscribeProvider({ client }).transcribe({
          audioPath: '/tmp/chunk.m4a',
          mimeType: 'audio/m4a',
          privacy_tier: 'standard',
        }),
      ).rejects.toThrow('empty transcript');
      expect(deleteFile).toHaveBeenCalledTimes(3);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('files/audio-stuck'));
    } finally {
      log.mockRestore();
    }
  });

  it('deletes an uploaded file that came back without a URI', async () => {
    const { client, upload, deleteFile, createInteraction } = createMockGeminiClient();
    upload.mockResolvedValue({ name: 'files/no-uri' });
    deleteFile.mockResolvedValue({});

    await expect(
      new GeminiTranscribeProvider({ client }).transcribe({
        audioPath: '/tmp/chunk.m4a',
        mimeType: 'audio/m4a',
        privacy_tier: 'standard',
      }),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(createInteraction).not.toHaveBeenCalled();
    expect(deleteFile).toHaveBeenCalledWith({ name: 'files/no-uri' });
  });

  it.each(['work_confidential', 'personal_private', 'private_health', 'financial'] as const)(
    'throws PrivacyPolicyError for %s tier before touching Files API or Interactions API',
    async (tier) => {
      const { client, upload, createInteraction } = createMockGeminiClient();
      const provider = new GeminiTranscribeProvider({ client });

      await expect(
        provider.transcribe({
          audioPath: '/tmp/private.m4a',
          mimeType: 'audio/m4a',
          privacy_tier: tier,
        }),
      ).rejects.toBeInstanceOf(PrivacyPolicyError);

      expect(upload).not.toHaveBeenCalled();
      expect(createInteraction).not.toHaveBeenCalled();
    },
  );
});

describe('LocalWhisperProvider', () => {
  it('permits sensitive tiers through local policy and throws ProviderNotImplementedError', async () => {
    const provider = new LocalWhisperProvider();
    expect(provider.destination).toBe('local');
    await expect(
      provider.transcribe({
        audioPath: '/tmp/finance-note.m4a',
        mimeType: 'audio/m4a',
        privacy_tier: 'financial',
      }),
    ).rejects.toBeInstanceOf(ProviderNotImplementedError);
  });
});
