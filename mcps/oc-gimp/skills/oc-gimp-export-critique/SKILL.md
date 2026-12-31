---
name: oc-gimp-export-critique
description: Run a closed render-inspect-fix critique loop in GIMP with full-canvas and 100% region zoom previews, clipping and histogram review, before/after snapshot comparison, delivery export profile selection, resize-and-sharpen-last discipline, and preservation of the untouched XCF master.
---

# GIMP Export & Critique

Use this skill for visual review, revision passes, and final delivery of GIMP raster work through
`oc-gimp`. Start with [GIMP Core](../oc-gimp-core/SKILL.md) for the five-stage loop, semantic
layers, snapshots, and the Windows GIMP 3.x truth table. Load
[Masks & Compositing](../oc-gimp-masks-compositing/SKILL.md),
[Color & Retouch](../oc-gimp-color-retouch/SKILL.md), and
[Typography & Social](../oc-gimp-typography-social/SKILL.md) for the craft behind specific fixes.

Tool names are bare MCP names; OpenCode prefixes them with `oc-gimp_`. All prose is in English;
on-canvas copy stays in the client's target language.

## Closed-loop render-inspect-fix critique

A render is evidence, not decoration. Run this loop on every meaningful revision:

1. `doc_render_preview` **full canvas** to judge overall hierarchy, value separation, balance,
   color cast, and safe zones (see `../oc-gimp-typography-social/SKILL.md` for exact presets and
   9:16 UI overlay zones).
2. `doc_render_preview` **100% region zoom crops** on:
   - cutout and layer-mask edges (white mattes, dark fringes, halos, jagged steps),
   - text and critical glyph clusters (`.notdef` boxes, clipping, spacing, contrast),
   - high-contrast tonal transitions (luminosity-mask rings, sharpening halos, chroma noise),
   - contact shadows and fine detail.
   Preview modes: `region` with `zoom` (1-4, nearest neighbour) for pixel edges;
   `viewMode: "mask"` (with `layer`) or `"alpha"` for matte holes; `backdrop: "checker" | "black" |
   "white" | "magenta"` (composite view) for fringes; `compareSnapshotId` (id, number or
   `"latest"`) for side-by-side before (left) and after (right). None of these changes the document.
3. **Clipping/histogram review:** read `clippedHighlightsRatio`, `clippedShadowsRatio`,
   `meanLuma`, `nearWhiteRatio`, `transparentRatio`, `allBlank`, and `hasAlpha`. Compare against the
   baseline recorded in Stage 1 and the previous pass; shadow recovery must not blow highlights.
4. `doc_inspect` confirms `width`, `height`, `dpiX`/`dpiY`, `layerCount`, `layers[]` (visibility,
   `opacity`, `blendMode`, `hasMask`, `isText`, `filters`), and `hasSelection`/`selectionBounds`.
5. **Before/after comparison:** `doc_history` lists and compares snapshots so you can verify the
   pass improved clarity instead of adding noise; restore a snapshot if it regressed.
6. Fix concrete defects with targeted `doc_edit_batch`, `doc_mask_ops`, `doc_selection_ops`,
   `doc_color_grade`, or `doc_filter_ops` calls, then re-render and inspect the affected output. Stop when required checks pass; an additional
   pass requires a named concrete defect. If one changed approach also fails, report the trade-off
   instead of repeating the same recipe. Log what changed between passes.

Never declare an image correct from tool arguments or exit codes alone — visually inspect the
returned PNGs.

## Preview-one-first for multi-file work

When the same recipe will run across a folder of files (one session per file), run it on **one
representative file first**, inspect the full-canvas and 100% zoom `doc_render_preview` results,
fix the recipe, and only then repeat it across the folder. Never process a whole folder sight
unseen from tool arguments alone.

## Critique checklist

| Check | Pass condition |
| --- | --- |
| Focal hierarchy | Purpose-fit focal hierarchy at phone scale; hero -> headline -> proof -> CTA for persuasive ads where needed |
| Contrast | >= 4.5:1 body/proof text, >= 3:1 large display text, verified on rendered pixels |
| Safe margins | Preset `safeMarginPx` respected; 9:16 top 250px / bottom 380px / right 140px clear |
| Mask edges | No white matte, color fringe, hard halo, or selection stair-stepping at 100% zoom |
| Type | Exact approved copy, verified `cmap` glyphs, no clipping or safe-zone collision |
| Tone & color | Neutral whites, no new highlight/shadow clipping, consistent cast across elements |
| Depth | Contact shadows share light direction; scrims protect type without muddying the plate |
| Layer hygiene | New-layout semantic stack or existing approved structure intact; live TextLayers, masks, NDE filters still editable |

## Format and delivery profile selection

`doc_export` supports `format` values `png`, `jpg`, `jpeg`, `webp`, `tiff`, `pdf`, and `xcf`, plus
these named delivery profiles:

| Profile | Typical format | Intended use |
| --- | --- | --- |
| `social_png_2x` | PNG | 2x social canvases only if the working dimensions require doubling to match delivery; otherwise use exact target size. Preserves alpha. |
| `social_jpg_web` | JPG | Compact web/social delivery where transparency is not required |
| `social_webp` | WebP | Modern web delivery with small file size and alpha support |
| `print_tiff_300dpi` | TIFF | Print handoff at 300 DPI with full tonal detail |
| `print_pdf_300dpi` | PDF | Print-ready PDF at 300 DPI |
| `layers_png` | PNG set | Separate aligned transparent PNGs for visible **top-level layers only**; colliding sanitized names get numeric suffixes (`-2`, `-3`, ...) |

Selection rules:

- Use PNG/WebP when transparency or sharp graphic/text edges matter; use JPG for photographic
  web delivery where file size dominates and no alpha is needed.
- Use `print_tiff_300dpi` or `print_pdf_300dpi` for `a4_print_300dpi`,
  `print_a4_300dpi_bleed` (2551 x 3579, 3 mm bleed, `safeMarginPx` 153) and other 300 DPI print work;
  confirm DPI and dimensions on the exported file. Extend backgrounds to the canvas edge on the bleed
  preset. No CMYK conversion or crop marks are provided; state that if the printer needs them.
- Use `layers_png` to hand off editable layers to downstream tools; it exports visible top-level
  layers only (flatten or split groups first if children are needed), so ensure the semantic layer
  stack is clean and that no guide or scratch layers are visible.
- Always write exports to a separate `outputPath` from the XCF master; verify every exported file
  exists, has the expected dimensions/alpha, and matches the approved preview.

## Resize-and-sharpen-last discipline

1. Finish all tone, color, retouch, masking, compositing, and typography at full working resolution.
2. Crop/resize **once** with `doc_edit_batch` (`crop`, `scale_image`, `resize_canvas`) or at export
   time; use uniform scaling only, never non-uniform stretching of type or products.
3. Apply luminosity-only `doc_filter_ops { op: "smart_sharpen" }` (or a sharpening duplicate masked
   with luminosity ranges) **as the final step at delivery size** — see
   [Color & Retouch](../oc-gimp-color-retouch/SKILL.md).
4. Inspect a 100% `doc_render_preview` crop after resizing and sharpening for halos, ringing, and
   amplified color noise. Never sharpen before resizing, and never stack repeated sharpen passes.

## Preserving the untouched XCF master

- `doc_save` the XCF master with live TextLayers, masks, and NDE filter stacks **before**
  `doc_export`. The master is the revision source of truth.
- Never call `flatten`, `merge_down`, `apply_mask`, or `merge_filters` on the master. If a
  downstream consumer requires baked pixels, duplicate the document/layers first, snapshot via
  `doc_history`, and perform the bake on that copy.
- Keep a snapshot of the approved state so `doc_history` can restore it if a delivery tweak
  regresses the image.
- Confirm the master path was not overwritten by the export path, then verify exported dimensions,
  alpha channel, file size, and visual parity with the final `doc_render_preview`.
- If the master is opened in desktop GIMP (`doc_open_in_gimp`) and saved there via GUI Save As to a
  different file, the session working copy and the GUI-saved file diverge: reopen the intended
  master with `doc_open` before further MCP edits and never edit both copies in parallel.

## Common failures and fixes

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Export looks softer than preview | Sharpening applied before resize or skipped at delivery size | Resize once, then luminosity-only `smart_sharpen`, re-check at 100% |
| Halos or color speckles at edges | Over-sharpening chroma or unclean cutout | Lower sharpen amount, mask to luminance, de-fringe cutout on duplicate |
| Unexpected flat background in social JPG | Alpha discarded on export | Choose `social_png_2x` or `social_webp`, or composite onto an explicit backdrop |
| Print output too low resolution | Wrong profile or canvas DPI | Start from `a4_print_300dpi`, export `print_tiff_300dpi` / `print_pdf_300dpi` |
| Master no longer editable | `flatten` / `merge_filters` / `apply_mask` on XCF | Restore from `doc_history` snapshot; bake only on a copy |

## Honest headless limits

Interactive Foreground Select, Cage Transform and Warp are not available. Use `rembg` for semantic
cutouts and the `gmic` CLI (`inpaint_matchpatch`) for content-aware fill; if a result needs hand work
in desktop GIMP or Krita, say so instead of claiming it.

## Pre-delivery checklist

- Full-canvas and 100% zoom `doc_render_preview` inspected; clipping/histogram reviewed.
- `doc_history` before/after comparison passed; known defects fixed, not hidden.
- Exact canvas dimensions/DPI and safe zones verified; type glyphs and contrast verified.
- Appropriate `doc_export` profile selected; exported files verified on disk.
- XCF master saved and untouched by flattening or destructive filter merges.
