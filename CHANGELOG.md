# Changelog

All notable changes to **OC-Studio** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `oc-gimp`: `dodge_burn`, `smudge_stroke`, and `airbrush_stroke` paint strokes, plus vector path support with `import_svg_path`, `stroke_path`, and `path_to_selection`.
- `oc-inkscape`: `create_mesh_gradient`, `reorder_page`, and `pages_png` per-page PNG export.
- `oc-krita`: textured `charcoal`, `watercolor`, `dry_brush`, and `ink` brush tips; `add_keyframe`, `duplicate_keyframe`, `remove_keyframe`, and `toggle_onion_skin` animation ops that fail closed instead of reporting unverified keyframe success (onion skin state is reported as unverified); and `add_transform_mask`.

### Changed

- Updated upstream pins: `hyperframes` `0.10.85` and `katex` `0.19.8`.

### Fixed

- `oc-gimp`: batch runs bound GIMP's processor count to prevent GIMP 3.2 OOM kills on compact hosts, and reuse a cached batch `gimprc` to avoid repeated plugin scans.
- `oc-krita`: PNG exports keep their sRGB tag across bridge, CLI, layer, and sequence exports.
- Rune Desktop GUI: `Agency hierarchy` Graph cards no longer clip status or effort with Turkish labels, including zoomed-out cards.

## [0.2.10] - 2027-01-01

Thirteenth npm release of OC-Studio as a single package (`oc-studio@0.2.10`, npm-only; no GitHub Release) for OpenCode `>=2.6.0 <3` (host baseline `v2.7.0`) with Rune Desktop GUI contract `1.23`, with **6,952 passed / 3 skipped / 0 failed automated tests across all 5 workspaces** (`oc-studio` 5,988; `oc-inkscape` 413; `oc-gimp` 279; `oc-krita` 224; `oc-pixabay` 48). `npm run release:check` passed: 25 package-verification targets with 0 errors, 0 `check:secrets` findings, 0 `check:repo` errors, and a clean `npm pack --dry-run`.

A targeted live headless check on Ubuntu, macOS, and Windows (vector cutaway, QA receipt, and `compare_sheet`) passed on `f3ad6f1`. Still `NOT_RUN` for `0.2.10`: live Desktop GUI, a full live 3-OS production campaign, live OpenCode catalog `modelProfile` apply, and human audio listening (`Listening check: NOT_RUN`).

Inventory: 10 built-in plugin tools, 4 bundled local MCP servers (53 tools: 17 Inkscape, 14 GIMP, 14 Krita, 8 Pixabay), and 30 bundled skills (14 agency + 16 MCP).

### Added

- `oc-inkscape` `doc_trace_silhouette`: a single-contour silhouette guide traced from alpha or the corner background, automatically stripped from exports.
- `oc-inkscape` `doc_render_preview` inputs `referenceRegion` and `referenceCrop`.
- `oc-inkscape` SVG export audits measured with real Inkscape bounding boxes, saved as SHA-256 receipts (`.oc-inkscape/export-audits/<sha256>.json`). They report `text_leader_overlap` (aware of paint order, pill covers, and underlines), `text_container_overflow`, and callout-focused `leader_leader_crossing` issues within bounded work budgets.
- `oc_qa_proof`, a visual evidence tool with contact sheets, aspect-preserving letterboxed `compare_sheet` output reporting `fittedCoverage`, detail crops, alpha matte, safe-zone overlay, and SVG audit modes.
- OpenPencil master lineage checks for `.fig` / `.pen` sources and their exports.
- `graphic-design-craft.md` and `illustration-and-form-craft.md` craft references.

### Changed

- PNG exports embed an sRGB chunk (`oc-inkscape`, `oc-krita`), and the `oc-gimp` / `oc-krita` graphics tools are upgraded, including 16-bit PNG inspection in `oc-krita`.
- `oc_qa_check` reads the `oc-inkscape` export-audit receipt that matches a file's SHA-256: audit errors become blockers, and unreadable or incomplete receipts yield `incomplete`.
- `oc_delegate` tracks project-scoped production reference images (including spaced Turkish and Windows paths, with lexical containment checked before `statSync`) and forwards them to `brand-guardian`; `oc_qa_check` fills `references[]` in `qa-report.json`.
- Reference-led QA requires a `compare_sheet` or an explicit `referenceCompareReason` (8+ characters). When a deliverable changes, stale comparison proofs and reasons move to `previousProofs` / `previousVerdict`.
- Refined `adaptive-production-routes.md`, and hardened the `creative-director`, `art-director`, and `brand-guardian` prompts: reference lock, user spelling precedence, full-image re-check authority, and a non-embedded guide workflow.
- Distilled video, cinematic, research, and Earshot craft guidance.
- The Inspector shows loaded skills in one unified display.
- Hardened the `yt-dlp` doctor floor (EJS / Node.js runtime and security requirements) and Resource Gate coverage.
- Updated upstream component pins in `upstream-manifest.json`, including `hyperframes` `0.10.84` and `katex` `0.19.6`.

### Fixed

- `oc-krita` PyKrita bridge: `QUuid` values serialize correctly under PyQt6.

## [0.2.9] - 2026-12-30

Twelfth npm release of OC-Studio as a single package (`oc-studio@0.2.9`, npm-only; no GitHub Release) for OpenCode `>=2.6.0 <3` (verified for `v2.7.0`) with Rune Desktop GUI contract `1.23`, with **5,991 passed / 3 skipped / 0 failed automated tests across 235 files in 5 workspaces** (`oc-studio` 189 files / 5,423 passed; `oc-gimp` 11 files / 151 passed, 1 skipped; `oc-inkscape` 15 files / 211 passed, 1 skipped; `oc-krita` 16 files / 158 passed, 1 skipped; `oc-pixabay` 4 files / 48 passed) and **25 / 25 package-verification targets passing** (`scripts/check-package.mjs`), EN/TR locale parity at **706 keys**, 0 `check:secrets` findings, and 0 `check:repo` errors.

Honest `NOT_RUN` on the final `0.2.9` HEAD: automated live VM Desktop GUI deep tour (the Ubuntu GUI harness still targets the OpenCode `v2.6.7` pane layout, which predates the `v2.7.0` multi-plugin launcher), live 3-OS production re-run after `4e8813e`, live OpenCode catalog `modelProfile` apply, and human audio listening (`Listening check: NOT_RUN`).

### Added

- **Inline Agency Role models (Rune Desktop Team tab):** each role shows its model and can change it in place through the `listModels` (with `totalCount` / `truncated`) and `setRoleModel` RPCs. The write goes to the config layer in effect (a project `oc-studio.json` that sets the role's model, otherwise the global one), roles pinned in OpenCode plugin options are refused, and effort variants are reconciled with the new model.
- **1-step undo:** `setRoleModel` with `revert: true` (reported through `canRevert` / `reverted`) restores the server's snapshot of the previous setting, including `"Session default"`, `#variant` pins, and custom `variantsByEffort`, and refuses to overwrite a later external edit.
- **Safer config writes:** role model changes and the Doctor's `applyOcStudioModels` share a per-path config write lock, atomic writes are protected against short writes, and `loadConfig` rejects reserved prototype names as role IDs.

### Fixed

- **Live primary-agent status (Rune Desktop Team tab):** the session's primary agent (`creative-director`, `build`, `plan`, or a custom primary agent) is now tracked in Active Workers, the Worker Status donut, the Team tab badge, and the Graph strictly while busy. An idle agent leaves no lingering active state.
- Primary-agent entries no longer inherit another agent's Director variant or derive turn durations from `session.updated`; Model Usage token accounting is preserved.

### Removed

- The redundant read-only **Director & Configuration** card in Team setup, plus its 10 unused EN/TR locale keys (`716` to `706` during development; `0.2.8` shipped `697`).

## [0.2.8] - 2026-12-30

Eleventh npm release of OC-Studio as a single package (`oc-studio@0.2.8`, npm-only; no GitHub Release) for OpenCode `>=2.6.0 <3` (verified for `v2.7.0`) with Rune Desktop GUI contract `1.23`, with **5,876 passed / 3 skipped / 0 failed automated tests across 230 files in 5 workspaces** (`oc-studio` 184 files / 5,308 passed; `oc-gimp` 11 files / 151 passed, 1 skipped; `oc-inkscape` 15 files / 211 passed, 1 skipped; `oc-krita` 16 files / 158 passed, 1 skipped; `oc-pixabay` 4 files / 48 passed) and **25 / 25 package-verification targets passing** (`scripts/check-package.mjs`, including root/package `THIRD_PARTY_NOTICES.md` parity), EN/TR locale parity at **697 keys**, 0 `check:secrets` findings, 0 `check:repo` errors, and **21 / 22 tracked upstream components `current`** (`hyperframes` is intentionally pinned at `0.10.81` while `0.10.82` is available).

Inventory: 9 built-in plugin tools, 4 bundled local MCP servers (50 tools), 30 bundled skills (14 agency + 16 MCP) plus 8 doctor-managed upstream skills (6 HyperFrames, MakeMyClip `editor`, and OpenPencil `open-pencil`), 39 manifest components, and 40 doctor targets: 37 in `"all"` (36 environment tools plus `retired-tools` cleanup) and 3 explicit-only (`oc-studio-models`, `studio-isolation`, `repo-update`).

Verification for `0.2.8`:

- Live 3-OS CLI production campaign on OpenCode `v2.7.0` (60 natural-prompt scenarios across Ubuntu, macOS, and Windows, on pre-`0.2.8` builds, versioned `0.2.7`, up through `4e8813e`): **57 PASS / 3 PARTIAL / 0 FAIL**, 256 delegations, 0 duplicate workers, route read in 58/60, independent QA in 59/60, plus multi-client Rune Desktop sidebar checks.
- Pre-release isolated live Doctor / Typst / OpenPencil smoke: 37/37 user-space targets `ok`, a 2-page A4 PDF compiled with `typst` `0.15.1`, and `openpencil-skills` `0.19.0` SHA-256 verified.
- 8-scenario targeted static vertical trace (`bb8b571`).

Honest `NOT_RUN` on the final `0.2.8` HEAD: live VM Desktop GUI re-run, live 3-OS production re-run after `4e8813e`, live OpenCode catalog `modelProfile` apply, and human audio listening (`Listening check: NOT_RUN`). The latest archived Ubuntu Desktop GUI deep tour is from pre-release run `R007` (`8e6b213`, OpenCode `v2.7.0`): `--tour deep` 30/30 PASS; in that run macOS GUI was `BLOCKED` by TCC, and Windows recorded frames `01-21` with `22-30` `NOT_RUN`. The earlier `0.2.5` Ubuntu Desktop GUI (`--tour deep` 30/30 and `--tour editors` 2/2) and `0.2.3` 3-OS baselines are separate, older results.

### Added

- Doctor-managed tools declared in `upstream-manifest.json`: `gmic` `4.1.1` (targeted masked photo repair and color match), `typst` `0.15.1` (multi-page PDF and series pagination), and `openpencil-skills` `0.19.0` (the upstream `open-pencil` skill with a SHA-256 receipt). Tesseract OCR gains the French `fra` pack (`tessdata_fast` `4.1.0`).
- `modelProfile` support in `oc_doctor_apply`: 15 subscription profiles parsed directly from `examples/role-model-profiles.md` (the single source of truth), `modelProfilesPath` in `oc_doctor`, live catalog verification, Creative Lab pool replacement on overwrite, cross-layer fallback containment, OpenAI ChatGPT-vs-API-key and Gemini pilot/commercial caveats, and applied-profile drift recognition.
- `oc-pixabay` direct asset lookup by ID (`hit_id` + `kind`, without `result_id`).
- A read-only `sharedLibraryDir` runtime context hint, inline tool capability descriptions and explicit `Compound chaining` rules in `adaptive-production-routes.md`, and distilled static, brand, motion, footage, and QA craft guidance.
- Centralized `THIRD_PARTY_NOTICES.md`, shipped at the repository root and in the package.

### Changed

- `examples/oc-studio.opencode-go.json` now carries the zero-MiMo `go` profile (`muse-ember-1.1`, `deepseek-v4.1-flash`, `hy4-flash`), and `examples/role-model-profiles.md` / `.tr.md` cover 15 subscription profiles (OpenCode Go, Claude Pro, ChatGPT Plus, Google AI Ultra).
- OpenCode `v2.7.0` compatibility and security: a `ctx.permission.hook("evaluate")` hook denies `opencode_api` / `opencode_session_*` for delegated subagents and Creative Lab seats; Code Mode `fetch()` guidance is version-neutral in place of the removed `webfetch` tool; a skill load-order regression test (`#76371`) was added; and the workspace `@opencode/plugin` dependency is `^2.7.0`.
- Upstream pins: `hyperframes` `0.10.81` and `katex` `0.19.5`.
- Removed the remaining "optional / add-on" doctor wording across tools, prompts, skills, and inventory.
- Open-source acknowledgements are centralized in `THIRD_PARTY_NOTICES.md`, and inline external links were removed from 7 skill files.

### Fixed

- Doctor truth and reliability: every missing environment tool reports `missing` (`optionalState` removed); `uv` no longer backtracks to prereleases (`--no-config --reinstall --prerelease=disallow`); the V2 `opencode` CLI binary is verified on Linux, macOS, and Windows (`plugin-update.ts`); and `retired-tools` cleans up managed `edge-tts` / `ema-lightning` venvs.
- Visual sourcing, QA, and orchestration: purpose-driven medium and asset selection with keyless licensed fallbacks; complementary stage skill discovery and the Windows MakeMyClip `editor` skill install; same-provider fallback telemetry; broken-MCP warnings on startup, reconnect, and active steer; an `oc_doctor_apply` `sessionAgentOf` execution guard; a PDF QR rasterize QA step; ephemeral cleanup and cancellation sealing; and multi-client Rune Desktop sidebar, collage, and SVG cache fixes.

## [0.2.7] - 2026-12-29

Tenth npm release of OC-Studio as a single package (`oc-studio@0.2.7`, npm-only; no GitHub Release) for OpenCode `>=2.6.0 <3` (verified on `v2.6.7`) with Rune Desktop GUI contract `1.23`, with **5,475 passed / 3 skipped / 0 failed automated tests across 219 files in 5 workspaces** (`oc-studio` 173 files / 4,912 passed; `oc-gimp` 11 files / 151 passed, 1 skipped; `oc-inkscape` 15 files / 211 passed, 1 skipped; `oc-krita` 16 files / 158 passed, 1 skipped; `oc-pixabay` 4 files / 43 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), EN/TR locale parity at **697 keys**, 0 `check:secrets` findings, 0 `check:repo` errors, and **20 / 21 tracked upstream components `current`** (`hyperframes` is intentionally pinned at `0.10.80` while `0.10.81` is available).

Inventory: 9 built-in plugin tools, 4 bundled local MCP servers (50 tools), 30 bundled skills (14 agency + 16 MCP), and 36 manifest components / 36 doctor targets (33 full-setup environment targets plus 3 explicit-only).

Live CLI verification for `0.2.7` ran on Ubuntu, macOS, and Windows with OpenCode `v2.6.7`:

- 12-case natural-prompt before/after suite (`B01`–`B12`), `384e11b` to the pre-fix `b3bfbe8`: 11/12 PASS (`B07` web research failed), tool errors 41 to 26, Shorts 31.3% faster, audio 26.9% faster, simple cutout 84.7% faster, architecture diagram 49.5% faster, and 303 scratch files isolated in `.oc-work/`.
- Targeted post-fix checks on `6b2f1e5`: Ubuntu `VERIFY-B07` (`EXIT=0`, 0 `websearch`, 19 `webfetch`, production route read, full competitor strategy report with QA `pass`); macOS `VERIFY-B12` (`EXIT=0`, production route read, 0 files left in `.oc-work/` after clean project close); macOS `VERIFY-B09` (`EXIT=0`, 45.3 s, no route read under the simple-task exemption, 0 preview searches through the shared preview-miss guard).

Honest `NOT_RUN` for `0.2.7`: live VM Desktop GUI and human audio listening (`Listening check: NOT_RUN`). The latest live Desktop GUI baselines remain `0.2.5` (Ubuntu `--tour deep` 30/30 and `--tour editors` 2/2) and `0.2.3` (3-OS host/Desktop).

### Added

- 11 offline doctor-managed creative and QA tools pinned in `upstream-manifest.json`: `openpencil` `0.19.0`, `three` `0.188.0`, `gltf-transform` `4.5.1`, `earshot` `1.0.0` (base procedural SFX only), `echarts` `6.1.0`, `katex` `0.19.4`, `viz` `3.32.0`, `clip-onnx` `4.4.0`, `deepfilternet` `0.5.6`, `rhubarb` `1.14.0`, and `zxing` `3.1.9` (WASM). `/oc-doctor` and `targets: ["all"]` now cover 33 environment targets.
- A central role-agnostic `adaptive-production-routes.md` reference with 96 task-conditioned production routes and a Step-3 route-read gate for substantive jobs; trivial one-step utilities and narrow revisions are exempt.
- The Director-only `oc_cleanup` tool (9th built-in tool) with host `ctx.storage` provenance and a quarantine/restore/purge workflow, plus automatic `.oc-work/` reclamation on clean campaign close, gated on finished deliverables and QA and on the closing session's completed children, preserving QA evidence and exempting restored files.
- A pre-call guard for unconfigured `websearch` in non-GUI sessions (read-only `ctx.websearch.transform` observer with a 15-minute GUI activity window) alongside reactive narrowing after a denial, so headless `opencode run` no longer fails on an interactive form.
- A shared cross-session `oc_studio_preview` catalog-miss guard (10-minute TTL, positive miss evidence only, invalidated by GUI RPC, `mcp.status.changed`, or tool presence).
- Full 3-layer `<channel>/{assets,brand,projects/<id>}` workspace scanning, project scoping, brand-kit lookup, Preview folder/file pickers, area filter tabs, and native in-app media viewers.
- A role and model profile reference shipped in the package in English (`examples/role-model-profiles.md`) and Turkish (`examples/role-model-profiles.tr.md`), covering 7 subscription combinations: `go`, `claude`, `openai`, `go-claude`, `go-openai`, `claude-openai`, and `go-claude-openai`.

### Changed

- `oc-voiceover-captions` requires a Turkish pronunciation map (`pronunciation.json`) and breathing padding at start and end, and bans technical TTS engine or model IDs from client-facing frames, captions, and end cards.
- Creative Lab `oc-council` synthesis carries a resume stamp, QA reuse is hash-bound, QA reports are directed to `qa/<deliverable>/qa-report.json`, and `assets/work` is classified by scope.

### Fixed

- QA reports no longer leak into `sources/qa/`.
- The active-workers list no longer retains ended `interrupted` workers.

## [0.2.6] - 2026-12-29

Ninth npm release of OC-Studio as a single package (`oc-studio@0.2.6`, npm-only; no GitHub Release), with Rune Desktop GUI contract `1.23`, **4,726 passed / 3 skipped / 0 failed automated tests across 206 files in all 5 workspaces**, **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), EN/TR locale parity at **686 keys**, and **10 / 10 tracked upstream components `current`**.

Live VM Desktop GUI verification and live Piper/Seslen synthesis and listening checks are `NOT_RUN` for `0.2.6`. The latest live baselines remain the `0.2.5` Ubuntu Desktop GUI run (`--tour deep` 30/30 plus the Embedded Tab) and the `0.2.3` 3-OS host/Desktop run.

### Added

- Offline English, German and French voiceover through `piper-tts` `1.9.3` (GPL-3.0-or-later), installed as an isolated external CLI from wheels only (`--only-binary :all:`), with a clean `unavailable` status on platforms without wheels such as `win32-arm64`.
- Seven commercially clean, SHA-256-pinned Piper voices (voice revision `b35e8d70`): `en_US-ljspeech-medium`, `en_US-joe-medium`, `de_DE-thorsten-medium`, `de_DE-thorsten_emotional-medium`, `de_DE-kerstin-medium`, `fr_FR-siwis-medium`, and `fr_FR-gilles-medium`, each with its `.onnx`, `.onnx.json`, and `<voice>.MODEL_CARD`.
- `--lang tr|en|de|fr` in `prepare-tts-text.mjs` (including French non-breaking space and elision support), a `piper` heavy-job resource gate, and `fra`/`fre` language aliases.
- Seven modular Creative Craft skill references: genre-aware editorial writing, video and animation script craft, editorial research, editorial direction, editorial shot and animation craft, source-footage editorial mining, and content intelligence.
- The `team.lab.synthesisPending` Creative Lab state string.

### Changed

- Voiceover now uses two offline engines: Turkish through `seslen-tts` `0.3.20` (`turkce-normalize >= 0.1.19`), and English, German and French through `piper-tts`. Caption timing uses a single `whisper-cli -l <lang>` path.
- `oc-voiceover-captions` merges the method into `SKILL.md`, `references/seslen-turkish-direction.md`, and `references/piper-multilingual-direction.md`, with a 7-clause Voiceover Performance & Timing Contract: `-14 LUFS`; no `--hiz` (including `hiz=1.0`) or `--length-scale` by default; no unsolicited `atempo`, `playbackRate`, or pitch shift; measured duration drives timing; and `Listening check: NOT_RUN` is reported honestly.
- `Enhance` exempts literal excerpts, DE/TR/EN copy hygiene applies unconditionally, and audio-only QA no longer deadlocks when nobody can listen (`Listening check: NOT_RUN`).
- `/oc-doctor` and `targets: ["all"]` cover all 22 environment tools in one full setup, and the `"extended"` bundle is removed. Only `oc-studio-models`, `studio-isolation`, and `repo-update` stay explicit-only.
- Upstream pins: `hyperframes` `0.10.80` and `seslen-tts` `0.3.20`.
- Campaign Continuity takes the top position only when urgent; passive history moves to the side column.
- Active (`running`) Creative Lab meetings are pinned first, with compact project badges in `"all"` mode and clean zero-seat document records.
- Per-model telemetry is stably sorted `running -> failed -> done`, then by model and variant, with consistent `#variant` alignment.

### Removed

- `ema-lightning` (with its exclusive `torch` pin and helpers) and `edge-tts`, including their public doctor exports. Binaries you already installed are not uninstalled.
- Legacy `pocket-tts-turkish`, `FreyaTTS-small`, and Kokoro voiceover routing.

## [0.2.5] - 2026-12-28

Eighth npm release of OC-Studio as a single package (`oc-studio@0.2.5`, npm-only; no GitHub Release) on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **4,607 passed / 3 skipped / 0 failed automated tests across 205 files in 5 workspaces** (`oc-studio` 159 files / 4,044 passed; `oc-gimp` 11 files / 151 passed, 1 skipped; `oc-inkscape` 15 files / 211 passed, 1 skipped; `oc-krita` 16 files / 158 passed, 1 skipped; `oc-pixabay` 4 files / 43 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), with EN/TR locale parity at **685 keys**, 0 `check:secrets` findings, and 0 `check:repo` errors.

Live verification for `0.2.5` ran on Ubuntu with Native Rune Desktop GUI (OpenCode `v2.6.7`):

- `--tour deep` 30/30 PASS, including Model usage → `Per-model telemetry [3]` (narrow and wide), `Team setup` `5/5 connected`, Graph Inspector, Preview, Compare Split and Curtain, and Assets Cards/List/Grid.
- `--tour editors` 2/2 PASS: Live Editors **Open Embedded** opened the interactive MakeMyClip Editor in OpenCode Desktop's native Browser tab next to OC-Studio, with no external Chrome, Edge, or Firefox.

The full 3-OS host/Desktop baseline was last run for `0.2.3` (`754f7c1`). Honest `NOT_RUN` for `0.2.5`: the populated archived Creative Lab **Previous meetings** view on live Desktop (the tested session had no archived meetings), live natural-prompt Creative Lab and OpenCode Browse runs on the updated skills, live Windows/macOS Desktop GUI, the live update button against a newer published npm version, paid cloud APIs, and commercial-use clearance of third-party stock assets.

### Added

- Sidebar header one-click plugin update button with a cached npm latest-version check, native confirmation dialog, pinned-spec notice, and a hardened `opencode plugin update oc-studio` RPC (`plugin-update.ts`), with no new `plugin.toml` capabilities.
- Optional, user-installed OpenCode Browse (the `browse` MCP and `browse` skill are allowed in `studio-allowlist.ts`) and research guidance for the built-in Desktop Browser sign-in `Import` (`oc-social-growth-research`, `oc-brand-strategy-research`, `studio-capability-inventory.md`, READMEs), with no mandatory dependencies or doctor targets.

### Changed

- `/oc-doctor` applies all pending core and optional environment installs and updates directly, without asking. The single native `question` prompt is reserved for `oc-studio-models` differences and discloses replacement of customised models; keeping or dismissing still applies pending tools. Direct `oc_doctor` reports stay conditional on the user's setup intent and do not retry failed targets, and project-scoped preset writes are kept separate from global/OpenCode config writes.
- Creative Lab **Previous meetings** now uses `meetingFrame`: the header and Chair synthesis are visible by default, and clicking toggles only `foldSeats`, fixing a blank row caused by Rune's narrow flex collapse.
- The Creative Lab mode guard separates unanchored Fast/Full Council from `Enhance`, adds an optional Task-Specific Invariant, the illustrative-vs-spec principle, and a single-line `Gate check`, and blocks `storyboard.md` reads at runtime for ideation and unidentified-round seats (`creative-lab-seat.ts`); critique and Review access is preserved.

### Fixed

- Live Editors **Open Embedded** (`Gömülü Aç`) now uses `Contracts.Use("browser").Get().open(sid, url)` as its primary path instead of timing out into external Chrome or Edge (live-verified on Ubuntu OpenCode Desktop `v2.6.7`).
- **Model usage → Per-model telemetry** now renders for Director-only spent sessions (and stays empty on idle sessions), and includes deduplicated measured Creative Lab `councilSeats` without counting seats in the Worker status donut.

## [0.2.4] - 2026-12-28

Seventh npm release of OC-Studio as a single package (`oc-studio@0.2.4`, npm-only; no GitHub Release) on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **4,487 passed / 3 skipped / 0 failed automated tests across 203 files in 5 workspaces** (`oc-studio` 157 files / 3,924 passed; `oc-gimp` 11 files / 151 passed, 1 skipped; `oc-inkscape` 15 files / 211 passed, 1 skipped; `oc-krita` 16 files / 158 passed, 1 skipped; `oc-pixabay` 4 files / 43 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), with EN/TR locale parity at **671 keys**. Live 3-OS host/Desktop verification was last run on `0.2.3` (`754f7c1`); incremental live host/Desktop verification for `0.2.4` is `NOT_RUN`.

### Changed

- Final `opencode-go` preset for role and Creative Lab models and variants (`examples/oc-studio.opencode-go.json`).
- `/oc-doctor` and direct `oc_doctor` must present an interactive two-checkbox bundle setup, Standard (`all`) and Extended (`extended`), when both have pending items.
- `oc_doctor` labels optional tools honestly (`not installed`, `update available`, `needs repair`, `unavailable`) and shares one output sanitization path.
- Live Editors **Open Embedded** (`Gömülü Aç`) and the collapsed pill open the editor in an OpenCode Desktop split Browser tab, with **External Browser** as a secondary button and single-launch deduplication.

### Fixed

- Director model selection: role default variants are registered, a live catalog guard skips models the catalog does not list, applying `oc-studio-models` switches the active director session immediately (`switchModel`), and a persisted one-shot recovery aligns the director on a session's first message (`ctx.session.hook("prompt")`).

## [0.2.3] - 2026-12-28

Sixth npm release of OC-Studio as a single package (`oc-studio@0.2.3`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **4,426 passed / 3 skipped / 0 failed automated tests across 200 files in 5 workspaces** (`oc-studio` 154 files / 3,863 passed; `oc-gimp` 11 files / 151 passed, 1 skipped; `oc-inkscape` 15 files / 211 passed, 1 skipped; `oc-krita` 16 files / 158 passed, 1 skipped; `oc-pixabay` 4 files / 43 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), with EN/TR locale parity at **671 keys**. Live 3-OS verification ran on pre-release commit `754f7c1` across Ubuntu, macOS, and Windows with OpenCode `v2.6.7`:

- `oc_doctor`: `29/29 ok` on all 3 OSes (0 missing, 0 warnings).
- Binary checks: GIMP 3.2.2 `curves_spline` (Ubuntu), Inkscape 1.4.3/1.4.4 `object-trace:8,true,true,true,2,1.0,0.2` (Ubuntu/macOS), and Windows `.ass` `--check-srt` plus an offline Turkish WAV from `seslen-tts -d`.
- Natural-prompt Adaptive Briefing and production runs, 3/3 PASS: Ubuntu, clear direct brief to an 11-layer Krita `.kra` and PNG with closed-loop Montserrat 700 QA reuse; macOS, vague prompt to 3 recommended questions with opt-out, then PNG and SVG with 4-dimension QA and 0 invented claims; Windows, missing price/date asked in plain text, then a poster and a warm-session date revision with 0 re-briefing and 0 duplicate workers.
- Native Rune Desktop GUI (`--tour deep`): Ubuntu 30/30 (loaded Preview/filmstrip, Split and Curtain Compare, Assets Grid/Cards/List, Team Setup `5/5 connected`, Graph Inspector, Timeline, Queue); Windows Turkish UI 23/23 (including `Ekip kurulumu`, `5/5 bağlı`, `Marka Denetçisi`).

Honest `NOT_RUN`: Windows `--tour deep` frames 24–30 (`setupToggle collapse` scroll alignment), interactive live Desktop GUI on macOS (TCC grants kept revoked), the live interactive Krita GUI window `reload_document` close test, paid cloud TTS/media APIs, and commercial-use clearance of third-party stock assets.

### Added

- Unified Rune `1.23` Sidebar Design System (`DESIGN-SYSTEM.md`), verified `ffprobe` FPS/codec metadata, `shots.json` Storyboard support, and honest Creative Lab decision comparison (`39003d1`, `70b78c2`, `a46dabe`, `b2a8a87`).
- Adaptive Creative Briefing in `creative-director.md`, `oc-creative-direction`, and `oc-creative-lab`, with no new roles or runtime middleware: clear direct briefs proceed without unnecessary interviews, vague requests get concise recommendations with an opt-out, missing critical facts are asked in plain text, and revisions skip re-briefing (`3edf62a`).
- Creative Lab `Enhance` and `Review` modes, round-aware council lifecycle, headless decision refresh, and reuse delta skills (`1ddc622`).
- Goal-first studio-wide art direction balance, brief authority order, 4-dimensional QA (`Technical`, `Fidelity`, `Craft`, `Impact`), and nested client QA baselines (`556ec74`, `a943125`, `94c0239`).
- Graduated cohesion-first module guidance and non-blocking Progressive Disclosure prompt telemetry (`3edf62a`).

### Changed

- Replaced the `-vsync` flag removed in FFmpeg 9 with `-fps_mode vfr`, enforced sequential single-image reads and bounded batched QA passes, and calibrated QA effort (`caad778`, `0e5c212`, `a04a7cb`, `d474612`, `54bfe7f`).
- User JSON readers across the studio, GUI, and `oc-pixabay` strip a leading UTF-8 BOM (`3d5bfb3`).
- Deduplicated shadow worker rows, resolved stale QA advisories, and wrapped narrow Preview, Assets, and Team Environment texts (`0919b8f`, `6f0a4dd`, `719d3e0`).
- Aligned `docs/studio-extension-contract.md` with `studio-registry.js` / `src/rpc.ts` and unified Turkish sidebar labels (`katılımcı`, `Marka Denetçisi`) (`f5d6faa`).

### Fixed

- **Security** (`f5d6faa`): eliminated Windows PowerShell font-path string interpolation (constant base64 script, JSON env var, ASCII slug and hash), stopped mirroring workspace-local fonts into `sharedLibraryDir`, and blocked unterminated or CSS-comment-smuggled `url()` and SMIL animation URL/backslash escapes in `oc-inkscape` SVG sanitization.
- **Runtime** (`f5d6faa`): `watchdog/tick.ts` escalates post-nudge partial-output stalls; `resource-gate-slots.ts` and `file-write-lease.ts` reject queued waiters on eviction and disposal.
- **Bundled MCPs** (`f5d6faa`, `754f7c1`): `oc-krita` `doc_history` gained live sync and `reload_document` (with `BRIDGE_TIMEOUT` / `probeTimedOut` convergence), bottom-first `reorder_layer` and the real libkis timeline APIs were fixed, and 4 non-existent libkis animation ops were removed from the schema, skills, and README; `oc-inkscape` `trace_bitmap` uses the live-verified Inkscape 1.4 `object-trace:8,true,true,true,2,1.0,0.2`; `oc-gimp` normalizes `curves` to `[0, 1]` for GIMP 3 `curves_spline`.
- **TTS and captions** (`f5d6faa`, `754f7c1`): `prepare-tts-text.mjs --check-srt` supports `.ass` `Dialogue:` lines, and `oc-voiceover-captions` uses the native `seslen-tts -d / --dosya` UTF-8 file input.
- **Rune GUI** (`f5d6faa`): honest `oc_studio_preview` error and background responses, a `refresh: true` cache bypass on manual Refresh and `FileChanged`, and render-safe `mediaCache.viewImage`.

## [0.2.2] - 2026-12-27

Fifth npm release of OC-Studio as a single package (`oc-studio@0.2.2`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio verified on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **3,809 passed / 3 skipped / 0 failed automated tests across 178 files in 5 workspaces** (`oc-studio` 135 files / 3,306 passed; `oc-gimp` 10 files / 137 passed, 1 skipped; `oc-inkscape` 14 files / 182 passed, 1 skipped; `oc-krita` 15 files / 142 passed, 1 skipped; `oc-pixabay` 4 files / 42 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), with EN/TR locale parity at **615 keys**. This release is verified by automated tests plus live 3-OS verification on OpenCode `v2.6.7` across Ubuntu 26.04.1 LTS, macOS 15.7.9, and Windows 11 Pro: `oc_doctor` with sanitized `capabilityInventoryPath` (0 disk-hunt calls across 3/3 OSes), real GIMP 3.2.2/3.2.8 `knockout_color` execution on 3/3 OSes, and live natural-prompt multi-agent production runs across all 3 OSes (Ubuntu: A4 corporate PDF portfolio, dynamic 9:16 video at `-14.03 LUFS`, and controlled cancellation clearing `activeWorkers`; macOS: reference analysis without copying reference colors, SHA-256 shared-asset copy with single-session refinement, and 2 consecutive mid-run live steers with 0 duplicate workers; Windows: brand-safe ad with closed-loop QA reuse, and a PySceneDetect + MakeMyClip 9:16 Reels edit at `8.00s` `1080×1920`). The cited live 3-OS runs were executed on pre-release commit `db6cb03` (same runtime code; followed only by the `.tests/` repo guard `1937aa7` and `0.2.2` version/doc alignment). Honest `NOT_RUN`: interactive pixel-level live Rune Desktop window/click inspection across remote SSH OS VMs, live provider quota/auth fault injection, live connection-loss reconnect, file-write lease conflict, compaction continuity, MCP disconnect, live Krita bridge production runs, paid cloud TTS/media APIs, and commercial-use clearance of third-party stock assets.

### Added

- Central `studio-capability-inventory.md` capability reference (`8af2bf8`): one authoritative studio capability inventory for doctor, roles, and GUI surfaces.
- Declarative SHA-256-pinned `uv 0.14.0` doctor installer in `upstream-manifest.json`, plus download-only `seslen-tts` voice cache pre-warm at install time (`41d87f2`).
- Sourced `platform-creative-evidence.md` reference and 7 selectable Creative Lab ideation methods in `creative-methods.md` (`7b57e2c`, `424525c`), with craft/QA alignments, softened 0–3s hook wording to defaults, and guidance to avoid heavy `brief.md` scaffolding on simple one-off tasks.

### Changed

- Live Desktop UX, model telemetry parity, and worker progress (`7fa39ab`): the Model Usage card aggregates all models by default with a per-model click toggle; the Creative Director is included in the Worker Status ring and table; Live Editor embeds are preserved across transient empty refresh URLs; browser tabs open in new OpenCode tabs; and worker progress is reported in structured reports with canonicalized skill names.
- Orchestration maturity (`8af2bf8`): reconnect-safe watchdog and file-write leases, and pure-render sidebar hardening for the Rune Desktop Studio.
- `oc-local-image-prep` now documents managed isolated `rembg` venv paths, and `oc-creative-lab` keeps single-model fallback guidance role-agnostic (`db6cb03`).
- Repository hygiene (`1937aa7`): the local `.tests/` validation archive is excluded from Git and repository checks and is not shipped in the package.

### Fixed

- `oc-gimp` (`db6cb03`): GIMP 3 `sample_threshold` is normalized from `0..255` to `[0, 1]`, maskless `knockout_color` now applies `add_alpha` correctly, and the schema documents the threshold scale; verified by real GIMP 3.2.2/3.2.8 `knockout_color` execution on all 3 OSes.
- Live `activeWorkers` vs `workerDetails` RPC sync, plus late-agent and adopted-worker watchdog key tracking (`db6cb03`), so controlled cancellation clears stale active workers instead of leaving ghost workers in the sidebar.
- `oc_doctor` and `/oc-doctor` surface the sanitized `capabilityInventoryPath` directly (`db6cb03`), eliminating disk hunts for the capability inventory on all 3 OSes (0 disk-hunt calls in live verification).
- `workspace-assets.ts` excludes the internal `.hyperframes` directory via `SKIP_DIRS` (`db6cb03`), keeping editor internals out of exported workspace assets.

## [0.2.1] - 2026-12-27

Fourth npm release of OC-Studio as a single package (`oc-studio@0.2.1`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio verified on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **3,479 passed / 3 skipped / 0 failed automated tests across 164 files in 5 workspaces** (`oc-studio` 121 files / 2,984 passed; `oc-gimp` 10 files / 129 passed, 1 skipped; `oc-inkscape` 14 files / 182 passed, 1 skipped; `oc-krita` 15 files / 142 passed, 1 skipped; `oc-pixabay` 4 files / 42 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`), with EN/TR locale parity at **610 keys**. This release is verified by automated tests plus cross-OS verification on Linux/Ubuntu, macOS, and Windows, plus live natural-prompt OpenCode `v2.6.7` runs on Ubuntu (MakeMyClip 9:16 Reels cut-master + single-pass Whisper alignment, 3-slide Inkscape carousel via Code Mode `search("oc-inkscape")` + `oc_fonts` + `oc_qa_check` + `brand-guardian`, and live mid-run `delivery: "steer"` to an active `art-director` with zero duplicate workers). Honest `NOT_RUN`: interactive pixel-level live Desktop window screenshot inspection across remote OS VMs, paid cloud TTS/media APIs, and commercial-use clearance of third-party stock assets.

### Added

- `resource-gate-classify.ts`: gates `scenedetect-headless` and heavy `clip` / `clip timeline` commands (including flag-skipping before actions) while leaving lightweight inspect commands ungated.
- `campaign-continuity-entry.ts`: preserves recent `verifiedDeliverables` alongside the newest 2 `completed`/`interrupted` worker anti-duplication notices under the 2048 B compaction note cap.
- `mcps/oc-gimp/src/tools-edit.ts`: publishes the exact 26-filter `enum` on `doc_filter_ops.filter` (verified against Python `_FILTER_ALLOWLIST`) for Code Mode schema discovery.
- Rune Desktop GUI **Live Editors** strip (`tools-bar.js`): distinct semantic status dots, borders, and responsive short labels across all 5 states (`running` green, `available` blue/`accent`, `stopped` / `noComposition` neutral gray, `unavailable` orange/`warning`) across narrow/medium/wide widths (`320 / 380 / 520px`), bringing EN/TR locale parity to **610 keys**.

### Changed

- Holistic role-prompt, skill, and MCP alignment for natural user routing without bloating context or breaking Code Mode/lazy skill loading:
  - Compact Natural Intent -> Role + `skills[]` routing table in `creative-director.md` (with explicit doctor target mapping `all` vs selected vs `recommended`+languages, chair-approved `oc-council` provenance + untrusted-data framing on `concepts.md`/`storyboard.md`, and single-owner PySceneDetect/loudness rules).
  - Symmetric MakeMyClip-first (`clip timeline` verbs + live discovery) / HyperFrames (`catalog --json`, `media-treatment`, `capture`, `measure`) / FFmpeg (`loudnorm` single pass) / Inkscape / GIMP / Krita / Seslen TTS (`--sesler`) / Code Mode `search("<server>")` discovery across all 6 agency prompts, 10 agency skills/references, and 4 MCP core skills.
  - Single-pass Whisper alignment guardrail in `oc-motion-video-production` and `oc-voiceover-captions` (trim dead air first with `clip timeline silence`, one transcription pass, direct transcript/SRT typo fixes, no repeated sub-chunk Whisper retries or PIL waveform plotting).

### Fixed

- Active child-session revision steering (`session-reuse-fitness.ts`, `session-reuse-gate.ts`, `delegation.ts`): fit active child sessions are now steered in place via `ctx.session.prompt({ sessionID, delivery: "steer", text })` with per-key FIFO queueing, positive identity checks, Creative Lab seat blocks, and liveness re-checks instead of stripping `sessionID` and spawning duplicate same-role workers; live-verified on OpenCode `v2.6.7 serve`.

## [0.2.0] - 2026-12-27

Third npm release of OC-Studio as a single package (`oc-studio@0.2.0`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio verified on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **3,404 passed / 3 skipped / 0 failed automated tests across 164 files in 5 workspaces** (`oc-studio` 121 files / 2,910 passed; `oc-gimp` 10 files / 128 passed, 1 skipped; `oc-inkscape` 14 files / 182 passed, 1 skipped; `oc-krita` 15 files / 142 passed, 1 skipped; `oc-pixabay` 4 files / 42 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`). This release is verified by automated tests plus cross-OS verification on Linux/Ubuntu, macOS, and Windows, and live 5-plugin OpenCode `v2.6.7 serve` coexistence and restart checks (`oc-studio`, `opencode-guardian`, `opencode-trim`, `opencode-lazy-skill-engine`, `opencode-smart-questions`). Interactive pixel-level live Desktop window screenshot inspection across remote OS VMs remains `NOT_RUN` due to OS screen-capture/session boundaries, while all Rune `1.23` widget trees, responsive thresholds, and live RPC endpoints are verified.

### Added

- Hardware-aware parallel budgets: `global.hardware.maxParallelStaticJobs` (1–8; defaults `compact: 2`, `standard: 3`, `workstation: 3`, and `4` on a high-core `workstation` with >= 16 threads and >= 23 GiB RAM, where the HyperFrames total rises to 6 workers alongside 3 heavy jobs) plus lazy, prompt-cache-stable automatic `[Hardware budget]` (director) and `[Hardware]` (per-job, launch-order-independent HyperFrames share) directives. `hyperframesConcurrency` is a machine-wide total that concurrent motion jobs share safely, rather than a per-job allowance.
- Same-role parallel wave orchestration guidance in `creative-director.md` and the production skills (`oc-creative-direction`, `oc-motion-video-production`, `oc-art-direction-design`), with disjoint subfolder assignment per sibling and serialized `oc-krita` bridge note, plus Rune Desktop GUI parallel-worker polish: an active `N×` concurrency badge on the Graph (including dense mode) and distinguishable `Role · Task` labels on Overview and Timeline.
- Upgrade-aware `/oc-doctor` with an interactive checkbox selection flow (`question` tool with `multiple: true` where several choices apply, and a numbered text fallback): it detects drifted project `studio-isolation` policies and refreshes missing patterns in-place after the managed `*` deny; it detects configured models missing from the live catalog and neutral preset drift, with explicit opt-in `overwriteModels: true` (layer-aware `scope: "project"` vs global). Nothing is preselected, and nothing is applied if the prompt is dismissed.
- Automatic Resource Gate (`resource-gate.ts`, `resource-gate-classify.ts`): deterministic FIFO slot queue for heavy shell commands (`hyperframes render`, `ffmpeg`, `realesrgan-ncnn-vulkan`, `whisper-cli`, `seslen`, `rembg`, `scenedetect`) bounded by `maxHeavyConcurrentJobs`, and single-slot FIFO serialization for live `oc-krita` `doc_*` bridge calls; `krita_status` / `krita_bridge_setup` and lightweight shell commands stay ungated. Queued sessions are reported to the Watchdog via `setResourceWait`, so waiting for a slot is not treated as a stall, and live gate state is streamed to the GUI as `resourceGate.updated` RPC telemetry.
- Rune Desktop Studio Overview: compact 2×2 **Resource Gate** (`Kaynak Kapısı`) grid (`team-resource-grid.js`) showing Heavy jobs, Krita bridge, Static jobs, and Queue counts in narrow and wide sidebars.
- Pipelined per-deliverable QA (rolling parallel QA without barrier waits): each deliverable is reviewed as soon as it finishes, in parallel with remaining production, with isolated `qa/<deliverable>/qa-report.json` reports, immediate revision routing to the producing session, structured findings in the reply, and a final cross-deliverable consistency pass consolidated in `qa-review.md`.
- Rune Desktop Creative Lab history: the last 3 meetings stay visible in the Creative Lab view; Creative Lab now matches meetings by full SHA-256 content hash and persists history restart-resiliently in `ctx.storage` (meeting identity handled automatically, with no chair-written ID), enforces round-specific seat skill use, and archives `concepts.md` to `concepts-YYYY-MM-DD-HHmmss.md` (optional `-2` suffix on same-second collisions) before a new council overwrites it, so earlier syntheses remain visible.
- Rune Desktop Preview: a `5 / 10 / 15` selector controls how many recent assets the Preview surface shows.
- Rune Desktop Team Overview: the last 3 completed results stay visible on the Team Overview surface.
- New `oc_client_init` tool for natural-language workspace setup: available to the director and primary sessions, blocked for delegated studio subagents and Creative Lab seats. Use `mode: "current"` to initialize the active workspace root, or `mode: "subfolder"` with `clientName` to create a new client folder inside the active workspace, so users can ask the director to set up the workspace or create a client folder in plain language.
- Static design, infographic, and MCP skill upgrades from the local reference audit: a poster/art-mode philosophy and "refine without adding" pass that preserves commercial copy-lock; a company brochure/flyer archetype (cover hook and lockup, offer/proof panels, contact/QR block, print bleed vs digital PDF through existing Inkscape/GIMP export); AntV DSL rows for `relation-*`, `sequence-interaction-*`, `compare-binary-*`, `compare-swot`, and `quadrant-*` with bare palette values plus icon-default and language-lock rules; a GIMP product packshot/reflection/mockup recipe using only real operations, a preview-one-first rule for multi-file loops, explicit Inkscape 1.4 `feDropShadow` ban and filter-region rules, Krita 5/6 relabeling with concept lighting/contact-shadow/haze/greyscale and storyboard discipline (one-line beat per panel, 180-degree continuity, reading order, balloons last), and `doc_paint_ops` 1..64 batching economy (snapshot per pass, biggest structural flaw first). The updates also spell out local-only offline HyperFrames infographic rendering with local icons and fonts and no remote fetches, the MakeMyClip boundary (upstream Editor skill/MCP used directly, system FFmpeg and central `whisper.cpp` reuse, never forked), and QA honesty (visual preview inspection over exit codes; unrun live checks reported as `NOT_RUN`).
- `oc_qa_check`: lightweight FFmpeg image decode for image checks, with heavy video/audio `oc_qa_check` calls gated by the Automatic Resource Gate.
- `prepare-tts-text.mjs` now reports unmapped foreign and CamelCase candidate words in `unresolvedTerms` even when CMUdict or the upstream Python dictionary is missing (alongside its warning), so terms still needing research or `--map` entries are always visible.
- Studio preview launches set `HYPERFRAMES_NO_TELEMETRY=1`.
- GitHub Actions `verify.yml` CI runs on push and pull requests.
- Animated image full-frame QA decode in `oc_qa_check`: GIF, animated WebP (via the `webp_anim` allowlist), and APNG are decoded across frames instead of a single still, and Creative Lab council matching now uses full-file SHA-256 with cross-session council isolation.
- Orchestration resilience and campaign continuity: cross-provider Director failover with single-hop primary+fallback discipline and cooldown recovery, restart reconciliation and child re-adoption, compaction continuity, cooperative `file-write-lease` write-conflict protection, and live token/TTFT/TPS telemetry (`O1`).
- Native Rune Desktop Studio upgrades: Team (`Ekip`) as the first/default tab, carousel/revision filmstrip, Creative Lab visual mockup grid, worker produced-artifact previews, expandable Campaign Continuity & Recovery drawer, Provider Wait & Cooldown progress bars with idle expiry redraw, multi-session fallbacks, per-model+variant telemetry table and Pareto speed scatter (including Creative Lab seats; `—` for unmeasured metrics, never quality rankings), zero-disk FFmpeg video poster frames (`<= 48 KB` JPEG), distinct corner badges for QA approval (`QA Pass` / `QA Fail` / `QA Incomplete`) versus hash integrity (`Integrity ✓`) versus delivery receipt (`Delivered`) versus stale, 2×2 carousel/series collage grouping, enhanced Timeline markers (`fallback`, `retry`, `compaction`, `interrupted`) plus narrow band-wrapped Graph mode, an active file-write lease indicator under Resource Gate, a conditional composer attention pill (`studio-attention`), and EN/TR locale parity expanded to **605 keys**.

### Changed

- Streamlined command surface (5 slash commands): `/oc-studio` opens the right-side OC-Studio panel in Desktop GUI, `/oc-doctor` remains the read-only environment, hardware, and wiring audit, `/oc-init` initializes `brand/`, `assets/`, and `projects/` directly in the currently open workspace root (for example `/oc-init Yuvana`), `/oc-client` creates a new ASCII-safe client subfolder with `brand/`, `assets/`, and `projects/` inside the current workspace (for example `/oc-client Yuvana` or `/oc-client Mis Süt`), and `/oc-effort` sets or inspects session effort as `low`, `balanced`, `deep`, or `auto` (for example `/oc-effort low`). The legacy `/oc-init-client`, `/oc-low`, `/oc-balanced`, `/oc-deep`, and `/oc-auto` commands were removed, and the Desktop Command Palette now registers only `Open OC-Studio` (`/oc-studio`) and `OC-Studio: Paste clipboard image` (the 4 redundant palette effort commands were removed).
- Node runtime tiers clarified in the READMEs, matching `upstream-manifest.json`: Node `>=20` for the OC-Studio plugin core and bundled MCP servers, Node `>=22.19` for HyperFrames (the manifest `node` floor), and Node `>=24` for MakeMyClip Editor (the manifest `node-makemyclip` floor); install the highest tier for the features used.
- Bidirectional Creative Lab skill isolation strengthened: `oc-creative-lab` is chair-only, `oc-creative-ideation` is ideation-seat-only, and `oc-creative-critique` is critique-seat-only, enforced across both `skill` and `oc_delegate`, case/namespace-canonicalized, and non-bypassable by `extraAllowed`; a fail-closed seat round guard refuses requests whose seat round is unidentified or ambiguous, and direct native `subagent` launches of `creative-lab-seat` are blocked.

### Fixed

- Fixed `oc-pixabay` on-demand hot-reload for `~/.config/opencode/oc-pixabay.json` (from commit `623bd80`): a key file created or rotated mid-session is picked up without a restart, removal or corruption falls back to the demo key, and `PIXABAY_API_KEY` still wins over the file.
- Fixed Rune Desktop Quick Picks to be deliverables-only, keeping drafts and work files out of the quick-deliverable shortcuts.
- Fixed bucket-prioritized workspace asset listing so relevant project assets surface before unrelated workspace files.
- Fixed Exports to exclude `*-work/` isolation folders, keeping intermediate work directories out of exported deliverables.
- Fixed the `hyperframes-registry` + `shotcraft-motion-recipes.md` motion workflow to be the first choice before hand-coded GSAP (`hyperframes catalog` / `add`, then `oc-motion-video-production/references/shotcraft-motion-recipes.md` for camera gaps), with `media-use` as bundled SFX/logo lookup only and `reverse-any-video` as opt-in Pro only.
- Fixed the negative missing-file cache (newly created files were hidden until refresh) and the narrow-sidebar badge fix for the 320–440px sidebar.
- Fixed GIMP skill truth defects: removed implied brush spot-retouch operations that `oc-gimp` does not provide (duplicate-layer mask tonal grading only, with brush work routed to Krita or the desktop GIMP GUI) and documented the exact 26-operation `add_filter` allowlist from `mcps/oc-gimp/src/tools-edit.ts` so unsupported GEGL operations are never guessed; clarified the Inkscape 1.4 `feDropShadow` ban, custom filter-region and empty-filter rules, path-op geometry readback, and GUI Save-As divergence/reopen notes for the GIMP, Inkscape, and Krita desktop flows.

## [0.1.1] - 2026-12-26

Second npm release of OC-Studio as a single package (`oc-studio@0.1.1`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio verified on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, with **2,558 passed / 3 skipped / 0 failed automated tests across 135 files in 5 workspaces** (`oc-studio` 94 files / 2,088 passed; `oc-gimp` 10 files / 128 passed, 1 skipped; `oc-inkscape` 13 files / 166 passed, 1 skipped; `oc-krita` 15 files / 141 passed, 1 skipped; `oc-pixabay` 3 files / 35 passed) and **23 / 23 package-verification targets passing** (`scripts/check-package.mjs`). This release is verified by automated tests plus live OpenCode `v2.6.7` plugin/transform/policy checks; a live Windows `0.1.0 -> 0.1.1` upgrade was **not** run for this release and is reported as `NOT_RUN` (the upgrade path below is covered by automated tests).

### Added

- Dynamic in-memory registration of all bundled media: the four bundled MCP servers (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`) and all 30 bundled skills (14 agency + 16 MCP) are registered directly from the loaded plugin package at runtime via `ctx.mcp.transform` and `ctx.skill.transform`. Zero static npm-cache paths are written to `opencode.jsonc`, so `opencode plugin update` is completely upgrade-proof. User `opencode.json` MCP overrides (for example `disabled: true` or a custom `PIXABAY_API_KEY`) and user `.opencode/skills/*` skills still win automatically.
- Two-layer cross-plugin / cross-skill isolation:
  - Layer 1 (explicit opt-in doctor target `studio-isolation`, never included in `"all"`): writes OpenCode V2 last-match-wins `policies` (`skill.use` and `mcp.use`) into the project `.opencode/opencode.json` only — never the global config and never a blanket `plugin.use` deny. To disable one specific foreign plugin, a user can manually add a `"-<plugin-id>"` exclusion.
  - Layer 2 (`global.skillScope`: `{ mode: "all" | "studio", extraAllowed?: string[] }`, default `"all"`): a studio-role-only runtime `skill.use` gate covering `oc-*` skills, HyperFrames/MakeMyClip studio skills, and any `extraAllowed` ids, applied alongside the Creative Lab seat execution-time round-skill allowlist (`oc-creative-ideation` / `oc-creative-critique`).

### Changed

- Clean npm packaging: the stale `bin` field was removed from `packages/oc-studio/package.json`, `repository.url` was normalized to `git+https://github.com/huseyincig/oc-studio.git` so `npm publish` emits zero warnings, and all four bundled MCP `SERVER_VERSION`s were bumped to `0.1.1` (23 / 23 `scripts/check-package.mjs` targets pass).
- `oc-studio-models` now writes to the global `oc-studio.json` under `scope: "all"` / `"global"` (consistent with `productionLanguages`) and writes only to the project `.opencode/oc-studio.json` when `scope: "project"` is passed.
- `repo-update` on npm installs now reports a clean `ok` status showing the installed version and the `opencode plugin update` hint, instead of a confusing `skipped` warning.

### Fixed

- MakeMyClip OpenCode V2 wiring: `doctor-makemyclip-config.ts` now writes the OpenCode V2 `environment` key (instead of the legacy `env`) and creates `mcp.servers` when it is absent.
- Live Windows `0.1.0` doctor/setup fixes:
  - `oc_doctor_apply` is now available in primary sessions (including `build` and `creative-director`) and blocked only for delegated non-director studio subagents, enforced both by context-hook hiding and by execution-time refusal.
  - Direct `oc_doctor` reports now surface the first-run production language question when `global.productionLanguages` is unset.
  - Single-approval first-run setup: `targets: ["recommended"]` (which requires languages) or `targets: ["all"]` together with `productionLanguages` installs language-dependent tools (for example `seslen-tts`, `cmudict`, and Tesseract language packs) in one confirmation, without a second prompt.
- `/oc-doctor` upgrade cleanup: the `opencode-config` target detects and safely removes stale `0.1.0` static npm-cache entries (MCP server and `skills` paths) written by the previous release, preserving any custom user keys, environment values, or overrides on those entries.

## [0.1.0] - 2026-12-26

First npm release of OC-Studio as a single package (`oc-studio@0.1.0`, npm-only; no GitHub Release): a native OpenCode V2 multi-agent media production studio verified on OpenCode `v2.6.7` with Rune Desktop GUI contract `1.23`, covering 2,487 automated tests across 130 files in 5 workspaces.

### Added

#### Server plugin and agency orchestration

- OpenCode V2 server plugin (peer `@opencode/plugin >=2.6.0 <3`) with six agency roles — `creative-director`, `brand-strategist`, `copywriter`, `art-director`, `motion-designer`, `brand-guardian` — all defaulting to `balanced` effort, plus adaptive effort (`low` / `balanced` / `deep`) and session effort locks (`/oc-low`, `/oc-balanced`, `/oc-deep`, `/oc-auto`).
- `oc_delegate` for sequential or parallel work assignment with a self-contained brief, explicit effort, and up to 5 role-agnostic `skills` per delegation; Worker Watchdog with real-progress and loop detection (steer/interrupt with recovery telemetry).
- 3-layer agency workspace (`sharedLibraryDir` -> client/channel workspace -> `projects/YYYY-MM-DD-slug/`) with `/oc-init-client` scaffolding and durable brand memory under `brand/`.

#### Creative Lab independent council

- Independent Creative Lab council (`oc-creative-lab`): blind, parallel seat ideation through the hidden read-only `creative-lab-seat` participant, named cliché anti-goals, mechanism deduplication, anonymized critique, a Pareto frontier written to `projects/YYYY-MM-DD-slug/concepts.md`, an approval gate, and a `storyboard.md` handoff; already-concrete requests skip the council.
- Seat method skills `oc-creative-ideation` and `oc-creative-critique`, with quorum of at least 2 usable seats and a labelled single-model divergent path below 2 distinct models.

#### Native Rune Desktop Studio (`contract = "1.23"`)

- Native Rune Desktop Studio (zero-build CommonJS, `gui-experimental/plugin.toml` `contract = "1.23"`, capabilities `server-rpc`, `embeds`, `clipboard-read`): Preview, Compare with Before/After curtain, Assets, Team (Overview Donut, Canvas Flow Graph, Horizontal Timeline, Creative Lab, Queue), Inspect, and live HyperFrames / MakeMyClip editors.
- Cross-plugin contract `oc-studio.studio.v1` (fallback `oc-studio.studio`) for independent GUI plugins, with EN/TR locale parity (470 keys).

#### Bundled local media MCP servers (50 tools)

- `oc-inkscape` (14 tools): Inkscape 1.4.x/1.5+ vector, logo, print and PDF work with layered SVG editing, path ops, LPEs, previews and named export profiles.
- `oc-gimp` (14 tools): GIMP 3.x headless photo retouching, masks and compositing, color grading, NDE filter stacks and export profiles.
- `oc-krita` (14 tools): Krita 5+ digital painting, concept art and 2D animation — offline `.kra` path plus an authenticated loopback PyKrita bridge (`127.0.0.1` only, no `eval`, documents never closed programmatically); native `preset` strokes remain an explicit Krita 6+ experiment (`OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1`), raster fallback by default.
- `oc-pixabay` (8 tools): Pixabay stock photos, illustrations, vectors and B-roll video with token-lean slim hits, a 24h disk cache, workspace downloads and `ATTRIBUTION.md` ledgers (no hotlinking).
- All four servers are bundled inside the single `oc-studio` npm package (no separate MCP npm packages) and wired by `/oc-doctor` to `node_modules/oc-studio/mcps/oc-<name>/dist/index.js` for npm users (Node.js `>=20` on `PATH` is the runtime prerequisite).

#### Bundled skills and production tools

- 14 role-agnostic agency skills under `packages/oc-studio/skills/` (creative direction, Creative Lab, ideation, critique, brand strategy research, social growth research, advertising copywriting, art direction and design, local image preparation, scene analysis, motion and video production, FFmpeg production, voiceover and captions, brand Guardian QA) and 16 MCP skills (5 Inkscape + 5 GIMP + 5 Krita + 1 Pixabay).
- Production tools: `oc_fonts` (keyless font search/install with real `checkText` glyph checks), `oc_icons` (keyless Lucide SVG icons), `oc_infographic` (offline AntV infographics for HyperFrames/Browser), and `oc_qa_check` (technical delivery QA with SHA-256 proofs in `qa-report.json`).

#### Hardware- and language-aware `/oc-doctor`

- `/oc-doctor` / `oc_doctor` / `oc_doctor_apply`: read-only environment probes (hardware profile and production languages saved to `oc-studio.json`), one approved batch fix (`confirm: true`, then automatic re-verification), Krita PyKrita bridge installation, central `whisper.cpp` (`whisper-cli` + single `ggml-small.bin`), isolated Python CLIs (`rembg`, `scenedetect-headless`, `edge-tts`), HyperFrames / MakeMyClip / FFmpeg guidance, and explicit-only opt-ins that are never in `"all"` (`tesseract`, `ema-lightning`, `seslen-tts`, `cmudict`, `antv-infographic`, `oc-studio-models`, `repo-update`).
- Declarative `upstream-manifest.json` as the single source of truth for external tool/model versions, SHA-256 digests, download URLs and version policies (HyperFrames, MakeMyClip, whisper.cpp, Real-ESRGAN, tessdata, Whisper model, CMUdict, and host floors), with `npm run check:upstream` drift checking; no silent background updates.

#### Turkish voiceover and pronunciation pipeline

- Turkish voiceover chain: `seslen-tts` (primary, isolated venv) when installed, else `edge-tts`; offline options `hyperframes tts` (Kokoro-82M) and EMA Lightning; central multilingual `whisper.cpp` for synced captions.
- CMUdict local pronunciation pipeline for Turkish TTS: the `cmudict` doctor target installs the SHA-256-pinned CMUdict dictionary (and license) so Turkish TTS can use English pronunciation data locally.

#### Declarative configuration and model fallback

- Layered `oc-studio.json` (`global` + `roles`): `defaultEffort`, `directorId`, `assetDirs`, `sharedLibraryDir`, `productionLanguages`, `watchdog` (including `maxInterruptAttempts` and `maxAlternationRepeats`), `hardware` concurrency overrides, `creativeLab` (`models`, `variantsByModel`), `toolSurfaces`, `qa`, `fallback`, and per-role `mode` / `model` / `defaultEffort` / `variantsByEffort` / `promptFile` / `defaultSkills` / `disabled` / `permissions`.
- Single-hop model fallback: `roles.<id>.fallback` (one backup model with its own `variantsByEffort`) is used only when the primary is unavailable or cooling down (rate limit, repeated transient error, deprecated model) — never after quota, payment, account or authentication errors.
- Copyable OpenCode Go preset in `examples/oc-studio.opencode-go.json` (with user model assignments, custom roles and effort locks preserved; existing roles with a model are never auto-upgraded) and the full default example in `examples/oc-studio.example.json`.

### Security

- Workspace containment on every file read, write, preview and cleanup path, including symlink-escape guards; `sharedLibraryDir` stays read-only metadata outside asset scanning and MCP write boundaries.
- Subprocesses are spawned with `shell: false` and explicit `argv` arrays; user or manifest input is never interpolated into a shell.
- External downloads enforce HTTPS, host allowlists, byte caps and redirect limits with SHA-256 verification against `upstream-manifest.json`; `GITHUB_TOKEN` is sent only to `api.github.com`.
- Creative Lab seats are read-only and blind: seats receive only the shared brief, never write production files, and final concepts reach production only through the `concepts.md` approval gate.
- Secret environment values are scrubbed from tool output and reports; prompt, bidi and control-character sanitization is applied to model-facing text.
- Fail-closed classification: authentication, quota, payment and permission errors never trigger model fallback, silent downgrade or unapproved installs; doctor installs require explicit `confirm: true`.

[Unreleased]: https://github.com/huseyincig/oc-studio/commits/main
[0.2.10]: https://www.npmjs.com/package/oc-studio/v/0.2.10
[0.2.9]: https://www.npmjs.com/package/oc-studio/v/0.2.9
[0.2.8]: https://www.npmjs.com/package/oc-studio/v/0.2.8
[0.2.7]: https://www.npmjs.com/package/oc-studio/v/0.2.7
[0.2.6]: https://www.npmjs.com/package/oc-studio/v/0.2.6
[0.2.5]: https://www.npmjs.com/package/oc-studio/v/0.2.5
[0.2.4]: https://www.npmjs.com/package/oc-studio/v/0.2.4
[0.2.3]: https://www.npmjs.com/package/oc-studio/v/0.2.3
[0.2.2]: https://www.npmjs.com/package/oc-studio/v/0.2.2
[0.2.1]: https://www.npmjs.com/package/oc-studio/v/0.2.1
[0.2.0]: https://www.npmjs.com/package/oc-studio/v/0.2.0
[0.1.1]: https://www.npmjs.com/package/oc-studio/v/0.1.1
[0.1.0]: https://www.npmjs.com/package/oc-studio/v/0.1.0
