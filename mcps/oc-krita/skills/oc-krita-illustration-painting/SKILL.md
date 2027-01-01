---
name: oc-krita-illustration-painting
description: Paint illustrated artwork in Krita 5/6 (native strokes 6.x opt-in) through the oc-krita MCP server using sketch to inking, Multiply flat colors on dedicated paint layers, Alpha-Inherited shading inside Group Layers, programmatic strokes/shapes/fills plus interactive Krita brush presets across pixel/smudge/chalk/ink/watercolor engines, non-destructive filter layers for glow and grading, and mirror-view and silhouette QA via preview renders.
---

# Krita Illustration & Painting

Use this skill for finished illustration, character and scene painting, inking, flat coloring, and
paint-over work in Krita through `oc-krita`. Start with [Krita Core](../oc-krita-core/SKILL.md)
for the five-stage loop, semantic layer stack, snapshot undo, truth table, and missing-app/bridge
setup (including offline `.kra` `doc_open`/`doc_inspect`/`doc_save`/`doc_history` and offline
preview). Load [Vector & Text](../oc-krita-vector-text/SKILL.md) when adding on-canvas copy and
[Animation & Color](../oc-krita-animation-color/SKILL.md) for color-space and print/web delivery.

**Naming convention:** Tool names are bare MCP names; OpenCode prefixes them with `oc-krita_`.
**Language rule:** Prose is in English; on-canvas copy stays in the client's target language.
**Craft sources:** Official Krita 5/6 (native strokes 6.x opt-in) manual (`https://docs.krita.org`) — Basic Concepts, Flat
Coloring, Inking, Brush Engines, and Clipping/Alpha Inheritance.

## Painting sequence at a glance

| Phase | Layer(s) | Primary tools |
| --- | --- | --- |
| 1. Sketch & composition | `02-sketch` | `doc_paint_ops` (`paint_stroke`), `doc_layer_ops` |
| 2. Lineart / inking | `05-lineart` | Programmatic `paint_stroke` / `paint_shape`; GUI ink presets |
| 3. Flat colors | `03-flats` (inside `04-shading`) | `flood_fill`, `paint_stroke` |
| 4. Alpha-inherited shading | `04-shade` and further `04-shading` children | `add_paint_layer`, `set_layer_props` (`inheritAlpha`) |
| 5. Paint-over & texture | clipped children of `04-shading` | `paint_stroke` / `smudge` / `erase_stroke`; GUI brush-engine presets |
| 6. Atmosphere & grading | `07-effects` | `add_filter_layer`, `add_filter_mask`, `doc_filter_color` |
| 7. QA | All | `doc_render_export { mode: "preview" }`, `doc_inspect`, `doc_history` |

Take a `doc_history` snapshot at the start of each phase. Direct pixel writes bypass Krita's native
undo stack, so snapshots are the only reliable rollback.

For character work, lighting, turnarounds or textured brushwork, read
[Character, lighting and brush craft](references/character-lighting-brush-craft.md) (stage gates and
stamp-brush recipes).

**Default layout:** `04-shading` is a non-pass-through group holding `03-flats` (bottom) and the
clipped `04-shade` above it. Paint on those children; painting on a group itself is an error.

## Medium-Pivot Gate (before heavy coordinate-stroke loops)

Because headless `doc_paint_ops` uses coordinate-driven raster stamps and native `.kpp` preset
strokes stay disabled by default (`NATIVE_STROKE_UNAVAILABLE`), evaluate the medium before sinking
multiple passes into freehand strokes:

- **When the medium is open** and the brief asks for painterly organic brushwork, complex anatomy,
  or atmospheric illustration, weigh upfront whether **GIMP photo-editorial compositing**,
  **Inkscape stylized vector illustration**, or a **Three.js 3D still + GIMP finishing** delivers
  cleaner, more credible craft than coordinate-blind `paint_stroke` loops.
- **When Krita `.kra` is user-locked**, prefer the **Krita Hybrid Construction Path**: import clean
  vector silhouettes (`doc_vector_text { op: "addShapesFromSvg" }`) or verified licensed plates,
  then build depth with Krita's non-destructive fills, `alphaLocked`/`inheritAlpha` shading,
  gradients, transparency masks, and `07-effects` filter layers.
- **Early honest stop:** inspect a representative Gate 1–2 rendered preview at intended size; if
  coordinate strokes still read crude or deformed, stop honestly and report the trade-off rather
  than layering polish over weak form.

## 1. Sketch & composition

1. On `02-sketch`, block gesture, proportions, and perspective with low-opacity programmatic
   `paint_stroke` passes with light pressure values; for interactive pencil/chalk texture in the
   Krita GUI, discover a preset with `list_brush_presets` and select it with `set_brush`
   (see section 5).
2. Establish the silhouette and value masses before any detail. For an observed subject, identify source landmarks, relative part sizes, attachment points and intentional asymmetry; for a fictional subject, lock the recognizable model features before painting additional poses. Compare the representative rendered shape to the actual reference or agreed model before detail. The studio illustration/form guide, when available, expands these checks. Lower `02-sketch` opacity via
   `doc_layer_ops { op: "set_layer_props" }` or hide it once lineart and flats are established.
3. `doc_render_export { mode: "preview" }` to confirm focal point and negative space.

## 2. Lineart / Inking

Krita's Inking guidance treats lineart as a clean, deliberate pass above the colors, with weight
driven by stylus pressure rather than uniform-width strokes.

- `05-lineart` already sits above the `04-shading` group in the default stack; add it with
  `doc_layer_ops { op: "add_paint_layer" }` only if the document lacks it.
- Draw contours and interior details with `doc_paint_ops { op: "paint_stroke" }` pressure values
  (tapered entry/exit, thicker weight on shadow-side and foreground edges, lighter weight on lit and
  receding edges). For interactive ink-engine lineart in the Krita GUI, choose a preset with
  `list_brush_presets` + `set_brush`.
- For closed, uniform graphic contours, `doc_paint_ops { op: "paint_shape" }` or SVG shapes on a
  vector layer (`doc_vector_text { op: "addShapesFromSvg" }`) are cleaner than freehand strokes.
- Inspect at 100% preview zoom for gaps, overshoots, and stray pressure spikes; fix on `05-lineart`
  with `erase_stroke` rather than flattening the lineart.

## 3. Flat Colors (Multiply workflow)

Krita's Flat Coloring workflow separates lineart from color so flats stay clean and editable:

1. Use the existing `03-flats` (add a paint layer only for documents without it, or for extra color
   groups). `doc_layer_ops` has no `colorize` op; flats are filled or painted on real paint layers.
2. **Fill on the unlocked layer first:**
   `doc_paint_ops { op: "flood_fill", layer: "03-flats", sampleLayer: "05-lineart", x, y, color, tolerance: 16, gapClose: 3 }`.
   The region is found on the lineart and painted on the flats. `tolerance` is 0-255; `gapClose`
   (0-32) bridges gaps up to about twice the radius, so lower it if the seed is near a line. Without
   `x`/`y` the whole canvas or `bounds` is filled. Hard `paint_stroke` passes and `set_selection`
   (then `clear_selection`) handle tight corners.
3. **Then lock:** `set_layer_props { layer: "03-flats", alphaLocked: true }` to recolour or shade
   inside existing pixels. A fill on an empty alpha-locked layer fails (`EMPTY_ALPHA_LOCKED`).
4. **Multiply method** (for scanned line art on white): set the lineart `blendMode: "multiply"` so
   white disappears over the flats. Sampled fills work on transparent or white-backed lineart.
5. Verify with `doc_inspect` that `04-shading` (with `03-flats`, `04-shade`) is below `05-lineart`,
   and check preview crops for gaps, bleed, and halos.

## 4. Alpha-Inherited Shading & Lighting inside Group Layers

Use `04-shading` as a clipping group so every light and shadow pass stays inside the flats:

1. Paint the first shadow pass on `04-shade`. For another clipping stack (props, a second
   character), use `doc_layer_ops { op: "add_clipping_group", name, layer: "<base>", children: [...] }`:
   it builds a non-pass-through group with children set to inherit alpha.
2. Add child paint layers for occlusion, bounce, and rim light with
   `add_paint_layer { parent: "04-shading", inheritAlpha: true }`. Paint strokes and fills respect
   the active selection and preserve alpha on `alphaLocked` layers.
3. Paint broad shadows with `blendMode: "multiply"`, lift lit planes with `screen` or `overlay`.
   Inherited alpha clips to the layers below inside the group. `passThrough` (groups only) lets child
   blend modes reach layers outside, but it also **disables group clipping**, so keep it off here.
4. For a soft falloff, use `mask_gradient` (`layer`, `from`, `to`, `gradientType`) or
   `set_selection` + `mask_from_selection`; `add_transparency_mask` adds a paintable mask. Paint on
   the mask by name: light reveals, dark hides.
5. Confirm with `doc_inspect` that `children[]` show the expected `inheritAlpha`, `blendMode`, and
   `opacity`, then review the full-canvas preview for form modeling and light-direction consistency.

## 5. Programmatic strokes vs. interactive brush presets

`doc_paint_ops` draws clean programmatic strokes, shapes, and fills (`paint_stroke`, `paint_shape`,
`smudge`, `flood_fill`, `gradient_fill`, `erase_stroke`, `clear_layer`) on `RGBA` `U8` or `U16`
paint layers and transparency masks. `paint_stroke` is a raster stamp brush (`tip`: `round`, `soft`,
`chalk`, `bristle`, `charcoal`, `watercolor`, `dry_brush`, `ink`; `wetEdge`, `hardness`,
`spacing`, `scatter`, `grain`, `seed`, `mirror`/`axis`, `sizePressure`, `opacityPressure`,
`minSize`, `smoothing`), and `smudge` (`strength`) is a raster approximation: neither is Krita's
native brush preset engine. `set_brush` selects an installed Krita brush
preset in the Krita view for interactive painting; it does not change raster strokes.
`list_brush_presets` discovers exact preset names — never assume a brush name:

```text
doc_paint_ops { op: "list_brush_presets" }
doc_paint_ops { op: "paint_stroke", ... }                  // raster: clean flats and lines
```

**Batching economy:** `doc_paint_ops` runs 1..64 operations per call (a single operation or an
`ops` array), and the call snapshots once before mutating. Group one purposeful pass into a single
batch instead of one call per stroke, take the snapshot per pass rather than per stroke, preview
after the batch, and fix the biggest structural flaw first (silhouette, proportion, value) before
spending operations on texture or detail strokes.

- **Raster** (no `preset`): the default and safe path for all programmatic strokes.
- **Native** (`preset`): deferred. `Node.paintLine` segfaulted Krita 6.0.x in the background bridge,
  so it is refused with `NATIVE_STROKE_UNAVAILABLE` unless the user has set
  `OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1` for Krita. Do not set it yourself. When brush texture
  is not essential, omit `preset` or pass `fallback: "raster"` and report the `fallbackReason`.
- **Live-verified on Krita 6.x:** `list_brush_presets`, `set_brush`, selections, opacity, blend
  modes, canvas ops and `describe_filter`.

For interactive paint-over in the Krita GUI, choose a preset from these brush engines:

| Engine | Typical use in a paint-over | Pressure behavior |
| --- | --- | --- |
| Pixel | Hard flats, crisp edge cleanup, painterly opaque blocking | Size/opacity taper on entry and exit |
| Smudge | Blending adjacent color planes, softening transitions, atmospheric haze | Strength follows pressure; keep strokes short |
| Chalk | Dry texture, matte grain, broken edges on rock/fabric/skin | Grain breakup at light pressure |
| Ink | Tapered contours, hatching, line-weight accents | Strong size response; avoid uniform-width lines |
| Watercolor | Translucent washes, wet-edge blooms, color variation | Opacity/flow buildup with overlapping passes |

- Keep each engine on its own named layer where revisions are likely; use `erase_stroke` for
  corrective lifts and `clear_layer` only after a `doc_history` snapshot.
- Vary pressure deliberately along a programmatic `paint_stroke` path (light → firm → light) to avoid
  mechanical, uniform marks; interactive engine pressure response follows the selected preset. Check
  stroke edges in a 100% preview crop.

## 6. Filter Layers & Masks for glow and grading

Keep atmospheric effects non-destructive on `07-effects`:

- `doc_layer_ops { op: "add_filter_layer" }` for adjustable grading; `add_filter_mask` or
  `add_transparency_mask` to localize an effect to a light source or region. Pass explicit
  `filter` (for example `gaussian_blur`/`"gaussian blur"` or `unsharp_mask`/`"unsharp"`) when you
  need a specific libkis filter; missing/empty selections are expanded to the full canvas by the
  bridge so the filter layer/mask applies.
- For atmospheric glow: duplicate the light-source shapes onto a separate layer, apply
  `doc_filter_color { op: "gaussian_blur", layer, nonDestructive: false }` on that copy, and set
  `blendMode` to `screen` or `add` with low opacity; mask it so it does not wash out silhouettes.
- For final grading: `levels`, `curves`, `color_balance`, `hsv_adjustment`, `gradientmap`, `noise`,
  and `unsharp_mask` via `doc_filter_color`. With `layer` it adds a filter mask; without it a filter
  layer (`parent` places it in a group). `curves` takes `"x,y;x,y;"` (0-1) for `master`, `red`,
  `green`, `blue` (Krita `perchannel`, `nTransfers` is filled by the bridge). Read `gradientmap` /
  `noise` properties with `describe_filter` and pass them in `config`. Keep the `.kra` master editable and checking for new highlight/shadow
  clipping in preview diagnostics (`clippedHighlightsRatio`, `clippedShadowsRatio`, `meanLuma`).
- Direct `paint_stroke`/`flood_fill` respects the active document selection (outside pixels stay
  unchanged) and `alphaLocked: true` preserves existing layer alpha while updating color.

## 7. Mirror-view balance & silhouette QA

1. `doc_render_export { mode: "preview" }` full canvas to judge composition, value grouping, and
   color harmony; inspect `allBlank`, `meanLuma`, `transparentRatio`, and clipping ratios.
2. **Mirror-balance check:** `doc_render_export { mode: "preview", previewMode: "flip_horizontal" }`
   exposes lopsided mass, awkward gaze, and off-center weight; correct on the affected layer, not by
   flipping the master.
3. **Value and silhouette checks:** `previewMode: "grayscale"` for two or three clear value groups;
   `previewMode: "silhouette"` with `hideLayers: ["01-background"]` (live bridge) for gesture and
   outline. `includeReferences: true` shows guide/reference layers. All are preview-only and change
   nothing.
4. `doc_history` before/after comparison, then `doc_save` the `.kra` master before any
   `doc_render_export` delivery export.

## 8. Critique, selections, redo and naming

- **Critique loop:** thumbnail → values → composition → color → edges → top-3 fixes. Apply only
  those three, then preview again.
- **Selections:** `set_selection` takes `bounds`, `ellipse` or polygon `points` with `mode`
  `replace`/`add`/`subtract`/`intersect`; refine with `invert_selection`, `grow_selection`,
  `shrink_selection` or `feather_selection` (`radius` 1..500), then `clear_selection`.
- **Redo:** restore the `pre-undo` snapshot returned by `doc_history { action: "undo" }`.
- **Naming:** `sources/campaign_v01.kra` → `exports/campaign_v01.png`; ratio variant
  `campaign_v01-1080x1920.png`.

## Pre-delivery checklist

- Programmatic `doc_paint_ops` strokes/shapes/fills verified in preview; `set_brush` presets used
  for interactive GUI brush-engine passes where needed.
- `03-flats` clean under `05-lineart`.
- Shading children above `03-flats` have `inheritAlpha: true` and consistent light direction.
- Glow and grading live on `07-effects` as filter layers/masks; `.kra` master never flattened.
- Mirror balance and silhouette verified via preview; no unreviewed export shipped.
