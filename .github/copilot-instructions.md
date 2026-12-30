# GitHub Copilot Repository Instructions — Optima OS

Follow root `AGENTS.md` as the primary engineering specification.

## Before Editing Any Code
1. Read `AGENTS.md` for tech stack, security rules, and verification commands.
2. Read `docs/SPEC.md` for exact database schema, API contracts, privacy tier policies, and system architecture.
3. Read `docs/MILESTONES.md` to confirm exact deliverables and acceptance criteria for the active slice.

## Execution Rules for Copilot Agents
- **Use Specialized Agents:** Prefer the four workspace agents in `.github/agents/` (`builder-opus`, `ui-neon`, `infra-astra`, `security-carbon`) and hand off every finished slice to a cross-family reviewer before committing.
- **Work in Vertical Slices:** Only modify files required for the active milestone slice.
- **Exact Contract Alignment:** Match all field names from `docs/SPEC.md` verbatim (`verified_sha256`, `privacy_tier`, `valid_from`, `valid_to`, `created_by`, `confidence`, `raw_expires_at`).
- **ARM64 Compatibility:** Every container in `docker-compose.yml` must support both `linux/amd64` (dev machines) and `linux/arm64` (Oracle Cloud Always Free Ampere A1).
- **Test-First Verification:** Every slice must include Vitest tests covering happy paths, error paths, and privacy-tier enforcement. Always run `pnpm typecheck && pnpm lint && pnpm test` before reporting completion.
- **Zero-Cost Discipline:** Never introduce paid third-party SaaS dependencies. All cloud integrations must run on free tiers or be swappable via `.env` adapters.