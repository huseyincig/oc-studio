---
name: oc-local-image-prep
description: Prepare 100% local, zero-API-key image assets on standard desktop CPU and <= 4 GB VRAM hardware by conditionally upscaling low-resolution or soft sources with realesrgan-ncnn-vulkan before removing backgrounds with rembg, then handing clean sRGB PNGs to design and motion tools.
---

# Local Image Preparation Method

Use this method to turn low-resolution or background-cluttered client photos into clean,
high-resolution cutouts without cloud uploads or API keys. It is role-agnostic and tuned for a
standard desktop machine with CPU or <= 4 GB VRAM.

All example paths use `projects/YYYY-MM-DD-slug/assets/{raw,work,clean}` inside the active
campaign project. Top-level `assets/` remains accepted for reusable brand assets in simple
workspaces; never migrate existing work just to match the fuller layout.

Output of this method is `projects/YYYY-MM-DD-slug/assets/clean/*.png`, ready for handoff to GIMP
(`oc-gimp`), Inkscape (`oc-inkscape`), Krita (`oc-krita`), or upstream HyperFrames compositions.

## 1. Canonical pipeline order (order is critical)

```text
projects/YYYY-MM-DD-slug/assets/raw/
  --> 1) Inspect
  --> 2) Upscale ONLY IF NEEDED (realesrgan-ncnn-vulkan) --> projects/YYYY-MM-DD-slug/assets/work/
  --> 3) Remove background if needed (rembg)             --> projects/YYYY-MM-DD-slug/assets/clean/*.png
```

**AI upscaling is conditional, never mandatory:**

- Run `realesrgan-ncnn-vulkan` before `rembg` **only when** the source photo is below target
  resolution or visibly soft or compressed.
- **Skip AI upscaling** when the source is already sharp at or above target resolution, or contains
  fine product micro-text, labels, or details that AI upscaling could hallucinate or blur. Go straight
  to `rembg` (if background removal is needed) or direct GIMP prep.

**Why a needed upscale comes before background removal:** the upscaler reconstructs detail across the
entire raster. If `rembg` runs first, it enlarges and sharpens the alpha fringe, color bleed, and
ragged mask edge into a visible halo. Upscaling the original photo first gives the segmentation model
more edge information (hair, fabric, glass, product contours) and a cleaner alpha boundary.

### Step 1: Inspect the source

Native image readers may reject `.avif` as unreadable binary: for a downloaded `.avif` asset, convert
a local inspection copy to PNG or WebP and open that copy, keeping the original unchanged.

Before running any processing tool, record:

- **Dimensions and target canvas:** e.g., a 480x640 phone or WhatsApp photo destined for a
  `1080x1350` carousel slide or `1080x1920` vertical frame. Note whether upscaling is actually
  needed (source smaller than target, visibly soft, or compressed).
- **Fine detail:** product micro-text, labels, and small marks that AI upscaling could alter.
- **Compression artifacts:** JPEG blocking, chroma bleeding, motion blur, and heavy noise. Upscaling
  cannot recover detail lost to blur, but it can suppress blocking; flag unusable sources for
  replacement rather than shipping a mushy enlargement.
- **Subject edge complexity:** clean geometric product vs. hair, fur, translucent glass, or
  reflective metal (these need alpha matting in Step 3).
- **Color profile and background:** background contrast against the subject and any mandatory
  branding colors that must be preserved.

### Step 2: Conditionally upscale with `realesrgan-ncnn-vulkan`

Run this step only when §1 calls for it; otherwise skip to Step 3 with the original file. When it
runs, compare labels and fine detail against the original and discard the upscale if they changed.

Use the Vulkan NCNN binary; it is local, zero-API-key, and needs no PyTorch. Before the first
upscale, call `oc_doctor` once with `{ section: "hardware" }` and pass its `realesrganTileSize`
as `-t`, reusing the result for the session; without a profile, use `-t 128`. If no Vulkan GPU is
available — or if a single attempt fails with `vkCreateInstance` or an invalid GPU device — do not
retry `realesrgan-ncnn-vulkan` in a loop: either source a natively higher-resolution asset first
(preferred) or fall back once to GIMP 3 `LoHalo`/`NoHalo` interpolation (Section 3) — or FFmpeg
`-vf scale=<w>:<h>:flags=lanczos` if a CLI resize is used — with honest disclosure. The examples
below show the concrete low-VRAM `-t 128` form.

```bash
# Photos: 4x reconstruction
realesrgan-ncnn-vulkan \
  -i projects/YYYY-MM-DD-slug/assets/raw/product.jpg \
  -o projects/YYYY-MM-DD-slug/assets/work/product_up.png \
  -n realesrgan-x4plus -t 128

# Flat illustrations, packs, or line art
realesrgan-ncnn-vulkan \
  -i projects/YYYY-MM-DD-slug/assets/raw/artwork.png \
  -o projects/YYYY-MM-DD-slug/assets/work/artwork_up.png \
  -n realesrgan-x4plus-anime -t 128
```

| Option | Guidance |
| --- | --- |
| `-n realesrgan-x4plus` | Default for photographs, textures, and real-world product shots |
| `-n realesrgan-x4plus-anime` | Flat illustrations, vector-like graphics, logos, and line art |
| `-t <realesrganTileSize>` | Tile size from the hardware profile (`oc_doctor` with `{ section: "hardware" }`) when available |
| `-t 128` | Default without a profile (<= 4 GB VRAM); first retry after an OOM at a larger profile tile |
| `-t 64` | Retry after an OOM at `-t 128` |
| `-s` | Scale factor (default 4); reduce when 4x overshoots the target canvas |

On OOM (when Vulkan itself is healthy), retry at `-t 128`, then `-t 64`. If the GPU still throws
an OOM error at `-t 64`, retry on a smaller input crop or fall back once to GIMP 3 `LoHalo`/`NoHalo`
interpolation (Section 3) — or FFmpeg `-vf scale=<w>:<h>:flags=lanczos` if a CLI resize is used —
with honest disclosure. On missing Vulkan, `vkCreateInstance`, or invalid GPU device errors, do
not retry — switch straight to a higher-resolution source or that single fallback. Keep the upscaled
intermediate in `projects/YYYY-MM-DD-slug/assets/work/` so the original
`projects/YYYY-MM-DD-slug/assets/raw/` file remains untouched.

### Step 3: Remove background with `rembg`

Run this step only when the layout needs a cutout. If Step 2 ran, use the **upscaled** image; if it
was skipped, use the original from `assets/raw/` in place of the `work/*_up.png` paths below. Never
remove the background first and upscale the cutout afterwards.

```bash
# General products and clean subjects (ONNX CPU, 0 VRAM, typically ~1-3 s)
rembg i -m isnet-general-use \
  projects/YYYY-MM-DD-slug/assets/work/product_up.png \
  projects/YYYY-MM-DD-slug/assets/clean/product.png

# Hair, fur, glass, or fine translucent edges: alpha matting + color decontamination
rembg i -m isnet-general-use -a \
  projects/YYYY-MM-DD-slug/assets/work/portrait_up.png \
  projects/YYYY-MM-DD-slug/assets/clean/portrait.png

# Fallback model when isnet-general-use misses the subject
rembg i -m u2net \
  projects/YYYY-MM-DD-slug/assets/work/product_up.png \
  projects/YYYY-MM-DD-slug/assets/clean/product.png

# Mask only, to refine in GIMP instead of baking the cutout
rembg i -om -m isnet-general-use \
  projects/YYYY-MM-DD-slug/assets/work/product_up.png \
  projects/YYYY-MM-DD-slug/assets/work/product_mask.png
```

- `isnet-general-use` is the default general-purpose model for products and most subjects.
- `-a` enables alpha matting, which also decontaminates background color bleed around hair, fur,
  glass, and soft edges.
- `u2net` is the fallback if the primary model produces holes or drops part of the subject.
- CPU ONNX execution runs through `[cpu,cli]` with 0 VRAM, typically around 1-3 s per image on a
  standard desktop CPU; no GPU or API key is required.

### Step 4: Verify and hand off

Check every `projects/YYYY-MM-DD-slug/assets/clean/*.png` before it enters a layout:

- **Alpha channel:** real transparent background (not white or checkerboard baked into RGB), clean
  binary or smooth matte edges, no leftover islands or holes in the subject.
- **Edges and halos:** inspect at 100% zoom over both a light and a dark checkerboard or matte.
  Dark or white fringe means color decontamination or a fresh cutout pass is needed.
- **Color and format:** sRGB PNG, correct dimensions for the target canvas, no unexpected gamma
  shift, and no lossy re-compression of the final cutout.
- **Handoff:** pass `projects/YYYY-MM-DD-slug/assets/clean/*.png` to GIMP (`oc-gimp`) for retouching
  or compositing, Inkscape (`oc-inkscape`) for vector layouts, Krita (`oc-krita`) for painting, or
  upstream HyperFrames for motion scenes. Preserve the clean cutout so a layout revision never
  requires redoing the pipeline.

## 2. Isolated environment policy

Never install `rembg` (or its ONNX runtime dependencies) into global system Python or into the
embedded Python bundled with GIMP or Krita. Mixing packages into those interpreters can break the
host applications and their MCP bridges.

Prefer `/oc-doctor`, which also enforces wheel-only flags for compiled packages. The commands below
are simplified manual equivalents:

```bash
uv tool install --no-config --reinstall --prerelease=disallow "rembg[cpu,cli]"
# or
pipx install "rembg[cpu,cli]"
# or a dedicated managed venv (never the system or app-embedded Python)
```

A doctor-managed `rembg` that is not on `PATH` may live in its isolated venv
(`~/.local/share/oc-studio/venvs/rembg/bin/rembg` on macOS/Linux,
`%LOCALAPPDATA%\oc-studio\venvs\rembg\Scripts\rembg.exe` on Windows); run it by the `path` that `oc_doctor` reports.

Prefer the `[cpu,cli]` extra for zero-VRAM reliability on <= 4 GB VRAM machines.
`realesrgan-ncnn-vulkan` is a standalone executable and does not need a Python environment. Both
local CLIs are discoverable and installable via `/oc-doctor` (slash command) or `oc_doctor`
(read-only check), following the report's directive. `oc_doctor_apply` exists
only in the coordinator/primary session; a subagent reports missing tools back instead. On Windows, allow
any UAC prompt or PATH refresh, then re-check with `oc_doctor` before starting tool-dependent work.

## 3. Fallback policy when a CLI is unavailable

If `realesrgan-ncnn-vulkan` or `rembg` is missing or fails:

1. Run `/oc-doctor` or `oc_doctor` (read-only check) and follow the report's directive
   (applying is coordinator/primary session only); a subagent reports back instead. On missing
   Vulkan, `vkCreateInstance`, or invalid GPU device errors, do not retry `realesrgan-ncnn-vulkan`
   in a loop.
2. When upscaling fails or is unavailable, prefer sourcing a natively higher-resolution asset
   first; otherwise fall back once to **GIMP 3 (`oc-gimp`)** (`LoHalo` or `NoHalo` in the Scale
   Image dialog; do not conflate these with Lanczos — Lanczos is not a GIMP 3 interpolation option
   here) or, if a CLI resize is used, FFmpeg `-vf scale=<w>:<h>:flags=lanczos`. For missing `rembg`,
   fall back to GIMP 3 manual foreground-select / path masks and edge feathering.
3. State clearly which fallback was used and that edge quality may be lower than the preferred
   pipeline; never claim the neural upscaler or segmentation model ran.

## 4. Targeted repair and color match with G'MIC

Use the `gmic` CLI path reported by `oc_doctor` only for a specific defect: removing a small
distraction by masked inpaint, or matching one photo's color to a reference. It is not a default
pipeline stage, and GIMP (`oc-gimp`) stays the owner of the XCF master and the masks: paint the mask
there, export it with `doc_mask_ops` `export_mask`, then bring the result back as a new layer. A
`rembg -om` mask enters GIMP through `mask_from_file` (same size as the layer or canvas).

```bash
# Non-zero mask pixels are filled; input and mask share the same dimensions
gmic input.png mask.png channels[1] 0 inpaint[0] [1],9 output[0] repaired.png
# Transfer the reference's color statistics to the source
gmic source.png reference.png match_rgb[0] [1] output[0] matched.png
```

- Confirm syntax with `gmic help inpaint` / `gmic help match_rgb`. Work on copies in `assets/work/`
  and keep alpha aside: process RGB, then reapply the matte in GIMP.
- Keep real product details, labels, logo, faces and contact shadows: mask tightly, never inpaint over
  them, and do not let a color match shift a brand or product color.
- Compare before and after at 100% zoom; discard a result with smeared texture or altered details.

**Faded text:** when source wording is hard to read, `tesseract <image> stdout -l <packs>` (packs that
`oc_doctor` reports, a contrast-boosted copy if needed) gives a draft. Confirm it by eye; never guess
unreadable prices, names or contacts.

## Quality checklist

- Source inspected for dimensions, compression artifacts, and target canvas before processing.
- Upscaling ran only for a below-target, soft, or compressed source and was skipped for sharp or
  fine-detail sources. When run: photo `x4plus`, flat art `x4plus-anime`, `-t` from
  `realesrganTileSize` via `oc_doctor { section: "hardware" }`, else `-t 128`; OOM retries (healthy
  Vulkan only) at `-t 128`, then `-t 64`. On missing Vulkan, `vkCreateInstance`, or invalid GPU
  device errors, no retry loop — higher-resolution source first, else one fallback.
- Background removal used `rembg` (`isnet-general-use`, `-a` for difficult edges, `u2net` fallback)
  after any upscale, **never** before it.
- Alpha, halos, and sRGB PNG output verified over light and dark backgrounds.
- Final `projects/YYYY-MM-DD-slug/assets/clean/*.png` handed off to GIMP, Inkscape, Krita, or
  HyperFrames with `projects/YYYY-MM-DD-slug/assets/raw/` preserved (top-level `assets/` accepted
  for reusable brand assets, not migrated).
- `rembg` installed only in an isolated environment (`uv tool`, `pipx`, or managed venv), never in
  system or app-embedded Python.
- Missing or failed tools reported via `oc_doctor` (higher-res source first for failed upscaling)
  or cleanly fallen back once to GIMP masks, GIMP 3 `LoHalo`/`NoHalo` interpolation, or FFmpeg
  `-vf scale=<w>:<h>:flags=lanczos` with honest disclosure.
