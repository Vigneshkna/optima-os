// Optima OS — Scriptable iOS Home Screen Widget (Scriptable 1.8+, iOS 17–27)
// Zero hardcoded secrets: API URL, PWA URL, and scoped Bearer token live strictly in iOS Keychain.
// Run once inside the Scriptable app to configure Keychain credentials, then add as a Medium or Large widget.

const KEYCHAIN_KEYS = {
  apiUrl: 'optima.api_url',
  pwaUrl: 'optima.pwa_url',
  bearerToken: 'optima.bearer_token',
};

const CACHE_FILENAME = 'optima-dashboard-cache.json';

const THEME = {
  paper: new Color('#FFFBEB'),
  white: new Color('#FFFFFF'),
  yellow: new Color('#FFEB3B'),
  green: new Color('#4CAF50'),
  blue: new Color('#2196F3'),
  orange: new Color('#FF9800'),
  red: new Color('#FF5252'),
  black: new Color('#000000'),
};

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

function hasControlChars(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Strict URL validation (mirrors apps/web `validateApiBaseUrl` and mac-vault-sync `config.ts`):
 * only `https://` (or `http://` to loopback), no credentials, query, fragment, whitespace, or
 * backslashes. Returns the normalized URL without trailing slashes, or `''` when invalid.
 */
function validateUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (trimmed === '' || /[\s\\?#@]/.test(trimmed) || hasControlChars(trimmed)) return '';
  const match = /^(https?):\/\/([^/]+)(\/.*)?$/i.exec(trimmed);
  if (!match) return '';
  const scheme = match[1].toLowerCase();
  const authority = match[2].toLowerCase();
  const hostPort = /^(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::(\d{1,5}))?$/.exec(
    authority,
  );
  if (!hostPort) return '';
  const host = hostPort[1];
  if (hostPort[2] !== undefined && Number(hostPort[2]) > 65535) return '';
  if (scheme === 'http' && !LOOPBACK_HOSTS.includes(host)) return '';
  const path = (match[3] || '').replace(/\/+$/, '');
  return `${scheme}://${authority}${path}`;
}

function readKeychainValue(key) {
  try {
    return Keychain.contains(key) ? String(Keychain.get(key) || '').trim() : '';
  } catch {
    // A missing or unreadable Keychain item is treated as "not configured".
    return '';
  }
}

function readKeychainConfig() {
  return {
    apiUrl: validateUrl(readKeychainValue(KEYCHAIN_KEYS.apiUrl)),
    pwaUrl: validateUrl(readKeychainValue(KEYCHAIN_KEYS.pwaUrl)),
    bearerToken: readKeychainValue(KEYCHAIN_KEYS.bearerToken),
  };
}

function saveKeychainConfig({ apiUrl, pwaUrl, bearerToken }) {
  Keychain.set(KEYCHAIN_KEYS.apiUrl, validateUrl(apiUrl));
  Keychain.set(KEYCHAIN_KEYS.pwaUrl, validateUrl(pwaUrl));
  Keychain.set(KEYCHAIN_KEYS.bearerToken, String(bearerToken || '').trim());
}

function clearKeychainConfig() {
  for (const key of Object.values(KEYCHAIN_KEYS)) {
    if (Keychain.contains(key)) {
      Keychain.remove(key);
    }
  }
}

async function promptForSetup(existing) {
  const alert = new Alert();
  alert.title = 'Optima OS Widget Setup';
  alert.message =
    'Credentials are stored strictly in iOS Keychain. Use a scoped token with `dashboard` + desired `tier:*` scopes.';
  alert.addTextField('API Base URL (e.g. https://api.yourdomain.com)', existing.apiUrl || '');
  alert.addTextField('PWA URL (e.g. https://app.yourdomain.com)', existing.pwaUrl || '');
  alert.addSecureTextField('Scoped Bearer Token', existing.bearerToken || '');
  alert.addAction('Save & Preview');
  alert.addCancelAction('Cancel');

  const choice = await alert.presentAlert();
  if (choice === -1) return null;

  const rawApiUrl = String(alert.textFieldValue(0) || '').trim();
  const rawPwaUrl = String(alert.textFieldValue(1) || '').trim();
  const apiUrl = validateUrl(rawApiUrl);
  const pwaUrl = validateUrl(rawPwaUrl);
  const bearerToken = String(alert.textFieldValue(2) || '').trim();

  if (!rawApiUrl || !bearerToken) {
    const errAlert = new Alert();
    errAlert.title = 'Missing Required Fields';
    errAlert.message = 'API Base URL and Scoped Bearer Token are required.';
    errAlert.addAction('OK');
    await errAlert.presentAlert();
    return null;
  }

  if (!apiUrl || (rawPwaUrl && !pwaUrl)) {
    const errAlert = new Alert();
    errAlert.title = 'Invalid URL';
    errAlert.message =
      'URLs must use https:// (http:// only for localhost) and must not contain credentials, a ?query, or a #fragment.';
    errAlert.addAction('OK');
    await errAlert.presentAlert();
    return null;
  }

  // No PWA fallback to the API URL: tapping would only open a JSON 404.
  const next = { apiUrl, pwaUrl, bearerToken };
  // A cached snapshot belongs to the previous API/token scope; never show it under new credentials.
  if (next.apiUrl !== existing.apiUrl || next.bearerToken !== existing.bearerToken) {
    clearOfflineCache();
  }
  saveKeychainConfig(next);
  return next;
}

function cacheFilePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.documentsDirectory(), CACHE_FILENAME);
}

function writeOfflineCache(payload) {
  try {
    const fm = FileManager.local();
    const wrapped = {
      cached_at: new Date().toISOString(),
      payload,
    };
    fm.writeString(cacheFilePath(), JSON.stringify(wrapped));
  } catch {
    // Non-fatal: widget can still render live payload.
  }
}

function readOfflineCache() {
  try {
    const fm = FileManager.local();
    const filePath = cacheFilePath();
    if (!fm.fileExists(filePath)) return null;
    const parsed = JSON.parse(fm.readString(filePath));
    if (!parsed || typeof parsed !== 'object' || !isDashboardPayload(parsed.payload)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearOfflineCache() {
  try {
    const fm = FileManager.local();
    const filePath = cacheFilePath();
    if (fm.fileExists(filePath)) fm.remove(filePath);
  } catch {
    // Non-fatal.
  }
}

/** Minimal shape check for `GET /api/dashboard` so HTML/error bodies are never cached. */
function isDashboardPayload(data) {
  return (
    !!data &&
    typeof data === 'object' &&
    typeof data.date === 'string' &&
    typeof data.open_task_count === 'number' &&
    Array.isArray(data.tasks) &&
    Array.isArray(data.moms) &&
    !!data.ingest &&
    typeof data.ingest === 'object'
  );
}

class DashboardFetchError extends Error {
  /** @param {'auth' | 'server' | 'offline'} kind */
  constructor(kind, status, message) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

async function fetchDashboard(cfg) {
  const req = new Request(`${cfg.apiUrl}/api/dashboard`);
  req.method = 'GET';
  req.timeoutInterval = 10;
  // Never follow redirects: they would forward the Bearer token to another origin.
  req.onRedirect = () => null;
  req.headers = {
    Authorization: `Bearer ${cfg.bearerToken}`,
    Accept: 'application/json',
  };

  let raw;
  try {
    raw = await req.load();
  } catch {
    throw new DashboardFetchError('offline', 0, 'Network unreachable');
  }
  const statusCode = req.response ? Number(req.response.statusCode) || 0 : 0;
  if (statusCode === 401 || statusCode === 403) {
    throw new DashboardFetchError('auth', statusCode, `HTTP ${statusCode}`);
  }
  if (statusCode < 200 || statusCode >= 300) {
    throw new DashboardFetchError('server', statusCode, `HTTP ${statusCode}`);
  }

  let data;
  try {
    data = JSON.parse(raw ? raw.toRawString() : '');
  } catch {
    data = null;
  }
  if (!isDashboardPayload(data)) {
    throw new DashboardFetchError('server', statusCode, 'Unexpected response body');
  }
  writeOfflineCache(data);
  return data;
}

function formatCachedAt(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay ? time : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`;
}

function truncateText(text, max) {
  const clean = String(text || '').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function applyNeubrutalistSurface(widget) {
  widget.backgroundColor = THEME.paper;
  widget.borderWidth = 3;
  widget.borderColor = THEME.black;
  widget.setPadding(12, 14, 12, 14);
}

function renderMessageWidget(title, subtitle, pwaUrl) {
  const widget = new ListWidget();
  applyNeubrutalistSurface(widget);
  if (pwaUrl) widget.url = pwaUrl;

  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  header.backgroundColor = THEME.yellow;
  header.borderWidth = 2;
  header.borderColor = THEME.black;
  header.setPadding(4, 8, 4, 8);

  const micro = header.addText('TODAY · OPTIMA OS');
  micro.font = Font.boldMonospacedSystemFont(10);
  micro.textColor = THEME.black;

  widget.addSpacer(8);

  const titleEl = widget.addText(title);
  titleEl.font = Font.boldSystemFont(14);
  titleEl.textColor = THEME.black;

  widget.addSpacer(6);

  const subEl = widget.addText(subtitle);
  subEl.font = Font.regularSystemFont(12);
  subEl.textColor = THEME.black;

  return widget;
}

function renderDashboardWidget({ payload, cachedAt, pwaUrl, family }) {
  const widget = new ListWidget();
  applyNeubrutalistSurface(widget);
  if (pwaUrl) widget.url = pwaUrl;

  const isLarge = family === 'large';
  const maxTasks = isLarge ? 5 : 3;

  // Neubrutalist Yellow Header Bar (#FFEB3B) with crisp #000000 border & text
  const header = widget.addStack();
  header.layoutHorizontally();
  header.centerAlignContent();
  header.backgroundColor = THEME.yellow;
  header.borderWidth = 2;
  header.borderColor = THEME.black;
  header.setPadding(5, 8, 5, 8);

  const microLabel = header.addText('OPTIMA OS · TODAY');
  microLabel.font = Font.boldMonospacedSystemFont(10);
  microLabel.textColor = THEME.black;

  header.addSpacer(6);

  const dateText = header.addText(payload.date || '');
  dateText.font = Font.mediumMonospacedSystemFont(10);
  dateText.textColor = THEME.black;

  header.addSpacer();

  const statusTag = header.addStack();
  statusTag.backgroundColor = THEME.black;
  statusTag.setPadding(2, 5, 2, 5);
  const statusText = statusTag.addText(
    cachedAt ? `CACHED ${formatCachedAt(cachedAt)}` : `${payload.open_task_count ?? 0} OPEN`,
  );
  statusText.font = Font.boldMonospacedSystemFont(9);
  statusText.textColor = THEME.white;

  widget.addSpacer(8);

  // Top Open Tasks
  const tasks = Array.isArray(payload.tasks) ? payload.tasks.slice(0, maxTasks) : [];
  if (tasks.length === 0) {
    const empty = widget.addText('All clear — quiet day in the graph.');
    empty.font = Font.mediumSystemFont(12);
    empty.textColor = THEME.black;
  } else {
    for (const task of tasks) {
      const row = widget.addStack();
      row.layoutHorizontally();
      row.centerAlignContent();

      const bullet = row.addText(task.overdue ? '[!] ' : '[■] ');
      bullet.font = Font.boldMonospacedSystemFont(10);
      bullet.textColor = THEME.black;

      const title = row.addText(truncateText(task.title, isLarge ? 44 : 34));
      title.font = Font.boldSystemFont(12);
      title.textColor = THEME.black;
      title.lineLimit = 1;

      if (task.due) {
        row.addSpacer();
        const due = row.addText(String(task.due).slice(5));
        due.font = Font.boldMonospacedSystemFont(10);
        due.textColor = THEME.black;
      }

      widget.addSpacer(4);
    }
  }

  // Latest MoM Summary
  const moms = Array.isArray(payload.moms) ? payload.moms : [];
  if (moms.length > 0) {
    widget.addSpacer(isLarge ? 8 : 4);
    const momRow = widget.addStack();
    momRow.layoutHorizontally();
    momRow.centerAlignContent();
    momRow.backgroundColor = THEME.white;
    momRow.borderWidth = 2;
    momRow.borderColor = THEME.black;
    momRow.setPadding(3, 6, 3, 6);

    const momTag = momRow.addText('MOM · ');
    momTag.font = Font.boldMonospacedSystemFont(10);
    momTag.textColor = THEME.black;

    const momTitle = momRow.addText(truncateText(moms[0].title, isLarge ? 42 : 30));
    momTitle.font = Font.mediumSystemFont(11);
    momTitle.textColor = THEME.black;
    momTitle.lineLimit = 1;
  }

  widget.addSpacer();

  // Footer: Monospace Ingest Queue & Proposals count
  const ingest = payload.ingest || { queued: 0, processing: 0, failed: 0 };
  const pendingCount = (ingest.queued || 0) + (ingest.processing || 0);
  const failedCount = ingest.failed || 0;
  const proposalsCount = payload.proposed_count || 0;

  const footer = widget.addStack();
  footer.layoutHorizontally();
  footer.centerAlignContent();

  const ingestLabel =
    failedCount > 0
      ? `INGEST ${pendingCount} · ${failedCount} ERR`
      : `INGEST ${pendingCount} PENDING`;
  const ingestEl = footer.addText(ingestLabel);
  ingestEl.font = Font.boldMonospacedSystemFont(9);
  ingestEl.textColor = THEME.black;

  footer.addSpacer();

  const propEl = footer.addText(`PROPOSALS ${proposalsCount}`);
  propEl.font = Font.boldMonospacedSystemFont(9);
  propEl.textColor = THEME.black;

  return widget;
}

async function buildWidget(cfg, family) {
  if (!cfg.apiUrl || !cfg.bearerToken) {
    return renderMessageWidget(
      'Optima OS Setup Needed',
      'Open this script in Scriptable once to store your API URL & token in Keychain.',
      '',
    );
  }
  try {
    const payload = await fetchDashboard(cfg);
    return renderDashboardWidget({ payload, cachedAt: null, pwaUrl: cfg.pwaUrl, family });
  } catch (error) {
    const kind = error instanceof DashboardFetchError ? error.kind : 'offline';
    const status = error instanceof DashboardFetchError ? error.status : 0;
    if (kind === 'auth') {
      // A rejected/revoked token must not keep surfacing previously cached private data.
      clearOfflineCache();
      return renderMessageWidget(
        status === 401 ? 'Optima Token Rejected (401)' : 'Optima Token Missing Scope (403)',
        status === 401
          ? 'Run this script in Scriptable and choose "Update Keychain Settings".'
          : 'Use a token with the `dashboard` scope plus the `tier:*` scopes you want shown.',
        cfg.pwaUrl,
      );
    }
    const cached = readOfflineCache();
    if (cached) {
      return renderDashboardWidget({
        payload: cached.payload,
        cachedAt: cached.cached_at,
        pwaUrl: cfg.pwaUrl,
        family,
      });
    }
    return renderMessageWidget(
      kind === 'server' ? `Optima API Error (${status || 'bad response'})` : 'Optima OS Offline',
      kind === 'server'
        ? 'The API is unavailable and no offline cache exists yet. Retrying automatically.'
        : 'Waiting for network connection to sync /api/dashboard.',
      cfg.pwaUrl,
    );
  }
}

async function main() {
  let cfg = readKeychainConfig();
  let family = config.runsInWidget ? config.widgetFamily : 'medium';

  if (!config.runsInWidget) {
    if (!cfg.apiUrl || !cfg.bearerToken) {
      cfg = await promptForSetup(cfg);
      if (!cfg) {
        Script.complete();
        return;
      }
    } else {
      const menu = new Alert();
      menu.title = 'Optima OS Widget';
      menu.message = `Connected to ${cfg.apiUrl}`;
      menu.addAction('Preview Medium Widget');
      menu.addAction('Preview Large Widget');
      menu.addAction('Update Keychain Settings');
      menu.addDestructiveAction('Clear Keychain Secrets');
      menu.addCancelAction('Cancel');
      const idx = await menu.presentSheet();

      if (idx === -1) {
        Script.complete();
        return;
      }
      if (idx === 3) {
        clearKeychainConfig();
        clearOfflineCache();
        Script.complete();
        return;
      }
      if (idx === 2) {
        cfg = await promptForSetup(cfg);
        if (!cfg) {
          Script.complete();
          return;
        }
      }
      if (idx === 1) family = 'large';
    }
  }

  const widget = await buildWidget(cfg, family);
  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else if (family === 'large') {
    await widget.presentLarge();
  } else {
    await widget.presentMedium();
  }
  Script.complete();
}

await main();
