# OC-Studio Native Rune Sidebar Design System

A living reference for the Studio panel (Rune contract `1.23`). It keeps new views and extensions visually consistent; it is not a pixel lock. When a real workflow needs something better, evolve it (see [Evolution and exceptions](#7-evolution-and-exceptions)).

Rules marked **must** protect safety, honesty or overflow behavior. Everything else is the default. Source code is the authority for exact values; report drift instead of silently following either side. Repository rules live in [AGENTS.md](../../../AGENTS.md).

## 1. Architecture and shell

One native side panel (`AddPanel`, default width 440), built by `shell/studio-panel.js`. No second dashboard, left sidebar, DOM/CSS injection or custom renderer.

| Zone | Content | Scrolls |
|---|---|---|
| Fixed chrome | Studio header and the primary pill tabs | No |
| Scroll body, in order | Project Scope bar, Live Editors strip, status strip, loading/error row, active tab | Yes |

- **Primary tabs:** `Team`, `Preview`, `Compare`, `Assets`. Team holds the sub-views `overview`, `graph`, `timeline`, `lab` and `queue`.
- **Project Scope bar** (`shell/project-scope.js`): one shared scope; tabs do not keep a competing one.
- **Live Editors strip** (`modules/tools-bar.js`): discovered and registered tool surfaces with their real state.
- **Pinned `inspect` tabs** (`modules/instance-tabs.js`): an asset, a worker or an extension tab kept open beside the main panel.
- **Context:** Preview, Compare and Assets share the file and selection context. Back actions return to where the user came from.
- **Must:** `render()` is pure and synchronous: no RPC, writes, task launches or new media handles.
- **Must:** Rune nodes are single-placement. Build only the chosen container (row *or* column); never mount one node in two places.
- **Must:** Keep `ui.image`, `ui.video` and `ui.embed` in the active render frame. Never wrap a live `ui.embed` tree in `view.Memo`.

## 2. Width breakpoints

**Must:** Gate content layouts on the usable panel width from `studioUi.usableWidth(layout)`, **never** on window or monitor resolution. It returns `layout.contentWidth`, else `layout.width`, else a fallback (440). `contentWidth` is the panel width minus padding; a view that adds padding or splits into columns passes a reduced `contentWidth` to its children.

| Band | Usable width | Default behavior |
|---|---|---|
| `compact` | `< 380` | One column, tighter padding, shorter or icon-only controls |
| `narrow` | `< 460` | Stacked controls; full-width tabs and switchers |
| `medium` | `460–859` | Mostly one main column; small grids of 2–3 |
| `wide` | `>= 860–900` | Side-by-side main and detail surfaces |

The shell also sets flags from raw **panel** width: `isCompact` (`< 380` or host compact) and `isWide` (`>= 560`, drives padding). `isWide` is not the `wide` band. Some chrome still reads `layout.width`; new content should use `usableWidth`.

Current per-view thresholds (tune to content, not to the band names):

| View | Adaptation |
|---|---|
| Team Overview | Two columns at `>= 900`; single column while the Inspector is open |
| Preview | Media/side split (about 60/40) at `>= 860`; master sources keep their own split |
| Lab Detail | Two columns at `>= 820` when there are facts or media to fill the second |
| Model Telemetry | Wide layout at `>= 540`; KPI grid 2 columns below 420, else 4 |
| Inspector beside Graph / Overview | At `>= 900`, otherwise stacked |
| Quick Picks | 1 / 2 / 3 / 4 columns at `<380` / `380` / `640` / `900` |
| Lab Seats | 1 / 2 / 3 / 4 columns at `<440` / `440` / `780` / `1040` |
| Queue | Lane columns at `>= 760`; pill tabs below; wrapped lane buttons below 460 |

Adapting never drops information. Folded or stacked content stays reachable, attention items stay visible, and long values remain available in `help`, a detail view or a selectable row. An unmeasured width takes the safe narrow layout.

## 3. Semantic color and tokens

| Meaning | Tone (badge variant / token family) |
|---|---|
| Working, active, selected | accent (blue) |
| Completed, QA Pass | success (green) |
| Waiting, attention, stale, retry, stalled, loop | warning (amber) |
| Failed, interrupted, blocker | danger (red) |
| Neutral metadata | subtle / `text-weak` |

- Surfaces: `bg-base` (panel), `surface-1` (card), `surface-2` (nested tile), `border-weak`, `surface-hover`. Text: `text-strong`, `text-weak`. State: `status-*`.
- **Must:** Never convey state by color alone; pair it with a label, icon or shape.
- **Must:** No hardcoded hex colors in UI. Use semantic tokens so dark and light themes keep equal contrast and hierarchy. A drawing API that cannot take a token may keep a documented fallback.
- A tool surface that is merely `available` is informational, not completed.

## 4. Shared primitives and rhythm

Reuse these before adding a new one.

| Primitive | Home | Use |
|---|---|---|
| `card`, `miniCard` | `modules/team-cards.js` | Section card (`surface-1`, radius 10, pad 10) and nested tile (`surface-2`, radius 8, pad 8) |
| `drawer` | `modules/team-cards.js` | Lazy secondary section with a tile-style header |
| `disclosureCard` | `modules/team-cards.js` | Collapsible card; body built only while open |
| `clippedText` | `modules/team-cards.js` | Any truncating text inside a row |
| `plainExcerpt` | `shell/studio-ui.js` | One-line plain text from Markdown |
| `kvRow`, `metricTile` | `shell/studio-ui.js` | Label/value row (stacks when long) and compact metric |
| `formatDurationClock` | `shell/studio-ui.js` | `MM:SS`; empty when unmeasured |
| `typeBadgeText` | `shell/studio-ui.js` | Uppercase extension badge |
| `usableWidth`, `isWidePane` | `shell/studio-ui.js` | Width gating (`isWidePane` default 860) |

`team-cards.js` also provides `grid`, `tr` (translation with fallback) and `safeFire`. These helpers may be used outside Team.

**Inline role model editor** (`modules/team-role-editor.js`): two rows, identity plus actions above the model line or editor.
Actions: `pencil-line` edits; `check` saves and `outline-undo` cancels; after a save, `outline-undo` beside edit reverts.
Models load only on edit, into `ui.select`; above 20 models from several providers, add a provider filter.
At narrow widths, row text uses `clippedText`.

| Text size | Role |
|---|---|
| 15 | Panel or tab heading |
| 13 | Section title, emphasized metric |
| 12 | Body and values |
| 11 | Labels, supporting text |
| 10 | Micro metadata |

- Radius: 10 cards, 8 tiles (6 for pressable headers). Padding: 10 cards, 8 tiles. Gaps usually 4–10.
- Mono for times, counts and IDs. Semibold marks hierarchy; do not bold everything.
- **Must:** Root columns and cards set `w: "full", minW: 0, clip: true`.
- **Must:** Truncated text in a `ui.row` sits in a `{ grow: 1, shrink: true, minW: 0, clip: true }` wrapper (`clippedText`), never bare `truncate: true`.
- **Must:** No long paths, directory names or joined server lists in badge or button labels. Keep the full value in `help`/`label`.
- **Must:** Graph node cards keep model and effort on their own row, apart from status: the model shrinks, effort does not. Budget for the longest localized status and for zoomed-out card heights.
- Pressable rows need `role`, `focusable`, a real `label` and a visible hover state. Use native controls and host icon names.
- User-facing strings go through localization with identical keys in `en.json` and `tr.json`.

## 5. Data honesty and media discipline

- **Must:** Unmeasured shows `"—"` or is omitted, never `0`. Formatters that return `""` for "not measured" must not be turned into zero. A real measured zero stays `0`.
- **Must:** `Delivered ≠ Integrity ✓ ≠ QA Pass`. A file existing, its hash matching and a QA verdict are separate facts. A selected file is judged by its own QA entry, not the report total; `stale` and `unverified` are not passes.
- **Must:** Speed (latency, tokens per second, duration) is never presented as a quality ranking.
- **Must:** Never fabricate scene labels, codec or fps, scores, success rates, task links or per-alternative risks. Show an honest empty or "Not reported" state.
- **Must:** Strip raw Markdown and HTML comments from excerpts (`plainExcerpt`; split into paragraphs first when breaks matter).
- **Must:** Load media handles outside `render()`, lazily; release them on close. Do not start background work only for appearance.
- Label stale snapshots as stale. Show no controls that do nothing.
- Page or fold long lists; keep the 4 GB VRAM target.

## 6. Adding features and extensions

External plugins use the `oc-studio.studio.v1` contract (`shell/studio-registry.js`). Take the first option that fits:

1. **New file type preview?** `registerPreviewer` (`matches` + `render`).
2. **Action on an asset?** `registerAssetAction`.
3. **Extra facts about a selected target?** `registerInspector`.
4. **Another way to compare two files?** `registerCompareMode`.
5. **Short live status?** `registerStatusProvider` (status strip).
6. **External editor or live tool?** `registerToolSurface` (Live Editors strip).
7. **Keep an asset or worker beside the work?** Pin it in an `inspect` tab with `openInspect`.
8. **Changing Studio itself and it fits an existing workflow?** Add a card, `drawer` or Team sub-view inside the owning tab.
9. **None of these, and it is a distinct recurring workflow?** Only then consider `registerTab`, and justify it under section 7.

A pinned `tab:<id>` inspect target renders a tab registered with `registerTab`, so it also appears in the tab bar. It is not a way to add a pinned-only view.

Extensions use unique `id`s (built-in ids are reserved), dispose their handles, respect `layout`, follow sections 3–5 and tolerate missing data. They receive a curated context, so do not depend on host internals. Callback failures are isolated and may only be logged, so render your own error state. Do not build a second dashboard, state store or orchestration layer to show information Studio already has.

## 7. Evolution and exceptions

This system should improve. A departure is welcome when a real user workflow justifies it, for example a dense comparison needing its own threshold or a new primitive repeated across views.

1. State the workflow problem and why existing primitives do not fit.
2. Prefer extending a shared primitive over copying it. A true one-off may stay local, with a short comment when the reason is not obvious.
3. When a pattern or primitive changes, update the shared code **and this document in the same change**.
4. Check `compact`, `narrow`, `medium` and `wide` widths and both themes. Mock tests do not prove live Desktop layout; report unrun checks as `NOT_RUN`.

Contract tests should protect real invariants: no overflow, honest data, `en`/`tr` key parity, clean module cohesion and valid icons. Do not lock exact pixel values, column counts or tree shapes without a user-visible reason, and update such a test when the design intentionally changes.
