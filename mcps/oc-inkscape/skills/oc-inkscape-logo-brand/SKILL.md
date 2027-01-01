---
name: oc-inkscape-logo-brand
description: Construct geometric logos, monograms, and icons in Inkscape using modular grids, boolean path ops, optical centering, clean bitmap and pixelart tracing, mandatory 4-way legibility stress tests, and studio-ready SVG/PDF/PNG handoff exports.
---

# Inkscape Logo & Brand Marks

Use this skill for logos, wordmarks, monograms, icons, favicons, and traced brand assets built with
the `oc-inkscape` MCP tools. Start with [Inkscape Core](../oc-inkscape-core/SKILL.md) for the
five-stage design loop, semantic layers, `$0` batch references, and the Windows Inkscape 1.4.x
truth table. Tool names below are bare MCP names; OpenCode prefixes them with `oc-inkscape_`.

All guidance here is in English; any logotype or brand copy is designed in the client's target
language.

## Mark concept before geometry

Before any construction grid, write a one-line concept brief: what the brand means, the core
metaphor, and what to avoid. Combine at most two conceptual devices (for example initial + meaning,
abstracted product action, fused objects, negative space, constructed geometry). Reject a generic
category-default cliché at this stage.

## Geometric grid and modular construction

Rebuilding from a reference image, mirroring, radial/grid repeats (`create_tile_clones`), or fixing holes and seams: read [references/construction.md](references/construction.md).

Build marks from a declared modular grid (commonly 8, 12, or 16 units) so proportions remain
repeatable across lockups and sizes:

- **Primitive ratios:** regular polygons, inscribed/circumscribed circles (square diagonal `1:sqrt(2)`),
  star inner-to-outer radius around `0.382-0.5`, and consistent module multiples for stems, bowls,
  and counters. Treat golden-ratio grids as an optional design choice, not a requirement.
- **Parametric masters first:** construct circles, polygons, and stars as editable primitives via
  `doc_edit_batch`; convert to paths only when booleans or final flattening require it.
- **Optical vs mathematical centering:** mathematical alignment is a starting point, not the finish.
  Circles and round bowls overshoot flat edges by roughly 2-3%; triangles and wedges need weight
  shifted toward the visual center; an optically centered mark often sits slightly above the
  geometric midline. Verify with `doc_render_preview` (`grid: true`) and nudge with
  `doc_align_distribute` (explicit `mode`, `relativeTo`, `targetIds`) or `doc_edit_batch`.
- **Negative space as an active shape:** design the counters, gaps, and implied forms deliberately.
  A mark should read as one coherent silhouette in a single flat color, not a collage of pieces.
- Put construction guides in a separate guide group and set `display: none` on that group before
  export; never leave guide strokes in the delivered mark.

## Boolean path craftsmanship via `doc_path_ops`

**Windows 1.4.x prerequisite:** call `doc_path_ops { op: "object_to_path" }` on **every** operand
before applying a Live Path Effect, and note that `doc_path_ops` boolean operations
(`union`, `difference`, `intersection`, `division`, `exclusion`) auto-prepend Inkscape's internal
`object-to-path` action. The MCP `op` parameter uses the underscore form `object_to_path`; the
hyphenated `object-to-path` is Inkscape's internal action name. Exit code 0 does not prove the
boolean ran; verify the resulting geometry with
`doc_inspect { docId, includeGeometry: true, checkFonts: true }` and `doc_render_preview`.

| Operation (`op`) | Use |
| --- | --- |
| `object_to_path` | Freeze parametric shapes and text into paths (Inkscape internal action `object-to-path`); booleans auto-prepend it |
| `union` | Merge overlapping pieces into one clean silhouette |
| `difference` | Cut knockouts, counterforms, and negative-space symbols |
| `intersection` | Keep only shared area of two shapes (overlapping badge windows) |
| `division` | Split a shape along another path for multicolor or modular parts |
| `exclusion` | XOR: remove overlap, keep outer regions (interlocking forms) |
| `stroke_to_path` | Convert a stroke into an outlined shape when stroke width must be frozen |
| `text_to_path` | Convert live text on selected objects (Inkscape internal action `object-to-path`); keep the live-text master |
| `inset` / `outset` | Consistent optical spacing, knockout gaps, and parallel contours: deterministic TypeScript path offset on `<path>` targets; optional positive `distance` (default 2 user units) |
| `fracture` / `flatten` / `split` | Inkscape 1.4 booleans: cut overlaps into pieces, remove hidden overlaps, or split overlapping paths |
| `combine` | Join multiple selected paths into one compound path (subpaths remain independent) |
| `break_apart` | Split a compound path back into individual paths for multicolor or optical adjustment |
| `fit_page_to_content` | Run select-all then `page-fit-to-selection` to fit the page to the mark's bounds (no `targetIds` needed) |
| `simplify` | Reduce node count on traced curves; use sparingly and verify visually |

Craft rules:

- Use `$0` / `$1` references in `doc_edit_batch` when a sequence creates and then transforms elements
  in creation order (`$0` = first created element in the batch, `$1` = second), and save a
  `doc_history` snapshot before destructive booleans.
- Remove redundant, coincident, or self-intersecting nodes after booleans; stacked overlapping
  shapes that merely *look* merged break single-color reproduction, vinyl cutting, and small-size
  rendering.
- Use `doc_path_ops { op: "inset" }` / `{ op: "outset" }` rather than hand-scaling to keep gap widths
  optically consistent. They offset `<path>` targets deterministically by `distance` (positive,
  default 2 user units; curves become polygons); run `object_to_path` on shapes first.
- Check the finished mark with `doc_path_inspect`: minimal nodes, intended winding, no
  self-intersections or micro slivers.
- Apply `simplify` last and compare before/after with `doc_history`; heavy simplification creates
  kinks and destroys intentional tension.
- Convert strokes with `stroke_to_path` before scaling or export if exact weight matters.
- For reversible geometry effects on `<path>` masters, use `doc_lpe` with exact MCP identifiers
  such as `fillet_chamfer`, `mirror_symmetry`, `power_stroke`, `bend`, `envelope`,
  `perspective_envelope`, `offset` and `clone_original`. The server does not recompute `d`, so a
  delivered mark needs baked geometry; see
  [technical, isometric, path and LPE craft](../oc-inkscape-visual-polish/references/technical-isometric-lpe-craft.md).

## Letter-logo, monogram, and infinite-loop techniques

- **Letter-logos / monograms:** share stems and bowls between letters, align cap height and
  x-height to the grid, keep counterforms open, and avoid hairline tangencies where two curves just
  touch. Build letter skeletons on a modular grid; test negative space first at 64px.
- **Infinite-loop / ribbon icons:** maintain constant band width (via `outset`/`inset` or offset
  contours), and communicate over/under crossings with a deliberate knockout gap created by
  `difference` with a slightly inset copy of the foreground strand. Avoid zero-width crossings.
- **Wordmark + symbol lockups:** fix clear space as a multiple of a mark module (for example `1x`
  the stem width), define minimum sizes, and align the wordmark baseline optically to the symbol.
- Keep editable masters with live text for wordmarks; only flatten on an export copy.
- When a wordmark or lockup needs type craft (font choice, glyph coverage, spacing), load
  [Multilingual Typography](../oc-inkscape-typography/SKILL.md).

## Bitmap and pixelart tracing discipline

Raw vectorization is a starting point, never a deliverable. Call
`doc_path_ops { op: "trace_bitmap", targetIds: ["<image-id>"] }` to run Inkscape 1.4's
`object-trace:8,true,true,true,2,1.0,0.2` action on raster input: 8 scans, smoothing on, stacking
on, background removed, speckles 2 (smooth corners 1.0, optimize 0.2).

1. Preprocess or choose a clean source with flat, well-separated colours; remove dust, JPEG
   artifacts, and stray background marks before tracing. These trace settings are fixed —
   `doc_path_ops` exposes no scan count, palette mode, or smoothing parameter — so control trace
   quality through the prepared source.
2. Verify the traced paths with `doc_inspect { docId, includeGeometry: true, checkFonts: true }` and
   `doc_render_preview`. The background scan is removed automatically, but the stacked multi-scan
   colour layers still need inspection: merge or remove surplus layers, remove specks and stray
   contours, and simplify where needed.
3. For **pixelart**, reduce the source to its intended flat colours and upscale it with
   nearest-neighbour sampling before placing it, so single pixels survive speckle removal. Corner
   smoothing still applies, so snap vertices to an integer grid and replace rounded corners and
   curves with straight segments. Verify crisp right angles in `doc_render_preview`.
4. For **organic or geometric logos**, treat the trace as reference: delete specks and orphan
   nodes, rebuild primary circles/polygons as parametric shapes, align to the modular grid, use
   `doc_path_ops` `simplify` sparingly, and close tiny gaps with `union` or `inset`.
5. Compare traced result against the source with `doc_history` before/after; confirm the file is
   semantically clean, not a bloated thousands-of-nodes path.

## Mandatory 4-way legibility and stress test

Run `doc_render_preview` on **all four** variants before approving any mark.
`proofMode: "logo_sheet"` renders black-on-white, white-on-black and true 16/32/64 px in one image
without modifying the document; `silhouette` and `wireframe` check outline and nodes. These do not
replace the full-color and `#333333` brand checks below.

1. **Full-color** on the approved brand background.
2. **Pure black (`#000000`) on white (`#FFFFFF`)** — proves silhouette and negative space without
   color support.
3. **Pure white (`#FFFFFF`) on `#333333` dark backdrop** — proves reversed use and counterform
   survival; do not rely on Inkscape's auto-dark near-white backdrop behavior (see core skill).
4. **Tiny favicon render at `32px` and `64px`** — render at real pixel size and inspect a region
   zoom. Check that the silhouette is recognizable, counters stay open, and minimum strokes hold
   up (aim for >= 1.5-2px at 32px; simplify or create a reduced-detail variant if needed).

If any variant fails, revise the geometry rather than adding color, gradients, or drop shadows to
rescue it. Document an approved simplified small-size variant when the full mark cannot survive
32px.

## Handoff deliverables

For a square 1024 px brand mark canvas, use the `logo_1024` preset (`doc_create { preset:
"logo_1024" }`, 1024 x 1024, `safeMarginPx: 51`). Save editable masters under
`projects/YYYY-MM-DD-slug/sources/`, draft/icon-pack exports under
`projects/YYYY-MM-DD-slug/exports/`, and approved finals under
`projects/YYYY-MM-DD-slug/deliverables/`; legacy top-level `exports/` and `deliverables/` remain
accepted for simple workspaces.

Keep one filename stem from master to export: `sources/campaign_v01.svg` →
`exports/campaign_v01.png`; a ratio variant appends its size, `campaign_v01-1080x1920.png`.

Save the editable master first with `doc_save`, review with `doc_history`, hide guide groups with
`display: none`, then produce exports with `doc_export` (all six profiles: `social_png_2x`,
`web_svg`, `print_pdf_text_to_paths`, `icon_pack`, `layers_png`, `pages_png`):

| Deliverable | Specification |
| --- | --- |
| Clean plain SVG | `profile: "web_svg"` or `format: "plain-svg"` with `pruneDefs: true`; explicit `viewBox`, no Inkscape editor metadata or unused `<defs>`, single-color master where relevant; standard SVG gradients survive, live LPEs do not |
| Print PDF | `profile: "print_pdf_text_to_paths"` (or `textToPath: true`) on an export copy; keep the live-text SVG master untouched |
| Transparent PNG pack | `profile: "icon_pack"` for `[32, 64, 180, 512, 1024]` (or custom `sizes`), plus `profile: "social_png_2x"` / `dpi: 192` for 2x canvas exports with alpha transparency |
| Per-layer PNGs | `profile: "layers_png"` with `outputPath` controlling directory and prefix; files are named `<prefix>-<layerId>.png` (e.g. `exports/layer-01-background.png` when `outputPath: "exports/layer"`) |
| Multi-page PNGs | `profile: "pages_png"` with `outputDir` and optional `pattern` (default `page-{page}.png`) to export each `<inkscape:page>` sheet |

### Multi-page brand sheet

Keep one SVG master with `<inkscape:page>` pages via `doc_edit_batch`:
`add_page { width?, height?, x?, y?, label?, margin? }` (the first call records the current canvas
as page 1; new pages go to the right), `resize_page { pageId, ... }`, `delete_page { pageId }` (not
page 1). Read page IDs and positions from `doc_inspect` `pages`, place artwork at those
coordinates, and preview a later page with `region`.

`doc_export` print flags: `page` (1-based number, or `"all"` for PDF only), `margin`,
`pdfVersion` (`"1.4"` | `"1.5"`), `pngColorMode` (`Gray_1`, `Gray_2`, `Gray_4`, `Gray_8`,
`Gray_16`, `RGB_8`, `RGB_16`, `GrayAlpha_8`, `GrayAlpha_16`, `RGBA_8`, `RGBA_16`),
`pngAntialias` (0-3), `ignoreFilters`.

Verification: `doc_inspect { docId, includeGeometry: true, checkFonts: true }` on the master
(bounds, viewBox, no stray guides), `doc_render_preview` on the 4-way test set, and visual
inspection of the exported PNG/PDF outputs before handoff. Do not use `text-convert-to-glyphs` on
Windows 1.4.x (crasher); use `doc_export` with `profile: "print_pdf_text_to_paths"` or
`textToPath: true` on the export copy only.

## Non-negotiable rules

1. Modular grid plus optical correction; negative space designed, not leftover.
2. `doc_path_ops { op: "object_to_path" }` before LPEs; booleans auto-prepend Inkscape's internal
   `object-to-path`; exit code 0 is not proof.
3. Trace results are cleaned semantically, never shipped raw; `inset`/`outset` take an optional
   `distance` (default 2 user units) and `trace_bitmap` uses fixed 8-colour multi-scan settings.
4. All four legibility tests (including 32px/64px) pass before delivery.
5. Editable master stays live; flattened/plain outputs are export copies with clear names.
