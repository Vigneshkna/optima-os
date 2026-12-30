import type { ZodError } from 'zod';

export class ProviderError extends Error {
  override name = 'ProviderError';
  readonly provider: string;
  readonly statusCode: number | undefined;

  constructor(
    provider: string,
    message: string,
    options?: { cause?: unknown; statusCode?: number },
  ) {
    super(
      `[${provider}] ${message}`,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.provider = provider;
    this.statusCode = options?.statusCode;
  }
}

export class ProviderConfigError extends ProviderError {
  override name = 'ProviderConfigError';
}

export class ProviderOutputError extends ProviderError {
  override name = 'ProviderOutputError';
  readonly zodError: ZodError | undefined;

  constructor(
    provider: string,
    message: string,
    options?: { cause?: unknown; zodError?: ZodError },
  ) {
    super(provider, message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.zodError = options?.zodError;
  }
}

export class RateLimitExhaustedError extends ProviderError {
  override name = 'RateLimitExhaustedError';
  readonly attemptedModels: readonly string[];

  constructor(provider: string, attemptedModels: readonly string[], cause?: unknown) {
    super(
      provider,
      `All fallback models exhausted due to 429 rate limits: ${attemptedModels.join(', ')}`,
      { cause, statusCode: 429 },
    );
    this.attemptedModels = [...attemptedModels];
  }
}

export class ProviderNotImplementedError extends ProviderError {
  override name = 'ProviderNotImplementedError';
}

/**
 * Remote adapters must never claim `local`: that would make `PolicyGuard` approve
 * `financial` / `private_health` payloads for a cloud endpoint. Fails closed for any untyped value.
 */
export function remoteDestination(
  provider: string,
  destination: unknown = 'free_cloud',
): 'free_cloud' | 'paid_zero_retention' {
  if (destination === 'free_cloud' || destination === 'paid_zero_retention') return destination;
  throw new ProviderConfigError(
    provider,
    'Remote AI providers must use the free_cloud or paid_zero_retention destination',
  );
}

function readNumericField(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  return typeof value === 'number' ? value : undefined;
}

/**
 * Detects HTTP 429 / RESOURCE_EXHAUSTED rate-limit errors thrown by `@google/genai` or `fetch` wrappers.
 */
export function isRateLimitError(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  const status =
    readNumericField(record, 'status') ??
    readNumericField(record, 'statusCode') ??
    readNumericField(record, 'code');
  if (status === 429) return true;

  if (error instanceof Error) {
    const msg = error.message;
    if (/\b429\b/.test(msg) || /RESOURCE_EXHAUSTED/i.test(msg) || /rate limit/i.test(msg)) {
      return true;
    }
  }
  return false;
}
