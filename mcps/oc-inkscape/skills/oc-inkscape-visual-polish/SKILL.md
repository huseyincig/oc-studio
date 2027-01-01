---
name: oc-inkscape-visual-polish
description: Turn flat Inkscape vector drafts into studio-finished vector work using the Elements of Design, gradients, layered shadows, inner shadow and glow, glassmorphism, clipPath, mask, pattern and use backgrounds, markers, DOM Live Path Effects, and a structured visual critique checklist on every preview.
---

# Inkscape Visual Polish & Critique

Use this skill after the layout, hierarchy, and type are sound, to give an Inkscape SVG studio
finish through the `oc-inkscape` MCP tools. Start with
[Inkscape Core](../oc-inkscape-core/SKILL.md) for the five-stage loop, layer discipline, and
Windows Inkscape 1.4.x truth table. Load
[Social & Ad Formats](../oc-inkscape-social-ads/SKILL.md),
[Logo & Brand Marks](../oc-inkscape-logo-brand/SKILL.md), or
[Multilingual Typography](../oc-inkscape-typography/SKILL.md) for domain-specific rules.

Tool names are bare MCP names; OpenCode prefixes them with `oc-inkscape_`. This skill's prose is
in English; on-canvas copy stays in the client's target language.

## Elements of Design come before effects

Inkscape's craft resources (including the Beginners' Guide "Elements of Design") put structure
ahead of decoration. Confirm these five before adding a single gradient:

| Element | What to establish |
| --- | --- |
| **Focal point** | One dominant element that wins the first glance |
| **Value** | Tonal separation appropriate to the concept; use a three-value study for modeled forms when needed |
| **Contrast** | Scale, color, and value contrast that protect the message |
| **Space** | Intentional negative space and breathing room around focal elements and type |
| **Balance & unity** | Consistent grid, palette, type scale, and motif language across the set |

If the three-value block-in fails, fix composition first. Effects amplify hierarchy; they cannot
repair a weak one.

## Practical recipes (`doc_edit_batch` & `doc_lpe`)

Choose only recipes that advance the visual intent. Batch related edits, then `doc_render_preview`
and inspect the PNG; separate a risky transformation when a proof is needed to select it. Define reusable
resources in `<defs>` so `doc_inspect` and later edits stay clean.

### Multi-stop linear and radial gradients

- Define `<linearGradient>` or `<radialGradient>` in `<defs>` via `doc_edit_batch`; prefer
  `gradientUnits="userSpaceOnUse"` so geometry stays predictable when objects move or resize.
- Use 2-3 stops from a related hue/value ramp. Avoid mixing directly complementary colors
  (for example saturated blue to orange) with a single midpoint — the interpolation turns muddy
  gray. Insert an intentional intermediate stop with a chosen hue instead.
- Keep at least one strong value step so the gradient preserves contrast with overlaid text.

### Layered soft drop shadows, inner shadow, and subtle glow

- Build `<filter>` definitions in `<defs>` with `feGaussianBlur`, `feOffset`, `feFlood`, and
  `feComposite`. Expand the filter region (`x="-25%" y="-25%" width="150%" height="150%"` or
  wider) so shadows and glows are never clipped at the bounding box.
- **Ban on `feDropShadow` (Inkscape 1.4):** do not author the `feDropShadow` primitive — it is
  reported to preview and render incorrectly in Inkscape 1.4. Use `create_filter` with kind
  `drop_shadow`, which builds the classic chain `feGaussianBlur` + `feOffset` + `feFlood` +
  `feComposite` + `feMerge` instead.
- **Custom filter regions:** require `inkscape:auto-region="false"` on custom filter regions so
  the explicit region stands; `create_filter` sets this automatically for the filters it authors,
  and the document audit checks it. Verify the attribute is present on hand-authored filters.
- Never leave an empty `filter=""` attribute on an element: remove the attribute or point it at a
  real filter definition (for example `url(#soft-shadow)`); an empty reference silently drops the
  intended effect and can break downstream renderers.
- **Drop shadow:** layered soft shadow (a tight low-opacity contact shadow plus a wider, softer
  ambient shadow) reads more naturally than one heavy black blur. Keep light direction consistent
  across all elements.
- **Inner shadow:** flood the shadow color, composite it to `SourceAlpha` (`operator="in"`),
  offset/blur inward, and composite inside the source (`operator="in"`). Use for recessed cards,
  inset badges, and pressed buttons.
- **Glow:** blur a bright duplicate and composite behind the source at low opacity; reserve for
  focal accents, never body text.
- Filters rasterize on export: verify `doc_render_preview` at final resolution and check PDF/PNG
  output for banding or clipped filter regions.

### Glassmorphism / frosted card accents

- Use a translucent fill (`fill-opacity` about `0.12-0.25`), a thin light top/left edge stroke,
  and a soft drop shadow. Inkscape SVG has no true CSS `backdrop-filter`, so simulate frosting with
  a clipped, softly blurred copy of the background inside the card.
- Keep the background behind the card low-contrast so overlaid type still meets >= 4.5:1 body /
  >= 3:1 large-text contrast. Use restraint: one or two frosted elements per composition.

### `<clipPath>` — hard framing

- Frame photos, gradients, or abstract shapes inside geometric silhouettes or bold display letters
  with `clip-path="url(#...)"` on `02-artwork` objects. Keep the clipped source editable beneath
  the clip definition in `<defs>`.
- Use `doc_edit_batch` to adjust both the clip geometry and the framed content together; verify
  alignment with `doc_render_preview` (`grid: true` and region zoom).

### `<mask>` — soft fades

- Use a luminance `<mask>` containing a white-to-black `<linearGradient>` for soft edge fades,
  vignettes, and text-safe scrims. Remember: white reveals, black hides; gray is partial alpha.
- Choose `<clipPath>` for crisp edges and `<mask>` for feathered transitions. Verify fade endpoints
  so important type is never half-faded.

### `<pattern>` and `<use>` tiled abstract backgrounds

- Define a small vector tile in `<defs>` and reference it with `<pattern patternUnits="userSpaceOnUse">`;
  combine with `<use href="#motif">` clones for larger repeated accents.
- Keep tile contrast low (subtle texture, not a competing focal point) and align tile period to the
  layout grid. Vary density or add a quiet zone behind copy to protect legibility.

### `<marker>` arrows and accents

- Define `<marker>` in `<defs>` with explicit `markerWidth`, `markerHeight`, `refX`, `refY`, and
  `orient="auto"`. Size in `strokeWidth` units or user units deliberately, and set explicit colors
  rather than relying on `context-stroke` support differences between Inkscape and target viewers.
- Verify arrow orientation, tip alignment, and scale in `doc_render_preview`.

### Real DOM Live Path Effects via `doc_lpe`

Live Path Effects (LPEs) are stored as `inkscape:path-effect` definitions in `<defs>` and stay
non-destructive in an Inkscape SVG master. Apply them via
`doc_lpe { docId, targetId, lpe: "<kind>", action: "apply" | "update" | "remove", params: { ... } }`:

The `lpe` argument accepts 19 **exact MCP identifiers**: `fillet_chamfer`, `mirror_symmetry`,
`bend`, `envelope`, `roughen`, `power_stroke`, `offset`, `simplify`, `spiro`, `sketch`, `tiling`,
`attach_path`, `fill_between_strokes`, `clone_original`, `rotate_copies`, `pattern_along_path`,
`ruler`, `measure_segments`, `perspective_envelope`. Some are written under a different Inkscape
`effect` key (`bend_path`, `powerstroke`, `copy_rotate`, `skeletal`, `perspective-envelope`); the key
is not a valid `lpe` value. Taper `power_stroke` with `offset_points`.

Read [Technical, isometric, path and LPE craft](references/technical-isometric-lpe-craft.md) before
using LPEs, editing Bezier nodes, or drawing isometric or dimensioned work.

- `action` accepts only `"apply"`, `"update"`, or `"remove"` (there is no `"bake"` action).
  `update` merges new `params` over existing `<inkscape:path-effect>` attributes; `remove` detaches
  the effect from the target and deletes its `<defs>` definition only when no other element
  references it.
- The server does not recompute `d` (`requiresLiveRecompute: true`): headless preview and export may
  show the original path. Bake by opening and saving in desktop Inkscape, or draw the geometry
  directly; `object_to_path` alone is not proof the effect was baked.
- LPE targets must be `<path>` elements: run `doc_path_ops { op: "object_to_path" }` on shapes
  first. Keep a `doc_history` snapshot before applying or removing LPEs, and before boolean ops.
- Verify each LPE with `doc_inspect { docId, includeGeometry: true, checkFonts: true }` and
  `doc_render_preview`; remove it via `doc_lpe` if it produces artifacts, unexpected node counts,
  or export mismatches.
- Plain SVG (`format: "plain-svg"` with `pruneDefs: true`, or `profile: "web_svg"`) or third-party
  viewers may not preserve live LPEs: keep an Inkscape SVG master and verify exported files
  explicitly.

## Illustrated form before effects

For a substantive vector hero or reference redraw, first establish recognition-bearing contours, proportions, part joins, openings and back-to-front order. Regular primitives are suitable only where geometry fits; build organic contours with meaningful Bezier anchors, smooth tangents or intentional corners. Render the silhouette and main values at intended size, compare to the actual source when fidelity is required, then refine clipped material/shading layers if the chosen treatment needs them. For a reference redraw, run `doc_render_preview({ docId, referencePath, referenceMode: "overlay" | "side_by_side" })` right after the initial outer silhouette (non-destructive; never embed the raster in the SVG master). Fix deformation or broken joins before effects; a trace or gradient is not proof of form. Use the studio illustration/form guide when it is available; this check also works standalone.

## Structured Visual Critique Checklist

Execute the applicable items on **every** `doc_render_preview` pass and record concrete fixes; layout/grid and text-specific checks apply when the artwork contains those elements:

1. **Grid alignment** — render with `grid: true`; check margins, columns, spacing rhythm, and
   consistent object placement across the set. Flag off-grid drift corrected only by eye.
2. **Baseline alignment** — verify type baselines, cap-height/x-height alignment, and optical
   alignment of icons and badges against adjacent text.
3. **Contrast ratio** — confirm >= **4.5:1** for body/proof copy and >= **3:1** for large display
   text (roughly >= 24px bold or >= 32px regular). Check numerical contrast, not just visual
   impression; remember the Windows 1.4.x auto-dark backdrop on near-white previews.
4. **Breathing room** — check negative space around the focal point and text blocks, plus required
   platform safe zones: default 5% of each axis (54px on 1080px social canvases, with preset-specific
   overrides such as `facebook_feed_ad` 60px, `youtube_thumb` 64px, `hd_16x9` 96px; optionally
   72-90px for extra breathing room) and Static 9:16 Story / Reels Cover Graphics UI overlay zones
   of top 250px, bottom 380px, right 140px, left 54px (see
   `../oc-inkscape-social-ads/SKILL.md`). Confirm guide groups are set to `display: none` before export.
5. **Clipping / overlap** — inspect filter regions, `<clipPath>` and `<mask>` edges, text overflow,
   off-canvas objects, and unintended overlaps between layers. Use region zoom on every edge.
   Verify with `doc_inspect({ docId, includeGeometry: true })` that there are zero
   text/leader overlaps before final export.
6. **White-on-white visibility** — render light/white elements against an explicit contrasting test
   backdrop when the canvas is near-white; never assume a pale preview proves visibility.
7. **Before/after snapshot review** — call `doc_history` to compare the previous and current
   snapshots. Confirm each polish pass improved hierarchy and clarity instead of adding noise;
   restore when a change regressed the design.

## Polish pass workflow

1. `doc_inspect { docId, includeGeometry: true, checkFonts: true }` (plus `glyphSet` presets when
   matching; use `oc_fonts { action: "list", checkText: "<real copy>" }` for any other script) to
   confirm layers, IDs, bounds, and text/glyph health (`includeGeometry: true` triggers Inkscape
   `--query-all` internally; `--query-all` is not a `doc_inspect` argument).
2. `doc_render_preview` (full canvas + `grid: true` + region zoom crops) and visually inspect PNGs.
3. Run the 7-point checklist; write down the top defects in priority order.
4. Apply **one** targeted improvement via `doc_edit_batch` or `doc_lpe`.
5. Re-render and re-check; repeat until no checklist item fails. Avoid stacking effects.
6. Set `display: none` on guide groups, then `doc_save` (repeat saves to the session-owned
   `savedPath` need no `overwrite: true`; other existing files require `overwrite: true`), compare
   with `doc_history`, and call `doc_export` with any of the six profiles (`social_png_2x`,
   `web_svg`, `print_pdf_text_to_paths`, `icon_pack`, `layers_png`, `pages_png`) or explicit `format`/`textToPath`,
   and verify the exported files. For campaign work, save editable SVG masters under
   `projects/YYYY-MM-DD-slug/sources/`, drafts and layer exports under
   `projects/YYYY-MM-DD-slug/exports/`, and approved finals under
   `projects/YYYY-MM-DD-slug/deliverables/`.

When cleaning path geometry during polish, use `doc_path_inspect` and `doc_path_edit` for node
work; `doc_path_ops` also supports `combine` (join selected paths into one compound path),
`break_apart` (split a compound path into individual paths), the booleans including `fracture`,
`flatten` and `split`, and `fit_page_to_content` (resize the page to the artwork bounds). Snapshot
with `doc_history` first and verify bounds with `doc_inspect { includeGeometry: true }`.
`doc_render_preview { proofMode: "silhouette" | "wireframe" }` checks form and node hygiene without
changing the document. `create_gradient` also takes `spreadMethod: "pad" | "reflect" | "repeat"`;
`create_shape` takes `fillRule` / `clipRule` (`nonzero` | `evenodd`).

## Common polish failures and fixes

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Muddy gray gradient midpoint | Complementary stops interpolated directly | Add a hue-consistent intermediate stop or narrow the hue span |
| Shadow or glow cut off | Default filter region too small | Expand filter `x/y/width/height` in `<defs>` |
| Plain SVG loses gradients | Standard SVG gradients survive `format: "plain-svg"` with `pruneDefs: true` (or `profile: "web_svg"`); only Inkscape editor metadata, unused defs and live LPEs are stripped | Use `web_svg` for clean web graphics; keep the Inkscape SVG master when live LPEs must stay editable; verify via `doc_render_preview` |
| Text illegible over texture | Low contrast, busy tile, or half-faded mask | Choose an intentional text-on-image treatment: move type to a natural quiet zone, lower tile contrast, use a soft feathered shadow-tinted vignette, subtle local separation, an intentional solid graphic plate/card, or an editorial split grid (avoid lazy opaque pills colliding with focal subjects or added just to force contrast) |
| Element looks centered but isn't | Mathematical vs optical centering | Nudge optically using `grid: true` preview and `doc_align_distribute` with explicit `mode`, `relativeTo`, and `targetIds` |

## Non-negotiable rules

1. Elements of Design first, effects second.
2. One recipe per pass, `doc_render_preview` + visual PNG inspection after every pass.
3. Full 7-point checklist on every preview; `doc_history` before/after before export.
4. Explicit contrasting backdrop when checking white-on-white or near-white work.
