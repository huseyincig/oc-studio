# Character, lighting and brush craft

On-demand reference for [Illustration & Painting](../SKILL.md) and
[Concept Art](../../oc-krita-concept-art/SKILL.md). Subject fidelity, landmarks and form
construction are covered by the studio illustration/form guide when available; this file covers the
digital painting order and the `oc-krita` recipes. Tool names are bare MCP names.

## Stage gates

For complex new characters or modeled forms, build the stages in order. Select the proof view that answers the current risk;
combine adjacent stages when the form is established. Snapshot before a destructive or substantial
branch of work, not by a mandatory snapshot count. Preserve the accepted source and skip stages
that the medium or requested edit does not need.

| Gate | Layer | Pass condition | Check |
| --- | --- | --- | --- |
| 1. Gesture and proportion | `02-sketch` | One line of action, weight over the support, head-unit proportions agreed | `add_guide_layer` `head_proportions`; preview with `includeReferences: true` |
| 2. Anatomy and silhouette | `02-sketch` | Masses (ribcage, pelvis, limbs) connect; hands and feet read; outline identifies the pose | `previewMode: "flip_horizontal"` |
| 3. Clean lineart | `05-lineart` | Closed where fills need it, weight varies, no stray ends | 100% `region` crops |
| 4. Flats | `03-flats` | No gaps or halos; local colours separate in grey | `previewMode: "grayscale"` |
| 5. Shadow and light on form | `04-shading` children | One key direction; form, cast and occlusion shadows distinct | grayscale + full colour |
| 6. Material texture | clipped children | Texture follows form and never outranks the focal point | 100% crops |
| 7. Proof | all | Recognizable form, coherent values and finish at viewing size | Final normal view; add a mirrored, grayscale or silhouette check only for an unresolved relevant risk |

Fixing gate 2 after gate 5 costs the whole render; go back early.

**Silhouette proof:** `previewMode: "silhouette"` works on alpha, so pass
`hideLayers: ["01-background"]` (live bridge), otherwise an opaque background renders as a solid block.

## Light on form

- Decide key direction, key temperature and ambient colour before painting.
- Shadow passes: form shadow (planes turning away, soft edge), cast shadow (harder, sharpest near
  the caster), occlusion (creases and contact, small and dark), bounce (inside shadow, always dimmer
  than the lit side), rim (thin, on the edge facing the back light).
- Use `multiply` children for shadow, `screen` or `dodge` sparingly for light, `normal` for rim and
  highlights. Shift shadow hue toward ambient instead of adding black.
- Every clipped pass is a paint layer inside `04-shading`:
  `doc_layer_ops { op: "add_paint_layer", name: "occlusion", parent: "04-shading", inheritAlpha: true, blendMode: "multiply", opacity: 0.6 }`.

## Turnarounds and model sheets

- Lock one sheet of facts first: total head count, landmark heights, palette swatches, asymmetric
  details (which side carries the bag, scar, parting).
- Use one ground line and shared horizontal landmark lines across front, three-quarter, side and
  back. `add_guide_layer` `head_proportions` once per view (`x`, `y`, `height`, `heads`).
- One group per view; same layer names inside each, with a view suffix.
- Orthographic views carry no perspective. Mirroring a front half is only valid for symmetric parts;
  repaint asymmetric details.
- Proof: compare views at the same heights, then check side view depth against three-quarter.

## Stamp-brush recipes

`paint_stroke` is a **raster stamp brush, not Krita's native brush preset engine**; it does not use
`.kpp` presets. `points` are `[x, y, pressure]`. Sizes assume a roughly 2000 px canvas.

| Use | Parameters |
| --- | --- |
| Tapered ink line | `tip: "round", size: 6, sizePressure: 1, minSize: 0.15`; pressure 0.2 → 1 → 0.2 |
| Pencil sketch | `tip: "chalk", size: 4, grain: 0.5, opacity: 0.6, opacityPressure: 0.6` |
| Soft form shadow | `tip: "soft", size: 120, opacity: 0.35, sizePressure: 0.3` |
| Hard cast-shadow block | `tip: "round", hardness: 1, size: 60, sizePressure: 0` |
| Skin pores, paper, stone | `tip: "chalk", size: 80, scatter: 0.6, spacing: 0.5, grain: 0.8, opacity: 0.2, seed: 7` |
| Foliage or speckle | `tip: "round", size: 14, scatter: 3, spacing: 1.2, seed: 12` |
| Hair, fur, grass clumps | `tip: "bristle", size: 36, minSize: 0.2`; stroke along growth, few large clumps first |
| Symmetrical ornament | add `mirror: "x"` (`"y"`, `"both"`) and `axis` |
| Expressive charcoal drawing | `tip: "charcoal", size: 24, opacity: 0.8, seed: 3` |
| Watercolor wash | `tip: "watercolor", size: 90, opacity: 0.45, wetEdge: 0.8`; layer separate strokes on Multiply |
| Scumble, dry paint drag | `tip: "dry_brush", size: 48`; stroke direction sets the streaks |
| Calligraphic lettering or line | `tip: "ink", size: 18`; tapers both ends, thick and thin follow a 45° nib |

- Keep `seed` fixed to reproduce texture. `smoothing: false` keeps angular polylines sharp.
- `hardness` 1 is crisp, 0 fully soft. `spacing` is a fraction of size; large values give dotted marks.
- `opacity` and `flow` multiply and apply once per stroke, so build density with separate strokes.

**Smudge:** `doc_paint_ops { op: "smudge", points, size: 40, strength: 0.4 }` is a **raster blending
approximation, not Krita's Color Smudge engine**. It needs at least two distinct points over painted
pixels. Use short strokes across a plane boundary; keep focal edges hard.

## Edge and material checks

- Usually concentrate the hardest edges and value contrast near the focal point; soften or lose
  selected edges where the light and material permit. Preserve required contours for diagrams,
  lineart and flat art styles. Hard edges alone are not a mistake.
- Matte: broad soft gradient, no sharp highlight. Gloss: small hard highlight plus reflected colour.
  Metal: high-contrast bands following the form. Cloth: folds radiate from tension points.

### Painterly material & edge control

- **Hard vs soft vs lost edges:** keep edges sharp/hard at focal points and cast-shadow bases, soft
  across turning forms, and lost where shadow values merge into receding atmosphere.
- **Hue-shifted light and shadow:** use warm-light / cool-shadow (or cool-light / warm-shadow) shifts
  rather than muddy black or chalky white value shading.
- **Atmospheric depth planes:** separate foreground, midground, and background with lower contrast,
  softer edges, and cooler or ambient-tinted values on receding planes.
- **Reference study without copying:** load real proportion, pose, or lighting references with
  `import_reference_layer` to study structure and light — never paste, trace, or copy protected art.
