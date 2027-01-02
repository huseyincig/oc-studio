---
name: oc-motion-video-production
description: Plan and produce short-form video, Reels-style edits, kinetic typography, and motion graphics with beat-locked cuts, layered local sound design, spoken-video execution, 9:16 safe zones, intentional pacing, and verified exports.
---

# Motion and Video Production Method

Use this method to turn a concept and script into moving deliverables. It is independent of any
particular editor, renderer, or generation service; choose the tools available in the session,
preferring already-installed local capabilities.

## Workspace layout and assets

Read approved permanent brand memory from `brand/profile.md`, `brand/brand-kit.json`, and
`brand/brand-voice.md` when present, alongside `projects/YYYY-MM-DD-slug/brief.md` (or a top-level `brief.md` in
simple workspaces); never write campaign-specific notes, drafts, or decisions into `brand/`. Work
inside `projects/YYYY-MM-DD-slug/` (date-prefixed ASCII-safe slug for chronological, OS-safe names;
UTF-8 copy in DE/TR/EN), creating only the folders the job needs: `brief.md`, `research/`, `assets/`
(media, cutouts, copied shared/stock assets), `sources/` (HyperFrames projects, MakeMyClip
timelines, NLE XML projects), `exports/` (drafts, WIP renders, alternatives), and `deliverables/`
(approved finals). Legacy top-level `assets/`, `exports/`, and `deliverables/` remain accepted.

If a user-configured shared media library (`sharedLibraryDir`, for example
`~/OC-Studio-Workspace/shared-assets/{images,videos,music,sfx,fonts,templates}`) supplies an asset,
**copy it into** the active project's `assets/` with attribution preserved; never link or hotlink
outside the workspace and do not duplicate `oc-pixabay`'s central deduplicated stock downloads in
`~/.oc-pixabay/library/`.

## 1. Plan the beat sheet

Translate the actual script, source or objective into a meaningful sequence before producing
frames. For story, narration, education, documentary, demonstrations, animation, or complex edits,
read [editorial shot and animation craft](references/editorial-shot-and-animation-craft.md).
For original writing not yet supplied, obtain literal content before dependent visual/timing work
(the writing method owns scripts); simple visuals, supplied scripts and mechanical edits need no
extra writing stage. Inspect existing competent script/storyboard without rewriting it.

- Opening: orient the viewer, raise a question or present a truthful visual promise. A 1.5 s visual
  hook and <= 6-word display hook are starting defaults for suitable ads/shorts, not requirements.
- **Promise → first proof/payoff:** identify the opening promise or question and the first
  meaningful answer, progress, proof or payoff. For a persuasive opening show credible proof
  early (result/demo/detail) and assign this span to the §6 sole owner. For narrative mystery
  the first progress earns the eventual payoff; do not spoil it.
- Development: use the selected relationship — narrative cause, chronology, explanation,
  comparison, demonstration, visual mood or other coherent relation. Each shot or hold advances it.
- Resolution: fulfill the premise with a result, answer, emotional turn, punchline, visual hold,
  loop or CTA only when relevant. Do not omit an essential action or setup.
- Allocate actual spoken words, on-screen anchors, access captions, scene/shot time, holds,
  movement and sound; measure real voice timing where used. Avoid forcing every piece into
  establish → kinetic callout → product zoom → CTA or 2–4 s resets. Some educational, documentary
  or dramatic sequences deliberately hold a wider shot or reaction longer.

For energetic ad/launch, music-led promo or rhythmic social work lacking a user-selected treatment,
start from the existing lively shot rhythm (establish → kinetic callout → product detail → held
action), local beat grid, ducked bed for speech and purposeful SFX; adapt to the actual offer and
proof. For documentary, science, personal reflection, dialogue or silent work select rhythm from
the intended experience, not that ad arc. A deliberate quiet luxury ad can also override the
lively default. Record the treatment in the plan. For complex work check the proposed sequence or lightweight animatic before the full render;
for simple work use the existing preview. Choose cuts for meaning; beat sync when musically
appropriate.

**Medium and source per scene:** before choosing a renderer, apply the Art Direction Decision and its **Route discipline** in
`oc-art-direction-design` to every hero subject and scene, and record the choice in the plan. Real
material comes from its
[sourcing chain](../oc-art-direction-design/references/real-visual-sourcing.md).
For substantive constructed illustration or character/prop assets, the actual asset author reads
[illustration and form craft](../oc-art-direction-design/references/illustration-and-form-craft.md) before authoring. Reuse an accepted rendered form and its editable parts for repeated shots; verify identity, joins and interaction in the final motion rather than regenerating the object each scene.

### Visual & LOOK Direction

Bridge `brief.md`'s **Visual Direction / Style Lock** and shared `assets/MANIFEST.md` (when present) into the composition before authoring motion or grading:

- Derive the `LOOK` line following `hyperframes/references/look.md`'s hierarchy: `design spec -> brand capture -> reference film/image -> subject's own world`.
- Upstream HyperFrames `assets/frame-presets/` and studio/workspace templates (workspace `assets/templates/`, `sharedLibraryDir/templates/`, and runtime-injected `[Studio templates]` such as `hyperframes/editorial-reel-starter.html` and `threejs/studio-stage-starter.html`) are distinct local layout libraries; inspect either as a free starting reference whenever a frame structure fits — not limited to slide decks or named preset requests. List the installed HyperFrames `assets/frame-presets/` directory (from the skill root reported by `oc_doctor`) to inspect real filenames before reading — never guess preset filenames, and skip it if absent.
- Apply `media-use` local grading for look consistency (reject third-party stock logos/watermarks per `real-visual-sourcing.md`), and verify color continuity with companion static campaign assets using `hyperframes grade-compare --for <target>` (SDR whole-media only; prove grades with before/after contact sheets).

## 2. Design for the viewing environment

Most short-form video is watched on a phone, often without sound:

- Put essential text in high-contrast captions sized for small screens (2-4 words per beat, max 2
  lines, <= 20 chars/s, inside 9:16 burned-in caption safe zones: top ~150 px, bottom 260-320 px,
  right 180-240 px for the action rail, left >= 96 px). Use a **single caption channel**: do not
  stack duplicate upper title strips repeating lower-third subtitles.
- **Turkish CSS `uppercase` pitfall:** inside `lang="tr"`, `text-transform: uppercase` turns English lowercase `i` into dotted `İ` (e.g., `SPECİALTY`); write literal uppercase or wrap foreign phrases in `lang="en"`.
- Keep one focal point per beat so motion reinforces the message instead of competing with it.
- Avoid placing captions, logos, or calls to action where platform interface elements overlap.
- Respect the requested aspect ratio throughout, and check both full-frame and cropped views.
- Make the opening frame strong enough to work as a thumbnail.

## 3. Motion discipline: beat-locked, layered, intentional

Adapted as a conceptual motion discipline for HyperFrames, MakeMyClip, and FFmpeg (no external
renderer framework required):

- **Beat-locked cuts and kinetic transitions (when music-driven):** derive `beats`, `downbeats`, `bpm`, `sections`,
  `onsets`, `loudness`, and `silence` locally with HyperFrames and snap cuts, kinetic text
  reveals, camera moves, and transitions to those JSON timestamps rather than guessing frame
  numbers. Reserve the biggest visual resets for downbeats or energy drops.
- **Layered sound design:** choose needed stems — speech, ambience, optional music ducked under speech, and/or purposeful SFX. When music-driven, time hits to `beats`/`downbeats`/`onsets` timestamps; otherwise time them to meaning, action or phrasing. Place them as `<audio>` elements in the
  HyperFrames composition HTML, or with FFmpeg `adelay` + `amix` (sidechain ducking via
  `oc-ffmpeg-production`). Keep speech intelligible; never let music or SFX fight the narration.
- **Music, SFX, video & Lottie sources:** HyperFrames' bundled royalty-free SFX
  (`media-use/audio/assets/sfx/*.mp3`, e.g. `whoosh-cinematic.mp3`, `impact-bass-1.mp3`, `pop.mp3`,
  `riser.mp3`, `click-soft.mp3`), workspace or `shared-assets/{music,sfx}/` libraries, or subtle
  FFmpeg-synthesized cues when no library file exists. Additional curated free sources (verified
  per-source access and licenses in `real-visual-sourcing.md`): **Freesound** (`freesound.org`,
  filter CC0/CC-BY only), **Mixkit** SFX & video (`mixkit.co` / `assets.mixkit.co`, Free License),
  **Pixabay SFX** (`pixabay.com/sound-effects/` via Browser — `oc-pixabay` MCP covers photo, video
  and vector only), **Openverse audio** (`api.openverse.org`, verify CC0/PDM/CC-BY), **Pexels
  video** (`pexels.com`, Pexels License), and **LottieFiles** free JSON (offline player only, verify
  per-animation license). For custom CPU procedural effects, ambience or a cohesive pack, use
  `earshot` ([earshot SFX production](references/earshot-sfx-production.md)).
- **3D product, science or spatial motion:** Three.js with glTF Transform inside HyperFrames, offline
  and seek-driven ([3D production](references/threejs-3d-production.md)).
- **Charts, formulas and network diagrams:** ECharts, KaTeX or Viz.js inside HyperFrames science,
  data and network compositions
  ([charts, formulas and diagrams](../oc-art-direction-design/references/charts-formulas-diagrams-guide.md)).
- **Raw speech cleanup and 2D lip sync:** `deepfilternet` for noisy raw user recordings only (never
  clean TTS); `rhubarb` for cartoon or mascot mouth cues, using `-r phonetic` for Turkish with lower
  precision ([audio cleanup and lip sync](references/audio-cleanup-lipsync-guide.md)).
- **Spoken-footage cuts:** cut on clean word or breath boundaries. At each audio splice use a ~30 ms
  fade-out then fade-in that do not overlap; overlapping crossfades shorten the timeline and desync
  captions.
- **Intentional pacing and camera choreography:** match tempo and easing to the brand character
  (measured for calm identities, brisk for energetic launches); use deliberate shot-scale variation
  (establishing / medium / close / detail) when progression helps the story, never as a fixed-lens
  formula, and vary angle and framing according to the content: orientation/detail/reaction, holds,
  demos, montage, or commercial arcs. Give every cut a story reason. Match pacing, transitions, and camera language to genre, brand, and story beat — never
  repeat identical zooms or transitions beat after beat, and never pile on gratuitous effects
  that fight the message.
- **Restraint is a choice:** a hard cut, fixed camera, sparse sound, or intentional silence can be
  the right creative choice when it serves story and rhythm.
- **Readability:** animate type in, settle, and hold long enough to be absorbed; use transitions
  sparingly and consistently; design the final frame deliberately, especially when the clip loops.
- **Optional registry check (before hand-coding matching primitives):** 1) when a reusable transition, overlay, chart, kinetic-type block, or map may fit, load `hyperframes-registry` and run `hyperframes catalog --query "<English>" --json` (local offline catalog index of the manifest-pinned `hyperframes` CLI — never freeze the list into briefs); if one matches, fetch it with `hyperframes add <slug> --dir <project> --no-clipboard --json` (HTTPS on demand into `compositions/` + `hyperframes.lock.json`, not pre-installed; if offline or CDN-bound, fall back cleanly to local authoring) and scrub external CDN links (§4); 2) for motion/camera gaps not in the catalog, read and adapt `references/shotcraft-motion-recipes.md`; 3) bespoke HTML/CSS/GSAP stays first-class whenever original motion fits better — registry use is never mandatory.

### Sound design craft

1. Lay voice or source audio first when speech leads; otherwise choose the appropriate timing source.
2. For music-led or energetic promotional work, use a suitable licensed music bed and duck under speech by default. For speech/action-led or quiet work, use ambience, silence or a bed chosen in the plan.
3. Time purposeful SFX to action, phrases or music-driven hits; use restrained accents by default for energetic promotional work.
4. When audio timing/mixing is material, inspect the selected owner’s audio preview before full rendering (HyperFrames: `hyperframes audio --export-mix review.m4a`). Inspect intelligibility where listening is available, otherwise report measured evidence.
5. Apply final loudness once, by the selected owner (§6); no second normalization of a mastered timeline.

### Craft depth pointers (dense detail in the reference)

Read `references/shotcraft-motion-recipes.md` for applicable effects and technical recipes; its beat-grid, impact, hold and seam examples are scoped to relevant motion styles, never a reason to break editorial meaning:

- **Audio mixing hooks:** author stems as submix buses with automation and effects chains, and duck
  the music lane to 0.3-0.4 under speech.
- **Motion and seam doctrine:** carry one vector across every seam (exit into entry on the same
  axis, direction, Z-sign, and speed), ban idle wobble, hold stillness 0.3-0.75 s before a climax,
  and keep an opaque `#root` background so opacity seams never flash white.
- **Timing acceptance:** beat-grid residual <= ±15 ms, half/double-BPM kick ambiguity resolved
  against phrase starts, at most 3 full-frame impacts at least 16 beats apart, post-render
  re-measurement within 3 frames, and per-file AAC peak-lag compensation (measured, never borrowed).
- **Measurable visual QA:** brand hold >= 1 s; phone-readable text >= 56 px on a 1080 short-edge.
- **Scripted demos:** seeded demo account with zero real customer data or secrets, deterministic
  visibility waits (never blind sleeps), an injected visible cursor, and demo speed matched to
  narration duration.
- **Editing rhythm:** review-gate mistake and retake cuts (emphatic repetition is mechanically
  identical to a stutter, so present candidate cuts first), use open-loop/callback rhythm, and run
  a pre-render keyframe contact-sheet checkpoint (Checkpoint-K) on major edits.

## 4. HyperFrames built-in local commands (no cloud upload)

HyperFrames is used directly upstream, never forked. Its version is pinned in
`upstream-manifest.json` and `oc_doctor` reports the installed one; confirm every flag with `--help`
before use. Its CLI already ships
the local analysis, audio, registry, and verification commands below — use them instead of
hand-rolling equivalents or uploading media to a paid cloud service. Discover live catalogs
(`hyperframes catalog --json`, `hyperframes media-treatment --capabilities --json`) instead of
copying static block/effect lists into briefs.

### Three operational tiers

`--local-only` means offline; it is **not** a synonym for "free online". Confirm flags with `--help`.

1. **100% offline (`--local-only` / local CLI):** `beats`, `audio --quality=local --json`,
   `audio --export-mix`, `measure` (`probe`, `cuts`, `events --map`, `frames`, `extract`, `curve`,
   `energy`, `look`, `face`, `hands`, `sync`), `diff`, `check`, `media-treatment`,
   `normalize-audio --target --write`, the local bundled `media-use` SFX assets (inspect the installed directory live; read from disk
   as `<audio>` elements, alongside workspace/shared or synthesized SFX), local grades/LUTs, and
   local `catalog` search.
2. **Free online (no sign-in, no credits):**
   - `hyperframes add <slug> --dir <project> --no-clipboard --json` (on-demand HTTPS fetch of a
     catalog item's editable source from `heygen-com/hyperframes` into `compositions/` +
     `hyperframes.lock.json`; not pre-installed — fall back cleanly to local authoring when offline
     or CDN-bound, and scrub external CDN links).
   - `media-use resolve --type logo` (explicit official brand-logo need only; `--local-only`
     cache check first, then free online if uncached): `theSVG`, GitHub org avatar, favicon.
   - `hyperframes capture <url> --skip-vision` (`--local-file` for local HTML; URL mode rejects
     `localhost` and private IPs). **Always pass `--skip-vision` in free flows**, otherwise Gemini
     or OpenRouter keys found in `.env` can be billed.
   - `oc_icons` (Lucide SVGs), `oc_fonts`, and `oc-pixabay` (user key or built-in demo key).
3. **Paid / sign-in (explicit user opt-in only):** HeyGen catalog (`bgm`/`image`/`icon`),
   `media-use generate`, cloud/online `media-use` SFX resolve, `reverse-any-video` and
   `style-sampling` (HyperFrames Pro), and `capture` AI vision captioning.

| Command | Purpose |
| --- | --- |
| `hyperframes beats <audio> --json` | Local beat timestamps for beat-locked cuts and kinetic transitions |
| `hyperframes audio <file> --only beats,downbeats,bpm,sections,onsets,loudness,silence --quality=local --json` | 100% local beat, energy/drop, loudness, and silence analysis; **always `--quality=local`**, never cloud/HeyGen upload; no Librosa needed |
| `hyperframes audio <file> --place-at <timestamp>` | Analyze audio as if placed at that offset; does **not** add it to a composition |
| `hyperframes normalize-audio --target <audio-element-id> --write` | Adjust one audio clip's volume inside a composition (dry run without `--write`); not final-mix loudness |
| `hyperframes catalog --query "<English>" --json` / `hyperframes add <slug> --dir <project> --no-clipboard --json` | Offline local search across the manifest-pinned `hyperframes` CLI's local offline catalog index; `add` fetches editable HTML/CSS/JS over HTTPS into `compositions/` + `hyperframes.lock.json` (not pre-installed — fall back offline and scrub CDN links); never paste a frozen list into briefs |
| `hyperframes media-treatment --capabilities --json` / `--capability <name>` / `--analyze` / `--apply` | Discover capabilities, inspect one treatment, analyze a media file, then apply it locally (SDR whole-media only; prove grades with before/after contact sheets) |
| `hyperframes check` | Structural/technical verification of a HyperFrames composition |
| `hyperframes audio --export-mix review.m4a` | Export the composition mix for audio-only review |
| `hyperframes measure <probe\|cuts\|events --map\|frames --events\|extract\|curve\|energy\|ink\|look\|face\|hands\|sync>` | Local reference/render measurement (see `oc-scene-analysis`); use `measure face` for face bounding boxes instead of ad-hoc Python/PIL |
| `hyperframes diff` | Frame comparison for revision and reference QA (see `oc-brand-guardian-qa`) |
| `hyperframes capture <url> --skip-vision --json` | Pull production assets, sections, fonts, tokens, and Lottie from a site (SaaS/website demos); `--json` for machine-readable asset inventory |
| `hyperframes compare` | Compare two or more composition variants |
| `hyperframes grade-compare --for <target>` with `--grades` or `--luts` | Compare color grades or LUTs |
| `hyperframes keyframes` | Inspect animation keyframes of authored compositions (`--selector`, `--runtime gsap\|css\|anime`); does not extract video frames |
| `hyperframes snapshot` | Capture a composition snapshot for live/review presentation |

### Offline rendering and CDN check

Before the final render, inspect the composition and every HyperFrames catalog or registry template
it uses. Replace external CDN scripts and Google Fonts links with local TTF/OTF files from
`oc_fonts` (`@font-face`) and the local libraries managed by `oc_doctor` (`three`, `echarts`,
`katex`, `viz`), copied into the project. Search HTML, CSS and JS for `http://`, `https://` and
protocol-relative `//` asset references, including `@import` and `url()`. The render must succeed
with zero network access; if a dependency has no local equivalent, replace the block or report it.

### Interactive slideshows (`slideshow`)

For interactive browser-navigable HTML slide decks (distinct from static PDF/FIG/PPTX decks), use the
local upstream `slideshow` skill (installed via `hyperframes skills update slideshow` with the
manifest-pinned `hyperframes` CLI — `SKILL.md` + `references/standalone-harness.md`; zero Pro, HeyGen,
or Figma):

- **Structure:** top-level scenes with a `<script type="application/hyperframes-slideshow+json">`
  data island and `<hyperframes-slideshow>` element; follow `references/standalone-harness.md` for
  self-contained offline opening with zero external CDN scripts or remote fonts.
- **Verify:** run `hyperframes check --json` and `hyperframes snapshot --at <sec>` stills (inspect
  visually).
- **No MP4 render:** never run `hyperframes render` to turn a slideshow deck into MP4 unless the user
  separately commissions a video.
- **No unmanaged background `present`:** never leave `hyperframes present` running inside an agent
  shell call; print the exact `hyperframes present <dir>` command for the user to launch locally
  when live presenter mode is wanted.

### Upstream skills: local reading vs paid workflows

This section is the single authority for local-vs-paid policy. Choose the 1-2 actual installed craft references that match the source and treatment; use renderer/CLI contracts as written, but do not restart an approved brief, force alternative storylines, or override the selected editorial plan because an upstream example does so. Keep upstream skills intact (never fork or delete them), so
`hyperframes skills` never reports a missing core skill.

**Reading free local craft references is allowed.** Read the 1-2 files a job needs with native
`Read`, from the installed skill root reported by `oc_doctor`. Reading these docs is never cloud or
billing approval.

**Load upstream skills by stage**, only those this build needs, never all at once:

- `hyperframes-registry`: before hand-coding GSAP, when a reusable motion block or layout fits
  (optional; local `catalog --query "<English>" --json` search, on-demand HTTPS `add --no-clipboard
  --json` with offline fallback).
- `hyperframes-cli`: when running HyperFrames CLI render, check, measure, beats, capture or compare
  commands.
- `media-use`: for local grading, audio mixing, local bundled SFX, or logo resolution (`--local-only` first).
- `slideshow`: when building an interactive browser-navigable HTML slide deck (strictly local; zero
  Pro, HeyGen, or Figma).

Loading a skill does not opt in to its paid or cloud commands (below).

| Need | Read (relative to the skill root) |
|---|---|
| HyperFrames render/craft contract | `hyperframes` core `SKILL.md` (**not** replaced by `hyperframes-registry`) |
| Look, film language, motion, story, review | `hyperframes` `references/{look,film,motion,story,review}.md` |
| Caption craft in compositions | `hyperframes` `references/captions.md` |
| Character, data, or vertical formats | `hyperframes` `references/types/{character,data,vertical}.md` |
| Local SDR grading, treatment recipes, local mixing | `media-use` `references/{grading,media-treatment-recipes,media-treatments,mixing}.md` |
| Actual footage/speech editing (not pure animation) | MakeMyClip `editor` `SKILL.md` + `references/{effects,captions,presets,delivery}.md` |

In `hyperframes`, `references/look.md` defines the `LOOK` line hierarchy (`design spec -> brand capture -> reference film/image -> subject's own world`), and upstream `assets/frame-presets/` supplies layout presets for any composition where a frame structure fits (distinct from workspace `assets/templates/` and `[Studio templates]`); both are free local reads.

**Paid, Pro, cloud, and telemetry workflows need an explicit recorded user opt-in** (plus keys or
credits), whatever an upstream skill header invites:

- `style-sampling` and `reverse-any-video` (HyperFrames Pro); `figma` is likewise excluded from studio routing.
- HeyGen catalog, sign-in, or billing, including `HEYGEN_API_BASE` host billing and silent cloud
  fallback cascades (ElevenLabs, Lyria, mflux, codex, LTX).
- `media-use generate` or any other `generate` command, and fresh network `voice`, `video`, `bgm`,
  `sfx`, or `image` resolve.
- `hyperframes events`, `hyperframes feedback`, `hyperframes auth login` (and `auth`),
  `hyperframes billing`, `hyperframes reverse`, `hyperframes templates`, `--on-device`, and
  unmanaged background `hyperframes present` inside agent shell calls; say no to usage-note and
  telemetry prompts.
- `--quality best` (uploads audio to HeyGen; `audio` defaults to free `--quality local`) and
  `snapshot --describe` (calls the Gemini API).

For an explicit official third-party brand logo, check `media-use` with `--local-only` (plus
`--candidates` reuse), then the free online `media-use resolve --type logo` only if uncached.
Otherwise use the
[real visual sourcing chain](../oc-art-direction-design/references/real-visual-sourcing.md),
`oc_icons`, synthesized or bundled local SFX, and local LUTs. Realtime `media-treatments` and grading are whole-media SDR only: never claim
silent HDR or LOG grading, region grading, or face isolation, and prove any grade with
before/after contact sheets. `remotion-to-hyperframes` is an optional upstream skill loaded
**only** to port existing Remotion, Lottie, Three.js, or Motion Canvas code.

**Data and process infographics:** where `oc_infographic` is available, render with
`mode: "hyperframes"` for a timed HyperFrames composition holding a static frame (author any GSAP
timeline separately in HyperFrames Studio if motion is desired) or `mode: "static"` for a still,
then mount it in the video or export a 2x PNG with `hyperframes snapshot` (confirm flags with
`--help`). Install icons
with `oc_icons` first; rendering is offline with local fonts. Its `<foreignObject>` text needs
HyperFrames or a browser, not Inkscape. DSL rules and attribution are in the
`oc-art-direction-design` reference `infographic-design-guide.md`.
With `action: "render"`, pass a unique `compositionId` (defaults to `"main"`) whenever mounting an
infographic inside another HyperFrames video composition so timelines never collide. For portable
`@font-face` embedding in standalone infographic HTML (beyond OS system fonts), copy the chosen
`oc_fonts` files into `<workspace>/assets/fonts/`. `@antv/infographic` loads strictly from the
managed `oc-studio` npm prefix (`oc_doctor_apply`, doctor target `antv-infographic`); untrusted
client workspace `node_modules` copies are ignored.

**Browsing vs capture:** the Desktop Browser (`tools.browser.*`) is for interactive research,
navigation, and live UI screenshots; `hyperframes capture` pulls production assets. Neither is a
system-wide desktop screen recorder.

## 5. Spoken-video execution (mandatory unless silent is explicitly requested)

Whenever a brief requests spoken narration, voiceover Reels/Shorts, or talking captions, execute
the full chain instead of treating audio as optional:

1. **Source speech or TTS:** preserve existing recorded speech. Synthesize only missing authored speech. Turkish: `seslen-tts`; English, German and French: `piper-tts`; both offline, when
   `oc_doctor` reports them installed. Any other language or a missing engine/voice is a reported
   blocker, never a silent fallback. Paid cloud TTS (Azure/ElevenLabs) is strictly opt-in.
   See `oc-voiceover-captions` for routing, script normalization, and licensing.
2. **Caption alignment:** a single central `whisper-cli -l <lang>` (`ggml-small.bin`) pass if alignment is needed and no current verified word timing exists (not the
   English-only `hyperframes transcribe` default for other languages); deliver required UTF-8 `.srt`/`.ass` in the target format safe zones.
3. **Editorial timing:** build scene and video timing from recorded speech duration or measured TTS duration, plus holds and actions; if music-driven, use the local beat/audio analysis commands in §4 to sync chosen hits.
   Send over-budget editable copy back for rewrite instead of accelerating the voice.
   Keep the engine's default speaking rate and add no unsolicited post-synthesis speed-up or slow-down in HyperFrames, MakeMyClip or FFmpeg (`oc-voiceover-captions` timing contract).
   HyperFrames upstream's `0.85x–1.15x` speech-rate tolerance is not permission to automatically speed up or slow down synthesized speech.
4. **Appropriate mix:** speech and any chosen licensed music/ambience/SFX as described in §3, duck music under speech when present; one final-mix loudness owner (§6).
5. **`ffprobe` QC:** confirm required audio stream and measured signal, target codec/duration/sample rate, required caption timing and loudness, and clean tail. Listening is separate evidence (see `oc-ffmpeg-production` and `oc-brand-guardian-qa`).

## 6. Tool selection matrix (no overlap)

Pick exactly one primary production path per job, then verify with the owning QA tool:

| Job | Sole owner / tool | Output location |
| --- | --- | --- |
| Pre-edit scene detection, shot rhythm, reference keyframes for raw/competitor footage | **`oc-scene-analysis` (PySceneDetect, `scenedetect-headless`)** — CPU-only, isolated Python env via `/oc-doctor`; `detect-adaptive`, `detect-content`, `detect-threshold`, `list-scenes`, `save-images -n 1`/`-n 3`, optional `split-video`; `hyperframes keyframes` only inspects animation keyframes of authored compositions | `research/scenes/<video-slug>/` (competitor/reference) or `assets/scenes/<video-slug>/` (raw client footage) |
| Talking-head and multi-source editing, transcript edits, silence/retake removal, J/L-cuts, word-highlighted captions, 9:16/1:1/4:5 reframe, -14 LUFS loudness, NLE XML | **MakeMyClip Editor** (upstream `editor` skill / `makemyclip-editor` MCP, `@makemyclip/editor`, Node >= 24) — interactive browser timeline via `clip ui` (previewable in the OpenCode Desktop right Browser pane) or the `clip timeline` CLI (see below); DaVinci Resolve / Premiere Pro / Final Cut Pro XML export | Timelines and NLE XML in `sources/`, drafts in `exports/`, approved finals in `deliverables/` |
| HTML/CSS/SVG-composed motion graphics (real assets included), product commercials, kinetic typography, local beat/audio analysis, registry blocks | **HyperFrames** (upstream CLI + upstream skills, never forked) — commands in §4; inspect live HTML previews in the side Browser | Projects in `sources/`, renders in `exports/`, approved finals in `deliverables/` |
| Ready-made data, process, or comparison infographics (still, or timed HyperFrames composition holding a static frame) | **`oc_infographic`** (AntV, offline), rendered by HyperFrames; any GSAP motion timeline is authored separately in HyperFrames Studio | Compositions in `sources/`, renders in `exports/`, approved finals in `deliverables/` |
| Hand-drawn frame-by-frame animation (12 fps PNG sequences) | **Krita 5/6 (native preset strokes disabled by default) (`oc-krita`, `oc-krita-core`, `oc-krita-animation-color`)** — `configure_timeline`, `set_current_frame`, `export_frame_sequence` for existing user-provided keyframes; `add_keyframe`, `duplicate_keyframe`, `remove_keyframe`, and `toggle_onion_skin` require an active live Krita desktop view and fail closed with `KEYFRAME_OP_UNSUPPORTED` in the headless viewless bridge. Keep layered poses in `.kra` for headless or HyperFrames + FFmpeg workflows, and encode actual numbered PNG frames with FFmpeg | `.kra` master in `sources/`, frame sequences/drafts in `exports/`, approved finals in `deliverables/` |
| Standalone muxing, sidechain ducking, ASS subtitle burn-in, `blackdetect`/`freezedetect`, transcoding, `ffprobe` QC | **FFmpeg (`oc-ffmpeg-production`)** — system `ffmpeg`/`ffprobe` CLI, H.264/AAC delivery encoding, two-pass `loudnorm` only when FFmpeg owns loudness | Drafts in `exports/`, approved finals in `deliverables/` |

**Shared environment reuse:** MakeMyClip must always reuse the system FFmpeg via
`MAKEMYCLIP_FFMPEG_PATH` and the single central `whisper.cpp` runtime via
`MAKEMYCLIP_WHISPER_PATH` + `MAKEMYCLIP_WHISPER_MODEL` (`~/.cache/oc-studio/whisper/ggml-small.bin`
with default XDG cache, or the path reported by `oc_doctor`'s `whisper-model` item, managed by
`/oc-doctor`). Never download duplicate Whisper models. For voiceover and synced captions outside
the editor, `oc-voiceover-captions` covers local TTS routing, TR/EN/DE/FR text normalization, 9:16
safe zones, ducking, and loudness ownership.

**Single-owner transcription and loudness (CPU / <= 4 GB VRAM):** transcribe each source **once**
with the central `whisper-cli` or MakeMyClip's shared model, never both, then reuse the cached
`.srt` and JSON word timestamps. Normalize final-mix loudness **once**: MakeMyClip (-14 LUFS) for
its timelines, otherwise (including HyperFrames renders) `oc-ffmpeg-production` two-pass
`loudnorm`; never double `loudnorm` passes or redundant H.264/AAC re-encodes. Enforce the same
single-owner discipline on the video path: no double transcode unless a step truly needs new
pixels — mux with stream copy (`-c copy`) when the stream is unchanged, and never re-encode an
already-mastered export (MakeMyClip MP4, or a file that already passed the delivery loudness
pass) just to re-wrap it. A fresh HyperFrames render is not already mastered: it still needs
ONE two-pass `loudnorm` pass — never run `loudnorm` twice on the same file.

### MakeMyClip `clip timeline` CLI

Use the editor MCP when exposed; otherwise resolve the Doctor-verified MakeMyClip executable (not Windows clip.exe), explicitly set its per-command MAKEMYCLIP_FFMPEG_PATH, MAKEMYCLIP_WHISPER_PATH and MAKEMYCLIP_WHISPER_MODEL from verified paths. Shell calls do not inherit MCP environment. Discover live before use — `clip timeline --help`, `clip timeline presets [<name>]`, `clip timeline targets [name]` — and never copy a frozen preset list into the brief. **`clip timeline recipes` does not exist** (plural fails with `Unknown timeline command: recipes`) — use singular `clip timeline recipe <talking-head|explainer|word-pop>` (`--help` for current options):

```bash
clip timeline new
clip timeline add-media <file…>
clip timeline transcribe
clip timeline silence
clip timeline remove-retakes
clip timeline cut-words
clip timeline split-edit <L|J>
clip timeline transition <type>
clip timeline reframe <9:16|1:1|4:5|16:9>
clip timeline captions --style <style>
clip timeline presets [<name>]
clip timeline preset <name>
clip timeline recipe <talking-head|explainer|word-pop>
clip timeline targets [name]
clip timeline target <name>
clip timeline short --layout <crop|blur|split>
clip timeline frame <atSec>
clip timeline check --sheet
clip timeline export --format <mp4|fcpxml|xmeml>
clip stabilize   # standalone
clip chroma_key  # standalone
```

- **MakeMyClip is primary when:** the job is multi-cut footage assembly, talking-head/transcript
  editing, silence/retake removal, J/L-cuts, reframing with word captions, or NLE XML handoff.
- **Standalone FFmpeg is simpler when:** the job is a one-off quick trim, a custom filter (face
  blur/mask, bespoke grade/denoise), sidechain ducking, subtitle burn-in, or the final H.264/AAC
  encode — see `oc-ffmpeg-production`. Hand the mastered export over with stream copy; do not
  re-encode or re-normalize it a second time.
- **Simple spoken footage cleanup (no existing transcript or full-source mining need):** trim unintended dead air first (`clip timeline
  silence`), then run ONE transcription pass (`clip timeline transcribe`), fix minor ASR spelling
  typos directly in the saved transcript JSON or SRT text (without re-running Whisper), apply
  reframe + captions (`clip timeline short` / `clip timeline captions --style ...`), and export
  (`clip timeline export`). Never re-run Whisper repeatedly on sub-chunks or plot PIL/matplotlib
  syllable waveforms to chase millisecond boundaries.

### MakeMyClip real boundaries

- The `timeline check` contact sheet shows **source frames only, not crop or reframe results**:
  always verify a reframe with `timeline frame` at the exact timestamp before sign-off.
- NLE XML export does not preserve speed, color, chroma key, reframe fill/zoom/position, rotation,
  wipe/slide/circle transitions, audio-only items, two-track media, or J/L splits. DaVinci Resolve
  requires `xmeml`; FCPXML places captions mid-frame and can blacken title cards, so verify any XML
  in the target editor instead of trusting the export.
- Never invoke the editor with unpinned `npx -y @makemyclip/editor`, which re-downloads an unpinned
  `ffmpeg-static`; always use the doctor-managed pinned runtime with its `MAKEMYCLIP_*` environment
  (system FFmpeg and central Whisper paths above).
- Regenerate/remap captions to final cut-relative timing after material timeline edits; reuse existing word timestamps, never re-transcribe unchanged speech. For long-source mining, select using the full-source transcript first. Moving-zoom and loudness are `mp4`-only: the loudness
  pass is two-pass EBU R128 to <= -1.5 dBTP with dynamic or skipped modes, and it does not level
  unequal source clips against each other, so balance sources before handoff.

Render frame-accurate scenes or editor timelines first, then assemble and verify the
platform-ready file with FFmpeg when custom filters, muxing, captions, or re-encoding are needed.

### Hardware profile

Before the first encode or render, call `oc_doctor` once with `{ section: "hardware" }` and reuse
the result for the session. Apply its `ffmpegInputArgs` and `ffmpegVideoArgs` as a set; never
combine a hardware encoder with `-crf`. If the assignment already carries an injected `[Hardware]`
line, honor its per-job worker cap directly; still call `oc_doctor { section: "hardware" }` once
if verified FFmpeg encoder arguments are needed and not yet known. If `h264_vaapi` is selected and
the job already uses `-vf` (scaling/subtitles), append `format=nv12,hwupload` to the end of that
single `-vf` chain instead of passing two `-vf` flags (FFmpeg only keeps the last `-vf`). Stay
within `maxHeavyConcurrentJobs`, use `whisperThreads` for Whisper, and cap HyperFrames
concurrency machine-wide at `hyperframesConcurrency` (a machine-wide total across all jobs, not
per job; confirm the current HyperFrames flag with `--help` before passing it). If the profile is
unavailable or a hardware encode fails, fall back cleanly to `libx264` with `-crf` and one heavy
job at a time.

## 7. Verify the export

Check every rendered or live preview before delivery:

- The file lands in `projects/YYYY-MM-DD-slug/exports/` for drafts or
  `projects/YYYY-MM-DD-slug/deliverables/` for approved finals (legacy top-level paths accepted),
  with HyperFrames projects, MakeMyClip timelines, and NLE XML in `sources/`.
- Exact aspect ratio, resolution, and duration match the brief.
- Every element the brief or beat sheet calls for (hook at planned timing, captions, proof, CTA)
  appears and is legible.
- Safe zones are clear of platform UI and edge cropping.
- Spoken deliverables contain audible intelligible voiceover (duck any chosen bed), with required captions carrying the message when muted; audio does not conflict with the visual beats.
- For HyperFrames outputs, `hyperframes check` (plus `compare` / `grade-compare` when there are
  variants or grades to choose between) backs up the visual and `ffprobe` review.
- No frame ends mid-word, mid-motion, or on an unintended blank.
- Temporary per-frame dumps, crop tests, and QC snapshots go only to the exact `.oc-work/call-<id>/`
  path in the current assignment's `[oc-studio]` line (the latest one), or OS temp when the current assignment gives none. Managed cleanup owns it; never invent or create `.oc-work/call-*` or placeholder folders; retain the compact contact sheet and referenced analysis metadata/frames.

### Stop discipline

Once the required checks pass, another edit or re-render needs a named, concrete defect (frame or
timecode, or a measured issue). Optional polish gets at most one focused pass. Overwrite trial files
in the path in the current assignment's `[oc-studio]` line (the latest one), or OS temp when the current assignment gives none, instead of numbering new ones. If a defect or an unmet numeric target survives one
changed approach, stop iterating and report the trade-off. This never cuts short a healthy
single-pass heavy render, long encode or deep reasoning turn, and never skips the required final
render and verification.

## 8. Present for review

Open the finished clip or live HTML/SVG motion preview, state the format, duration, and ratio, and
note any variations supplied. If a comparison helps, place the candidate beside the reference or a
previous cut so reviewers can judge pacing and legibility directly.

## Quality checklist

- Opening/context, progression, action and resolution serve the intended experience; no fixed cut pattern. When the brief calls for them (for example a product offer), establish -> kinetic callout -> product zoom/detail -> CTA is one optional sequence, not a baseline for other genres.
- When music-driven, chosen cuts/hits use local `beats`/`downbeats`/`onsets` timestamps (`--quality=local`).
- Speech, ambience, music and/or SFX fit the brief; preserve intentional silence and duck any bed.
- For requested or planned speech, execute voice → caption alignment → editorial timing → appropriate mix → `ffprobe` QC. Visual-only work does not acquire a speech requirement.
- Only local HyperFrames commands used (no unapproved paid cloud generation calls); zero-telemetry
  guard honored (no events/feedback/auth/billing/reverse/templates/--on-device or unmanaged
  background present, local-only resolve defaults, SDR-only grading claims proven with contact sheets).
- MakeMyClip boundaries verified: reframes checked with `timeline frame` (contact sheet is source
  frames only), XML losses checked in the target editor, pinned doctor runtime only, captions
  re-run after cuts.
- Craft acceptance measured where the reference requires it: beat residual, impact spacing, brand
  hold, phone-readable text size, and Checkpoint-K on major edits.
- Captions readable without sound at phone size; safe zones and ratios checked on the final export.
- HyperFrames sources carry no CDN scripts or remote font links (§4 offline check).
- `ffprobe` and frame spot-checks confirm codec, `yuv420p`, ratio, fps, audible audio, and captions.
- Final-mix loudness normalized once by a single owner (§6).
- Motion character matches the brand and the campaign concept.
