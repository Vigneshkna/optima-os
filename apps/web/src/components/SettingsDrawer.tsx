import { useState, type SyntheticEvent } from 'react';
import { OptimaApiClient } from '../lib/api.ts';
import { useModalDialog } from '../lib/use-modal-dialog.ts';
import {
  API_BASE_URL_ERROR,
  isPreviewModeEnabled,
  MISSING_TOKEN_MESSAGE,
  validateApiBaseUrl,
} from '../lib/settings.ts';
import type { AppSettings, ConnectionTestResult } from '../types.ts';

export interface SettingsDrawerProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (settings: AppSettings) => void;
  onClearToken: () => void;
}

export function SettingsDrawer({
  open,
  settings,
  onClose,
  onSave,
  onClearToken,
}: SettingsDrawerProps) {
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.apiBaseUrl);
  const [bearerToken, setBearerToken] = useState(settings.bearerToken);
  const [previewMode, setPreviewMode] = useState(isPreviewModeEnabled(settings));
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const dialogRef = useModalDialog<HTMLDivElement>(open, onClose);

  if (!open) return null;

  const validatedUrl = (): string | null => {
    const valid = validateApiBaseUrl(apiBaseUrl);
    setUrlError(valid === null ? API_BASE_URL_ERROR : null);
    return valid;
  };

  const handleSave = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const valid = validatedUrl();
    if (valid === null) return;
    onSave({ apiBaseUrl: valid, bearerToken, previewMode });
    onClose();
  };

  const handleTestConnection = async () => {
    setTestResult(null);
    const valid = validatedUrl();
    if (valid === null) return;
    setTesting(true);
    try {
      const client = new OptimaApiClient({ apiBaseUrl: valid, bearerToken });
      const result = await client.testConnection();
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
      data-testid="settings-drawer"
      className="fixed inset-0 z-40 flex items-end justify-center bg-nb-black/65 md:items-center md:p-4"
    >
      <div className="card card-white max-h-[92dvh] w-full max-w-lg overflow-y-auto safe-bottom">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="tag text-[10px]">CONNECTION</span>
            <h2 id="settings-title" className="mt-2 text-lg font-bold text-nb-black">
              Connection &amp; Token Settings
            </h2>
            <p className="mt-1 text-xs text-nb-black">
              Stored locally in this device&apos;s browser storage — never bundled in build env
              vars.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="button min-h-[44px] min-w-[44px] shrink-0 px-3 py-2 font-mono text-xs uppercase"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          {!previewMode && bearerToken.trim() === '' && (
            <p role="status" className="border-3 border-nb-black bg-nb-yellow p-3 text-xs">
              {MISSING_TOKEN_MESSAGE}
            </p>
          )}
          <label className="flex min-h-[44px] items-center gap-3 text-xs font-bold">
            <input
              type="checkbox"
              checked={previewMode}
              onChange={(e) => {
                setPreviewMode(e.target.checked);
              }}
            />
            Use Preview Mode (mock data only; no API requests)
          </label>
          <div>
            <label
              htmlFor="settings-api-url"
              className="block font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase"
            >
              API Base URL
            </label>
            <input
              id="settings-api-url"
              data-autofocus={previewMode || bearerToken.trim() !== '' ? true : undefined}
              type="url"
              required
              value={apiBaseUrl}
              aria-invalid={urlError !== null}
              aria-describedby={urlError !== null ? 'settings-api-url-error' : undefined}
              onChange={(e) => {
                setApiBaseUrl(e.target.value);
                setUrlError(null);
              }}
              placeholder="https://api.yourdomain.com"
              className="input mt-1.5 min-h-[44px] w-full py-2.5 text-base placeholder:text-nb-black/60 md:text-xs"
            />
            {urlError !== null && (
              <p
                id="settings-api-url-error"
                role="alert"
                className="mt-2 border-3 border-nb-black bg-nb-red px-3 py-1.5 text-xs font-bold text-nb-black"
              >
                {urlError}
              </p>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="settings-bearer-token"
                className="block font-mono text-[11px] font-bold tracking-wider text-nb-black uppercase"
              >
                Scoped Bearer Token
              </label>
              <button
                type="button"
                onClick={() => {
                  setShowToken((prev) => !prev);
                }}
                className="nb-focus min-h-[44px] min-w-[44px] border-2 border-nb-black bg-nb-yellow px-3 py-2 font-mono text-xs font-bold text-nb-black uppercase"
              >
                {showToken ? 'Hide' : 'Show'}
              </button>
            </div>
            <input
              id="settings-bearer-token"
              data-autofocus={!previewMode && bearerToken.trim() === '' ? true : undefined}
              type={showToken ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={bearerToken}
              onChange={(e) => {
                setBearerToken(e.target.value);
                if (settings.previewMode === undefined) setPreviewMode(false);
              }}
              placeholder="Paste token with graph, ingest, dashboard scopes"
              className="input mt-1.5 min-h-[44px] w-full py-2.5 text-base placeholder:text-nb-black/60 md:text-xs"
            />
            <p className="mt-1.5 text-xs text-nb-black">
              iPhone PWA tip: enter your token after opening Optima from your Home Screen icon (iOS
              isolates Safari and standalone PWA storage).
            </p>
          </div>

          {testResult && (
            <div
              role="status"
              className="space-y-2 border-3 border-nb-black bg-nb-paper p-3.5 font-mono text-xs text-nb-black"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">GET /api/health</span>
                <span
                  className={`border-2 border-nb-black px-2 py-0.5 font-bold ${
                    testResult.healthOk ? 'bg-nb-green text-nb-black' : 'bg-nb-red text-nb-black'
                  }`}
                >
                  {testResult.healthDetail}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">GET /api/dashboard</span>
                <span
                  className={`border-2 border-nb-black px-2 py-0.5 font-bold ${
                    testResult.dashboardOk ? 'bg-nb-green text-nb-black' : 'bg-nb-red text-nb-black'
                  }`}
                >
                  {testResult.dashboardDetail}
                </span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={() => void handleTestConnection()}
                className="button button-primary min-h-[44px] px-3.5 py-2.5 font-mono text-xs uppercase disabled:opacity-60"
              >
                {testing ? 'Testing…' : 'Test Connection'}
              </button>
              {settings.bearerToken !== '' && (
                <button
                  type="button"
                  onClick={() => {
                    setBearerToken('');
                    onClearToken();
                  }}
                  className="nb-focus min-h-[44px] border-4 border-nb-black bg-nb-red px-3.5 py-2.5 font-mono text-xs font-bold text-nb-black uppercase shadow-[4px_4px_0_#000000]"
                >
                  Clear Token
                </button>
              )}
            </div>
            <button type="submit" className="button min-h-[44px] px-5 py-2.5 text-xs uppercase">
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
