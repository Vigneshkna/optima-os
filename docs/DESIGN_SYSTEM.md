# Optima OS — Visual Design System (Neubrutalism + `@xyflow/react`)

## 1. Visual Direction
- **Style:** Modern, playful Neubrutalism — flat primary/secondary fills, zero gradients, zero blur, sharp `0px` corners, thick `3–4px` solid `#000000` borders, hard offset black shadows (`4–8px`, no blur), and tactile press-down hover/active states.
- **Typography:** Load `Space Grotesk` (`400;700`, `700` is the heaviest weight) from Google Fonts for UI & headings; use `ui-monospace, monospace` for inputs, SHA-256 hashes, timestamps, and node metadata.
- **Layout & Behavior:** Preserve the exact Optima OS responsive layout and functionality (Mobile PWA `< 768px`, Desktop Cockpit `>= 1024px`, 7-day `day_node` strip, 4-pillar hub, Pulse/Journal stream, Node Inspector, Quick Capture, 1-tap Speaker Rename, Settings Drawer, Accessible List View).
- **Graph Engine:** `@xyflow/react` (React Flow) styled with the exact same Neubrutalist flat palette, dot-grid paper canvas, sharp borders, and hard offset shadows.
- **Sensitive-Domain Restraint:** Because `financial` and `private_health` domains live inside Optima OS, render their main card bodies in `#FFFFFF` or `--nb-paper` (`#FFFBEB`) with black borders and compact `.tag` pills rather than loud full-bleed primary fills.

## 2. Verified WCAG AA Contrast Rules
**Core Rule:** `#000000` text on every colored fill (`white` text fails WCAG AA normal text on blue, red, green, orange, and yellow). Use `#FFFFFF` text **only** on `#000000` (`--nb-black`).

| Token | Hex | Required Text Color | Contrast Ratio (approx.) |
| :--- | :--- | :--- | :--- |
| `--nb-paper` | `#FFFBEB` | `#000000` | ~20.3:1 (Pass AAA) |
| `--nb-yellow` | `#FFEB3B` | `#000000` | ~17.2:1 (Pass AAA) |
| `--nb-orange` | `#FF9800` | `#000000` | ~9.7:1 (Pass AAA) |
| `--nb-green` | `#4CAF50` | `#000000` | ~7.6:1 (Pass AAA) |
| `--nb-blue` | `#2196F3` | `#000000` | ~6.7:1 (Pass AA — white fails at ~3.1:1) |
| `--nb-red` | `#FF5252` | `#000000` | ~6.6:1 (Pass AA — white fails at ~3.2:1) |
| `--nb-black` | `#000000` | `#FFFFFF` | 21.0:1 (Pass AAA) |

## 3. Core Stylesheet (`apps/web/src/styles/tokens.css`)
Keep the reference class names directly on matching elements (avoid long structural selectors) and import `@xyflow/react/dist/style.css` **before** this file so overrides win cleanly.

> **Cascade layers (Tailwind v4):** In the shipped file, `body`/`h1–h3` live in `@layer base` and `.card*`, `.tag`, `.highlight`, `.button*`, `.input`, and `.flow-node*` live in `@layer components`. Unlayered rules beat every Tailwind utility, so `px-3`, `p-0`, `h-11`, or `text-[10px]` placed next to them would be silently ignored. Keep the `.react-flow__*` overrides and the `prefers-reduced-motion` block **unlayered** — `@xyflow/react/dist/style.css` is unlayered, so layered overrides would lose to it. The values below are unchanged; only their layer placement differs.

```css
@import "tailwindcss";

/* Black text on every fill colour (white on blue/red fails AA); white text only on black */
:root {
  --nb-yellow: #FFEB3B;
  --nb-red: #FF5252;
  --nb-blue: #2196F3;
  --nb-black: #000000;
  --nb-green: #4CAF50;
  --nb-orange: #FF9800;
  --nb-paper: #FFFBEB;
  --nb-white: #FFFFFF;
}

@theme {
  --color-nb-yellow: #FFEB3B;
  --color-nb-red: #FF5252;
  --color-nb-blue: #2196F3;
  --color-nb-black: #000000;
  --color-nb-green: #4CAF50;
  --color-nb-orange: #FF9800;
  --color-nb-paper: #FFFBEB;
  --color-nb-white: #FFFFFF;
  --font-sans: "Space Grotesk", system-ui, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
}

/* Load Space Grotesk 400;700 from Google Fonts; 700 is its heaviest weight */
body {
  background: var(--nb-paper);
  color: var(--nb-black);
  font-family: "Space Grotesk", system-ui, sans-serif;
}

h1,
h2,
h3 {
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -0.02em;
}

.card {
  padding: 1.5rem;
  border: 4px solid var(--nb-black);
  border-radius: 0;
  background: var(--nb-yellow);
  color: var(--nb-black);
  box-shadow: 8px 8px 0 var(--nb-black);
}

/* Surface modifiers preserving .card geometry */
.card-paper { background: var(--nb-paper); }
.card-white { background: var(--nb-white); }
.card-blue { background: var(--nb-blue); }
.card-red { background: var(--nb-red); }
.card-green { background: var(--nb-green); }
.card-orange { background: var(--nb-orange); }
.card-compact { padding: 1rem; border-width: 3px; box-shadow: 4px 4px 0 var(--nb-black); }

.tag {
  display: inline-block;
  padding: 0.25rem 0.75rem;
  background: var(--nb-black);
  color: #FFFFFF;
  font-size: 0.875rem;
  font-weight: 700;
  text-transform: uppercase;
  border-radius: 0;
}

.highlight {
  padding: 0 0.5rem;
  background: var(--nb-yellow);
  color: var(--nb-black);
}

.button,
.input {
  padding: 0.75rem 1.5rem;
  border: 4px solid var(--nb-black);
  border-radius: 0;
  font-weight: 700;
}

.button {
  background: var(--nb-black);
  color: #FFFFFF;
  box-shadow: 4px 4px 0 var(--nb-blue);
  transition: transform 100ms ease, box-shadow 100ms ease;
  cursor: pointer;
}

.button:hover {
  transform: translate(-2px, -2px);
  box-shadow: 6px 6px 0 var(--nb-blue);
}

.button:active {
  transform: translate(4px, 4px);
  box-shadow: 0 0 0 var(--nb-blue);
}

.button-primary {
  background: var(--nb-yellow);
  color: var(--nb-black);
  box-shadow: 4px 4px 0 var(--nb-black);
}

.button-primary:hover {
  transform: translate(-2px, -2px);
  box-shadow: 6px 6px 0 var(--nb-black);
}

.button-primary:active {
  transform: translate(4px, 4px);
  box-shadow: 0 0 0 var(--nb-black);
}

/* Black ring stays visible on paper and on every colour block */
.button:focus-visible,
.input:focus-visible,
.nb-focus:focus-visible {
  outline: 4px solid var(--nb-black);
  outline-offset: 4px;
}

.input {
  background: #FFFFFF;
  color: var(--nb-black);
  font-family: ui-monospace, monospace;
}

/* Accessibility & Reduced Motion */
@media (prefers-reduced-motion: reduce) {
  .button,
  .button-primary,
  .flow-node {
    transition: none;
  }
}

/* @xyflow/react Neubrutalist Overrides */
.react-flow {
  background: var(--nb-paper);
  font-family: "Space Grotesk", system-ui, sans-serif;
}

.react-flow__controls {
  border: 3px solid var(--nb-black);
  border-radius: 0;
  box-shadow: 4px 4px 0 var(--nb-black);
  overflow: hidden;
}

.react-flow__controls-button {
  background: var(--nb-white);
  color: var(--nb-black);
  border-bottom: 3px solid var(--nb-black);
  border-radius: 0;
}

.react-flow__controls-button:hover {
  background: var(--nb-yellow);
}

.react-flow__controls-button:last-child {
  border-bottom: 0;
}

.react-flow__minimap {
  background: var(--nb-white);
  border: 3px solid var(--nb-black);
  border-radius: 0;
  box-shadow: 4px 4px 0 var(--nb-black);
}

.react-flow__handle {
  width: 10px;
  height: 10px;
  background: var(--nb-black);
  border: 2px solid var(--nb-white);
  border-radius: 0;
}

.flow-node {
  min-width: 190px;
  max-width: 240px;
  padding: 0.75rem 1rem;
  border: 3px solid var(--nb-black);
  border-radius: 0;
  color: var(--nb-black);
  box-shadow: 4px 4px 0 var(--nb-black);
  transition: transform 100ms ease, box-shadow 100ms ease;
}

.flow-node:hover {
  transform: translate(-2px, -2px);
  box-shadow: 6px 6px 0 var(--nb-black);
}

.flow-node-selected {
  outline: 4px solid var(--nb-black);
  outline-offset: 4px;
  box-shadow: 6px 6px 0 var(--nb-blue);
}
```

## 4. `node_type` & `privacy_tier` Color Map (Flat Fills + `#000000` Text)
| `node_type` | Flow Node Fill | Text | Notes |
| :--- | :--- | :--- | :--- |
| `meeting` | `--nb-yellow` (`#FFEB3B`) | `#000000` | Primary voice MoM cards & nodes |
| `task` | `--nb-green` (`#4CAF50`) | `#000000` | Action items (syncs with Apple Reminders) |
| `idea` | `--nb-blue` (`#2196F3`) | `#000000` | Ideas, plans & serendipity links |
| `project` | `--nb-orange` (`#FF9800`) | `#000000` | Active multi-node project hubs |
| `person` | `--nb-white` (`#FFFFFF`) | `#000000` | People / resolved speakers (`border-width: 4px`) |
| `plan` / `insight` | `--nb-yellow` (`#FFEB3B`) | `#000000` | Marked with `.tag` (`PLAN` / `INSIGHT`) |
| `thought` (`personal_private`) | `--nb-paper` (`#FFFBEB`) | `#000000` | Calm paper card + black `PRIVATE` `.tag` |
| `financial_entry` (`financial`) | `--nb-white` (`#FFFFFF`) | `#000000` | Calm white card + black `FINANCE` `.tag` |
| `wellbeing_log` (`private_health`) | `--nb-white` (`#FFFFFF`) | `#000000` | Calm white card + black `HEALTH` `.tag` |
| `day_node` | `--nb-black` (`#000000`) | `#FFFFFF` | Anchor spine node (only dark node with white text) |
| Out-of-scope / Failed Ingest | `--nb-red` (`#FF5252`) | `#000000` | Failed queue alerts or locked error states (use locked `#FFFFFF` card + black `LOCKED` `.tag` for out-of-scope private records) |

## 5. `@xyflow/react` Flow Graph Specification
- **Import Order:** `import '@xyflow/react/dist/style.css';` before `tokens.css` so Neubrutalist overrides apply reliably.
- **Canvas:** `<Background variant={BackgroundVariant.Dots} color="#000000" gap={24} size={1.5} />` over `--nb-paper` (`#FFFBEB`), wrapped in a thick `4px solid #000000` container with explicit responsive height (`min-h-[460px] h-[65vh]` mobile, `h-[calc(100vh-220px)]` desktop).
- **Custom Node Component (`OptimaFlowNode`):**
  - Square top/bottom or left/right `<Handle>` connectors (no circles).
  - Compact `.tag` displaying `node_type` (e.g., `MEETING`, `TASK`, `IDEA`), bold `Space Grotesk` `700` title, optional locked shield icon + `aria-label` when encrypted and out-of-scope, and muted monospace timestamp / `confidence` badge.
- **Custom Edge Styling (`OptimaFlowEdge`):**
  - Path: `getSmoothStepPath` with sharp corners (`borderRadius: 0`) for orthogonal flow lines matching the brutalist grid.
  - Default stroke: `#000000`, `strokeWidth: 3`, crisp closed arrowhead marker (`MarkerType.ArrowClosed`, color `#000000`).
  - Active / 1-hop connected edge (when a node is selected): `#2196F3`, `strokeWidth: 4` (with `animated` toggled off when `prefers-reduced-motion: reduce` matches).
  - Relation label via `EdgeLabelRenderer`: sharp `.tag`-style pill (`bg-nb-white text-nb-black border-2 border-nb-black px-1.5 py-0.5 text-[10px] font-bold uppercase`) for `ASSIGNED_TO`, `BLOCKS`, `MENTIONS`, `OCCURRED_ON`, etc.
- **Deterministic Auto-Layout:** PostgreSQL returns `{ nodes, edges }` without coordinates. Implement a pure TypeScript lane-layout helper (`apps/web/src/lib/flowLayout.ts`) grouping nodes into clear vertical/horizontal columns (`day_node` -> `meeting` -> `task` / `idea` -> `project` / `person` -> calm `financial` / `wellbeing` column) so nodes never overlap at `(0, 0)` and zero paid layout SaaS is added. Allow dragging nodes freely during the session plus a `"Reset Layout"` `.button` with `aria-label`.
- **Navigation Aids:** Include restyled `<Controls showInteractive={false} />` and `<MiniMap />` (node color matching the table above, stroke `#000000`), and keep the toggleable **Accessible List View** for keyboard/screen-reader parity and narrow iPhone screens.
- **Vitest Testing Note:** Mock `ResizeObserver` in `apps/web/src/test/setup.ts` so `@xyflow/react` mounts cleanly inside jsdom during unit tests.

## 6. Layout Preservation (Visual Change Only)
- **Mobile PWA (`< 768px`, iPhone Standalone):** Paper `#FFFBEB` background, `theme-color: #FFFBEB`, thick black bordered top 7-day `day_node` strip (active day filled `--nb-yellow`), 4 flat domain cards (`Meetings` yellow, `Tasks` green, `Ideas` blue, `Vault` white) around the sharp square **`+` Capture** `.button`, Pulse + hairline black-ruled `JOURNAL` rows, Flow Graph / List View, and sharp-edged 5-slot bottom dock (`border-t-4 border-nb-black bg-nb-white`).
- **Desktop Web (`>= 1024px`):** Slim left navigation rail (`border-r-4 border-nb-black bg-nb-white`), top 4-card KPI strip (`Open Tasks` green, `Meetings` yellow, `Ideas` blue, `Queue / Proposals` orange or white) + monospace search `.input` + `+ Capture` `.button`, 8-column main `@xyflow/react` stage / Journal view, and 4-column docked right-hand Inspector `.card-white` (MoM, Speaker Rename, 1-hop chips, Privacy Tier `.tag`).
- **Accessibility Baseline:** Every icon-only button (`+`, Reset Layout, Zoom, Close Drawer, Settings, Theme/View Toggle) carries a clear `aria-label`; all interactive elements retain `outline: 4px solid #000; outline-offset: 4px` on `:focus-visible`; and `prefers-reduced-motion` disables transitions and edge animation.