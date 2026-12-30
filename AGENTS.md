# AGENTS.md — Optima OS Engineering Rules

Optima OS is an open-source, self-hosted, $0/month personal Life OS (voice-to-MoM, universal knowledge graph, bidirectional Apple Reminders sync, private finance/health telemetry, scoped MCP server, and automated Obsidian vault backup).

Read `docs/SPEC.md` for architecture and `docs/MILESTONES.md` for active slice scope before writing code.

## Tech Stack (Strict — Do Not Substitute)
- **Runtime:** Node.js 26 LTS, TypeScript 5.x (`strict: true`, ESM).
- **Package Manager:** `pnpm` workspaces (monorepo).
- **API Framework:** Hono (`@hono/node-server`) + Zod v4 validation.
- **Database:** PostgreSQL 17 with `pgvector` extension (`pgvector/pgvector:pg17`), versioned SQL migrations in `packages/core-schema/migrations`.
- **Audio Processing:** `FFmpeg` spawned safely via `execFile` (NEVER `exec` or shell string interpolation).
- **MCP Server:** Official MCP TypeScript SDK v2 (`@modelcontextprotocol/server` + `@modelcontextprotocol/hono`) using Streamable HTTP.
- **Web Visualizer:** React + Vite + Tailwind CSS + `@xyflow/react` (PWA deployed to Cloudflare Pages) and note apps/web uses the Neubrutalism paper theme (#FFFBEB) defined in docs/DESIGN_SYSTEM.md
- **Hosting Target:** Oracle Cloud Always Free Arm64 (`linux/arm64`, 2 OCPUs, 12 GB RAM) via `docker-compose.yml` + `cloudflared`.

## Non-Negotiable Security & Privacy Guardrails
1. **Privacy Tier Routing:** NEVER send `financial`, `private_health`, or `personal_private` payloads to free-tier cloud LLMs. Enforce routing inside `packages/privacy-router` with Vitest tests proving violations throw `PrivacyPolicyError`.
2. **Encryption at Rest:** Encrypt `content_md` and `payload_json` using AES-256-GCM (random 12-byte IV + auth tag per record, 32-byte key from `OPTIMA_MASTER_KEY`) for `personal_private`, `private_health`, and `financial` tiers.
3. **Zero Command Injection & Path Traversal:** Never pass user filenames or text into shell commands. Store audio files under UUID filenames with a strict `.m4a`/`.wav`/`.mp3` allowlist.
4. **Streaming SHA-256 Idempotency:** Compute SHA-256 while streaming uploads to disk. Reject mismatches with HTTP `400` and delete partial temp files immediately. Treat already-ingested hashes idempotently (`200 OK` with `{ verified_sha256 }`).
5. **Scoped Auth:** Every API route (except `GET /api/health`) and `/mcp` requires `Authorization: Bearer <token>` using constant-time comparison with explicit privacy-tier scopes.
6. **Secrets Hygiene:** Never hardcode keys, tokens, or personal directory paths. Document all variables in `.env.example` only.

## Build, Lint & Verification Commands
Run these after every slice before reporting completion:
```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm test
```

## Multi-Model Custom Agent Roster (GitHub Copilot Enterprise — Frontier-First)
Always pair a Primary Builder with a Cross-Family Reviewer from `.github/agents/` before committing any slice:
- **`builder-opus` (`Claude Opus 5.5`):** Primary architecture, backend APIs, core schema, workers, exporter, and MCP server.
- **`ui-neon` (`Gemini 4 Neon`):** React Node-Graph PWA, Google AI Studio / Cloudflare AI adapters, Apple Shortcuts docs, and Scriptable widget.
- **`infra-astra` (`GPT-6.3 Astra`):** Multi-arch Docker/ARM64 setup, FFmpeg chunking worker, SQL migrations, and cross-family code reviews.
- **`security-carbon` (`Gemini 4 Carbon`):** Read-only adversarial security, AES-256-GCM crypto, privacy-tier leak, and MCP auth audits.

## Coding Conventions
- Keep all external AI/storage integrations behind clean interfaces in `packages/providers` (`SttProvider`, `LlmProvider`, `EmbeddingProvider`, `ExportAdapter`).
- Keep modules focused (under ~250 lines per file where practical).
- Never use `any` in TypeScript; validate all external inputs and LLM JSON outputs with Zod schemas.
- Implement only the requested milestone slice — do not prematurely build later phases.