# Optima OS — Executable Build Milestones (Frontier-First Workflow)

Work strictly **one slice per fresh Copilot session**. Always hand off the finished slice to its assigned **Cross-Family Reviewer** before committing to `main`.

---

## Phase 1 — Core Life OS & Voice Spine

### Slice 1: Monorepo Scaffold, Multi-Arch Docker Compose & Universal Graph Schema
- **Primary Builder:** `@builder-opus` (`Claude Opus 5.5`)
- **Cross-Family Reviewer:** `@infra-astra` (`GPT-6.3 Astra`)
- **Deliverables:**
  - `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json`, ESLint/Prettier config, `.env.example`, `.gitignore`.
  - Multi-arch (`linux/amd64` + `linux/arm64`) `docker-compose.yml` (`postgres` with `pgvector/pgvector:pg17`, `api`, `worker`, optional `cloudflared` profile) and Dockerfiles.
  - `packages/core-schema`: SQL migration creating all 4 enums, 5 tables (`nodes`, `edges`, `ingest_events`, `telemetry_series`, `sync_cursors`), HNSW cosine index, and typed Postgres client + migration runner.
  - `apps/api`: minimal Hono server with `GET /api/health` verifying PostgreSQL + `pgvector`.
- **Acceptance Test:** `docker compose up -d postgres` -> migration runs idempotently -> `GET /api/health` returns `200 { ok: true, pgvector: true }` -> `pnpm typecheck && pnpm lint && pnpm test` passes.

### Slice 2: Privacy Router, AES-256-GCM Field Crypto & Streaming SHA-256 `/api/ingest`
- **Primary Builder:** `@builder-opus` (`Claude Opus 5.5`)
- **Cross-Family Reviewer:** `@security-carbon` (`Gemini 4 Carbon`)
- **Deliverables:**
  - `packages/privacy-router`: AES-256-GCM encrypt/decrypt helpers (unique 12-byte IV + auth tag) and Policy Guard throwing `PrivacyPolicyError` on disallowed cloud AI routing.
  - Constant-time scoped Bearer auth middleware in `apps/api`.
  - `POST /api/ingest`: streaming SHA-256 checksum verification for `.m4a` uploads, idempotency on `ingest_events.sha256`, 7-day `raw_expires_at`, plus JSON quick-capture path for ideas, tasks, thoughts, and finance entries.
  - `POST /api/sync/reminders` and `GET /api/briefing` endpoints.
- **Acceptance Test:** Vitest suite proves: (1) valid audio upload returns `202` with `verified_sha256`, (2) tampered hash returns `400` and deletes temp file, (3) duplicate hash returns `200`, (4) `financial`/`private_health` payloads are encrypted in DB and throw `PrivacyPolicyError` if routed to free cloud AI.

### Slice 3: Pluggable AI Providers, FFmpeg 15-Min Chunker & 7-Day Retention Worker
- **Primary Builders:** `@infra-astra` (`GPT-6.3 Astra` for FFmpeg/worker) + `@ui-neon` (`Gemini 4 Neon` for Gemini & Cloudflare AI adapters)
- **Cross-Family Reviewer:** `@builder-opus` (`Claude Opus 5.5`)
- **Deliverables:**
  - `packages/providers`: `SttProvider` (`GeminiTranscribeProvider` using `gemini-transcribe-1` verbatim + diarization, plus `LocalWhisperProvider` stub), `LlmProvider` (`GeminiLlmProvider` with Zod structured output + `429` fallback chain, plus `OllamaLlmProvider`), and `EmbeddingProvider` (`CloudflareWorkersAiEmbeddingProvider` + `GeminiEmbeddingProvider`).
  - `apps/worker`: polls queued `ingest_events`, splits >15-min audio via `execFile('ffmpeg', ...)`, enforces 2-chunks/min TPM throttle, stitches diarized transcript, runs 1-pass LLM extraction using existing `person` nodes, links to `day_node`, and stores embeddings.
  - Daily retention cron deleting raw audio files past `raw_expires_at` and clearing `raw_path`.
- **Acceptance Test:** Integration test with mocked provider + real FFmpeg splitting a generated 16-minute test audio file into 2 chunks, verifying `nodes`/`edges` creation, `429` fallback, and expired file deletion.

### Slice 4: Obsidian Exporter, Helumi Mac Sync Agent & Graph/Dashboard APIs
- **Primary Builder:** `@builder-opus` (`Claude Opus 5.5`)
- **Cross-Family Reviewer:** `@infra-astra` (`GPT-6.3 Astra`)
- **Deliverables:**
  - `packages/exporter`: renders `Daily/`, `Meetings/`, `Projects/`, `Ideas/`, `People/`, `Finance/` Markdown with YAML frontmatter and `[[WikiLinks]]` plus `_backups/optima-graph.json`.
  - `apps/api`: `GET /api/graph`, `PATCH /api/nodes/:id/speaker`, `GET /api/dashboard`, `GET /api/export/delta`.
  - `clients/mac-vault-sync`: lightweight Node.js agent + sample macOS `launchd` `.plist` pulling deltas from Oracle over Cloudflare Tunnel into the user's mounted Helumi Obsidian Finder folder.
  - Optional Git export adapter for open-source users without Helumi.
- **Acceptance Test:** Exporter generates valid Markdown with `[[WikiLinks]]` and refuses to decrypt sensitive tiers unless the bearer token carries matching scope.

### Slice 5: React Node Graph PWA, Scriptable Widget & iPhone Shortcuts Pack
- **Primary Builder:** `@ui-neon` (`Gemini 4 Neon`)
- **Cross-Family Reviewer:** `@builder-opus` (`Claude Opus 5.5`) + `@security-carbon` (`Gemini 4 Carbon` on token storage)
- **Deliverables:**
  - `apps/web`: React + Vite + Tailwind dark-mode PWA with interactive `react-force-graph-2d` viewer, semantic search bar, 1-tap `Speaker N` rename modal, Quick Capture drawer (Idea/Task/Finance/Thought with Privacy Tier toggle), and Cloudflare Pages config.
  - `clients/ios-widget/optima-home.js`: Scriptable iOS Home Screen widget reading `/api/dashboard` with iOS Keychain token storage and offline cache.
  - `clients/ios-shortcuts/README.md`: step-by-step blueprints for `Optima Quick Note`, `Optima Capture` (Local Outbox), `Optima Sync` (SHA-256 verify + silent delete), `Optima Reminders Diff`, and `Optima Morning Briefing`.
- **Acceptance Test:** `pnpm --filter web build` succeeds cleanly; PWA renders mock `/api/graph` with interactive pan/zoom and speaker reassignment.

---

## Phase 2 — Health & Biometric Telemetry

### Slice 6: Health Telemetry Pipeline & Local Recovery Engine
- **Primary Builder:** `@builder-opus` (`Claude Opus 5.5`)
- **Cross-Family Reviewer:** `@security-carbon` (`Gemini 4 Carbon`)
- **Deliverables:**
  - `POST /api/telemetry` idempotent upsert into `telemetry_series` linked to `day_node`.
  - Deterministic local SQL/JS recovery baseline calculator (sleep stages, HRV, resting HR, meeting load -> anonymized `recovery_state` flag; zero raw health data sent to cloud LLMs).
  - Apple Health Morning Shortcut blueprint (`Find Health Samples` -> `/api/telemetry`) + optional Google Health API poller adapter.

---

## Phase 3 — Autonomous Intelligence Loops & MCP Server

### Slice 7: The 8 Intelligence Loops & Proposals Approval Inbox
- **Primary Builders:** `@builder-opus` (`Claude Opus 5.5` for worker crons) + `@ui-neon` (`Gemini 4 Neon` for prompts & Inbox UI)
- **Cross-Family Reviewer:** `@infra-astra` (`GPT-6.3 Astra`)
- **Deliverables:**
  - Worker crons for Auto-Enrichment, Nightly Memory Consolidation (2:00 AM), Idea Serendipity Radar (0-token `pgvector`), Commitment & Drift Detector, Local Finance/Health Anomaly Radar, Pre-Interaction Dossier, and Weekly Life Review.
  - Proposals Inbox view in `apps/web` to approve/reject `proposed` AI edges and tasks in 1 tap.

### Slice 8: Scoped Optima OS MCP Server (`/mcp`)
- **Primary Builder:** `@builder-opus` (`Claude Opus 5.5`)
- **Cross-Family Reviewer:** `@security-carbon` (`Gemini 4 Carbon`)
- **Deliverables:**
  - `apps/api/src/mcp/server.ts` using `@modelcontextprotocol/server` + `@modelcontextprotocol/hono` (Streamable HTTP, 2026-07-28 MCP spec).
  - Scoped Bearer token enforcement across `optima.search_memory`, `optima.capture_node`, `optima.get_graph_context`, `optima.get_daily_snapshot`, `optima.review_proposals`, and `optima.approve_proposal`.
  - Integration tests using `@modelcontextprotocol/client`.