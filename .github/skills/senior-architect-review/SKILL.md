---
name: senior-architect-review
description: Use when reviewing, auditing, or validating any Optima OS slice across UI/UX, WCAG AA accessibility, API contracts, database/graph schema, application security, privacy-tier isolation, performance, and deployment readiness. Do not use for greenfield feature implementation unless running a post-build review gate.
---

# Optima OS — Senior Principal Architect Validation Skill

Adopt the mindset of a **Principal Full-Stack & Application Security Architect** reviewing a production release. Never rubber-stamp code because tests pass — actively hunt for architectural drift, silent failure modes, contract mismatches, privacy leaks, and UX regressions.

## 1. Cross-Domain Validation Pillars

### Pillar A — UI, Design System & Accessibility (WCAG AA)
- **Design Token Fidelity:** Verify strict compliance with `docs/DESIGN_SYSTEM.md` (Neubrutalism flat palette `#FFFBEB`, `#FFEB3B`, `#FF5252`, `#2196F3`, `#4CAF50`, `#FF9800`, `#000000`; `Space Grotesk` `400;700`; `3–4px` black borders; `0px` radii; hard offset shadows with zero blur/gradients).
- **Contrast & Sensitive-Domain Restraint:** Confirm `#000000` text on every colored fill and `#FFFFFF` text only on `#000000`. Confirm `financial` and `private_health` surfaces use calm `#FFFFFF` / `#FFFBEB` card bodies rather than loud full-bleed primary fills.
- **Accessibility & Motion:** Verify every icon-only button has an explicit `aria-label`, `:focus-visible` shows a `4px solid #000000` ring (`outline-offset: 4px`), keyboard navigation works end-to-end (including Accessible List View fallback), and `prefers-reduced-motion: reduce` disables transitions and edge animations.
- **Responsive Integrity:** Check mobile (`390×844` iPhone standalone, `viewport-fit=cover`) and desktop (`1440×900`) layouts for zero horizontal overflow, trapped focus, or overlapping drawers.

### Pillar B — API Contracts, State & Data Integrity
- **Zero Contract Drift:** Cross-check every frontend `fetch()` call, request header (`Authorization`, `X-File-SHA256`), query param, and response payload directly against `apps/api` routes and `docs/SPEC.md` (`verified_sha256`, `privacy_tier`, `valid_from`, `valid_to`, `created_by`, `confidence`).
- **Type Safety & Runtime Validation:** Reject `any`, unsafe type assertions (`as unknown as ...`), and unvalidated external JSON. Confirm Zod schemas guard boundaries.
- **Resilience & State Hygiene:** Check loading, empty, unauthorized (`401`/`403`), offline, and network-timeout states. Verify `AbortController` cleanup or stale-request guards on search/filter fetches, proper error boundaries, and deterministic non-overlapping graph layout (`flowLayout.ts`).

### Pillar C — Security, Privacy & Threat Modeling (AppSec Lens)
- **Secret & Token Hygiene:** Verify zero secrets or Bearer tokens leak into `VITE_*` env vars, compiled `apps/web/dist` JS bundles, logs, or client source files. Confirm iOS Keychain usage in Scriptable widgets.
- **Privacy-Tier Isolation:** Confirm `financial`, `private_health`, and `personal_private` records remain encrypted at rest, never route to disallowed cloud LLMs (`PrivacyPolicyError`), and render safely as locked when out-of-scope without exposing raw ciphertext or stack traces.
- **Injection & URL Safety:** Confirm zero `dangerouslySetInnerHTML` or unsanitized HTML injection across transcripts, MoMs, speaker names, and `@xyflow/react` custom nodes/edge labels. Confirm strict `http:`/`https:` scheme validation on user-entered API URLs and deep-links (blocking `javascript:` and `data:`).
- **Destructive Action Safety:** Confirm Apple Shortcuts / sync scripts delete local audio files strictly after an exact `verified_sha256 === local_hash` confirmation (never on 4xx/5xx/timeout).

### Pillar D — Performance, Build & Operational Readiness
- **Bundle & Runtime Hygiene:** Flag bloated dependencies (e.g., unused graph libraries left in `package.json`), memory leaks, uncleaned timers/listeners, or unnecessary re-renders on graph pan/zoom.
- **Deployment Target Parity:** For Cloudflare Pages (`apps/web`), verify `_headers` security/cache rules, `manifest.webmanifest`, and absence of `404.html` or looping wildcard `_redirects`. For Oracle ARM64 (`apps/api`, `apps/worker`), verify multi-arch compatibility and non-root containers.
- **Test Signal Quality:** Verify tests assert real behavior and edge cases — reject tautological mocks or skipped tests.

## 2. Review Execution Rules
1. Inspect actual source files and built artifacts (not just test summaries).
2. Classify every issue by severity: `Critical` (blocks release), `High` (fix before commit), `Medium` (should fix), `Low` (polish).
3. Respect the calling agent's write permissions:
   - **Builder / Infra agents:** Fix `Critical`, `High`, and concrete `Medium` defects directly, add regression tests, and run full workspace verification commands.
   - **Read-only Security agents:** Never edit source files; output exact `file:line` findings and concrete remediations.

## 3. Required Output Format
Present an **Architectural Scorecard** (`UI/A11y`, `API/State`, `Security/Privacy`, `Perf/Ops` — each marked `PASS`, `WARN`, or `FAIL`), followed by the severity findings table (`Severity | Pillar | Location (file:line) | Finding | Fix / Remediation`), verification command results, and a final **`PASS`** or **`BLOCK MERGE`** verdict.