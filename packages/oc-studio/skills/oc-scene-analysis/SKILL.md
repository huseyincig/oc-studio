---
name: oc-scene-analysis
description: Detect shot and scene boundaries, split videos into scenes, extract representative reference keyframes, and analyze pre-edit structure, pacing, color look, and audio hits of client or reference videos locally with CPU-only PySceneDetect and HyperFrames measure/audio.
---

# Scene Analysis Method

Use this method whenever video structure needs to be understood before editing: finding shot
boundaries, measuring pacing and shot rhythm, splitting a video into scenes, or capturing
reference keyframes for visual inspection. It is role-agnostic, CPU-only, and needs no GPU, API
key, or LLM call.

## 1. Where results belong (3-Layer workspace)

Work inside the active campaign folder `projects/YYYY-MM-DD-slug/` (date-prefixed ASCII-safe slug,
UTF-8 copy in DE/TR/EN) and create only the folders the job needs:

| Source | Output path | Use case |
| --- | --- | --- |
| Competitor or reference video | `projects/YYYY-MM-DD-slug/research/scenes/<video-slug>/` | Hook patterns, visual transitions, shot rhythm, structural notes |
| Raw client footage (pre-edit) | `projects/YYYY-MM-DD-slug/assets/scenes/<video-slug>/` | Cut points, take selection, visual structure before assembly |

Keep source videos in `projects/YYYY-MM-DD-slug/assets/raw/` (or `research/` for public reference
material when authorized), and never write campaign-specific scene analysis into `brand/`. Legacy
top-level `assets/`, `exports/`, and `deliverables/` remain accepted for simple workspaces.

## 2. Tooling and ownership

**Single ownership:** PySceneDetect (`scenedetect-headless`) owns scene/shot boundary detection and
reference keyframes for **raw client footage and competitor videos**. `hyperframes keyframes`
inspects animation keyframes in **authored HyperFrames compositions**; it does not extract video
frames or analyze footage. When handing off to HyperFrames, keep its upstream core skills
intact and prefer local workflows (`oc-scene-analysis` owns raw footage detection; avoid unapproved
paid cloud generation calls).

`scenedetect-headless` (PySceneDetect CLI, `scenedetect`) is the default detector. It runs on CPU
with zero GPU, API, or LLM requirement and is managed in an **isolated Python environment** via
`/oc-doctor` or `oc_doctor` (following the report's `oc_doctor_apply` directive, e.g.
`oc_doctor_apply { confirm: true, targets: ["scenedetect"] }`). That tool exists only in the
coordinator/primary session; a subagent reports the missing tool back instead.

- Never install `scenedetect-headless` with global system `pip`, and never into the embedded Python
  bundled with GIMP or Krita; mixing packages into those interpreters can break host applications
  and their MCP bridges.
- On Windows, allow any UAC or PATH refresh notice, then re-check `scenedetect version` in a new
  session before running detection.
- Reuse the extracted CSV and keyframes; do not re-run detection on the same unchanged video.
  Single owner per video: run one PySceneDetect pass per unchanged video and never duplicate it
  (or a second `hyperframes measure` sweep for the same boundaries) — reuse the cached CSV.

## 3. Choose the detector

| Detector | Use for | Typical signal |
| --- | --- | --- |
| `detect-adaptive` | **Default** for ads, Reels, fast-cut social video | Adaptive threshold over a local window; handles changing scene brightness and rapid cuts |
| `detect-content` | General editorial footage, interviews, product demos | Global content-change score between consecutive frames |
| `detect-threshold` | Fade-to-black, hard cuts, commercial breaks | Frame luminance dropping below a fixed threshold |

### Default: adaptive detection + timestamps + keyframes

```bash
# Competitor / reference analysis -> research/scenes/<video-slug>/
scenedetect -i projects/YYYY-MM-DD-slug/assets/raw/reference.mp4 \
  -o projects/YYYY-MM-DD-slug/research/scenes/reference \
  detect-adaptive list-scenes save-images -n 3
```

### General editorial footage

```bash
# Raw client footage pre-edit analysis -> assets/scenes/<video-slug>/
scenedetect -i projects/YYYY-MM-DD-slug/assets/raw/client_take.mp4 \
  -o projects/YYYY-MM-DD-slug/assets/scenes/client_take \
  detect-content list-scenes save-images -n 1
```

### Fade-to-black / commercial-break boundaries

```bash
scenedetect -i projects/YYYY-MM-DD-slug/assets/raw/broadcast.mp4 \
  -o projects/YYYY-MM-DD-slug/assets/scenes/broadcast \
  detect-threshold list-scenes save-images -n 1
```

### Command building blocks

- `list-scenes` writes the scene list with start/end timecodes and frame numbers (CSV) into the
  `-o` output directory; use it for beat mapping and cut-point selection.
- `save-images -n 1` writes one representative keyframe per scene (quick structural scan);
  `save-images -n 3` writes three frames spread across each scene (hook, middle, exit) for pacing,
  transition, and visual-rhythm review.
- Add `split-video` to the same command chain when separate scene clips are needed as editable
  inputs, for example:
  `scenedetect -i <video> -o <out_dir> detect-adaptive list-scenes save-images -n 1 split-video`.
- When detection produces too many micro-scenes, prefer `detect-content` or `detect-threshold` over
  ad-hoc threshold guessing; note the chosen detector in the analysis notes so results stay
  reproducible.

## 4. Visual review before handoff

When the request is to discover the best moments, extract shorts from uncut footage, understand a
reference sequence, or select story-bearing material, read
[source footage and reference mining](references/source-footage-editorial-mining.md) before selecting.
A cut detector supplies boundaries and visual evidence, not semantic highlights. Reuse the one
existing transcript and scene map; distinguish observed reach, replay and editorial selection.

For large keyframe or B-roll archives, an English-prompt CLIP pre-filter can shortlist candidates
before this visual review, never replace it:
[CLIP semantic search](references/clip-semantic-search-guide.md).

Inspect the extracted keyframes and the `list-scenes` CSV before any editing starts:

- **Opening hook:** does frame 1 carry a visual surprise, clear subject, or readable on-screen hook?
- **Shot rhythm:** note the average time between visual resets (for short-form social, a `(d)`
  starting default of 2-4 s unless the brief or arc specifies a slower or faster rhythm) and flag
  long static stretches relative to that intended rhythm.
- **Transitions and boundaries:** check hard cuts, fades, wipes, and accidental black frames; verify
  that cut points do not land mid-word or mid-action.
- **Structure:** map hook, stakes, demonstration, proof, and close onto scene timestamps.
- **Legibility:** check whether faces, products, logos, and captions survive the intended crop
  (9:16, 4:5, 1:1, or 16:9).

Use `oc_studio_preview` (`mode: "studio"` or `"compare"`) to view the keyframes as a contact sheet
or split comparison; fall back to the Desktop side Browser (`tools.browser.*`) or `open_file` only
when Studio Preview is unavailable. Save compact structural notes beside the CSV in the same
`research/scenes/<video-slug>/` or `assets/scenes/<video-slug>/` folder.

### Coarse-to-fine inspection

Look widely at low cost, then closely only where it matters. Frame budgets are starting defaults.

1. **Coarse pass:** reuse the detector's keyframes when they cover the question. For holds, long
   takes or action inside a scene, sample at most 48 frames per pass, one every
   `N = max(2, ceil(duration_seconds / 48))` seconds, then tile them into a contact sheet (tile
   command below). Split long sources into windows rather than raising the cap or dumping 100+
   frames. Pick candidate intervals from the sheet and transcript together.
2. **Detail pass:** where visual detail matters, re-extract only the chosen interval at higher fps
   and resolution, again at most 48 frames (for example 8 s at 6 fps).

```bash
# Coarse: frame k (from 1) is at about (k-1)*N seconds
ffmpeg -i <video> -vf "fps=1/<N>:round=up,scale=480:-2" -frames:v 48 -q:v 4 <scratch>/coarse_%03d.jpg

# Detail: frame k is at about <start> + (k-1)/<fps> seconds
ffmpeg -ss <start> -t <length> -i <video> -vf "fps=<fps>:round=up,scale='min(1280,iw)':-2" \
  -frames:v 48 -q:v 3 <scratch>/detail_%03d.jpg
```

`<scratch>` follows the temporary-file rule below. Pair each frame's timestamp with the lines of the
one cached transcript (Whisper or captions) at that time and judge picture and speech together; do
not transcribe again. State when a span has no speech or no transcript.

### Numbered shot sheet

Use one numbering across the sheet, `shots.json`, and revision requests:

1. Run detection with `save-images -n 1`, or keep the first image of each scene from an `-n 3` run
   (`*-Scene-NNN-01.jpg`).
2. Copy those first keyframes in scene order to a gap-free sequence `shots/001.jpg`,
   `shots/002.jpg`, ...
3. Tile them, reading left to right and top to bottom; set rows to `ceil(count / 4)`:

   ```bash
   ffmpeg -framerate 1 -i shots/%03d.jpg -vf "scale=480:-2,tile=4x<rows>:padding=8" \
     -frames:v 1 shot_sheet.jpg
   ```

4. Save `shots.json` beside the sheet, with times in seconds taken from the `list-scenes` CSV and
   `frame` as the keyframe path relative to that file:

   ```json
   [{ "n": 1, "start": 0.0, "end": 2.4, "frame": "shots/001.jpg" }]
   ```

Position in the grid carries the number, so no `drawtext` filter or system font is needed.

Write temporary per-frame dumps, crop tests, and QC snapshots only into the exact `.oc-work/call-<id>/` path in the current assignment's `[oc-studio]` line (the latest one), or OS temp when the current assignment gives none; never invent or create `.oc-work/call-*` or placeholder folders;
delete disposable raw frame dumps after rendering the sheet. Retain the CSV, shots.json, any frames referenced by it, and compact reviewed contact sheet in the chosen analysis folder.

**Handoff:** pass the cut-point timestamps and reviewed keyframes to the selected production path —
MakeMyClip Editor for talking-head or transcript-driven cuts, HyperFrames for from-scratch motion
graphics (where `hyperframes beats` / `audio --quality=local --json` take over beat-sync on the
authored audio, and `hyperframes keyframes` applies only to the resulting composition), or
`oc-ffmpeg-production` for standalone muxing, sidechain ducking, ASS burn-in, and delivery QC.

### Local reference video intelligence

For a deeper read of a reference video (no HyperFrames Pro, no upload):

1. **Boundaries and keyframes:** PySceneDetect, as in §3.
2. **Picture (complementary, not duplicate):** PySceneDetect owns boundaries/keyframes above;
   `hyperframes measure` adds `probe` (format), `cuts` (cut rhythm), `events --map`,
   `frames --events`, `curve` and `energy` (pacing curve), `look` (color), `face` (face bounding
   boxes — use instead of ad-hoc Python/PIL), and `sync` (picture/audio timing).
3. **Sound:** `hyperframes audio <file> --quality=local --json` for the audio-hit map, saved as
   `research/audio-analysis.json`.
4. **Summarize** into `projects/YYYY-MM-DD-slug/research/scenes.json` (`scenes` and `cuts` arrays,
   `fps`, `duration` in seconds, plus pacing, look, and audio hits) and keep raw measurements in
   `research/measure.json`. Both are readable in OC-Studio Preview.

Confirm subcommand arguments with `hyperframes measure --help`. Label which tool produced each
value, and omit anything a command did not report. Borrow rhythm and technique, not the source's
branding or footage.

## 5. Fallback when `scenedetect` is missing

If `scenedetect` is unavailable, report it and recommend installing `scenedetect-headless` through
`/oc-doctor` (isolated Python environment). If the user declines or installation is not yet
possible, use FFmpeg's coarse scene-change filter as a fallback:

```bash
ffmpeg -i <video> -vf "select='gt(scene,0.3)',scale=640:-2" \
  -fps_mode vfr -q:v 3 <out_dir>/fallback_%03d.jpg
```

This extracts representative frames around visual changes, but it does **not** produce adaptive
scene detection, a `list-scenes` CSV, or per-scene keyframe sets. State clearly that the FFmpeg
fallback was used, keep the output in the same `research/scenes/<video-slug>/` or
`assets/scenes/<video-slug>/` folder, and do not claim PySceneDetect ran.

## Quality checklist

- Outputs land in `projects/YYYY-MM-DD-slug/research/scenes/<video-slug>/` (reference) or
  `projects/YYYY-MM-DD-slug/assets/scenes/<video-slug>/` (raw client footage).
- Detector matches the footage (`detect-adaptive` default for fast-cut social, `detect-content`
  editorial, `detect-threshold` fades/commercial breaks) and is recorded in the notes.
- `list-scenes` CSV plus `save-images -n 1` or `-n 3` keyframes are present and visually inspected
  for hook, pacing, transitions, and shot rhythm before editing handoff.
- `scenedetect-headless` is installed only in an isolated Python environment via `/oc-doctor`;
  FFmpeg `select='gt(scene,0.3)'` fallback is labeled as a fallback.
- PySceneDetect owns scene boundaries for raw/competitor footage; `hyperframes measure` adds pacing,
  look, and sync data; `hyperframes keyframes` is reserved for authored HyperFrames compositions.
