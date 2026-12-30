# Optima OS — Technical Specification (Phases 1–3)

## 1. Vision & Scope
Optima OS is a self-hosted, open-source, $0/month personal Life OS.
- **Phase 1:** Voice-to-MoM (short solo memos + 30–90 min unscheduled meetings), universal personal capture (ideas, project plans, thoughts, financial entries), bidirectional Apple Reminders sync, interactive Node Graph PWA, Scriptable iPhone Home Screen widget, and automated Obsidian Markdown backups (Helumi Mac sync + open-source Git adapter).
- **Phase 2:** Apple Health (via iOS Shortcuts) and optional Google Health API biometric telemetry correlated via `day_node`.
- **Phase 3:** Autonomous Intelligence Loops (Auto-Enrichment, Nightly Consolidation, Idea Serendipity, Commitment Drift, Local Finance/Health Anomaly Radar, Pre-Interaction Dossier, Weekly Review) and scoped MCP server (`/mcp`).

## 2. Deployment Architecture ($0 Forever)
- **Host:** Oracle Cloud Always Free Ampere A1 VM (`linux/arm64`, 2 OCPUs, 12 GB RAM, ~150 GB usable block volume, 10 TB/mo egress) running Docker Compose (`api`, `worker`, `postgres`, `cloudflared`).
- **Alternative Hosts (Open-Source Portability):** Local MacBook/Linux + Tailscale/Cloudflare Tunnel (with Ollama + local Whisper) or serverless fallback via pluggable adapters.
- **Edge & Frontend:** Cloudflare Tunnel (HTTPS ingress, up to 100 MB per upload) + Cloudflare Pages (hosts `apps/web` React PWA).
- **AI Providers (BYOK via `.env`):**
  - **STT:** Google AI Studio `gemini-transcribe-1` (verbatim mode, up to 8 speakers per <=15 min chunk, 93 languages, 100k TPM / 300 RPD free tier) — swappable with Cloudflare Workers AI Whisper or local Whisper.
  - **LLM:** Google AI Studio Gemini with automatic `429` model fallback chain configured via `LLM_FALLBACK_MODELS` env var — swappable with OpenAI-compatible or local Ollama.
  - **Embeddings:** Cloudflare Workers AI (`@cf/baai/bge-m3` or `@cf/google/embeddinggemma-2`, 10k free neurons/day) or Gemini Embeddings.

## 3. Monorepo Layout
```text
optima-os/
├── AGENTS.md
├── .github/
│   ├── copilot-instructions.md
│   └── agents/
│       ├── builder-opus.agent.md
│       ├── ui-neon.agent.md
│       ├── infra-astra.agent.md
│       └── security-carbon.agent.md
├── docs/
│   ├── SPEC.md
│   └── MILESTONES.md
├── docker-compose.yml
├── .env.example
├── package.json
├── pnpm-workspace.yaml
├── packages/
│   ├── core-schema/       # PostgreSQL 17 + pgvector SQL migrations & typed DB client
│   ├── privacy-router/    # Privacy tier policy engine + AES-256-GCM field crypto
│   ├── providers/         # Pluggable SttProvider, LlmProvider, EmbeddingProvider, ExportAdapter
│   └── exporter/          # Graph -> Obsidian Markdown (YAML frontmatter + [[WikiLinks]]) + JSON backup
├── apps/
│   ├── api/               # Hono Node.js 26 LTS REST API + /mcp (MCP SDK v2 Streamable HTTP)
│   ├── worker/            # FFmpeg 15-min chunker, TPM queue, 7-day audio cleaner, intelligence crons
│   └── web/               # React + Vite PWA (Node Graph Visualizer, Proposals Inbox, Quick Capture)
└── clients/
    ├── ios-shortcuts/     # Action-by-action Shortcut blueprints (Local Outbox, SHA-256 Sync, Reminders, Briefing, Health)
    ├── ios-widget/        # optima-home.js (Scriptable Home Screen widget)
    └── mac-vault-sync/    # launchd Node.js agent syncing /api/export/delta -> Helumi Finder folder
```

## 4. Universal Graph Database Schema (PostgreSQL 17 + pgvector)
Build all 5 tables in Phase 1 so Phases 2 and 3 require zero schema rewrites.

### Enums
- `privacy_tier`: `'standard' | 'work_confidential' | 'personal_private' | 'private_health' | 'financial'`
- `node_type`: `'meeting' | 'task' | 'idea' | 'project' | 'plan' | 'person' | 'financial_entry' | 'thought' | 'wellbeing_log' | 'insight' | 'day_node' | 'tool_ref'`
- `record_status`: `'proposed' | 'active' | 'done' | 'archived' | 'superseded'`
- `created_by_source`: `'user' | 'ai_extracted' | 'ai_inferred'`

### Tables
1. **`nodes`**
   - `id` UUID PK DEFAULT gen_random_uuid()
   - `type` `node_type` NOT NULL
   - `title` TEXT NOT NULL
   - `content_md` TEXT NULL (AES-256-GCM encrypted envelope when `is_encrypted = true`)
   - `payload_json` JSONB NOT NULL DEFAULT `'{}'` (or encrypted envelope object when `is_encrypted = true`)
   - `is_encrypted` BOOLEAN NOT NULL DEFAULT false
   - `embedding` `vector(1024)` NULL (configurable dimension matching embedding provider; HNSW cosine index)
   - `privacy_tier` `privacy_tier` NOT NULL DEFAULT `'standard'`
   - `status` `record_status` NOT NULL DEFAULT `'active'`
   - `created_by` `created_by_source` NOT NULL DEFAULT `'user'`
   - `confidence` REAL NOT NULL DEFAULT 1.0 CHECK (`confidence >= 0 AND confidence <= 1`)
   - `valid_from` TIMESTAMPTZ NOT NULL DEFAULT now()
   - `valid_to` TIMESTAMPTZ NULL
   - `external_ref` TEXT NULL (Apple Reminder ID, Jira/GitHub URL, etc.)
   - `created_at` TIMESTAMPTZ NOT NULL DEFAULT now()
   - `updated_at` TIMESTAMPTZ NOT NULL DEFAULT now()
2. **`edges`**
   - `id` UUID PK DEFAULT gen_random_uuid()
   - `source_id` UUID NOT NULL FK -> `nodes(id)` ON DELETE CASCADE
   - `target_id` UUID NOT NULL FK -> `nodes(id)` ON DELETE CASCADE
   - `relation` TEXT NOT NULL (`mentions`, `assigned_to`, `blocks`, `belongs_to`, `inspired_by`, `impacts`, `occurred_on`, `supersedes`, `relates_to`)
   - `weight` REAL NOT NULL DEFAULT 1.0
   - `privacy_tier` `privacy_tier` NOT NULL DEFAULT `'standard'`
   - `status` `record_status` NOT NULL DEFAULT `'active'`
   - `created_by` `created_by_source` NOT NULL DEFAULT `'user'`
   - `confidence` REAL NOT NULL DEFAULT 1.0 CHECK (`confidence >= 0 AND confidence <= 1`)
   - `valid_from` TIMESTAMPTZ NOT NULL DEFAULT now()
   - `valid_to` TIMESTAMPTZ NULL
   - `created_at` TIMESTAMPTZ NOT NULL DEFAULT now()
3. **`ingest_events`**
   - `id` UUID PK DEFAULT gen_random_uuid()
   - `sha256` TEXT UNIQUE NOT NULL
   - `source_device` TEXT NOT NULL
   - `event_type` TEXT NOT NULL (`audio_meeting`, `quick_voice`, `quick_text`, `telemetry`, `finance_entry`)
   - `privacy_tier` `privacy_tier` NOT NULL DEFAULT `'standard'`
   - `raw_path` TEXT NULL
   - `raw_expires_at` TIMESTAMPTZ NULL (7-day TTL for audio files)
   - `processing_state` TEXT NOT NULL (`queued`, `processing`, `completed`, `failed`)
   - `error_message` TEXT NULL
   - `result_node_id` UUID NULL FK -> `nodes(id)` ON DELETE SET NULL
   - `created_at` TIMESTAMPTZ NOT NULL DEFAULT now()
   - `updated_at` TIMESTAMPTZ NOT NULL DEFAULT now()
4. **`telemetry_series`**
   - `id` UUID PK DEFAULT gen_random_uuid()
   - `recorded_date` DATE NOT NULL
   - `domain` TEXT NOT NULL (`finance`, `health`, `productivity`)
   - `metric` TEXT NOT NULL
   - `value` DOUBLE PRECISION NOT NULL
   - `unit` TEXT NOT NULL
   - `meta_json` JSONB NOT NULL DEFAULT `'{}'`
   - `privacy_tier` `privacy_tier` NOT NULL
   - `source` TEXT NOT NULL
   - `created_at` TIMESTAMPTZ NOT NULL DEFAULT now()
   - UNIQUE index on `(recorded_date, domain, metric, source)` for idempotent daily upserts.
5. **`sync_cursors`**
   - `key` TEXT PK (`apple_reminders`, `obsidian_helumi`, `obsidian_git`)
   - `cursor_value` TEXT NOT NULL
   - `updated_at` TIMESTAMPTZ NOT NULL DEFAULT now()

## 5. Privacy Tier Enforcement Matrix
| Tier | Encrypted at Rest | Free Cloud AI | Paid Zero-Retention AI | Local Ollama / SQL Math |
| :--- | :--- | :--- | :--- | :--- |
| `standard` | No | Allowed | Allowed | Allowed |
| `work_confidential` | Optional (`env`) | Blocked by default | Allowed | Allowed |
| `personal_private` | **Yes (AES-256-GCM)** | **Blocked** | Opt-in only | Allowed |
| `private_health` | **Yes (AES-256-GCM)** | **Blocked** (only anonymized flags like `recovery: low` allowed in briefings) | Opt-in only | Local SQL/JS math |
| `financial` | **Yes (AES-256-GCM)** | **Blocked** | **Blocked** | Strictly local SQL/JS math (or local Ollama) |

## 6. Core API Contracts (`apps/api`)
- `GET /api/health` — Public liveness + PostgreSQL & `pgvector` readiness check.
- `POST /api/ingest` — Dual-mode ingestion:
  - **JSON mode (Short solo notes / Ideas / Finance / Quick commands):** Accepts `{ transcript?, content?, node_type?, privacy_tier?, open_reminders?: string[], sha256?, source_device }`. Synchronously runs Intent Router (for allowed tiers), writes `nodes`/`edges`, links to `day_node`, and returns `{ verified_sha256, node_id, actions: [{ op: "create"|"complete"|"update", title, match_title?, due?, notes? }] }`.
  - **Multipart / Binary Audio mode (Long 30–90 min meetings):** Requires `X-File-SHA256` header. Streams `.m4a` to local disk while hashing.
    - Hash mismatch -> delete temp file, return `400`.
    - Duplicate `sha256` already in `ingest_events` -> delete temp file, return `200 { verified_sha256, status: "duplicate" }`.
    - New valid file -> persist `ingest_events` with `raw_expires_at = now() + 7 days`, enqueue worker job, return `202 { verified_sha256, event_id, status: "queued" }`.
- `POST /api/sync/reminders` — Receives recently completed Apple Reminders titles/IDs; marks matching `task` nodes `done` and updates linked blockers.
- `GET /api/briefing` — Returns calm daily kickoff combining open tasks, linked meeting context, due financial reminders, and anonymized recovery state.
- `GET /api/graph` — Returns `{ nodes, edges }` filtered by query/domain/privacy scope for `@xyflow/react`, plus `PATCH /api/nodes/:id/speaker` to rename `Speaker N` across linked MoMs and tasks.
- `GET /api/dashboard` — Compact JSON payload (< 5 KB) for the Scriptable iOS Home Screen widget (today's top tasks, recent MoMs, pending jobs, proposal count).
- `POST /api/telemetry` — Upserts daily aggregated health/finance metrics into `telemetry_series` and links to `day_node`.
- `GET /api/export/delta?since=<iso>` — Returns modified Obsidian Markdown files (`Daily/`, `Meetings/`, `Projects/`, `Ideas/`, `People/`, `Finance/`) and `_backups/optima-graph.json` for `clients/mac-vault-sync` (Helumi) or Git adapter.
- `POST/GET /mcp` — MCP TypeScript SDK v2 Streamable HTTP server exposing scoped tools: `optima.search_memory`, `optima.capture_node`, `optima.get_graph_context`, `optima.get_daily_snapshot`, `optima.review_proposals`, `optima.approve_proposal`.

## 7. Audio Worker & Rate-Limit Rules (`apps/worker`)
1. **FFmpeg 15-Minute Chunking:** Split recordings > 15 min into 15-minute `.m4a` segments using `execFile('ffmpeg', ['-i', inputPath, '-f', 'segment', '-segment_time', '900', '-c', 'copy', outputPattern])` (fallback to AAC re-encode if stream copy fails) so `gemini-transcribe-1` preserves 8-speaker diarization.
2. **TPM Throttle:** Audio counts at ~25 tokens/sec (22,500 tokens per 15-min chunk). Queue max **2 chunks per 60 seconds** (~45k TPM) to stay safely under Google AI Studio's 100k TPM free limit.
3. **Stitch First, Summarize Once:** Merge all diarized chunk transcripts into one document, load existing `person` nodes (`name`, `aliases`), and make **1 LLM call** (with automatic `429` model fallback) to resolve spoken names, produce MoM, extract tasks, and propose graph edges.
4. **7-Day Audio Retention Cron:** Daily job finds `ingest_events` where `raw_expires_at < now()` and `raw_path IS NOT NULL`, unlinks the `.m4a` file from disk, and clears `raw_path` (keeping transcripts, MoMs, embeddings, and graph edges forever).

## 8. The 8 Intelligence Loops (Phase 3 — Built on Same Worker)
1. **Real-Time Auto-Enrichment:** On capture, attach `pgvector` + 1-hop neighbors to new tasks/ideas.
2. **Nightly Memory Consolidation (2:00 AM):** 1 batched LLM call on `standard` nodes to merge duplicate entities and create `proposed` edges.
3. **Energy-Aware Morning Briefing (7:30 AM):** Combines open tasks + anonymized recovery flags + financial due dates.
4. **Idea Serendipity Radar (0 LLM Tokens):** Pure `pgvector` cosine scan (> 0.82) surfacing dormant `idea`/`plan` nodes.
5. **Commitment & Drift Detector (0 LLM Tokens):** SQL detection of tasks deferred 3+ times or projects untouched for 14+ days.
6. **Local Finance & Well-Being Anomaly Radar (0 LLM Tokens):** Pure SQL/JS rolling averages and bill/renewal alerts.
7. **Pre-Interaction Dossier:** Instant 1-hop graph readout for any `person` or `project` node.
8. **Weekly Life Review (Sunday Evening):** 1 LLM call compiling `day_node` summaries into an Obsidian Weekly Review.