import { z } from 'zod';
import {
  dashboardResponseSchema,
  graphResponseSchema,
  healthResponseSchema,
  quickCaptureResponseSchema,
  speakerRenameResponseSchema,
  type AppSettings,
  type ConnectionTestResult,
  type DashboardResponse,
  type GraphResponse,
  type HealthResponse,
  type NodeType,
  type QuickCaptureInput,
  type QuickCaptureResponse,
  type SpeakerRenameInput,
  type SpeakerRenameResponse,
} from '../types.ts';
import { API_BASE_URL_ERROR, MISSING_TOKEN_MESSAGE, validateApiBaseUrl } from './settings.ts';

export class OptimaApiError extends Error {
  override name = 'OptimaApiError';
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message ?? `API request failed (${status}): ${code}`);
    this.status = status;
    this.code = code;
  }
}

/**
 * Maps any API/network/validation failure to a short, user-safe sentence. Raw Zod issue dumps,
 * response bodies, and stack traces never reach the UI.
 */
export function describeApiError(error: unknown, fallback = 'Request failed.'): string {
  if (error instanceof OptimaApiError) {
    if (error.status === 401) return 'Token rejected (401 unauthorized). Update it in Settings.';
    if (error.status === 403) {
      return `Token lacks the required scope (403 ${error.code}). Update it in Settings.`;
    }
    if (error.status === 0) return error.message;
    if (error.status >= 500) return `Optima API unavailable (${error.status}). Retry shortly.`;
    return `Request rejected (${error.status} ${error.code}).`;
  }
  if (error instanceof z.ZodError) return 'Unexpected response from the Optima API.';
  if (error instanceof TypeError) {
    return 'Optima API unreachable. Check your connection or the API Base URL in Settings.';
  }
  return fallback;
}

export interface GraphQueryOptions {
  q?: string;
  types?: readonly NodeType[];
  limit?: number;
  signal?: AbortSignal;
}

export type FetchLike = typeof fetch;

function parseErrorCode(payload: unknown): string {
  if (typeof payload === 'object' && payload !== null && 'error' in payload) {
    const err = (payload as Record<string, unknown>).error;
    if (typeof err === 'string' && err.trim() !== '') return err;
  }
  return 'request_failed';
}

export class OptimaApiClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: FetchLike;

  constructor(settings: AppSettings, fetchImpl: FetchLike = globalThis.fetch.bind(globalThis)) {
    const baseUrl = validateApiBaseUrl(settings.apiBaseUrl);
    if (baseUrl === null) {
      throw new OptimaApiError(0, 'invalid_api_base_url', API_BASE_URL_ERROR);
    }
    this.baseUrl = baseUrl;
    this.token = settings.bearerToken.trim();
    this.fetchImpl = fetchImpl;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    if (this.token === '') {
      throw new OptimaApiError(0, 'missing_bearer_token', MISSING_TOKEN_MESSAGE);
    }
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...extra,
    };
    headers.Authorization = `Bearer ${this.token}`;
    return headers;
  }

  private async requestJson(
    path: string,
    init: RequestInit,
    acceptStatus: readonly number[] = [],
  ): Promise<unknown> {
    // Never follow redirects: they could forward the Bearer token to another origin.
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, { ...init, redirect: 'error' });
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok && !acceptStatus.includes(response.status)) {
      throw new OptimaApiError(response.status, parseErrorCode(body));
    }
    return body;
  }

  async checkHealth(signal?: AbortSignal): Promise<HealthResponse> {
    const init: RequestInit = {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(signal ? { signal } : {}),
    };
    // A degraded API answers 503 with a valid `{ ok: false, pgvector: false }` body.
    const data = await this.requestJson('/api/health', init, [503]);
    const parsed = healthResponseSchema.safeParse(data);
    if (!parsed.success) throw new OptimaApiError(502, 'invalid_health_response');
    return parsed.data;
  }

  async getDashboard(signal?: AbortSignal): Promise<DashboardResponse> {
    const init: RequestInit = {
      method: 'GET',
      headers: this.authHeaders(),
      ...(signal ? { signal } : {}),
    };
    const data = await this.requestJson('/api/dashboard', init);
    return dashboardResponseSchema.parse(data);
  }

  async getGraph(options: GraphQueryOptions = {}): Promise<GraphResponse> {
    const params = new URLSearchParams();
    const query = options.q?.trim();
    if (query) params.set('q', query);
    if (options.types && options.types.length > 0) {
      params.set('type', options.types.join(','));
    }
    if (options.limit !== undefined) {
      params.set('limit', String(options.limit));
    }
    const qs = params.toString();
    const path = qs === '' ? '/api/graph' : `/api/graph?${qs}`;
    const init: RequestInit = {
      method: 'GET',
      headers: this.authHeaders(),
      ...(options.signal ? { signal: options.signal } : {}),
    };
    const data = await this.requestJson(path, init);
    return graphResponseSchema.parse(data);
  }

  async renameSpeaker(
    meetingId: string,
    input: SpeakerRenameInput,
  ): Promise<SpeakerRenameResponse> {
    const body: Record<string, string> = { label: input.label };
    if (input.person_id) body.person_id = input.person_id;
    if (input.name) body.name = input.name;

    const data = await this.requestJson(`/api/nodes/${encodeURIComponent(meetingId)}/speaker`, {
      method: 'PATCH',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(body),
    });
    return speakerRenameResponseSchema.parse(data);
  }

  async quickCapture(input: QuickCaptureInput): Promise<QuickCaptureResponse> {
    const data = await this.requestJson('/api/ingest', {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        content: input.content,
        node_type: input.node_type,
        privacy_tier: input.privacy_tier,
        source_device: 'optima-web-pwa',
      }),
    });
    return quickCaptureResponseSchema.parse(data);
  }

  async testConnection(): Promise<ConnectionTestResult> {
    let healthOk = false;
    let pgvector = false;
    let healthDetail: string;

    try {
      const health = await this.checkHealth();
      healthOk = health.ok;
      pgvector = health.pgvector;
      healthDetail = health.ok
        ? 'API healthy (PostgreSQL + pgvector ready)'
        : 'API reachable but database check failed';
    } catch (error) {
      healthDetail = error instanceof Error ? error.message : 'Health check failed';
    }

    if (this.token === '') {
      return {
        healthOk,
        pgvector,
        healthDetail,
        dashboardOk: false,
        dashboardDetail: 'Enter a scoped Bearer token to test /api/dashboard',
      };
    }

    try {
      const dashboard = await this.getDashboard();
      return {
        healthOk,
        pgvector,
        healthDetail,
        dashboardOk: true,
        dashboardDetail: `Authenticated (${dashboard.open_task_count} open tasks, ${dashboard.moms.length} recent MoMs)`,
        openTaskCount: dashboard.open_task_count,
      };
    } catch (error) {
      const detail =
        error instanceof OptimaApiError && error.status === 401
          ? 'Token rejected (401 Unauthorized)'
          : error instanceof OptimaApiError && error.status === 403
            ? 'Token lacks `dashboard` scope (403 Forbidden)'
            : error instanceof Error
              ? error.message
              : 'Dashboard request failed';
      return {
        healthOk,
        pgvector,
        healthDetail,
        dashboardOk: false,
        dashboardDetail: detail,
      };
    }
  }
}
