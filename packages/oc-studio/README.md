# oc-studio

Pure OpenCode V2 AI creative agency orchestration plugin, Rune Desktop Studio, and bundled local
media MCP servers.

Current npm release: **[`0.2.10`](https://www.npmjs.com/package/oc-studio/v/0.2.10)** (`oc-studio@0.2.10`, npm-only — no GitHub Release), for OpenCode
`>=2.6.0 <3` (host baseline `v2.7.0`) with Rune Desktop GUI contract `1.23`. Release history and the
verification scope, including what was not run, are kept in the root
[CHANGELOG.md](https://github.com/huseyincig/oc-studio/blob/main/CHANGELOG.md).

## Quick start (single npm package)

Install from npm with `opencode plugin add oc-studio`, or add bare `"oc-studio"` (latest) or pinned
`"oc-studio@0.2.10"` to `plugins` as shown below. The four bundled MCP servers run via `node`, so
**Node.js `>=20` on `PATH` is a runtime prerequisite** for npm installs (not only for building).

Add the plugin to a project's `.opencode/opencode.json` or global
`~/.config/opencode/opencode.json` (honoring `XDG_CONFIG_HOME` when set):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["oc-studio"]
}
```

Reload OpenCode Desktop (approve `gui-experimental` in **Settings › Extensions › Plugins** if
prompted), then run `/oc-doctor` in a session to install Krita's bundled PyKrita bridge and install
or fix missing or outdated local tools directly. The four bundled MCP
servers and all 30 bundled skills (14 agency + 16 MCP) need no `opencode.json` wiring: they are
registered in memory from the loaded package via `ctx.mcp.transform` + `ctx.skill.transform`, so
zero static npm-cache paths are written to `opencode.jsonc` and `opencode plugin update` is
completely upgrade-proof. User `opencode.json` MCP overrides (for example `disabled: true` or a
custom `PIXABAY_API_KEY`) and user `.opencode/skills/*` skills still win automatically; `/oc-doctor`
detects and safely removes stale `0.1.0` static cache entries on upgrade, preserving custom user
keys/env/overrides. No separate MCP npm packages are needed.

The single `oc-studio` package bundles:

- The server plugin (`dist/`), RPC surface, and Rune Desktop Studio GUI (`gui-experimental/`).
- Six agency roles (`prompts/`), one hidden Creative Lab seat prompt, and fourteen bundled
  methodology skills (`skills/`, including `oc-creative-lab`, `oc-creative-ideation`, and
  `oc-creative-critique`).
- Four zero-dependency MCP servers (`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`), their
  skills, and Krita's PyKrita bridge source under `mcps/oc-krita/pykrita`.

## Requirements

- OpenCode Desktop / host `>=2.6.0 <3` (verified for `v2.7.0`); peer dependency
  `@opencode/plugin >=2.6.0 <3` (workspace development dependency: `^2.7.0`).
- Node.js on `PATH` in three tiers, matching `upstream-manifest.json`: **Node >= 20** for the
  OC-Studio plugin core and the bundled MCP servers, which are invoked via `node`
  (the `dist/index.js` entry of each bundled server for npm installs), so npm users need
  Node `>=20` even without building from source; **Node >= 22.19** for HyperFrames (the
  `node` floor in the manifest); and **Node >= 24** for MakeMyClip Editor (the
  `node-makemyclip` floor). Install the highest tier for the features you use; core-only work
  runs at `>=20`, and npm is also used for workspace builds and tests. Prebuilt `dist/`
  artifacts are tracked in git for the local checkout. External applications (Inkscape, GIMP,
  Krita, etc.) are installed separately as local tools, wired by `/oc-doctor`.

## Package exports

Declared in `package.json`:

| Export | Target | Purpose |
| --- | --- | --- |
| `.` | `dist/index.js` + `dist/index.d.ts` | Server plugin, roles, delegation, and previews |
| `./server` | `dist/index.js` + `dist/index.d.ts` | Alias of the server plugin entry |
| `./rpc` | `dist/rpc.js` + `dist/rpc.d.ts` | RPC surface used by the Desktop Studio |
| `./gui-experimental` | `gui-experimental/plugin.toml` | Rune Desktop GUI manifest (contract `1.23`) |

Published package files (`files` in `package.json`) include `dist`, `mcps`, `prompts`, `skills`,
`examples`, `gui-experimental`, `upstream-manifest.json`, `README.md`, `CHANGELOG.md`,
`LICENSE`, and `THIRD_PARTY_NOTICES.md`. `prepack` runs `scripts/bundle-mcps.mjs` to populate `mcps/` with the four built MCP
servers, their skills, and Krita's PyKrita bridge source, and to copy the root `CHANGELOG.md` into
the package. The GUI manifest follows the default-deny capability model: any
privileged host capability the Studio needs is declared explicitly in `plugin.toml`, and the GUI
publishes `oc-studio.studio.v1` (with fallback `oc-studio.studio`) for cross-plugin extensions.

## Agency roles

Role prompts live in `prompts/`. Each prompt states the role's remit, working method, and
division of labor, without artificial tool bans or software-engineering processes.

| Role file | Responsibility |
| --- | --- |
| `creative-director.md` | Primary agent: brief analysis, sequential or parallel `oc_delegate` planning with `effort: "low" \| "balanced" \| "deep"`, synthesis, and preview presentation |
| `brand-strategist.md` | Client website, product, and identity analysis; competitor Instagram, Facebook, and Reddit research via the built-in Browser and installed web/social MCPs; audience insight and creative brief |
| `copywriter.md` | Campaign concepts, taglines, ad copy, Instagram and Facebook posts and carousels, Reels scripts, hooks, and CTAs |
| `art-director.md` | Visual direction, social posts, Stories, ads, graphic design, photo editing, and original adaptation of reference designs using installed design MCPs or skills |
| `motion-designer.md` | Reels, short promotional videos, animations, and motion graphics using installed motion or video MCPs or skills |
| `brand-guardian.md` | Pre-delivery review of brand consistency, typography, readability, aspect ratios (9:16, 4:5, 1:1, 16:9), UI safe zones, and copy-visual alignment |

Creative Lab ideation and critique use one hidden internal participant, `creative-lab-seat`
(`prompts/creative-lab-seat.md`), reached only through the validated `oc_delegate` seat branch
(`agent: "creative-lab-seat"`, `seatModel`, `seatRound: "ideation" | "critique"`, `seatLens`,
`seatLabel`). It is not a seventh production role: seats work blind from a shared brief, never run
final production, and hand chosen concepts back through `concepts.md` / `storyboard.md`. The chair
may draw `seatModel` values from the optional `global.creativeLab.models` pool described under
Configuration schema; with fewer than 2 distinct bare models it runs a labelled single-model
divergent pass instead of claiming a multi-model council. Skill isolation is bidirectional and
fail-closed: `oc-creative-lab` is chair-only, `oc-creative-ideation` is ideation-seat-only, and
`oc-creative-critique` is critique-seat-only, enforced across `skill` and `oc_delegate`
(case/namespace-canonicalized, non-bypassable by `extraAllowed`); a seat whose round is
unidentified or ambiguous fails closed, and direct native `subagent` launches of
`creative-lab-seat` are blocked.

Every role prompt includes the requirement:

> Always reply to the user in the language they write in (e.g., Turkish, English, etc.).

Natural user prompts are routed by a compact Natural Intent -> Role + `skills[]` table in
`creative-director.md`, backed by symmetric MakeMyClip-first / HyperFrames / FFmpeg
(`loudnorm` single pass) / Inkscape / GIMP / Krita / Seslen TTS (`--sesler`) / Code Mode
`search("<server>")` discovery across all 6 agency prompts, 10 agency skills/references, and
the 4 MCP core skills, plus single-pass Whisper alignment guardrails in
`oc-motion-video-production` and `oc-voiceover-captions`.

`oc-creative-lab` is not preloaded; the director loads it when a Lab starts. `oc-scene-analysis` is a
default skill of `motion-designer` and is loaded on demand by `brand-strategist`.

## 3-Layer agency workspace

The prompts and methodology skills standardize a three-layer layout for multi-client, multi-campaign
work. Top-level `assets/`, `exports/`, and `deliverables/` remain accepted for legacy or simple
single-project workspaces; no migration is required.

1. **Layer 1 — Optional Shared Media Library (`global.sharedLibraryDir`):** an implemented optional
   `oc-studio.json` global key (`~` expansion supported) pointing to a user-configured read-only
   resource pool (for example
   `~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`). `getState`
   resolves it as **read-only metadata** for the Studio Team view; it is never added to
   `assetDirs`, never scanned as workspace media, and never inside MCP write boundaries.
   `oc_fonts` additionally reads `<sharedLibraryDir>/fonts` and optionally mirrors installed fonts
   there when the directory exists. When a shared asset is used in a campaign, **copy it into**
   `projects/YYYY-MM-DD-slug/assets/` and preserve attribution; never link or hotlink outside the
   workspace. Do not create a duplicate stock archive inside `sharedLibraryDir`:
   `oc-pixabay` already manages central deduplicated stock downloads
   (`~/.oc-pixabay/library/`) and exports selected assets into the active project.
2. **Layer 2 — Active Session Workspace Root (one OpenCode workspace per client/channel, e.g. a
   `clients/<client>/` or `personal/<channel>/` directory opened as the session root):** permanent
   approved brand memory directly at workspace root in `brand/`:
   - `brand/profile.md` — company/channel profile, products/services, website, social handles,
     target audience.
   - `brand/brand-kit.json` — palette, typography, logo rules, visual constraints.
   - `brand/brand-voice.md` — tone, form of address, slogans, do/don't copy rules.

   Client-scoped reusable assets live in `assets/` (`logos/`, `products/`, `images/`, `videos/`,
   `templates/`). **Strict memory boundary:** only approved permanent brand facts go into `brand/`;
   campaign briefs, competitor research, drafts, and one-off creative decisions stay inside
   `projects/YYYY-MM-DD-slug/`. Set up the current workspace with `/oc-init` (initializes `brand/`,
   `assets/` subfolders, and `projects/` plus starter brand memory files in the open workspace root;
   for example `/oc-init Yuvana`; existing files are never overwritten), create a new client subfolder
   with `/oc-client` (for example `/oc-client Mis Süt`), or ask in natural language — the director
   can call `oc_client_init` with `mode: "current"` for the active workspace root or
   `mode: "subfolder"` with `clientName` for a new client folder.
3. **Layer 3 — Per-Campaign Project Folder (`projects/YYYY-MM-DD-slug/`):** a date-prefixed ASCII-safe
   slug prevents same-month collisions, sorts chronologically, and stays OS-safe across
   Linux/macOS/Windows; actual copy and content stay UTF-8 in the target language and script
   (DE/TR/EN examples). Subfolders are created **incrementally** (only what the job needs, no empty
   folder bloat for a single post): `brief.md` (objective, deliverables, constraints), `research/`
   (campaign-only competitor/reference research), `assets/` (campaign media, cutouts, copied
   shared/stock assets), `sources/` (editable masters: `.kra`, `.xcf`, `.svg`, HyperFrames projects,
   video edit timelines), `exports/` (drafts, WIP renders, alternatives), `deliverables/` (approved
   final delivery files).

**OpenCode session workspace and Studio active-project focus:** the plugin resolves the active
session's `location.directory` as the workspace root. That directory **must be the client/brand root
containing `brand/` and `projects/`** (for example `clients/acme/`), **not** a campaign subfolder
`projects/<id>/`: opening a campaign subfolder hides `brand/` and removes Studio's project selector,
which is rendered only when `projects/<id>/` folders are discovered at the workspace root.

Studio discovers assets under `global.assetDirs` (default `["assets", "outputs", "exports",
"deliverables", "brand", "projects"]`), pairs editable masters in `projects/<id>/sources/` with
exports in the same project's `exports/` or `deliverables/`, and exposes a project selector
(All, `__brand__`, and each `projects/<id>/` campaign). The `__brand__` brand & assets scope (labeled
"Brand & Shared" in the Studio UI) filters **top-level `brand/` and `assets/` only**;
`sharedLibraryDir` stays outside workspace scanning and is copy-in only. Its resolved path appears
in `getState().sharedLibraryDir` as informational metadata and is never added to `assetDirs` or MCP
write boundaries (`oc_fonts` separately reads `<sharedLibraryDir>/fonts` and optionally mirrors
installed fonts there when the directory exists).

## Bundled methodology skills

Each skill in `skills/` has valid YAML frontmatter (`name`, `description`) and teaches reusable
creative craft without hardcoding concrete role names or embedding external application code or
installers:

- `skills/oc-creative-direction/SKILL.md` - brief framing, message hierarchy, effort calibration,
  dependency sequencing, synthesis.
- `skills/oc-creative-lab/SKILL.md` - chair method for the Creative Lab council (Skip / Enhance /
  Review / Fast / Full modes, blind independent `creative-lab-seat` ideation via `oc_delegate` with `seatModel`,
  `seatRound`, `seatLens`, and `seatLabel`, bare-model distinctness with a labelled single-model
  divergent path below 2 distinct models, mechanism clustering and anonymization, fresh-context
  critique seat, quorum of at least 2 usable seats with one retry, Pareto `concepts.md`, and
  `storyboard.md` handoff; templates in `references/council-templates.md`).
- `skills/oc-creative-ideation/SKILL.md` - role-agnostic blind ideation method for one seat:
  audience insight, optional divergent-mechanism toolkit, anti-cliché checks, format-appropriate
  openings (no universal duration rule for static work), temporary lenses, and compact Idea Cards.
- `skills/oc-creative-critique/SKILL.md` - role-agnostic critique method for one seat: decision
  partner (not final deliverable QA) using mechanism-first evaluation, the logo-swap anti-cliché
  test, format-appropriate opening tests, decisive falsification against the simplest strong
  alternative, soft bands, and a Pareto frontier.
- `skills/oc-brand-strategy-research/SKILL.md` - brand audit, competitive landscape, audience
  insight, evidence hygiene, creative brief.
- `skills/oc-social-growth-research/SKILL.md` - hybrid Desktop Browser + `yt-dlp` discovery,
  workspace-local `brand-kit.json` / `brand-voice.md`, Reels/Shorts/Carousel/YouTube format
  architecture, authorized long-form repurposing, multilingual natural copy hygiene (DE/TR/EN
  examples).
- `skills/oc-advertising-copywriting/SKILL.md` - angles, hooks, message arcs, format adaptation,
  claim verification.
- `skills/oc-art-direction-design/SKILL.md` - visual territory, reference adaptation, composition,
  type and color systems, exports.
- `skills/oc-local-image-prep/SKILL.md` - 100% local, zero-API-key raster prep for <= 4 GB VRAM:
  `realesrgan-ncnn-vulkan` upscaling only for undersized or soft sources, then `rembg` background
  removal,
  `assets/raw/` -> `assets/clean/*.png`, isolated environment and GIMP fallback policy.
- `skills/oc-scene-analysis/SKILL.md` - CPU-only PySceneDetect (`scenedetect-headless`) shot/scene
  boundary detection, `list-scenes` CSV, `save-images` reference keyframes, visual review, and
  `research/scenes/` vs. `assets/scenes/` output paths, with an FFmpeg fallback.
- `skills/oc-motion-video-production/SKILL.md` - beat sheets, sound-off legibility, pacing, safe
  zones, non-overlapping tool matrix (PySceneDetect, MakeMyClip Editor, HyperFrames, FFmpeg),
  export checks.
- `skills/oc-ffmpeg-production/SKILL.md` - role-agnostic FFmpeg/ffprobe delivery recipes: social
  profiles, H.264/AAC, -14 LUFS loudness, UTF-8 subtitles, `blackdetect`/`freezedetect`,
  verification, and system FFmpeg reuse by MakeMyClip.
- `skills/oc-voiceover-captions/SKILL.md` - role-agnostic multilingual voiceover and synced caption
  method: offline two-engine TTS routing (Turkish `seslen-tts`; English/German/French
  `piper-tts`) with voice-direction references, central `whisper.cpp`
  (`whisper-cli` + `ggml-small.bin`) word-level transcription for any Whisper language,
  speech-ready text normalization, 9:16 caption safe zones, music ducking and loudness mastering,
  licensing checks.
- `skills/oc-brand-guardian-qa/SKILL.md` - severity-ranked pre-delivery review, video delivery QA,
  and regression checks.

Separately from these bundled skills, `/oc-doctor` manages 8 upstream skills: 6 HyperFrames skills,
the MakeMyClip `editor` skill, and the OpenPencil `open-pencil` skill (`openpencil-skills` `0.19.0`,
SHA-256 verified).

## Commands and desktop capabilities

The agency workflow uses the plugin's own tools (`oc_delegate`, `oc_client_init`, `oc_studio_preview`,
`oc_fonts`, `oc_qa_check`, `oc_doctor`, `oc_doctor_apply`) alongside native OpenCode Desktop
capabilities:

- `oc_delegate`: assign a role a self-contained brief, selecting sequential or parallel execution
  and `effort: "low" | "balanced" | "deep"`. Fit active child sessions are steered in place for
  revisions via `ctx.session.prompt({ sessionID, delivery: "steer", text })` (per-key FIFO
  queueing, positive identity checks, Creative Lab seat blocks, and liveness re-checks) instead
  of spawning duplicate same-role workers.
- `oc_client_init`: initialize the active workspace root or create a new client subfolder from
  natural language (available to the director and primary sessions; blocked for delegated studio
  subagents and Creative Lab seats). Use `mode: "current"` to initialize the active workspace root,
  or `mode: "subfolder"` with `clientName` to create a new ASCII-safe client folder inside the
  active workspace with `brand/`, `assets/`, and `projects/`.
- `oc_studio_preview`: present deliverables in **Studio Preview**, **Split Compare** (candidate
  beside a brief, reference, or earlier version), or **Browser** mode.
- `oc_fonts`: `list` / `search` / `install` keyless open-source Google Fonts / Fontsource families
  with real `checkText` glyph checks for any language/script (1 family, max 4 weights per install);
  installed fonts are immediately available to Inkscape, GIMP, Krita, FFmpeg, and HyperFrames.
- `oc_icons`: fetch and cache keyless Lucide SVG icons (visible to `creative-director`,
  `art-director`, and `motion-designer`).
- `oc_infographic`: list AntV templates and render offline data/process infographics for
  HyperFrames/Browser (visible to `creative-director`, `art-director`, and `motion-designer`).
- `oc_qa_check`: automated technical QA on finished files (streams, black/frozen/silent ranges,
  expected dimensions/duration) with SHA-256 proofs in `qa-report.json`; it does not judge content
  quality (director and Brand Guardian only). It applies the `oc-inkscape` export-audit receipt
  matching a file's SHA-256 (audit errors block; unreadable or incomplete receipts give
  `incomplete`) and fills `references[]` from tracked production reference images, which
  `oc_delegate` also forwards to `brand-guardian`. Reference-led work needs a `compare_sheet` or a
  `referenceCompareReason` of 8+ characters.
- `oc_qa_proof`: direct visual evidence tool for the director and Brand Guardian (contact sheets,
  reference comparison, detail, alpha, value, contrast and zone proofs, print metadata and SVG
  audit). It does not make a verdict or write `qa-report.json`; follow the QA skill for its modes.
- `oc_cleanup`: `plan` / `apply` / `restore` / `purge` for plugin-created `.oc-work/<callId>/`
  scratch folders verified by host-storage provenance; quarantine first, purge only after 7-day
  retention (root Director session only, `codemode: false`). On a clean campaign close, once
  deliverables and QA exist, verified `.oc-work/` temporary scratch files are also reclaimed
  automatically; failed or interrupted runs and explicitly restored files are left untouched. The
  tool remains available for explicit inspection, restore, and purge.
- CLI research: `websearch` in non-GUI / CLI sessions (including unattended `opencode run`) needs
  `"websearch"` configured in `opencode.json`; without it, OC-Studio steers research to Code Mode `fetch()` inside `execute` (or `webfetch` on OpenCode `<2.7.0`; both under the `webfetch` permission)
  on known official `https://` URLs, and to local sources, instead of failing on an unanswerable interactive form.
- `oc_doctor` / `oc_doctor_apply`: read-only environment check and batch installs/fixes.
  `oc_doctor_apply` is available in primary sessions (including `build` and `creative-director`)
  and blocked only for delegated non-director studio subagents (both context-hook hiding and
  execution-time refusal). `"all"` covers 37 of the 40 doctor targets (all 36 environment tools plus `retired-tools`
  cleanup); only `oc-studio-models`, `studio-isolation`, and `repo-update` are explicit-only.
- `tools.browser.*`: the built-in side Browser for client and competitor websites, public social
  research, and live HTML, SVG, or HyperFrames previews.
- `open_file`: open a produced file in the Desktop session.
- `Session media`: attach and inspect visual or video media in the session.
- `/oc-init`: initializes `brand/`, `assets/` (`logos/`, `products/`, `images/`, `videos/`,
  `templates/`), and `projects/` plus starter `brand/profile.md`, `brand/brand-kit.json`, and
  `brand/brand-voice.md` directly in the currently open workspace root without overwriting existing
  files; an optional client name is accepted (for example `/oc-init Yuvana`).
- `/oc-client`: creates a new ASCII-safe client subfolder with `brand/`, `assets/`, and `projects/`
  inside the current workspace (for example `/oc-client Yuvana` or `/oc-client Mis Süt`). Clients
  and campaigns can also be created through natural-language requests via `oc_client_init`.
- Slash commands (5 total): `/oc-studio` (Desktop GUI: opens the right-side OC-Studio panel),
  `/oc-doctor` (environment, hardware, and wiring check that installs or fixes pending tools; see
  below), `/oc-init` and
  `/oc-client` (above), and `/oc-effort` (sets or inspects session effort as `low`, `balanced`,
  `deep`, or `auto`; for example `/oc-effort low`). An effort set with `/oc-effort` takes precedence
  over a per-delegation `effort` (and switches the session model variant when available);
  `/oc-effort auto` restores automatic effort. Without a lock, a `#variant` pinned on a role's
  `model` wins over the delegation's `effort`, which wins over the role's `defaultEffort`. The
  Desktop Command Palette registers only 2 commands (`Open OC-Studio` / `/oc-studio` and
  `OC-Studio: Paste clipboard image`); the 4 redundant palette effort commands were removed.

### Which tool for which job

| Need | Tool / integration |
| --- | --- |
| Vector graphics, logos, print, PDF | Inkscape via bundled `oc-inkscape` MCP |
| Photo retouching, compositing, masks | GIMP 3 via bundled `oc-gimp` MCP |
| Digital painting, illustration, concept art, 2D frame animation | Krita 5 via bundled `oc-krita` MCP (live ops auto-launch a silent managed background bridge) |
| Stock photos, illustrations, vectors, B-roll video | Pixabay via bundled `oc-pixabay` MCP (24h cache, workspace download, attribution) |
| Pre-edit scene boundaries, shot rhythm, reference keyframes | PySceneDetect (`scenedetect-headless`) via bundled `oc-scene-analysis`; outputs in `research/scenes/<video-slug>/` or `assets/scenes/<video-slug>/` |
| Talking-head / multi-source video editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, NLE XML | MakeMyClip Editor (`@makemyclip/editor`, upstream `editor` skill / `makemyclip-editor` MCP, Node >= 24) with `clip ui` browser timeline; system FFmpeg and central `whisper.cpp` reuse |
| Programmatic motion graphics, kinetic typography, Reels scenes | Upstream HyperFrames CLI + upstream skills |
| Multi-artboard carousels and multi-ratio ads, `.fig` authoring masters (`.pen` is input-only) | OpenPencil CLI (doctor target `"openpencil"`) |
| Targeted photo inpaint and reference color match (GIMP keeps the XCF) | G'MIC CLI (doctor target `"gmic"`) |
| Multi-page editorial, catalog and multilingual PDF layout | Typst CLI (doctor target `"typst"`) |
| Offline 3D product, science and spatial motion | Three.js + glTF Transform inside HyperFrames (doctor targets `"three"`, `"gltf-transform"`) |
| Custom procedural sound effects (CPU, offline) | `earshot` base synthesis (doctor target `"earshot"`); it does not replace human listening |
| Voiceover, narration, spoken Reels, synced captions, multilingual transcription (TR/EN/DE/FR) | Turkish `seslen-tts` (doctor target `"seslen-tts"`); English/German/French `piper-tts` (doctor target `"piper-tts"`, pinned voices); both offline; other languages are a reported blocker with no silent fallback; paid cloud TTS strictly opt-in; central `whisper.cpp` (`whisper-cli` + `ggml-small.bin`) via bundled `oc-voiceover-captions` |
| Custom filters (`blackdetect`/`freezedetect`), bespoke audio mixing, transcoding, `ffprobe` QA | System FFmpeg/ffprobe CLI + bundled `oc-ffmpeg-production` |
| Hybrid social/video research, brand memory, growth formats, long-form repurposing | Desktop Browser (`tools.browser.*`) + `yt-dlp` + bundled `oc-social-growth-research` |
| Conditional 4x raster upscale and background removal (<= 4 GB VRAM, 0 API keys) | `realesrgan-ncnn-vulkan` (only when needed) then `rembg` + bundled `oc-local-image-prep` |
| Offline numerical charts, math/science formulas, network diagrams | Apache ECharts, KaTeX, Viz.js (doctor targets `"echarts"`, `"katex"`, `"viz"`) |
| English-prompt pre-filtering of large keyframe/B-roll archives (not visual QA) | CLIP ViT-B/32 ONNX (doctor target `"clip-onnx"`), CPU-only and offline |
| Noisy raw speech cleanup (never TTS) | DeepFilterNet (doctor target `"deepfilternet"`) |
| 2D character/mascot lip sync | Rhubarb Lip Sync (doctor target `"rhubarb"`; not on ARM64 Linux/Windows) |
| Offline QR/barcode generation and scan verification | `zxing-wasm` (doctor target `"zxing"`) |
| Fonts for any language/script (keyless search, bounded install, real `checkText` glyph checks) | `oc_fonts` (`list` / `search` / `install`, 1 family / max 4 weights per call, optional `<sharedLibraryDir>/fonts` mirroring) |
| Lucide SVG icons (keyless, on demand) | `oc_icons` (visible to `creative-director`, `art-director`, and `motion-designer`) |
| Data, process, comparison infographics (still, or timed HyperFrames composition holding a static frame; any GSAP motion is authored separately) | `oc_infographic` (AntV, offline; visible to `creative-director`, `art-director`, and `motion-designer`) |

External applications are not bundled into the plugin; their four zero-dependency MCP servers
(`oc-inkscape`, `oc-gimp`, `oc-krita`, `oc-pixabay`), skills, and Krita's PyKrita bridge source are
bundled in `oc-studio` and registered in memory from the loaded package via `ctx.mcp.transform` +
`ctx.skill.transform` (see `../../mcps/README.md` for the module contract and the
contributor/development manual `opencode.json` option in a git checkout). User `opencode.json`
entries still win over the bundled defaults, and `/oc-doctor` removes only stale `0.1.0` static
cache entries, preserving custom user keys/env/overrides. HyperFrames (`heygen-com/hyperframes`) is used directly via its
upstream CLI and skills (refresh with `npx hyperframes skills update`) and is never forked here;
its rendered scenes pass through FFmpeg delivery and QA when needed. MakeMyClip Editor
(`@makemyclip/editor`, Node >= 24) is used directly via its upstream `editor` skill and
`makemyclip-editor` MCP (interactive `clip ui` timeline previewable in the OpenCode Desktop right
Browser pane); it always reuses system FFmpeg via `MAKEMYCLIP_FFMPEG_PATH` and the single central
`whisper.cpp` runtime via `MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL`. The doctor writes
these to the OpenCode V2 `environment` key of `mcp.servers.makemyclip-editor` (not the legacy
`env` key; any legacy managed `env` values are migrated) and creates `mcp.servers` when it is
absent — never in the agent shell. `oc_doctor`'s `whisper-model`
item reports the single central model path: `~/.cache/oc-studio/whisper/ggml-small.bin` on
Linux/macOS or `%LOCALAPPDATA%\oc-studio\cache\whisper\ggml-small.bin` on Windows (~466 MiB
multilingual TR/DE/EN, CPU-friendly, no GPU or API cost); pass that literal path to direct
`whisper-cli` commands. FFmpeg and `ffprobe` are used directly as installed system CLIs guided by
`skills/oc-ffmpeg-production/SKILL.md`. PySceneDetect (`scenedetect-headless`) runs CPU-only in an
isolated Python environment managed by `/oc-doctor` (never global system pip or GIMP/Krita Python;
zero GPU/API/LLM requirement). Auto-Editor is intentionally excluded: licensing limits plus native
`blackdetect`/`freezedetect` and MakeMyClip silence/retake removal already cover that workflow.

### Environment check and batch fixes

Running `/oc-doctor` checks local applications and MCPs, then installs or fixes every pending,
missing, or outdated tool among all 36 environment tools directly, without asking. Nothing is
installed without a doctor setup you start or an explicit request. A direct
`oc_doctor` call is read-only by itself: the agent applies the pending tools when you asked to set
up, fix, or update, and only reports findings for a read-only inquiry or an internal re-check.
Delegated specialists never apply; they report missing tools to the coordinator.

The only interactive question (native `question` tool) appears when `oc-studio-models` differs
from, or is missing, the recommended role preset: keep your current role models, or apply the
recommended preset (the question discloses replacement when customized models exist). Keeping the
models, or dismissing the question, still applies all pending tool installs and updates without
touching your models. `studio-isolation` is never added by automatic setup (an existing outdated
block is refreshed).

A single `oc_doctor_apply` (`confirm: true`) performs the batch install/fix without further prompts (including
installing Krita's bundled PyKrita bridge source) and automatically re-verifies the environment.
The four bundled
`oc-inkscape`, `oc-gimp`, `oc-krita`, and `oc-pixabay` servers and all 30 bundled skills are
registered in memory from the loaded package (`ctx.mcp.transform` + `ctx.skill.transform`) — the
`opencode-config` target writes no static npm-cache paths; it instead detects and safely removes
stale `0.1.0` static `mcp.servers` / `skills` entries, preserving custom user keys, environment
values (for example a custom `PIXABAY_API_KEY`), and overrides such as `disabled: true`, and repairs
only broken user-declared entries. `oc_doctor_apply` is available in primary sessions (including
`build` and `creative-director`) and blocked only for delegated non-director studio subagents,
enforced by both context-hook hiding and execution-time refusal. On Windows, allow any UAC elevation prompt, expect a
PATH refresh or new session for newly installed CLIs. A live `oc-krita` bridge operation silently
auto-launches Krita in the background once the PyKrita plugin is installed and enabled
(`autoLaunchBridge` in `krita_status`, `OC_KRITA_AUTO_LAUNCH=0` to disable); only restart Krita if
it is already open while updating the bridge plugin or if auto-launch fails. Re-check with
`oc_doctor` before starting tool-dependent work.

The doctor does not ask which languages you produce in. Production languages can be saved as
`global.productionLanguages` in `oc-studio.json` (through `oc_doctor_apply`) and, with your
hardware profile (see `global.hardware` below), tune recommendations: `targets: ["recommended"]`
(which requires saved or supplied languages) installs the language-recommended subset, such as
`seslen-tts`, `cmudict`, and Tesseract language packs, while `targets: ["all"]` installs the full
set. It is an optimization, never a restriction: later work in another language reuses installed engines
(including the single shared central `ggml-small.bin`) and prepares only what is missing. Install
plans list upfront downloads separately from first-use weights (for example the `seslen-tts`
target pre-warms its ~330 MB Turkish voice weights at install, while the optional `--denetim`
recognizer downloads on first use, unless already cached).

Doctor-managed local CLI targets also include `yt-dlp` (public metadata and authorized client pulls),
`realesrgan` (`realesrgan-ncnn-vulkan` upscaling), `rembg` (isolated CPU/ONNX background removal via
`uv tool` / `pipx` / managed venv, never global system or app-embedded Python),
`scenedetect-headless` (CPU-only PySceneDetect in an isolated Python environment), central
`whisper.cpp` (`whisper-cli` + single `ggml-small.bin`), and `@makemyclip/editor` (Node >= 24).
The full setup (`/oc-doctor` or `targets: ["all"]`) also includes `uv` (fast isolated Python
manager), `tesseract` (OCR), `seslen-tts` (Turkish TTS), `piper-tts` (English/German/French TTS),
`cmudict` (CMUdict English pronunciation dictionary for Turkish TTS), `antv-infographic`,
`openpencil` (headless design layout and export), `three` and `gltf-transform` (offline 3D),
`earshot` (base procedural SFX only; never its listening models), `echarts`, `katex` and `viz`
(offline charts, formulas and graph diagrams), `clip-onnx` (CPU media pre-filtering),
`deepfilternet` (raw-speech denoising), `rhubarb` (2D lip sync), and `zxing` (QR/barcode
generation and scan verification), `gmic` (targeted photo repair and color match), `typst`
(multi-page PDF layout), and `openpencil-skills` (upstream `open-pencil` skill). Tesseract OCR
language packs cover `tur`, `eng`, `deu`, and `fra`.
Tools are reported with their actual state, never as installed while pending. When `uv` is missing, `oc_doctor_apply` automatically
installs it first in the same batch as a prerequisite for Python-backed targets (`seslen-tts`,
`piper-tts`, `earshot`, `rembg`, `scenedetect`, and Linux `yt-dlp`), falling back to `pipx` / system Python
if the `uv` install is unavailable. The explicit-only `studio-isolation`
target (project `skill.use` / `mcp.use` policies; see Studio isolation below) is likewise never
included in `"all"` and is opt-in only, on explicit request. If a local image CLI is missing, fall back to GIMP 3 masks and
LoHalo/NoHalo scaling; if `scenedetect` is
missing, `oc-scene-analysis` falls back to FFmpeg `select='gt(scene,0.3)'` keyframe extraction.

`/oc-doctor` also probes an optional, explicit-only `oc-studio-models` recommendation. It reads the
declarative recommended preset from
[`examples/oc-studio.opencode-go.json`](examples/oc-studio.opencode-go.json), matches it against the
live model catalog, and only marks it fixable when at least one unconfigured role's model is
available (filtering `variantsByEffort` to advertised variants). A role `fallback` is written only when
the same provider offers that model, and is never promoted to primary; `global.creativeLab` is written
only when no config layer defines it (`{ "models": [] }` counts) and at least two of its models are in
the catalog. Apply it explicitly with
`oc_doctor_apply` (`targets: ["oc-studio-models"], confirm: true`): by default — under
`scope: "all"` or `scope: "global"`, consistent with `productionLanguages` — it writes to the global
`oc-studio.json` (`~/.config/opencode/oc-studio.json`), and only to the project
`.opencode/oc-studio.json` when `scope: "project"` is passed; existing global settings, custom
roles, already-configured role models, and any `fallback` (including `null`) are preserved.
`"all"` never includes `oc-studio-models`.

The current preset assigns `opencode-go/muse-ember-1.1` to `creative-director`, `copywriter` and
`brand-guardian`, and `opencode-go/deepseek-v4.1-flash` to `brand-strategist`, `art-director` and
`motion-designer`, with per-role fallbacks and a three-model Creative Lab pool (no MiMo). The preset
file is authoritative for variants and fallbacks.

**Subscription profiles:** `oc_doctor_apply` also takes `modelProfile` (with `"oc-studio-models"`
in `targets`), one of `go`, `claude`, `openai`, `gemini`, `go-claude`, `go-openai`, `go-gemini`,
`claude-openai`, `claude-gemini`, `openai-gemini`, `go-claude-openai`, `go-claude-gemini`,
`go-openai-gemini`, `claude-openai-gemini` or `go-claude-openai-gemini`. The tables are read from
[`examples/role-model-profiles.md`](examples/role-model-profiles.md), and every model and variant is
checked against the live catalog. With `overwriteModels: true` the profile also replaces the Creative
Lab pool (kept if fewer than two of its Lab models are available). A role whose primary model is
missing temporarily uses its single fallback; with neither, its settings stay as they are. Both cases
are reported. Gemini profiles depend on a Google pilot meant for personal use (declared end
2027-01-09). After
an `oc-studio-models` apply, the active director session switches to the configured model
immediately. A director session is also aligned once on its first message (remembered across plugin
reloads), so later manual model choices are left alone. Models missing from the live catalog are not
switched to.

The probe also reports configured models that are missing from the live catalog and neutral
preset drift (model, `variantsByEffort`, and `fallback` differences against the current preset;
`defaultEffort` and an explicit `null` fallback are not drift). Replacing already-configured
models is never automatic: it happens only when you choose to apply the preset in the doctor's
model question, or through an explicit `oc_doctor_apply` call with `targets: ["oc-studio-models"]` and `overwriteModels: true` (`"all"` is
not enough). Overwrite is layer-aware — use `scope: "project"` when project overrides differ
from the global file — replaces each preset role's model together with its variants, keeps an
explicit `null` fallback disabled, and leaves custom roles untouched; if another config layer
still overrides the written values, the apply result warns about it.

**Migrating from the earlier preset:** by default the doctor does not upgrade roles that already
have a model; it reports `already_ok` when all of them do. To adopt the current distribution,
either choose the recommended preset when the doctor asks, apply `oc-studio-models` with `overwriteModels: true` (above), copy `model`,
`variantsByEffort`, `fallback`, and `global.creativeLab` from the preset into your
`oc-studio.json`, or remove those keys and apply `oc-studio-models` again.

`repo-update` is a second explicit-only doctor target
(`oc_doctor_apply` with `targets: ["repo-update"], confirm: true`), never included in `"all"`. For
local git checkouts with a clean working tree, it runs `git pull --ff-only`, `npm install`, and
`npm run build` to update the checkout and rebuild `dist/`. On npm installs it reports a clean `ok`
status showing the installed version and the `opencode plugin update` hint (instead of a confusing
`skipped` warning).

### Studio isolation (two layers)

Cross-plugin / cross-skill isolation is always opt-in and has two independent layers:

- **Layer 1 — `studio-isolation` doctor target** (explicit-only, never in `"all"`): writes OpenCode
  V2 last-match-wins `policies` (`skill.use` and `mcp.use`: deny all, then allow the studio ids) into
  the project `.opencode/opencode.json` only — never the global config and never a blanket
  `plugin.use` deny. Reload OpenCode to apply them. To disable one specific foreign plugin, add a
  manual `"-<plugin-id>"` exclusion yourself. On upgrade, if an older managed block is missing
  current allow patterns, the doctor reports it as outdated and the refresh inserts the missing
  patterns in place after the managed `*` deny, so later user rules still win.
- **Layer 2 — `global.skillScope`** (`{ mode: "all" | "studio", extraAllowed?: string[] }`, default
  `"all"`): a studio-role-only runtime gate. In `"studio"` mode a studio role's `skill` calls and
  `oc_delegate` skill lists may use `oc-*` skills, HyperFrames/MakeMyClip studio skills, the role's
  `defaultSkills`, and `extraAllowed` ids; non-studio agents are never restricted. Creative Lab
  skill isolation is bidirectional and fail-closed beyond Layer 2: `oc-creative-lab` is
  chair-only, `oc-creative-ideation` is ideation-seat-only, and `oc-creative-critique` is
  critique-seat-only, enforced across `skill` and `oc_delegate` (case/namespace-canonicalized,
  non-bypassable by `extraAllowed`); unidentified or ambiguous seat rounds are refused, and
  direct native `subagent` launches of `creative-lab-seat` are blocked.

## Configuration schema

`oc-studio.json` is resolved in layers, with later layers overriding earlier ones: bundled defaults
(`src/config.ts`), user-level settings (`$XDG_CONFIG_HOME/opencode/oc-studio.json` or
`~/.config/opencode/oc-studio.json` across Windows, macOS, and Linux, with a Windows fallback to
`%APPDATA%\opencode\oc-studio.json` only if the primary file is absent), workspace/project
configuration (`.opencode/oc-studio.json`, falling back to `<workspace>/oc-studio.json`), and plugin
options.

The implemented shape has two top-level objects: `global` (`defaultEffort`, `directorId`,
`assetDirs`, optional `sharedLibraryDir`, optional `watchdog`, optional `hardware`, optional
`productionLanguages`, optional `creativeLab`, optional `skillScope`, optional `toolSurfaces`,
optional `qa`, optional `fallback`) and `roles`, an object keyed by role ID (not an array).
`assetDirs` defaults to `["assets", "outputs", "exports", "deliverables", "brand", "projects"]`.
`global.sharedLibraryDir` is optional (`~` expansion is resolved in `getState`); it is exposed as
read-only metadata for Studio and is never added to `assetDirs` or MCP write boundaries, while
`oc_fonts` reads `<sharedLibraryDir>/fonts` and optionally mirrors installed fonts there when the
directory exists. Optional `global.creativeLab.models` is an array of bare model identifiers the
chair may draw `seatModel` values from for Creative Lab seats; it does not configure production
roles, and the distinct-model and quorum rules in `oc-creative-lab` still apply. Optional
`global.creativeLab.variantsByModel` maps a bare `provider/model` to per-tier seat variants. Each role
entry accepts `mode`, `model`, `defaultEffort`, `variantsByEffort`, `fallback`,
`promptFile`, `defaultSkills`, `disabled`, and `permissions` (plus optional `name`, `description`,
and `instructions`). Default effort modes are `"auto"`, `"low"`, `"balanced"`, and `"deep"`;
`variantsByEffort` maps each tier to a model variant such as `"low"`, `"medium"`, or `"high"`.
Optional `global.skillScope` is `{ mode: "all" | "studio", extraAllowed?: string[] }` (default
`"all"`): in `"studio"` mode only studio roles are gated at runtime to `oc-*` skills,
HyperFrames/MakeMyClip studio skills, their `defaultSkills`, and `extraAllowed` ids (see Studio
isolation above). Bundled MCP servers and skills are registered in memory via
`ctx.mcp.transform` + `ctx.skill.transform`, not in `opencode.json`; a user `opencode.json` `mcp`
entry (for example `disabled: true` or a custom `PIXABAY_API_KEY` environment) still wins over the
bundled default. All six bundled roles default to `"balanced"`.

`roles.<id>.fallback` is `{ "model": "provider/model[#variant]", "variantsByEffort": { ... } }`, or
`null` to disable it. It is a single hop, used when the role's `model` is missing from the catalog or
cooling down after a rate limit, a repeated transient error, a deprecated model, or an exhausted quota
(quota only when the fallback is a different model; never after payment, account, authentication, or
bad-request errors). The fallback uses only its own variant map. Switching a
running session requires the same provider as `model`; a cross-provider fallback applies to delegations,
and the Director additionally fails over cross-provider under the same single-hop
primary+fallback discipline with cooldown recovery. Orchestration resilience also covers restart
reconciliation with child re-adoption, compaction continuity, cooperative `file-write-lease`
write-conflict protection, and live token/TTFT/TPS telemetry.

`global.hardware` is optional and tunes heavy local work to the machine: `profile` (`"auto"` by
default, or `"compact"`, `"standard"`, or `"workstation"`), `preferredVideoEncoder` (a verified
FFmpeg encoder name), and `realesrganTileSize` (the `realesrgan-ncnn-vulkan -t` tile size; `0` or
32–1024). The tiers resolve the `auto` profile as `compact` (small tiles, one heavy job at a
time), `standard` (balanced concurrency and tile sizes), or `workstation` (higher heavy-job
concurrency and automatic tile size, `0`, letting Real-ESRGAN choose). Call `oc_doctor` with
`{ section: "hardware" }` once before the
first encode or upscale for the fast-path resolved profile — verified
`ffmpegInputArgs`/`ffmpegVideoArgs`, `maxHeavyConcurrentJobs`, `whisperThreads`,
`hyperframesConcurrency`, `maxParallelStaticJobs`, and `realesrganTileSize` — and reuse it for
the session; when it is unavailable, fall back to `libx264` and one heavy job at a time.
`maxHeavyConcurrentJobs` (1–8),
`whisperThreads` (1–32), `hyperframesConcurrency` (1–8), and `maxParallelStaticJobs` (1–8)
override the tier-derived values. `maxParallelStaticJobs` defaults by tier to `compact: 2`,
`standard: 3`, `workstation: 3`, rising to `4` on a high-core `workstation` (>= 16 threads and
>= 23 GiB RAM, where the HyperFrames total also rises to 6). `hyperframesConcurrency` is a
machine-wide total, not a per-job allowance: concurrent motion jobs share it safely through the
per-job `[Hardware]` HyperFrames share, under the director's machine-wide `[Hardware budget]`
directive. The Automatic Resource Gate enforces this budget at execution time: heavy shell
commands queue FIFO up to `maxHeavyConcurrentJobs` and live `oc-krita` `doc_*` bridge calls are
serialized in a single FIFO slot, while lightweight shell commands and `krita_status` /
`krita_bridge_setup` stay ungated; queued sessions are exempt from Watchdog stall handling while
they wait (`setResourceWait`), and live gate state streams to the GUI via `resourceGate.updated`.

### Optional limits

Every key below is optional. Out-of-range numbers are clamped and non-numbers ignored, both with a
warning.

| Key | Default | Range | Effect |
| --- | --- | --- | --- |
| `global.watchdog.maxInterruptAttempts` | `2` | 1–5 | Failed interrupt calls tolerated per worker turn |
| `global.watchdog.maxAlternationRepeats` | `5` | 2–10 | Cap on A-B repeats before an alternating tool cycle counts; `maxIdenticalToolCalls` applies when lower |
| `global.hardware.maxHeavyConcurrentJobs` | by tier | 1–8 | Recommended concurrent heavy jobs |
| `global.hardware.whisperThreads` | by CPU and tier | 1–32 | Recommended `whisper.cpp` threads |
| `global.hardware.hyperframesConcurrency` | by CPU and tier | 1–8 | Machine-wide HyperFrames total, divided safely across concurrent motion jobs |
| `global.hardware.maxParallelStaticJobs` | `compact: 2`, `standard: 3`, `workstation: 3–4` | 1–8 | Recommended concurrent independent static jobs |
| `global.toolSurfaces.launchTimeoutMs` | `15000` | 3000–120000 | Preview tool launch timeout |
| `global.toolSurfaces.listTimeoutMs` | `6000` | 1000–60000 | Tool status, list, and stop command timeout |
| `global.toolSurfaces.maxManagedClipProcesses` | `4` | 1–8 | Concurrent managed MakeMyClip processes |
| `global.qa.totalTimeoutMs` | `600000` | 30000–3600000 | Total `oc_qa_check` time budget |
| `global.fallback.rateLimitCooldownMs` | `300000` | 60000–900000 | Cooldown after a rate limit without a retry-after hint |
| `global.fallback.transientCooldownMs` | `120000` | 30000–600000 | Cooldown after a repeated transient error |
| `global.fallback.deprecatedCooldownMs` | `3600000` | 60000–86400000 | Cooldown after a deprecated-model error |

`toolSurfaces` is read when the plugin loads, so reload after changing it.

The JSON below shows the built-in `global` defaults plus the optional `sharedLibraryDir` key.
The full six-role default configuration is in
[`examples/oc-studio.example.json`](examples/oc-studio.example.json); a directly copyable recommended
provider preset is available in
[`examples/oc-studio.opencode-go.json`](examples/oc-studio.opencode-go.json). For other subscription
mixes (15 profiles across OpenCode Go, Claude Pro, ChatGPT Plus and Google AI Ultra), see the role
and model profile reference in [English](examples/role-model-profiles.md) or
[Turkish](examples/role-model-profiles.tr.md).

```json
{
  "global": {
    "defaultEffort": "auto",
    "directorId": "creative-director",
    "assetDirs": ["assets", "outputs", "exports", "deliverables", "brand", "projects"],
    "sharedLibraryDir": "~/OC-Studio-Workspace/shared-assets"
  },
  "roles": {
    "creative-director": {
      "mode": "primary",
      "model": null,
      "defaultEffort": "balanced",
      "variantsByEffort": {
        "low": "low",
        "balanced": "medium",
        "deep": "high"
      },
      "promptFile": "prompts/creative-director.md",
      "defaultSkills": ["oc-creative-direction"],
      "disabled": false,
      "permissions": {}
    },
    "brand-strategist": {
      "mode": "subagent",
      "model": null,
      "defaultEffort": "balanced",
      "variantsByEffort": {
        "low": "low",
        "balanced": "medium",
        "deep": "high"
      },
      "promptFile": "prompts/brand-strategist.md",
      "defaultSkills": ["oc-brand-strategy-research", "oc-social-growth-research"],
      "disabled": false,
      "permissions": {}
    }
  }
}
```

## Desktop Studio features

The `gui-experimental` surface provides the Studio experience for reviewing creative output. It
follows a unified
[Sidebar Design System](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/gui-experimental/DESIGN-SYSTEM.md)
and adds `ffprobe`-verified FPS/codec metadata, `shots.json` Storyboard support, and Creative Lab
decision comparison:

- **Studio Preview**: inspect a single deliverable at its intended aspect ratio, with a
  carousel/revision filmstrip and zero-disk FFmpeg video poster frames (`<= 48 KB` JPEG).
  Distinct corner badges separate QA approval (`QA Pass` / `QA Fail` / `QA Incomplete`) from
  hash integrity (`Integrity ✓`), delivery receipt (`Delivered`), and stale state.
- **Split Compare**: compare two versions, or a deliverable against a brief or reference.
- **Browser**: open live HTML/SVG or motion previews in the Desktop side Browser.
- **Session media**: surface media produced during a session for quick review and handoff,
  including worker produced-artifact previews.
- **Assets**: list captures under Research and badge icons for quick review, with 2×2
  carousel/series collage grouping.
- **Team**: the first/default tab (`Ekip`) — show the configured agency team view, including
  read-only shared-library metadata, an active `N×` concurrency badge on the Graph (including
  dense and narrow band-wrapped mode), distinguishable `Role · Task` labels on Overview and
  Timeline for parallel same-role workers, `fallback` / `retry` / `compaction` / `interrupted`
  Timeline markers, a Creative Lab visual mockup grid, an expandable Campaign Continuity &
  Recovery drawer, Provider Wait & Cooldown progress bars with idle expiry redraw,
  multi-session fallbacks, and a per-model+variant telemetry table with Pareto speed scatter
  (including Creative Lab seats; `—` for unmeasured metrics, never quality rankings). The
  Overview tab also shows a compact 2×2 Resource Gate grid (Heavy jobs, Krita bridge, Static
  jobs, Queue) with an active file-write lease indicator in narrow and wide sidebars, and a
  conditional composer attention pill (`studio-attention`) surfaces work needing attention.
  Each Agency Role shows its model inline, where you can change it with 1-step undo.

Studio capabilities are declared in `gui-experimental/plugin.toml` (which publishes the
`oc-studio.studio.v1` cross-plugin contract, with fallback `oc-studio.studio`; EN/TR locale
parity is **706 keys**), and the Studio's types are checked with `npm run typecheck:gui` from
the repository root. The **Live Editors** strip (`tools-bar.js`) shows HyperFrames/MakeMyClip
editor state with distinct semantic status dots, borders, and responsive short labels across
all 5 states (`running` green, `available` blue/`accent`, `stopped` / `noComposition` neutral
gray, `unavailable` orange/`warning`) at narrow/medium/wide widths (`320 / 380 / 520px`).
**Open Embedded** opens the editor in an OpenCode Desktop side Browser tab next to Studio. If the
built-in browser cannot open, Studio shows the real reason and never switches to the system browser
on its own; use **External Browser** for that. The same running surface is not launched twice.

## Development scripts

Run from the repository root:

```powershell
npm run typecheck --workspace=packages/oc-studio
npm run typecheck:gui
npm run build --workspace=packages/oc-studio
npm run test --workspace=packages/oc-studio
```

Or run `npm run verify` to check every workspace at once (`typecheck`, `typecheck:gui`, `build`,
`test`, `check:prompts`, `check:package`, `check:secrets`, `check:repo`). Source modules are sized by
cohesion, not a hard line cap: `<=300` lines ideal, `301-500` watch, `501-1000` split candidate if
responsibilities diverge, `1001+` priority split; a cohesive module is never split mechanically.
Skills follow Agent Skills Progressive Disclosure. Before publishing, the maintainer runs `npm run release:check` and
`npm pack --dry-run --workspace=packages/oc-studio`; see the root
[CHANGELOG.md](https://github.com/huseyincig/oc-studio/blob/main/CHANGELOG.md).

### Local git-checkout development and live updates

For development from source, clone `https://github.com/huseyincig/oc-studio` and register
`packages/oc-studio` in a project's `.opencode/opencode.json` or global
`~/.config/opencode/opencode.json` with a `file:///` URL (use forward slashes on Windows):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["file:///C:/path/to/oc-studio/packages/oc-studio"]
}
```

OpenCode V2 watches `gui-experimental/` live, while the server plugin loads compiled `dist/`
artifacts: after editing server-side TypeScript sources under `src/`, run `npm run build
--workspace=packages/oc-studio` and reload or restart the OpenCode server. After editing
`prompts/*.md`, `skills/oc-*/SKILL.md`, or `oc-studio.json`, reload or restart the server.
Run `opencode plugin list` to confirm `oc-studio` is registered, and approve/enable the GUI part in
OpenCode Desktop **Settings › Extensions › Plugins** if prompted so the **OC-Studio** panel
and `oc_studio_preview` tool become available in sessions.

This `file:///` registration loads `packages/oc-studio` from the local git checkout. For the
single-package npm distribution, use `"plugins": ["oc-studio"]` as in the Quick start. See the
[root README](../../README.md) for installation steps.

## License

MIT. External tools, models, and adapted references keep their own licenses; see
[Third-Party Notices](https://github.com/huseyincig/oc-studio/blob/main/THIRD_PARTY_NOTICES.md).
