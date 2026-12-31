# Deploying Optima OS Web PWA to Cloudflare Pages ($0/month)

This guide builds and deploys **`apps/web`** (React + Vite + Tailwind + `@xyflow/react` PWA, Neubrutalism paper theme per `docs/DESIGN_SYSTEM.md`) from your `pnpm` monorepo to **Cloudflare Pages**, connects it securely via **CORS** to your Oracle Cloud API behind Cloudflare Tunnel (`https://api.yourdomain.com`), and configures **iPhone Add to Home Screen** in standalone app mode.

---

## Verified Free-Tier Envelope (Cloudflare Pages)

| Limit | Cloudflare Pages Free Plan | Optima OS Usage |
| :--- | :--- | :--- |
| **Static Requests & Bandwidth** | **Unlimited** | Unlimited PWA loads across iPhone & Mac |
| **Builds per Month** | **500 builds / month** (1 concurrent, 20-min timeout) | ~20–50/month (scoped with Build Watch Paths) |
| **Site Size** | Up to **20,000 files**, **25 MiB** max single asset | ~15–30 compiled Vite assets (< 2 MiB total) |
| **Custom Domains** | Up to **100** | 1 domain (`app.yourdomain.com` or `optima.yourdomain.com`) |

> **Security Rule (Read First):** **NEVER** put your Optima API Bearer token (`OPTIMA_TOKEN_*`) into a `VITE_*` environment variable. Vite statically inlines every `VITE_*` variable into public JavaScript bundles. Only store your public API base URL in `VITE_API_BASE_URL`, and enter your scoped Bearer token once inside the PWA's Settings screen (or protect the whole domain with Cloudflare Access).

---

## Step 1: Prepare `apps/web` for Cloudflare Pages & iOS PWA

### 1.1 Native SPA Routing (Do NOT Add `404.html` or `/* /index.html 200`)
Cloudflare Pages automatically treats a static project as a Single-Page Application whenever there is **no top-level `404.html`** in the build output directory (`apps/web/dist`).
- Leave `404.html` absent so React Router paths (`/graph`, `/proposals`, `/capture`) serve `index.html` cleanly with HTTP `200`.
- Do **not** put `/* /index.html 200` in `_redirects` — Cloudflare flags that rule as an infinite loop and ignores it.

### 1.2 Security & Cache Headers (`apps/web/public/_headers`)
Create `apps/web/public/_headers` (Vite copies `public/` into `dist/` automatically):

```text
/*
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), geolocation=()

/sw.js
  Cache-Control: no-cache, no-store, must-revalidate

/manifest.webmanifest
  Content-Type: application/manifest+json; charset=utf-8
  Cache-Control: public, max-age=3600

/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

### 1.3 iOS Standalone PWA Manifest & Meta Tags
Verify `apps/web/index.html` includes iOS viewport and standalone tags:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#FFFBEB" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="default" />
    <meta name="apple-mobile-web-app-title" content="Optima" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon-180.png" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      rel="stylesheet"
      href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;700&display=swap"
    />
    <title>Optima OS</title>
  </head>
  <body class="bg-[#FFFBEB] text-black">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

And verify `apps/web/public/manifest.webmanifest`:

```json
{
  "name": "Optima OS",
  "short_name": "Optima",
  "description": "Personal Life OS & Knowledge Graph",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "background_color": "#FFFBEB",
  "theme_color": "#FFFBEB",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable" }
  ]
}
```

---

## Step 2: Connect Your Monorepo to Cloudflare Pages

1. Open the **Cloudflare Dashboard** -> **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git**.
2. Select your `optima-os` GitHub repository and configure the **Build settings**:
   - **Project name:** `optima-os`
   - **Production branch:** `main`
   - **Framework preset:** `None` *(custom monorepo command)*
   - **Root directory:** *(leave blank — repo root so `pnpm` resolves workspace packages)*
   - **Build command:**
     ```bash
     pnpm install --frozen-lockfile && pnpm --filter web build
     ```
   - **Build output directory:**
     ```text
     apps/web/dist
     ```
3. Under **Build system version**, ensure **Version 3 (latest)** is active.
4. Expand **Environment variables (Production & Preview)** and add:

| Variable | Example Value | Why It Is Required |
| :--- | :--- | :--- |
| `NODE_VERSION` | `26` *(or exact `26.x.y`)* | Pages V3 ignores `package.json -> engines` and codenames like `lts/*`. |
| `PNPM_VERSION` | `10.x.y` *(match your local `pnpm -v`)* | Pages V3 does not auto-detect pnpm version from `pnpm-lock.yaml`. |
| `VITE_API_BASE_URL` | `https://optimaos.duckdns.org` | Public URL of your Oracle API via Cloudflare Tunnel. |

5. **Configure Build Watch Paths (Saves Your 500 Builds/Month):**
   After the first deployment, go to **Settings -> Builds & deployments -> Build watch paths** and set **Include paths** to:
   ```text
   apps/web/**
   packages/core-schema/**
   pnpm-lock.yaml
   package.json
   ```
   Now backend-only commits (`apps/api`, `apps/worker`, `docs/`) skip frontend rebuilds automatically.

6. **Attach Your Custom Domain:**
   Go to **Custom domains -> Set up a custom domain**, enter `app.yourdomain.com`, and let Cloudflare automatically create the CNAME DNS record and TLS certificate.

---

## Step 3: Configure CORS on Your Oracle API (Hono + Cloudflare Tunnel)

Because the PWA runs on `https://app.yourdomain.com` and calls your Oracle API at `https://api.yourdomain.com`, browsers issue a cross-origin `OPTIONS` preflight before every authenticated `fetch()` request.

### 3.1 Add Allowed Origins to Oracle `.env`
On your Oracle Cloud VM (`~/optima-os/.env`), configure an explicit comma-separated allowlist (never `*` in production):

```env
# Comma-separated exact origins allowed to call apps/api from browsers
CORS_ALLOWED_ORIGINS=https://app.yourdomain.com,http://localhost:5173
# Optional: allow Cloudflare Pages preview branches (*.optima-os.pages.dev)
CORS_ALLOW_PAGES_PREVIEWS=false
```

### 3.2 Hono CORS Middleware (`apps/api/src/middleware/cors.ts`)
`apps/api` already ships this middleware. `CORS_ALLOWED_ORIGINS` is validated at boot (`apps/api/src/env.ts` rejects `*`, paths, and trailing slashes) and `createApp` mounts it on `/api/*` **before** the Bearer auth middleware, so `OPTIONS` preflight requests succeed with `204` without requiring an `Authorization` header:

```ts
// apps/api/src/middleware/cors.ts (simplified)
export function optimaCors({ allowedOrigins, allowPagesPreviews }: CorsOptions) {
  return cors({
    origin: (origin) => {
      if (allowedOrigins.includes(origin)) return origin;
      if (allowPagesPreviews && /^https:\/\/[a-z0-9-]+\.optima-os\.pages\.dev$/.test(origin)) {
        return origin;
      }
      return null;
    },
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type', 'X-File-SHA256'],
    maxAge: 86400,
    credentials: false, // Using Authorization: Bearer headers, not cross-site cookies
  });
}

// apps/api/src/app.ts
app.use('/api/*', optimaCors(deps.cors));
// Auth middleware comes AFTER optimaCors so OPTIONS preflight passes
app.use('/api/*', requireAuth(deps.tokens));
```

`docker-compose.yml` forwards both variables to the `api` service. After editing `.env`, recreate the API container on Oracle:

```bash
cd ~/optima-os
docker compose --profile tunnel up -d --build api
```

### 3.3 Verify CORS Preflight From Your Terminal
Run this check to confirm Cloudflare Tunnel passes `OPTIONS` cleanly to Hono:

```bash
curl -i -X OPTIONS "https://api.yourdomain.com/api/graph" \
  -H "Origin: https://app.yourdomain.com" \
  -H "Access-Control-Request-Method: GET" \
  -H "Access-Control-Request-Headers: authorization"
```

Confirm the response includes:
- `HTTP/2 204`
- `access-control-allow-origin: https://app.yourdomain.com`
- `access-control-allow-headers: Authorization,Content-Type,X-File-SHA256`

*(If you ever test from an unlisted origin, `access-control-allow-origin` should be omitted.)*

> **Optional Zero-Trust Layer (Cloudflare Access):** Do **not** wrap `api.yourdomain.com` behind interactive Cloudflare Access email-OTP login, or Apple Shortcuts and the Scriptable widget will receive HTML login redirects instead of JSON. If you want an extra gate on `app.yourdomain.com` (the PWA), you can safely enable Cloudflare Access on `app.yourdomain.com` only, while keeping `api.yourdomain.com` protected by your constant-time scoped Bearer tokens.

---

## Step 4: iPhone Add-to-Home-Screen & Full Optima Home Screen Setup

### 4.1 Install Optima PWA as a Standalone iOS App
1. Open **`https://app.yourdomain.com`** in **Safari** on your iPhone *(use Safari, not in-app browsers)*.
2. Tap the **Share** button (square with upward arrow) in the bottom toolbar.
3. Scroll down and tap **Add to Home Screen**.
4. Confirm the title **`Optima`**, ensure **Open as Web App** is toggled **ON**, and tap **Add**.
5. Launch **Optima** from the new Home Screen icon (it opens full-screen without Safari's address bar).
6. Open Optima's **Settings** drawer and paste:
   - **API Base URL:** `https://api.yourdomain.com` *(pre-filled from `VITE_API_BASE_URL`)*
   - **Bearer Token:** Your scoped token (`OPTIMA_TOKEN_MASTER` or a read/capture-scoped token)

Production builds default to **Live API**, even with no saved token or an empty database.
With no token, Settings opens and focuses the token field; authenticated requests wait for a token.
Preview Mode is an explicit Settings checkbox and never an error/empty-data fallback.
Development builds still start in Preview Mode when no token or mode preference is saved.
Saved API URLs override the build default; update the URL in Settings if this browser has an older value.
The GitHub deployment workflow already supplies `https://optimaos.duckdns.org` as the build default.

To build and test locally against that API:

```bash
VITE_API_BASE_URL=https://optimaos.duckdns.org pnpm --filter web build
pnpm --filter web preview --host 127.0.0.1 --port 4173 --strictPort
```

Allow `http://127.0.0.1:4173` in the live API's `CORS_ALLOWED_ORIGINS` for browser testing.
The API URL is compiled into the build; setting it only when running preview does not change it.

> **iOS Storage Isolation Quirk:** Safari tabs and Home Screen PWAs do **not** share `localStorage` or `IndexedDB` on iOS. Always enter your API token **after** opening the app from your Home Screen icon—logging in inside a regular Safari tab will not carry over to the installed PWA.

### 4.2 Assemble the Complete 3-Layer Optima Home Screen ($0)
For a true zero-fee Life OS Home Screen without an Apple Developer account:
1. **Top Widget — Apple Reminders (Medium/Large):** Shows live tasks synced in real time by Optima; tap any circle right from your Home Screen to check off a task (synced back to Oracle via your *When Reminders Closes* Shortcut).
2. **Middle Widget — Scriptable (`clients/ios-widget/optima-home.js`):** Calls `GET https://api.yourdomain.com/api/dashboard` using your token stored in iOS Keychain, caches the last response offline, and deep-links straight to `https://app.yourdomain.com` on tap.
3. **Dock / Icon — Optima PWA (`https://app.yourdomain.com`):** Full-screen Neubrutalism paper-theme (`#FFFBEB`) `@xyflow/react` node graph visualizer, 1-tap `Speaker N` reassignment, Quick Capture drawer (Ideas, Tasks, Thoughts, Finance), and Phase 3 Proposals Inbox.

---

## Step 5: Troubleshooting Quick Reference

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| Cloudflare Pages build fails on `pnpm` syntax or Node APIs | V3 image defaulted to older Node/pnpm | Set explicit numeric `NODE_VERSION` and `PNPM_VERSION` in Pages **Settings -> Variables and Secrets** and redeploy. |
| Browser console shows `CORS policy: No 'Access-Control-Allow-Origin'` | `optimaCors` mounted after auth middleware, or origin mismatch (`http` vs `https`, trailing slash) | Mount `app.use('/api/*', optimaCors)` **before** auth middleware and remove trailing slashes in `CORS_ALLOWED_ORIGINS`. |
| Refreshing `/graph` returns 404 | A `404.html` file exists in `apps/web/dist`, or broken `_redirects` rule | Delete `404.html` and remove wildcard SPA rules from `_redirects` so Cloudflare's native SPA routing takes over. |
| iPhone PWA keeps asking for Bearer token after install | Token was entered in Safari before adding to Home Screen | Open the installed **Optima** icon from the Home Screen and save the token inside standalone mode. |