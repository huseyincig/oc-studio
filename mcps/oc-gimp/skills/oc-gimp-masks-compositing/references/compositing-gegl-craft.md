# Compositing and GEGL craft

On-demand reference for [Masks & Compositing](../SKILL.md) and
[Color & Retouch](../../oc-gimp-color-retouch/SKILL.md). Tool names are bare MCP names. Layer names
below are examples; confirm names and stack order with `doc_inspect` after each structural step.
Numbers are starting points for a roughly 1080-2000 px canvas.

Working rules:

- Transforms need an empty selection: run `doc_selection_ops { op: "select_none" }` first.
- Filters act inside an active selection: deselect for a whole-layer grade; preserve an intentional
  selection for local repair, then clear it before unrelated operations.
- `position` (or `index`) is an index in the layer's parent; `0` is the top.
- Layer `opacity` is 0-100; filter `opacity` is 0-1.

## Grounding: contact and cast shadow

Read the light direction from the plate first; the product and both shadows must agree.

**Contact shadow** (tight, dark, under the touching edge):

1. `doc_edit_batch` `add_layer { name: "contact-shadow" }`, then `reorder_layer` it directly under
   the product.
2. `doc_selection_ops { op: "selection_from", source: "alpha", layer: "product" }` (use
   `source: "mask"` when the cutout is a layer mask).
3. `doc_selection_ops { op: "feather", radius: 6 }`, then
   `{ op: "fill_selection", layer: "contact-shadow", color: "#141210" }`, then `select_none`.
4. `set_layer_props { blendMode: "multiply", opacity: 60, y: <offset a few px down> }`.
5. Hide everything above the contact zone: `doc_mask_ops { op: "gradient_mask",
   layer: "contact-shadow", x1, y1: <contact line>, x2, y2: <a little above>, startColor:
   "#ffffff", endColor: "#000000" }` with `x1 = x2`.

**Cast shadow** (longer, softer, falls away from the key light):

1. Build a second full-canvas silhouette layer the same way.
2. `doc_edit_batch` `shear_layer { axis: "horizontal", magnitude: <px> }`, or
   `transform_perspective` with canvas corners `x0,y0` top-left, `x1,y1` top-right, `x2,y2`
   bottom-left, `x3,y3` bottom-right (convex quad). `scale_layer` shortens it. Both transforms are
   destructive on that layer and can shift its extent: re-align with `set_layer_props { x, y }`.
3. `doc_filter_ops { op: "add_filter", filter: "gegl:gaussian-blur",
   props: { "std-dev-x": 14, "std-dev-y": 14 } }`.
4. `gradient_mask` from opaque at the contact point to hidden at the far end; Multiply, 25-40.

Sample the plate's shadow family: the shadow hue/value follows ambient and surface light, not a
universal cool or black color. Compare against a real comparable shadow, not just a swatch.

## Light wrap

Background light spills over the subject's rim.

1. `duplicate_layer` the background as `light-wrap`; `reorder_layer` it above the subject.
2. `add_filter` `gegl:gaussian-blur` (`std-dev-x` / `std-dev-y` 20-30) on `light-wrap`.
3. `doc_selection_ops { op: "selection_from", source: "alpha", layer: "subject" }`, then
   `{ op: "selection_border", radius: 10, feather: 6 }`.
4. Keep only the inside half: `{ op: "selection_from", source: "alpha", layer: "subject",
   operation: "intersect" }`.
5. `{ op: "mask_from_selection", layer: "light-wrap" }`, `select_none`.
6. `set_layer_props { blendMode: "screen", opacity: 30 }`. Strongest on the lit side; if every edge
   glows, lower opacity.

## Fringe cleanup and de-spill

Pick by symptom, always on a duplicate.

**Hard matte rim (choke):** `selection_from` alpha → `shrink { steps: 1 }` or `2` → `feather
{ radius: 0.8 }` → `mask_from_selection` on the duplicate. This replaces an existing mask.

**Coloured spill (clipped colour layer):**

1. `add_layer { name: "despill", color: "<colour sampled from a clean interior>" }`.
2. `selection_from` alpha of the product → `selection_border { radius: 4, feather: 2 }` →
   `save_channel { channelName: "edge-band" }`.
3. `mask_from_selection` on `despill`, `select_none`.
4. `add_group_layer { name: "product-group", layers: ["despill", "product"], position: <the
   product's previous index> }`. Leave `passThrough` off so clipping stays inside the group.
5. `set_layer_props` on `despill`: `compositeMode: "clip_to_backdrop"`, `blendMode: "lch_color"`
   (or `"multiply"` to kill a bright rim), then tune `opacity`.

**Spill that only needs desaturating:** on a duplicate, `load_channel { channelName: "edge-band" }` →
`mask_from_selection` → `select_none` → `doc_color_grade { op: "hue_saturation", saturation: -60 }`.

**Paint-safe fill:** `set_layer_props { lockAlpha: true }` keeps fills and gradients inside existing
pixels; unlock afterwards.

Inspect with `doc_render_preview { backdrop: "black" | "white" | "magenta", region, zoom: 3 }` and
`viewMode: "mask"` / `"alpha"`.

## Frequency separation

Splits tone/colour (low) from texture (high). The result is raster and destructive on copies, so
keep the source plate hidden and snapshot first.

1. `duplicate_layer` the plate as `high`, then duplicate `high` as `low-sub` (it lands above).
2. `add_filter` `gegl:gaussian-blur` on `low-sub` with `merge: true`, radius 4-8.
3. `set_layer_props` `low-sub`: `blendMode: "grain_extract"`; `merge_down` `low-sub`. `high` now holds
   texture only.
4. Duplicate the plate as `low` (it lands between `high` and the plate); blur with the **same** radius
   and `merge: true`.
5. `set_layer_props` `high`: `blendMode: "grain_merge"`. The composite should match the plate; verify
   with `compareSnapshotId`.
6. Even tone on `low` (selection plus blur or colour grade); repair texture on `high` or `low` with
   `heal_spot` / `clone_stroke`. Do not smooth skin or material texture away.

## Plate colour and grain matching

1. Measure: `doc_inspect { regions: [<plate neutral>, <subject neutral>], includeHistogram: true }`
   returns per-region `meanRgb` / `meanLuma` and a per-channel histogram under `histogram`. Compare
   like with like (lit side with lit side, shadow with shadow).
2. Match black and white points first (`levels`), then the cast (`color_balance`,
   `color_temperature`), then saturation. Re-measure after each change.
3. Match grain last: `add_layer { name: "grain", color: "#808080" }` above the subject,
   `add_filter` `gegl:noise-cie-lch` with `props: { "lightness-distance": 4, "chroma-distance": 0,
   "hue-distance": 0 }` and `merge: true`, then `blendMode: "grain_merge"` at low opacity. Clip it to
   the subject with a mask (`selection_from` alpha → `mask_from_selection`).
4. Match sharpness too: a slight blur on a too-crisp subject often beats sharpening the plate.

## GIMP 3 GEGL gotchas

| Topic | Behaviour |
| --- | --- |
| Enum properties | Pass the string nick (`"abyss-policy": "none"`), never an integer |
| `gegl:gaussian-blur` | `std-dev-x`, `std-dev-y`, `abyss-policy`, `clip-extent` |
| `gegl:unsharp-mask` | `std-dev`, `scale`, `threshold` |
| Gamma | `gegl:levels` has none; use `doc_color_grade { op: "levels", gamma }` |
| `gimp:levels` props | `low-input` and similar are refused (names containing `input`/`output`); use `doc_color_grade` |
| Refused prop names | Anything containing `path`, `file`, `uri`, `url`, `input`, `output`, `dir` (also `direction`) or `folder` |
| `gimp:` colour filters | Filter units are -1..1; `gimp:color-balance` `range` is `"shadows"`, `"midtones"` or `"highlights"` |
| Out-of-range numbers | GEGL ignores them silently; the server reads them back and fails the call |
| `gimp:curves` | `points` (and `channel`) only; destructive; no `props`, blend or opacity |
| `gegl:displace`, `gegl:variable-blur` | `auxInputLayer` required; `gegl:lens-blur` accepts it; aux forces a merge |
| Masks | Mask edits are always merged; masks cannot hold a live filter stack |

Unsure about a property name: add the filter, then `list_filters` to read its `props`. An unsupported
name fails the call rather than doing nothing.
