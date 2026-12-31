import { RateLimitExhaustedError } from '@optima/providers';
import { describe, expect, it } from 'vitest';
import { describeError } from '../src/diagnostics.ts';

describe('describeError', () => {
  it('logs only the name, HTTP status, and message of Gemini SDK errors', () => {
    const body =
      '{"error":{"code":404,"message":"models/gemini-2.5-flash is not found","status":"NOT_FOUND"}}';
    const error = Object.assign(new Error(body), {
      name: 'ApiError',
      status: 404,
      body: 'Speaker 1: raw transcript',
      cause: new Error('Speaker 1: raw transcript'),
    });

    expect(describeError(error)).toBe(`name=ApiError status=404 message=${body}`);
  });

  it('reads provider status codes and transport codes from the cause', () => {
    const exhausted = new RateLimitExhaustedError('gemini-llm', ['gemini-3.5-flash-lite']);
    const offline = new TypeError('fetch failed', {
      cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    });

    expect(describeError(exhausted)).toBe(
      'name=RateLimitExhaustedError status=429 message=[gemini-llm] All fallback models exhausted due to 429 rate limits: gemini-3.5-flash-lite',
    );
    expect(describeError(offline)).toBe('name=TypeError code=ECONNREFUSED message=fetch failed');
  });

  it('redacts credentials, flattens newlines, and truncates long messages', () => {
    const apiKey = `AIza${'k'.repeat(35)}`;
    const message = [
      `POST https://example.test/v1beta/models?key=${apiKey} failed`,
      'Authorization: Bearer cf-token-value',
      'postgres://optima:db-password@postgres:5432/optima',
      'x'.repeat(400),
    ].join('\n');

    const line = describeError(new Error(message));

    expect(line).toContain(
      'key=[REDACTED] failed Authorization: Bearer [REDACTED] postgres://[REDACTED]@postgres:5432/optima x',
    );
    expect(line).not.toMatch(/AIza|cf-token-value|db-password|\n/);
    expect(line).toHaveLength('name=Error message='.length + 300 + '…'.length);
  });

  it('never logs the contents of non-Error throwables', () => {
    expect(describeError('Speaker 1: raw transcript')).toBe('name=string');
    expect(describeError({ status: 503, message: 'Speaker 1: raw transcript' })).toBe(
      'name=object status=503',
    );
  });
});
