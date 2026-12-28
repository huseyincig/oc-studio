# <img src="docs/assets/logo.svg" alt="OC-Studio" width="36" align="absmiddle" /> OC-Studio

[![npm version](https://img.shields.io/npm/v/oc-studio?color=cb3837&logo=npm&logoColor=white)](https://www.npmjs.com/package/oc-studio)
[![npm downloads](https://img.shields.io/npm/dm/oc-studio?color=blue&logo=npm&logoColor=white)](https://www.npmjs.com/package/oc-studio)
[![OpenCode: V2 (>=2.6.0)](https://img.shields.io/badge/OpenCode-V2%20(%3E%3D2.6.0)-10b981?logo=terminal&logoColor=white)](https://opencode.ai)
[![Host baseline: v2.6.7 verified](https://img.shields.io/badge/Host%20baseline-v2.6.7%20verified-10b981?logo=checkmarx&logoColor=white)](#verification--live-acceptance)
[![Rune GUI: contract 1.23](https://img.shields.io/badge/Rune%20GUI-contract%201.23-8b5cf6)](packages/oc-studio/gui-experimental/plugin.toml)
[![Tests: 4,607 Passing](https://img.shields.io/badge/Tests-4607%20Passing-339933?logo=githubactions&logoColor=white)](#verification--live-acceptance)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933?logo=nodedotjs&logoColor=white)](packages/oc-studio/package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178c6?logo=typescript&logoColor=white)](packages/oc-studio/tsconfig.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

[Verification](#verification--live-acceptance) · [Highlights](#key-highlights) · [Installation](#installation) · [Rune Desktop Studio](#rune-desktop-studio) · [Roles & Skills](#agency-roles-creative-lab--skills) · [MCP Servers & Tools](#bundled-local-mcp-servers--production-tools) · [Architecture](#architecture--production-lifecycle) · [Configuration & Security](#configuration--security) · [Validation](#validation-testing--packaging) · [License](#license) · [Türkçe](README.tr.md) · [Changelog](CHANGELOG.md)

OC-Studio is a native OpenCode V2 multi-agent media production studio shipped as a single npm package (`oc-studio`): six agency roles coordinated by a Creative Director, an independent Creative Lab for creative need or risk (Council, Enhance, or Review), a native Rune Desktop Studio for previewing and comparing campaign work, 14 bundled methodology skills, and 4 bundled local MCP servers (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`) with 16 MCP skills. External creative applications remain optional local installs wired by `/oc-doctor`.

It is built for 4 GB VRAM machines: free/local tools are first-class, no local LLM or paid external media API is ever required, and heavy or optional tools (`tesseract`, `ema-lightning`, `seslen-tts`, `antv-infographic`) are never required and are never installed silently: they arrive only through a doctor setup you start or an explicit request. Hardware- and language-aware setup, declarative upstream pins, and a Turkish voiceover pipeline with local CMUdict pronunciation keep repeatable brief-to-deliverable work reproducible across Windows, Linux, and macOS.

## Verification & Live Acceptance

![OC-Studio v0.2.5 automated and Ubuntu live verification, with the v0.2.3 cross-OS live baseline](docs/assets/verification-overview.svg)

> **Verified 28 December 2026** on OpenCode `v2.6.7` with Rune Desktop GUI `contract = "1.23"`: **4,607 passed / 3 skipped / 0 failed automated tests across 205 files in all 5 workspaces** (`oc-studio@0.2.5`, npm-only — no GitHub Release), **23 / 23 package-verification targets** (`scripts/check-package.mjs`), and EN/TR locale parity at **685 keys**. Live Native Rune Desktop GUI verification for `0.2.5` on Ubuntu: `--tour deep` 30/30 and `--tour editors` 2/2 PASS (**Open Embedded** opens the MakeMyClip Editor in OpenCode Desktop's native Browser tab, with no external browser). Honestly **NOT_RUN** for `0.2.5`: the populated archived Creative Lab **Previous meetings** view on live Desktop, live natural-prompt Creative Lab / OpenCode Browse runs on the updated skills, live Windows/macOS Desktop GUI, the live update button against a newer published npm version, paid cloud APIs, and commercial-use clearance of third-party stock assets. The full 3-OS host/Desktop baseline was last run for `0.2.3` on Ubuntu, macOS, and Windows (pre-release commit `754f7c1`): `oc_doctor` `29/29 ok` on all 3 OSes (0 missing, 0 warnings); live binary checks of GIMP 3.2.2 `curves_spline` (Ubuntu), Inkscape 1.4.3/1.4.4 bitmap tracing (Ubuntu/macOS), and `.ass` caption checks with offline Turkish `seslen-tts` audio (Windows); natural-prompt Adaptive Briefing and production runs 3/3 PASS (clear direct brief, vague request with opt-out, and missing price/date with a warm-session revision); and live Native Rune Desktop GUI tours (`--tour deep`) on Ubuntu (30/30) and Windows Turkish UI (23/23). Honestly **NOT_RUN** in that `0.2.3` run: Windows deep-tour frames 24–30 (scroll alignment), interactive live Desktop GUI on macOS, the live interactive Krita window `reload_document` close test, paid cloud TTS/media APIs, and commercial-use clearance of third-party stock assets. Full release history: [CHANGELOG.md](CHANGELOG.md).

## Key Highlights

- **Single npm package** — `oc-studio@0.2.5` bundles the server plugin, RPC surface, Rune Desktop Studio, 6 roles, 14 skills, and 4 MCP servers (50 tools); no separate MCP npm packages. All 4 MCP servers and all 30 bundled skills (14 agency + 16 MCP) register in memory from the loaded package (`ctx.mcp.transform` + `ctx.skill.transform`) — zero static npm-cache paths in `opencode.jsonc`, so `opencode plugin update` is completely upgrade-proof, while user `opencode.json` overrides and user `.opencode/skills/*` still win.
- **Creative Lab council** — blind multi-model ideation, anonymized critique, and a Pareto `concepts.md` frontier before production, plus Enhance for weak drafts and Review for one risky artifact; settled or technical requests skip it. Skill isolation is bidirectional and fail-closed: `oc-creative-lab` is chair-only, `oc-creative-ideation` / `oc-creative-critique` are seat-round-only across `skill` and `oc_delegate` (canonicalized, non-bypassable by `extraAllowed`), and an unidentified or ambiguous seat round is refused.
- **Adaptive Creative Briefing** — clear direct briefs proceed without unnecessary interviews, vague requests get concise recommendations with an opt-out, missing critical facts are asked in plain text, and revisions skip re-briefing; QA covers `Technical`, `Fidelity`, `Craft`, and `Impact`.
- **Natural-prompt routing** — a compact Natural Intent -> Role + `skills[]` table in `creative-director.md`, with symmetric MakeMyClip-first / HyperFrames / FFmpeg (`loudnorm` single pass) / Inkscape / GIMP / Krita / Seslen TTS (`--sesler`) / Code Mode `search("<server>")` discovery across all 6 agency prompts, 10 agency skills/references, and 4 MCP core skills, plus a single-pass Whisper alignment guardrail (trim dead air first with `clip timeline silence`, one transcription pass, direct transcript/SRT typo fixes).
- **Live revision steering** — fit active child sessions are steered in place via `delivery: "steer"` (per-key FIFO queueing, positive identity checks, Creative Lab seat blocks, liveness re-checks) instead of spawning duplicate same-role workers; live-verified on OpenCode `v2.6.7 serve`.
- **Native Rune Studio** — Team (`Ekip`) as the first/default tab, Preview, Compare with Before/After curtain, Assets, Inspect, and live HyperFrames/MakeMyClip editors, with a Creative Lab visual mockup grid, carousel/revision filmstrip, an expandable Campaign Continuity & Recovery drawer, per-model+variant telemetry with a Pareto speed scatter, zero-disk FFmpeg video poster frames, distinct QA vs integrity vs delivery badges, 2×2 carousel/series collages, a conditional composer attention pill (`studio-attention`), and a **Live Editors** strip with distinct semantic status dots, borders, and responsive short labels across all 5 states at `320 / 380 / 520px`, with the Model Usage card aggregating all models by default (per-model click toggle) and the Creative Director included in the Worker Status ring and table; EN/TR locale parity (**685 keys**).
- **Local-first toolchain** — Inkscape, GIMP 3, Krita 5+, Pixabay, HyperFrames (pinned upstream), MakeMyClip, FFmpeg/ffprobe, PySceneDetect, and central `whisper.cpp`; 4 GB VRAM friendly, zero API keys required for the core path.
- **Hardware- & language-aware `/oc-doctor`** — running it installs or fixes all pending, missing, or outdated core and optional tools directly, declarative `upstream-manifest.json` pins with SHA-256 verification, no silent background updates. The only interactive question is whether to keep your role models or apply the recommended preset (keeping or dismissing still applies the tool fixes), and the doctor is upgrade-aware: it refreshes drifted `studio-isolation` policies and reports models missing from the live catalog or drifted from the current preset. Two-layer isolation is opt-in: the explicit-only `studio-isolation` doctor target writes project `skill.use` / `mcp.use` policies, and `global.skillScope` (`"all"` by default) can gate studio roles to studio skills at runtime.
- **Turkish voiceover** — `seslen-tts` / `edge-tts` chain with central `whisper.cpp` captions and a local CMUdict pronunciation dictionary; the `seslen-tts` doctor target pre-warms its ~330 MB Turkish voice weights (download-only) at install.
- **Safe delegation** — Worker Watchdog with real-progress/loop detection, single-hop model fallback with cross-provider Director failover and cooldown recovery, restart reconciliation with child re-adoption and compaction continuity, cooperative `file-write-lease` write-conflict protection, live token/TTFT/TPS telemetry, and session effort via `/oc-effort` (for example `/oc-effort low`).

## Installation

**Prerequisites:** OpenCode V2 (`>=2.6.0 <3`; verified `v2.6.7`, peer `@opencode/plugin >=2.6.0 <3`) and Node.js on `PATH` in three tiers, matching `upstream-manifest.json`: **Node `>=20`** for the OC-Studio plugin core and the 4 bundled MCP servers (`/oc-doctor` invokes them via `node`), **Node `>=22.19`** for HyperFrames, and **Node `>=24`** for MakeMyClip Editor. Install the highest tier for the features you use; core-only work runs at `>=20`. External applications (Inkscape, GIMP, Krita, and so on) are local installs the doctor can offer to set up.

### 1. Install from npm (recommended)

Add the plugin with `opencode plugin add oc-studio`, or declare it in `~/.config/opencode/opencode.json` (honoring `XDG_CONFIG_HOME`) or a project’s `.opencode/opencode.json` — bare `"oc-studio"` for the latest release, or pinned `"oc-studio@0.2.5"`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["oc-studio"]
}
```

Reload OpenCode Desktop (approve `gui-experimental` in **Settings › Extensions › Plugins** if prompted), then run `/oc-doctor` in a session: it detects your hardware and installs or fixes pending, missing, or outdated core and optional tools directly, without asking. The bundled `oc-inkscape` / `oc-gimp` / `oc-krita` / `oc-pixabay` servers and all 30 bundled skills are registered in memory from the loaded package (`ctx.mcp.transform` + `ctx.skill.transform`), so no static npm-cache paths are written to `opencode.jsonc` and `opencode plugin update` stays upgrade-proof; user `opencode.json` overrides (for example `disabled: true` or a custom `PIXABAY_API_KEY`) and user `.opencode/skills/*` still win automatically. `/oc-doctor` also installs Krita’s bundled PyKrita bridge, and safely removes any stale `0.1.0` static cache entries while preserving custom user keys/env/overrides. Fixes run through `oc_doctor_apply` (available in primary sessions including `build` and `creative-director`). The only interactive question (native `question` tool) appears when your role models differ from, or are missing, the recommended preset: keep your current models or apply the preset (replacement of customized models is disclosed); keeping them, or dismissing the question, still applies all tool installs and updates. A direct `oc_doctor` check is read-only by itself and applies tools only when you asked to set up, fix, or update; `studio-isolation` is added only on explicit request. Re-run `/oc-doctor` after any install before tool-dependent work.

**Optional signed-in browsing:** OpenCode Desktop's built-in Browser can import your local browser sign-ins. [OpenCode Browse](https://opencode.ai/product/browse) is an optional external MCP you install yourself; `studio-isolation` already permits it, OC-Studio never requires it, and the doctor never installs it.

Manage the installation with `opencode plugin list`, `opencode plugin check` (checks npm for updates; skips local paths and exact pins), and `opencode plugin update`.

### 2. Development checkout (contributors)

```bash
git clone https://github.com/huseyincig/oc-studio
cd oc-studio
npm ci && npm run verify
```

Register the local package instead with a `file:///` URL (forward slashes on Windows), e.g. `"plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]`, then build after editing `src/` (`npm run build --workspace=packages/oc-studio`) and reload the server. Prebuilt `packages/oc-studio/dist/` artifacts are tracked in git, so a fresh checkout loads directly.

## Rune Desktop Studio

The native Rune Desktop Studio (`gui-experimental/`, `plugin.toml` `contract = "1.23"`) is the review surface for campaign work inside OpenCode Desktop, built on a unified [Sidebar Design System](packages/oc-studio/gui-experimental/DESIGN-SYSTEM.md) with `ffprobe`-verified FPS/codec metadata, `shots.json` Storyboard support, and Creative Lab decision comparison:

- **Preview** — inspect a single deliverable at its intended aspect ratio, with session media for quick handoff, a carousel/revision filmstrip, and zero-disk FFmpeg video poster frames (`<= 48 KB` JPEG); distinct corner badges separate QA approval (`QA Pass` / `QA Fail` / `QA Incomplete`) from hash integrity (`Integrity ✓`), delivery receipt (`Delivered`), and stale state.
- **Compare** — Split Compare of two versions (or a deliverable against a brief/reference) plus a Before/After curtain for revision diffs.
- **Assets** — workspace assets by project, with Research captures, icon badges, 2×2 carousel/series collage grouping, and masters in `projects/<id>/sources/` paired with their exports automatically.
- **Team** — the first/default tab (`Ekip`): the configured agency at a glance with Overview Donut, Canvas Flow Graph (including narrow band-wrapped mode), Horizontal Timeline with `fallback` / `retry` / `compaction` / `interrupted` markers, Creative Lab seat status with a visual mockup grid, worker produced-artifact previews, an expandable Campaign Continuity & Recovery drawer, Provider Wait & Cooldown progress bars with idle expiry redraw, multi-session fallbacks, and a per-model+variant telemetry table with Pareto speed scatter (including Creative Lab seats; `—` for unmeasured metrics, never quality rankings), plus the Queue of delegated work. Its Overview also shows a compact 2×2 Resource Gate grid (Heavy jobs, Krita bridge, Static jobs, Queue) with an active file-write lease indicator, in narrow and wide sidebars; a conditional composer attention pill (`studio-attention`) surfaces work needing attention.
- **Inspect** — per-asset / per-worker / per-tab detail panels for session-owned state.
- **Live Editors** — HyperFrames compositions and MakeMyClip timelines previewed in place (Desktop side Browser) before export; the Live Editors strip (`tools-bar.js`) shows distinct semantic status dots, borders, and responsive short labels across all 5 states (`running` green, `available` blue/`accent`, `stopped` / `noComposition` neutral gray, `unavailable` orange/`warning`) at narrow/medium/wide widths (`320 / 380 / 520px`); Live Editor embeds are preserved across transient empty refresh URLs.
- **EN/TR parity** — `locales/en.json` and `locales/tr.json` keep identical key sets (**685 keys**); every status and counter reflects real backend/file state.

## Agency Roles, Creative Lab & Skills

| Role | Responsibility |
| --- | --- |
| `creative-director` | Primary coordinator: brief intake, `oc_delegate` planning (sequential/parallel, explicit effort), Creative Lab chairing, synthesis, previews |
| `brand-strategist` | Client/competitor/social research, audience insight, brand memory, campaign strategy and creative brief |
| `copywriter` | Hooks, scripts, ad copy, captions, social posts and carousels, brand voice |
| `art-director` | Static design, Inkscape/GIMP/Krita visuals, carousels, photo editing, infographics |
| `motion-designer` | HyperFrames motion graphics, MakeMyClip/FFmpeg editing, audio and voiceover |
| `brand-guardian` | Visual/text/brand/technical QA and delivery sign-off |

All six roles default to `balanced` effort (`low` / `balanced` / `deep` per delegation, overridable by session locks and `#variant` pins). Each role supports a primary model plus a single-hop `fallback` (with cross-provider Director failover, single-hop primary+fallback discipline, and cooldown recovery); user-owned assignments, custom roles and effort locks are never mutated silently. `oc_delegate` accepts up to 5 `skills` per delegation. Orchestration resilience covers restart reconciliation with child re-adoption, compaction continuity, cooperative `file-write-lease` write-conflict protection, and live token/TTFT/TPS telemetry.

**Creative Lab (independent council).** For creative need or risk the Creative Director chairs blind, parallel seats (read-only `creative-lab-seat`, never final production): independent ideation with named cliché anti-goals, mechanism deduplication, anonymized critique, and a Pareto frontier in `projects/YYYY-MM-DD-slug/concepts.md`, followed by an approval gate and `storyboard.md` handoff. Enhance runs two blind ideation seats on a supplied weak draft, and Review runs one fresh critique seat on a single artifact. Quorum is at least 2 usable seats; below 2 distinct models it runs a labelled single-model divergent pass instead of claiming a multi-model council. Settled or purely technical requests skip it. Method: `oc-creative-lab`, `oc-creative-ideation`, `oc-creative-critique`. Skill isolation is bidirectional and fail-closed: `oc-creative-lab` is chair-only, `oc-creative-ideation` is ideation-seat-only, and `oc-creative-critique` is critique-seat-only, enforced across `skill` and `oc_delegate`, case/namespace-canonicalized, and non-bypassable by `extraAllowed`; seats whose round is unidentified or ambiguous fail closed, and direct native `subagent` launches of `creative-lab-seat` are blocked.

**14 bundled skills** (`packages/oc-studio/skills/`, role-agnostic): `oc-creative-direction`, `oc-creative-lab`, `oc-creative-ideation`, `oc-creative-critique`, `oc-brand-strategy-research`, `oc-social-growth-research`, `oc-scene-analysis`, `oc-advertising-copywriting`, `oc-art-direction-design`, `oc-local-image-prep`, `oc-motion-video-production`, `oc-ffmpeg-production`, `oc-voiceover-captions`, `oc-brand-guardian-qa`.

Work is organized in the 3-layer workspace: optional read-only `global.sharedLibraryDir` → the client/channel session workspace (durable `brand/` memory at the root; open this root, not a campaign subfolder) → `projects/YYYY-MM-DD-slug/` per campaign. Simple one-off tasks need no scaffolding; `/oc-init` initializes `brand/`, `assets/`, and `projects/` in the current workspace (for example `/oc-init Yuvana`), `/oc-client` creates a new ASCII-safe client subfolder with the same layout (for example `/oc-client Mis Süt`), and `oc_client_init` can do either when asked in natural language.

## Bundled Local MCP Servers & Production Tools

The four MCP servers are **bundled inside the single `oc-studio` npm package** — they are not separate npm packages. They (and all 30 bundled skills: 14 agency + 16 MCP) are registered in memory from the loaded package via `ctx.mcp.transform` + `ctx.skill.transform`, resolving `node_modules/oc-studio/mcps/oc-<name>/dist/index.js` for npm installs or `mcps/oc-<name>/dist/index.js` from a checkout at runtime — no static paths in `opencode.jsonc`; Node.js `>=20` on `PATH` runs them. User `opencode.json` entries still win (for example `disabled: true` or a custom `PIXABAY_API_KEY`), and the manual `opencode.json` snippets in [mcps/README.md](mcps/README.md) remain the contributor/development option. `/oc-doctor` only detects and safely removes stale `0.1.0` static cache entries on upgrade, preserving custom user keys/env/overrides.

| Server | Tools | MCP skills | Local tool |
| --- | --- | --- | --- |
| `oc-inkscape` | 14 | 5 (core loop, social/ads, logo/brand, typography, visual polish) | Inkscape 1.4.x/1.5+ (vector, logo, print, PDF) |
| `oc-gimp` | 14 | 5 (core loop, masks/compositing, color/retouch, typography/social, export critique) | GIMP 3.x (photo retouch, compositing, masks) |
| `oc-krita` | 14 | 5 (core loop, illustration/painting, concept art, vector text, animation/color) | Krita 5+ (`major >= 5`; 6+ for live-verified native-stroke experiments), offline `.kra` + authenticated loopback PyKrita bridge |
| `oc-pixabay` | 8 | 1 (`oc-pixabay-stock`) | Pixabay API (stock photos/illustrations/vectors/B-roll, 24h cache, attribution ledger) |

Total: **50 MCP tools + 16 MCP skills**, zero runtime dependencies.

Plugin production tools: `oc_delegate` (role delegation with effort and skills), `oc_doctor` / `oc_doctor_apply` (read-only environment check / batch installs and fixes), `oc_client_init` (workspace or client-folder setup from natural language; available to the director and primary sessions, blocked for delegated studio subagents and Creative Lab seats; use `mode: "current"` for the active workspace root or `mode: "subfolder"` with `clientName` for a new client folder), `oc_fonts` (keyless font search/install with real `checkText` glyph checks), `oc_icons` (keyless Lucide SVGs), `oc_infographic` (offline AntV infographics), and `oc_qa_check` (technical delivery QA with SHA-256 proofs). Slash commands (5): `/oc-studio` (opens the right-side OC-Studio panel), `/oc-doctor` (environment, hardware, and wiring check that installs or fixes pending tools), `/oc-init` (initializes `brand/`, `assets/`, and `projects/` in the current workspace; for example `/oc-init Yuvana`), `/oc-client` (creates a new ASCII-safe client subfolder with `brand/`, `assets/`, and `projects/`; for example `/oc-client Mis Süt`), and `/oc-effort` (sets or inspects session effort as `low`, `balanced`, `deep`, or `auto`; for example `/oc-effort low`). The Desktop Command Palette registers only `Open OC-Studio` (`/oc-studio`) and `OC-Studio: Paste clipboard image`; the former palette effort commands were removed.

Upstream tools are used directly, never forked: HyperFrames (version pinned in `upstream-manifest.json`, refresh with `npx hyperframes skills update`), MakeMyClip Editor (`@makemyclip/editor`, Node >= 24, reusing system FFmpeg and the central `whisper.cpp`), and system FFmpeg/ffprobe guided by `oc-ffmpeg-production`. PySceneDetect (`scenedetect-headless`) and `rembg` run CPU-only in doctor-managed isolated environments (when `uv` is missing, `oc_doctor_apply` auto-installs the SHA-256-pinned `uv 0.14.0` fast isolated Python manager first for `seslen-tts`, `edge-tts`, `rembg`, `scenedetect`, and Linux `yt-dlp`, falling back to `pipx` / system Python if the `uv` install is unavailable), while `realesrgan-ncnn-vulkan` uses a Vulkan GPU (≤ 4 GB VRAM) with GIMP scaling fallback.

## Architecture & Production Lifecycle

```mermaid
flowchart LR
  U[User] --> CD[Creative Director]
  CD --> CL[Creative Lab Council - blind seats]
  CD --> SP[Specialists - strategist, copywriter, art director, motion designer, guardian]
  SP --> MCP[Bundled MCPs - 50 tools]
  SP --> LT[Local Tools - HyperFrames, MakeMyClip, FFmpeg]
  MCP --> APP[Local apps - Inkscape, GIMP, Krita, Pixabay, Browser]
  CD --> GUI[Rune Desktop Studio - contract 1.23]
  GUI --> U
```

The server plugin (`.` / `./server`), RPC surface (`./rpc`), and Rune GUI (`./gui-experimental`, publishing `oc-studio.studio.v1` with fallback `oc-studio.studio`) stay separate entrypoints with bounded lifecycle and single ownership. Production runs brief → research/brand memory → Creative Lab (on creative need or risk) → specialist production via MCPs and local tools → `oc_qa_check` and Brand Guardian review → Studio preview and delivery sign-off.

Repository layout (contributors): root `package.json` (npm workspaces `packages/*` + `mcps/*`, excluding `mcps/_template`), `packages/oc-studio/` (`src/`, `prompts/`, `skills/`, `gui-experimental/`, `tests/`), `mcps/` (`README.md` contract, `_template/` starter, `oc-inkscape|oc-gimp|oc-krita|oc-pixabay` servers + skills), and [CHANGELOG.md](CHANGELOG.md).

## Configuration & Security

`oc-studio.json` resolves in layers (later wins): bundled defaults (`src/config.ts`) → user level (`$XDG_CONFIG_HOME/opencode/oc-studio.json` or `~/.config/opencode/oc-studio.json`; Windows `%APPDATA%` fallback only if the primary file is absent) → project (`.opencode/oc-studio.json`, else `<workspace>/oc-studio.json`) → plugin options. Two top-level objects: `global` and `roles` (keyed by role ID, not an array).

- `global` keys: `defaultEffort` (`auto` global; each role defaults to `balanced`), `directorId`, `assetDirs` (default `["assets","outputs","exports","deliverables","brand","projects"]`), `sharedLibraryDir` (optional, read-only metadata — never scanned, never an MCP write boundary), `productionLanguages`, `hardware` (`profile`, `preferredVideoEncoder`, `realesrganTileSize`, plus `maxHeavyConcurrentJobs` 1–8, `whisperThreads` 1–32, `hyperframesConcurrency` 1–8, and `maxParallelStaticJobs` 1–8 overrides; `maxParallelStaticJobs` defaults to `compact: 2`, `standard: 3`, `workstation: 3–4` on a high-core workstation with >= 16 threads and >= 23 GiB RAM). `hyperframesConcurrency` is a machine-wide total divided safely across concurrent motion jobs — each job receives a launch-order-independent `[Hardware]` HyperFrames share under the director's `[Hardware budget]` directive — not a per-job allowance. The Automatic Resource Gate enforces this budget at execution time: heavy shell commands queue FIFO up to `maxHeavyConcurrentJobs` and live `oc-krita` `doc_*` bridge calls are serialized in a single FIFO slot, while lightweight shell commands and `krita_status` / `krita_bridge_setup` stay ungated; queued sessions are exempt from Watchdog stall handling while they wait (`setResourceWait`), and live gate state streams to the GUI via `resourceGate.updated`. `watchdog` (`enabled`, `checkIntervalMs`, `silentWarnMs`, `graceAfterNudgeMs`, `activeToolMultiplier`, `maxIdenticalToolCalls`, `maxRepeatedClauses`, `maxInterruptAttempts` 1–5, `maxAlternationRepeats` 2–10), `creativeLab` (`models`, `variantsByModel`), `toolSurfaces` (launch/list timeouts, `maxManagedClipProcesses`), `qa` (`totalTimeoutMs`), `fallback` (rate-limit/transient/deprecated cooldowns).
- `roles.*` keys: `mode`, `model`, `defaultEffort`, `variantsByEffort`, `fallback` (single hop `{model, variantsByEffort}` or `null`; used when the primary is missing/cooling down, never after auth/quota/payment errors), `promptFile`, `defaultSkills`, `disabled`, `permissions`, plus optional `name`, `description`, `instructions`. Bundled MCP servers and skills register in memory (`ctx.mcp.transform` + `ctx.skill.transform`), not in `oc-studio.json`; any user `opencode.json` `mcp` entry still wins over the bundled default.
- `global.skillScope` (optional; default `"all"`): `{ mode: "all" | "studio", extraAllowed?: string[] }`. In `"studio"` mode only studio roles are gated at runtime — `skill` calls and `oc_delegate` skill lists may use `oc-*` skills, HyperFrames/MakeMyClip studio skills, the role’s `defaultSkills`, and `extraAllowed` ids; other agents are never restricted. Creative Lab skill isolation is bidirectional and fail-closed on top of `skillScope`: `oc-creative-lab` is chair-only, `oc-creative-ideation` is ideation-seat-only, and `oc-creative-critique` is critique-seat-only, enforced across `skill` and `oc_delegate`, case/namespace-canonicalized, and non-bypassable by `extraAllowed`, with unidentified or ambiguous seat rounds refused and direct native `subagent` launches of `creative-lab-seat` blocked. For project-wide hiding of foreign skills/MCPs, the explicit-only `studio-isolation` doctor target (never in `"all"`) writes last-match-wins `skill.use` / `mcp.use` policies into the project `.opencode/opencode.json` only — never the global config and never a blanket `plugin.use` deny; add a manual `"-<plugin-id>"` exclusion if you want to disable one specific foreign plugin. On upgrade, `/oc-doctor` detects drifted project policies (an older managed block missing current allow patterns) and refreshes the missing patterns in place after the managed `*` deny, so later user rules still win.
- **OpenCode Go preset:** [`examples/oc-studio.opencode-go.json`](packages/oc-studio/examples/oc-studio.opencode-go.json) is the directly copyable recommended preset (also offered by the explicit-only `oc-studio-models` doctor target). Migration note: roles that already have a model are never auto-upgraded by default — copy `model` / `variantsByEffort` / `fallback` / `global.creativeLab` from the preset manually, or remove those keys and apply `oc-studio-models` again. To explicitly replace already-configured models with the current preset, call `oc_doctor_apply` with `targets: ["oc-studio-models"]` and `overwriteModels: true` (`"all"` is not enough); this is layer-aware (pass `scope: "project"` when project overrides differ from the global file), preserves an explicit `null` fallback and custom roles, and the doctor reports configured models missing from the live catalog and neutral preset drift before you decide. Full defaults: [`examples/oc-studio.example.json`](packages/oc-studio/examples/oc-studio.example.json).

Trust boundaries: workspace containment with symlink-escape guards on every file path; subprocesses via `shell: false` and explicit `argv`; HTTPS-only downloads with host allowlists, byte caps, redirect limits and SHA-256 verification (`GITHUB_TOKEN` only to `api.github.com`); Creative Lab seats are read-only and blind to production files; secrets are scrubbed from tool output; auth/quota/permission failures fail closed (no fallback, no silent install). Details: [packages/oc-studio/README.md](packages/oc-studio/README.md), [mcps/README.md](mcps/README.md).

## Validation, Testing & Packaging

`npm run verify` runs all 8 checks in sequence:

1. `typecheck` — TypeScript across workspaces
2. `typecheck:gui` — Rune Desktop Studio surface
3. `build` — workspace builds plus the 4 MCP bundles
4. `test` — all workspace test suites (4,607 passed / 3 skipped / 0 failed across 205 files in all 5 workspaces; live natural-prompt and `oc_doctor` runs were last executed across Ubuntu, macOS, and Windows for `0.2.3`; `0.2.5` live coverage is the Ubuntu Desktop GUI only)
5. `check:prompts` — prompt structure checks, with non-blocking size telemetry
6. `check:package` — declared exports/files ship correctly (23 / 23 targets for `0.2.5`)
7. `check:secrets` — secret hygiene
8. `check:repo` — repository hygiene, terminology, EN/TR locale parity

Also run `npm run check:upstream` for manifest drift, and release-gate with `npm run release:check` / `npm pack --dry-run --workspace=packages/oc-studio` before publishing (see [CHANGELOG.md](CHANGELOG.md)). Source modules are sized by cohesion, not a hard line cap (`<=300` lines ideal, `301-500` watch, `501-1000` split candidate if responsibilities diverge, `1001+` priority split; a cohesive module is never split mechanically), and skills follow Agent Skills Progressive Disclosure. Compiled `dist/` is tracked in git and kept in sync. Passing unit/mock tests never proves live Desktop layout — unrun live checks are reported as `NOT_RUN`.

## License

[MIT](LICENSE)
