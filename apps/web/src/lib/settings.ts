import type { AppSettings } from '../types.ts';

export const SETTINGS_STORAGE_KEY = 'optima.settings.v1';
export const FALLBACK_API_BASE_URL = 'http://localhost:3000';
export const MISSING_TOKEN_MESSAGE =
  'Live API mode requires a scoped Bearer token. Enter your API token in Settings.';

export function isPreviewModeEnabled(settings: AppSettings): boolean {
  return settings.previewMode ?? (!import.meta.env.PROD && settings.bearerToken.trim() === '');
}

export const API_BASE_URL_ERROR =
  'API Base URL must be https:// (http:// only for localhost) without credentials, query, or fragment.';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Strictly validates an API base URL so the Bearer token is only ever sent over HTTPS
 * (or plain HTTP to loopback). Returns the normalized URL, or `null` when invalid.
 */
export function validateApiBaseUrl(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '') return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const schemeOk =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
  if (!schemeOk || url.hostname === '') return null;
  // `URL` drops an empty `?`/`#`, so also reject the raw characters.
  if (url.username !== '' || url.password !== '' || /[?#]/.test(trimmed)) return null;
  return url.href.replace(/\/+$/, '');
}

/**
 * Normalizes a user-supplied or env API base URL, falling back to the local dev API
 * whenever the value is empty or fails {@link validateApiBaseUrl}.
 */
export function normalizeApiBaseUrl(raw: string | undefined): string {
  return validateApiBaseUrl(raw) ?? FALLBACK_API_BASE_URL;
}

/**
 * Reads only the public API base URL from Vite env.
 * Security rule: NEVER read any Bearer token or secret from `import.meta.env.VITE_*`.
 */
export function getDefaultApiBaseUrl(envBaseUrl?: string): string {
  const fromEnv =
    envBaseUrl ??
    (typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL
      : undefined);
  return normalizeApiBaseUrl(fromEnv);
}

export function loadSettings(
  storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage,
): AppSettings {
  const defaultBaseUrl = getDefaultApiBaseUrl();
  if (storage === null) {
    return { apiBaseUrl: defaultBaseUrl, bearerToken: '' };
  }
  try {
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { apiBaseUrl: defaultBaseUrl, bearerToken: '' };
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { apiBaseUrl: defaultBaseUrl, bearerToken: '' };
    }
    const record = parsed as Record<string, unknown>;
    const apiBaseUrl =
      typeof record.apiBaseUrl === 'string' && record.apiBaseUrl.trim() !== ''
        ? normalizeApiBaseUrl(record.apiBaseUrl)
        : defaultBaseUrl;
    const bearerToken = typeof record.bearerToken === 'string' ? record.bearerToken.trim() : '';
    return {
      apiBaseUrl,
      bearerToken,
      ...(typeof record.previewMode === 'boolean' ? { previewMode: record.previewMode } : {}),
    };
  } catch {
    return { apiBaseUrl: defaultBaseUrl, bearerToken: '' };
  }
}

export function saveSettings(
  settings: AppSettings,
  storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage,
): AppSettings {
  const normalized: AppSettings = {
    apiBaseUrl: normalizeApiBaseUrl(settings.apiBaseUrl),
    bearerToken: settings.bearerToken.trim(),
    ...(typeof settings.previewMode === 'boolean' ? { previewMode: settings.previewMode } : {}),
  };
  try {
    storage?.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore quota/private-mode storage failures gracefully.
  }
  return normalized;
}

export function clearBearerToken(
  current: AppSettings,
  storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage,
): AppSettings {
  return saveSettings({ ...current, bearerToken: '' }, storage);
}
