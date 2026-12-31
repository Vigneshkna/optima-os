import { PrivacyPolicyError } from '@optima/privacy-router';
import { describe, expect, it, vi } from 'vitest';
import {
  GeminiLlmProvider,
  OllamaLlmProvider,
  ProviderOutputError,
  RateLimitExhaustedError,
  type GeminiClientLike,
} from '../src/index.ts';

const VALID_EXTRACTION = {
  title: 'Q3 Roadmap Sync',
  summary_md: '## Summary\nAgreed to ship Slice 3 providers this week.',
  decisions: ['Use gemini-transcribe-1 for verbatim diarization'],
  speaker_resolutions: [{ speaker_label: 'Speaker 1', resolved_name: 'Vignesh', confidence: 0.95 }],
  tasks: [
    {
      op: 'create',
      title: 'Finish providers package tests',
      assignee: 'Vignesh',
      due: '2026-12-20',
      confidence: 0.9,
    },
  ],
  proposed_edges: [
    {
      source_title: 'Q3 Roadmap Sync',
      target_title: 'Optima OS',
      target_type: 'project',
      relation: 'belongs_to',
      confidence: 0.92,
    },
  ],
  tags: ['roadmap', 'optima'],
};

function createMockGeminiClient(): {
  client: GeminiClientLike;
  generateContent: ReturnType<typeof vi.fn>;
} {
  const generateContent = vi.fn();
  const client: GeminiClientLike = {
    files: {
      upload: vi.fn() as GeminiClientLike['files']['upload'],
      delete: vi.fn() as GeminiClientLike['files']['delete'],
    },
    interactions: {
      create: vi.fn() as GeminiClientLike['interactions']['create'],
    },
    models: {
      generateContent: generateContent as GeminiClientLike['models']['generateContent'],
      embedContent: vi.fn() as GeminiClientLike['models']['embedContent'],
    },
  };
  return { client, generateContent };
}

describe('GeminiLlmProvider', () => {
  it('automatically falls back across LLM_FALLBACK_MODELS on 429 rate-limit errors', async () => {
    const { client, generateContent } = createMockGeminiClient();
    const rateLimitObj = Object.assign(new Error('Too Many Requests'), { status: 429 });
    generateContent
      .mockRejectedValueOnce(rateLimitObj)
      .mockRejectedValueOnce(new Error('429 RESOURCE_EXHAUSTED: quota exceeded'))
      .mockResolvedValueOnce({ text: JSON.stringify(VALID_EXTRACTION) });

    const provider = new GeminiLlmProvider({
      client,
      fallbackModels: ['model-a', 'model-b', 'model-c'],
    });

    const result = await provider.extractMeeting({
      transcript: 'Speaker 1: Let us finish providers package tests by Dec 20.',
      privacy_tier: 'standard',
      knownPeople: [{ name: 'Vignesh', aliases: ['Vig'] }],
    });

    expect(generateContent).toHaveBeenCalledTimes(3);
    expect(result.model).toBe('model-c');
    expect(result.extraction.title).toBe('Q3 Roadmap Sync');
    expect(result.extraction.speaker_resolutions[0]?.resolved_name).toBe('Vignesh');
    expect(result.extraction.tasks[0]?.op).toBe('create');
    expect(result.extraction.proposed_edges[0]?.relation).toBe('belongs_to');
  });

  it('tries gemini-3.5-flash-lite, then gemini-3.5-flash, when no fallback models are configured', async () => {
    const { client, generateContent } = createMockGeminiClient();
    generateContent
      .mockRejectedValueOnce(Object.assign(new Error('Too Many Requests'), { status: 429 }))
      .mockResolvedValueOnce({ text: JSON.stringify(VALID_EXTRACTION) });

    const result = await new GeminiLlmProvider({ client }).extractMeeting({
      transcript: 'Speaker 1: Quick sync.',
      privacy_tier: 'standard',
    });

    expect(generateContent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ model: 'gemini-3.5-flash-lite' }),
    );
    expect(generateContent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: 'gemini-3.5-flash' }),
    );
    expect(result.model).toBe('gemini-3.5-flash');
  });

  it('throws RateLimitExhaustedError when all fallback models return 429', async () => {
    const { client, generateContent } = createMockGeminiClient();
    generateContent.mockRejectedValue(Object.assign(new Error('Rate limit'), { status: 429 }));

    const provider = new GeminiLlmProvider({
      client,
      fallbackModels: ['model-a', 'model-b'],
    });

    await expect(
      provider.extractMeeting({
        transcript: 'Speaker 1: Quick sync.',
        privacy_tier: 'standard',
      }),
    ).rejects.toBeInstanceOf(RateLimitExhaustedError);
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed JSON and schema-violating JSON via Zod without retrying fallback models', async () => {
    const { client, generateContent } = createMockGeminiClient();
    generateContent.mockResolvedValueOnce({ text: '{ not valid json' });

    const provider = new GeminiLlmProvider({
      client,
      fallbackModels: ['model-a', 'model-b'],
    });

    await expect(
      provider.extractMeeting({
        transcript: 'Speaker 1: Test.',
        privacy_tier: 'standard',
      }),
    ).rejects.toBeInstanceOf(ProviderOutputError);
    expect(generateContent).toHaveBeenCalledTimes(1);

    // Valid JSON but violates meetingExtractionSchema (missing required summary_md, bad due date)
    generateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        title: 'Broken Output',
        tasks: [{ op: 'create', title: 'Task', due: 'next Tuesday' }],
      }),
    });

    await expect(
      provider.extractMeeting({
        transcript: 'Speaker 1: Test 2.',
        privacy_tier: 'standard',
      }),
    ).rejects.toMatchObject({
      name: 'ProviderOutputError',
      zodError: expect.anything() as unknown,
    });
  });

  it.each(['work_confidential', 'personal_private', 'private_health', 'financial'] as const)(
    'blocks %s tier with PrivacyPolicyError before calling Gemini',
    async (tier) => {
      const { client, generateContent } = createMockGeminiClient();
      const provider = new GeminiLlmProvider({ client });

      await expect(
        provider.extractMeeting({
          transcript: 'Sensitive discussion',
          privacy_tier: tier,
        }),
      ).rejects.toBeInstanceOf(PrivacyPolicyError);
      expect(generateContent).not.toHaveBeenCalled();
    },
  );
});

describe('OllamaLlmProvider', () => {
  it('allows financial and private_health tiers locally and validates JSON output with Zod', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          model: 'qwen2.5:7b-instruct',
          choices: [{ message: { content: JSON.stringify(VALID_EXTRACTION) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const provider = new OllamaLlmProvider({
      baseUrl: 'http://127.0.0.1:11434',
      model: 'qwen2.5:7b-instruct',
      fetch: fetchMock,
    });

    const result = await provider.extractMeeting({
      transcript: 'Paid quarterly estimated taxes.',
      privacy_tier: 'financial',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(result.extraction.title).toBe('Q3 Roadmap Sync');
  });

  it('rejects malformed JSON returned by local Ollama', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Sure! Here is your summary: not json' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const provider = new OllamaLlmProvider({ fetch: fetchMock });

    await expect(
      provider.extractMeeting({
        transcript: 'Health check notes',
        privacy_tier: 'private_health',
      }),
    ).rejects.toBeInstanceOf(ProviderOutputError);
  });
});
