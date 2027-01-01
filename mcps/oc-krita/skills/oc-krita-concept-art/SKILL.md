---
name: oc-krita-concept-art
description: Explore visual ideas quickly in Krita 5/6 (native strokes 6.x opt-in) through the oc-krita MCP server with value-first speedpaint thumbnails, 3-value silhouette and focal composition studies, key/fill/rim lighting and mood exploration, variation and turnaround sheets, and storyboard thumbnails with snapshot-driven iteration.
---

# Krita Concept Art

Use this skill for rapid visual exploration, composition and lighting studies, design variations,
character/environment turnarounds, and storyboard thumbnails in Krita through `oc-krita`. Start with
[Krita Core](../oc-krita-core/SKILL.md) for preflight, the five-stage loop, semantic layers,
snapshot undo, and missing-app/bridge setup. Load
[Illustration & Painting](../oc-krita-illustration-painting/SKILL.md) when a chosen direction moves
into finished painting, and [Animation & Color](../oc-krita-animation-color/SKILL.md) for timeline
and color-space work.

**Naming convention:** Tool names are bare MCP names; OpenCode prefixes them with `oc-krita_`.
**Language rule:** Prose is in English; on-canvas annotations stay in the client's target language.
**Craft sources:** Official Krita 5/6 (native strokes 6.x opt-in) manual (`https://docs.krita.org`) — Basic Concepts, General
Concepts/Colors, Flat Coloring, Clipping/Alpha Inheritance, and Animation.

## Exploration principles

- **Value before color, color before detail.** A thumbnail that fails in grayscale will not be saved
  by rendering or texture.
- **Time-box each pass.** Keep speedpaint thumbnails small and fast so multiple directions can be
  compared in one session; avoid polish loops during exploration.
- **Snapshot every branch.** Direct pixel writes bypass Krita native undo, so call `doc_history`
  before each variation or lighting pass: `doc_history` manages `.kra` snapshots/undo/restore;
  render previews to compare alternatives visually.
- **Never close documents programmatically** (upstream Qt timer crash); avoid repeated destructive
  direct transforms in one Krita process.

## 1. Value-first speedpaint thumbnails

1. `doc_create` with a compact `custom` canvas (for example 600 x 400 or 480 x 854 matching the
   target aspect ratio) or work on a dedicated thumbnail document; use RGBA U8 for fast iterations.
2. On `01-background`, set a neutral mid-value field with `doc_paint_ops { op: "gradient_fill" }` or
   `flood_fill`, then block the primary masses on `03-flats` (inside the `04-shading` group; do not
   paint on the group) using 2-4 broad programmatic
   `paint_stroke` passes (or interactive GUI presets; see
   [Illustration & Painting](../oc-krita-illustration-painting/SKILL.md)).
3. Ignore lineart, texture, and typography at this stage; judge the value read in a
   `doc_render_export { mode: "preview" }` at thumbnail scale.
4. Snapshot the accepted direction with `doc_history`, then branch to the next thumbnail variation.

## 2. 3-value silhouette & focal composition studies

Reduce the scene to **dark / mid / light** before introducing hue:

| Value group | Role | Layer |
| --- | --- | --- |
| Dark | Silhouette, foreground framing, contact shadow | `03-flats` dark pass |
| Mid | Supporting forms, secondary masses, environment | `01-background` / `03-flats` mid pass |
| Light | Focal accent, lit plane, negative-space breathing room | clipped light child of `04-shading` or `03-flats` highlight |

- Place the focal point on a deliberate hierarchy: primary silhouette reads first, secondary shapes
  point toward it, and light value is reserved for the area that must attract the eye.
- Preview at small scale with `doc_render_export { mode: "preview" }`; if the subject or focal
  gesture collapses, correct value grouping before adding any color.
- Check values with `doc_render_export { mode: "preview", previewMode: "grayscale" }`, outline with
  `previewMode: "silhouette"` plus `hideLayers: ["01-background"]`, and balance with
  `"flip_horizontal"`; none of these changes the document.
- Check rule-of-thirds / golden-path balance and edge contact with the frame; adjust via
  `doc_layer_ops { op: "reorder_layer" }` or new strokes rather than non-uniform scaling.

## 3. Lighting & mood exploration

Keep key, fill, and rim light physically and graphically separated on layers so each mood can be
tested without repainting the whole image:

1. In the default `04-shading` group (masses on `03-flats`), add `key-light`, `fill-light`,
   `rim-light`, and `ambient-shadow` with
   `doc_layer_ops { op: "add_paint_layer", parent: "04-shading", inheritAlpha: true }`.
2. Paint the **key light** on its own `Screen`/`Normal` child with the dominant direction and warm or
   cool temperature; paint **fill** at low opacity on a separate child so shadow planes retain
   readable form; reserve **rim light** for a thin high-contrast edge that separates silhouette from
   background.
3. Test mood variants with `doc_filter_color { op: "color_balance" }`, `hsv_adjustment`, `curves`,
   or `levels` on `07-effects` filter layers or a duplicate; snapshot before each variant
   (`doc_history` manages `.kra` snapshots/undo/restore) and render previews to compare
   alternatives visually.
4. Keep one light direction per study; check `clippedHighlightsRatio` and `clippedShadowsRatio` in
   preview diagnostics so mood grading does not crush blacks or blow out the focal light.
5. **Contact shadow:** ground each form with a tight contact shadow on the `ambient-shadow` child
   directly where it meets its support; keep its direction consistent with the key light, tighter
   and darker at the contact line, softer and lighter further out.
6. **Haze:** push distant planes toward lighter, lower-contrast, softer-edged values (a low-opacity
   fill-light or `07-effects` pass) so atmosphere separates depth without repainting the focal
   subject; keep the focal area the darkest-to-lightest contrast anchor.
7. **Greyscale value check:** before accepting a mood variant, preview with
   `previewMode: "grayscale"` at thumbnail scale (`maxDimension`) and confirm two or three clear value groups still read; if the
   lighting mood collapses in greyscale, fix value grouping before adding color back.

## 4. Variation & turnaround sheets

1. `doc_create` a wide sheet (for example `hd_16x9` 1920 x 1080 or an explicit multi-column `custom`
   canvas) and define a consistent ground line, eye line, and scale grid with
   `doc_layer_ops { op: "add_guide_layer", guide: "head_proportions" | "grid" }` (locked `[guide]`
   layers, excluded from exports). Load sources with `import_reference_layer`. Model-sheet
   discipline: [Character, lighting and brush craft](../oc-krita-illustration-painting/references/character-lighting-brush-craft.md).
2. Build each angle or design variation on its own named group or paint layer (`add_group_layer` /
   `add_paint_layer`) so alternatives can be reordered, hidden, or compared without merging.
3. Keep proportions locked across views: reuse the same silhouette proportions, landmark spacing,
   and palette; use `doc_paint_ops { op: "set_selection" }` to constrain edits to a single cell and
   `clear_selection` when done.
4. Add short target-language annotations only on `06-vector-text` via
   `doc_vector_text { op: "addShapesFromSvg" }`; see
   [Vector & Text](../oc-krita-vector-text/SKILL.md) for glyph verification.
5. `doc_render_export { mode: "preview" }` full sheet plus cell crops to check alignment, consistent
   scale, and legible annotations before `doc_save`.

## 5. Storyboard thumbnails & animatics

1. For static boards, lay out sequential panels on a `hd_16x9` or custom sheet, one panel per named
   layer/group, with clear camera framing, silhouette read, and directional arrows or target-language
   caption notes on `06-vector-text`.
2. For a timed beat test, `doc_create` with preset `anim_1080p_12fps` (1920 x 1080, 72 DPI,
   `fps: 12`), then use `doc_animation_ops`: `configure_timeline` for the shot range and
   `set_current_frame` to move between beats, and `add_keyframe` / `toggle_onion_skin` for new beats
   and pose continuity. Those need the live bridge with an active Timeline docker; on
   `KEYFRAME_OP_UNSUPPORTED`, ask the user to do the step in Krita.
3. Use `export_frame_sequence` or `doc_render_export` with profile `animation_frames_png` for
   numbered PNG handoff; see [Animation & Color](../oc-krita-animation-color/SKILL.md).

Storyboard discipline (apply to static boards and timed boards alike):

- **One-line beat per panel:** write the single-line beat or shot (subject, action, camera) for a
  panel before drawing it; if the beat needs a paragraph, the panel needs splitting.
- **180-degree continuity:** fix the axis of action and eyelines for a scene and keep the camera on
  the same side of that axis across panels; note the axis on a guide layer and cross it only with
  a deliberate establishing panel.
- **Reading order:** number panels in left-to-right, top-to-bottom reading order, keep silhouettes
  and directional arrows pointing through that order, and check panel crops in sequence.
- **Balloons last:** place dialogue balloons, captions, and callouts last on `06-vector-text` after
  the art is locked, in negative space with tails pointing to the speaker; a balloon never covers
  a face or the focal gesture.

## Concept-art QA checklist

- Value read holds at thumbnail size and in grayscale; 3-value silhouette separates focal point.
- Key / fill / rim are on distinct layers with one consistent light direction per study.
- Variations and turnarounds share locked proportions, ground line, and palette.
- Every branch has a `doc_history` snapshot; alternatives compared in preview, not from tool args.
- Approved direction saved as an editable `.kra` master before moving to finished painting.
