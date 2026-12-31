# Technical, isometric, path and LPE craft

On-demand reference for [Visual Polish & Critique](../SKILL.md). Tool names are bare MCP names.

## Live Path Effects (Inkscape 1.4)

Call `doc_lpe { docId, targetId, lpe, action, params }`. `lpe` takes the **MCP identifier**; the
server writes the Inkscape `effect` key into `<defs>`. Passing an effect key as `lpe` is rejected.

| `lpe` identifier | Written `effect` key | Main params (server defaults) |
| --- | --- | --- |
| `bend` | `bend_path` | `bendpath` (path data; default is the horizontal midline), `prop_scale` 1 |
| `power_stroke` | `powerstroke` | `offset_points` (`[[position, width], ...]`; default `0,4 \| 0.5,8`), zero-width caps |
| `rotate_copies` | `copy_rotate` | `num_copies` 6, `origin`, `starting_point`, `starting_angle` 0, `copies_to_360` true |
| `pattern_along_path` | `skeletal` | `pattern` (path data), `copytype` `repeated`, `spacing` 0, `normal_offset` 0 |
| `perspective_envelope` | `perspective-envelope` | `up_left_point`, `up_right_point`, `down_left_point`, `down_right_point` as `"x,y"` |
| `envelope` | `envelope` | `bendpath1`..`bendpath4` (top, right, bottom, left edge paths) |
| `fillet_chamfer` | `fillet_chamfer` | `radius` 8, `unit` `px` |
| `offset` | `offset` | `offset` 4, `unit` `px` |
| `roughen` | `roughen` | `roughness` 1, `iterations` 2 |

Also accepted, written under the same name with no server defaults: `mirror_symmetry`, `simplify`,
`spiro`, `sketch`, `tiling`, `attach_path`, `fill_between_strokes`, `clone_original`, `ruler`,
`measure_segments`. Supply their params yourself and verify.

- `power_stroke` has no `start_offset` / `end_offset`; they are rejected. Taper with
  `offset_points`, for example `[[0, 1], [0.5, 9], [1, 1]]`.
- Targets must be `<path>`; run `doc_path_ops { op: "object_to_path" }` first.
- `update` merges params into the existing effect (`effectId` picks one in a chain); `apply` with
  `replace: true` drops existing effects first; `remove` detaches.
- **The server never recomputes `d`** (`requiresLiveRecompute: true`). Headless preview and export
  may show the original path. To bake, open the saved file in desktop Inkscape, save, reopen with
  `doc_open`, and check with `doc_render_preview`. If no one can do that, draw the geometry directly
  (`doc_path_edit`, booleans, `create_tile_clones`) instead of delivering an unbaked effect.

## Bezier topology hygiene

Inspect with `doc_path_inspect { docId, targetId }`: subpaths, anchors and handles (path-local
coordinates), `nodeCount`, `openSubpaths`, `windingOrder` (`cw` / `ccw`), `selfIntersections`,
`microSlivers`, `transform`, `livePathEffect`.

Targets for a finished master:

1. **Minimal anchors.** Place nodes at extremes, corners and inflections. A clean circular arc needs
   about one node per quarter turn; a cluster of nodes on a gentle curve is a defect.
2. **Intentional tangents.** Smooth joins stay smooth; corners are deliberate cusps. Keep handles
   roughly one third of the chord and never crossing each other.
3. **Zero unintended self-intersections** and no micro slivers. The count includes crossings between
   subpaths of one compound path.
4. **No accidental open subpaths** on filled shapes.
5. **Holes read correctly:** under `nonzero` winding, holes run opposite to the outer contour
   (`reverse_subpath`); otherwise set `fillRule: "evenodd"` on `create_shape`, or the `fill-rule`
   style with `update_style`.

Edit with `doc_path_edit { docId, targetId, edits, dryRun? }` (1-128 edits, applied in order,
`subpath` defaults to 0, indices are zero-based):

| Edit `op` | Fields |
| --- | --- |
| `move_node` | `node`, `x`/`y` or `dx`/`dy` |
| `move_handle` | `node`, `handle: "in" \| "out"`, `x`/`y` or `dx`/`dy` |
| `insert_node` | `segment`, `t` (0-1 exclusive, default 0.5) |
| `delete_node` | `node` |
| `set_node_type` | `node`, `type: "smooth" \| "cusp"`, `retract?` |
| `reverse_subpath`, `close_subpath` | `subpath` |
| `join_subpaths` | `subpath`, `other` (both open) |
| `offset_path` | `distance` (positive grows closed shapes; moves open paths left of travel) |

- Indices shift after insert, delete and join: re-inspect before the next pass.
- `offset_path` is a mitered polygon offset that samples curves. Use it for gap and keyline
  geometry, then check node count; it is not a curve-preserving offset.
- A path with a Live Path Effect cannot be edited; remove the effect first.

**Booleans:** `union`, `difference`, `intersection`, `division`, `exclusion`, plus Inkscape 1.4
`fracture` (cut overlaps into separate pieces), `flatten` (remove hidden overlaps so layers abut)
and `split` (split overlapping paths apart). If `geometryChanged` is false, read `warning`.
`doc_path_ops` `inset` / `outset` run the deterministic TypeScript path offset directly on `<path>`
targets (optional positive `distance`, default 2 user units; curves become polygons); convert shapes
with `object_to_path` first.

## Isometric and axonometric construction

`doc_edit_batch` op `project_isometric { targetId, plane: "top" | "left" | "right", origin? }`
maps a flat drawing onto a 30-degree isometric plane about `origin` (root coordinates; default is
the bounds center). Edge lengths along the isometric axes stay true.

- Draw each face flat and front-on, then project once. A second call projects again.
- Group a face's details first so they share one transform and origin.
- `left` face horizontals fall to the right; `right` face horizontals rise to the right.

Cube with edge 200 and back top corner at (500, 300):

| Face | Flat `rect` `x, y` (200 x 200) | `plane` | `origin` |
| --- | --- | --- | --- |
| Top | 500, 300 | `top` | 500, 300 |
| Left | 326.8, 400 | `left` | 326.8, 400 |
| Right | 500, 500 | `right` | 500, 500 |

Keep one light direction: top lightest, one side mid, the other dark. Circles belong in the flat
drawing before projection so they become correct ellipses. For other axonometrics (dimetric,
oblique) there is no preset: compute a `transform` op with `matrix: [a, b, c, d, e, f]` and state
the angles used.

## Dimensions, callouts, guides and measuring

- `create_dimension { from, to, offset?, label?, unit?, scale?, precision?, fontSize?, fontFamily?, color?, strokeWidth?, arrowSize? }`
  draws extension lines, arrows and a rotated label in `04-accents`. Value = length x `scale`.
  For a left-to-right span a positive `offset` (default 24) sits below, a negative one above.
  On isometric drawings measure along isometric axes only.
- `create_callout { anchor, label: {x, y}, text, fontSize?, fontFamily?, color?, strokeWidth?, dotRadius? }`
  draws dot, leader and text; text reads away from the anchor. Align callout labels in a column and
  do not cross leaders.
- `create_guide { orientation: "horizontal" | "vertical", x?, y?, label?, locked? }` (or `angle`)
  writes a persistent Inkscape guide; guides do not render.
- Measure with `doc_inspect { docId, measure: ["idA", "idB"] }`: `dx`, `dy`, `centerDistance`,
  `angleDeg`, `horizontalGap`, `verticalGap`, `edgeDistance`. It is a `doc_inspect` argument, not a
  separate tool.
- Keep a line-weight hierarchy: object outline heaviest, dimensions and leaders thinnest.

## Monochrome and small-size proofing

`doc_render_preview { docId, proofMode }` never modifies the document:

| `proofMode` | Shows | Look for |
| --- | --- | --- |
| `silhouette` | Solid black on white | Recognition from outline and counters alone |
| `wireframe` | Hairlines, red anchors, blue handles | Node clutter, uneven handles, stray objects |
| `logo_sheet` | Black-on-white, white-on-black, 16/32/64 px | Counter fill-in, vanishing strokes, reversed-weight gain |

- The background layer is excluded from `silhouette`, `wireframe` and `logo_sheet`.
- `logo_sheet` cannot be combined with `region` or `objectId`.
- At 16 px expect to need a reduced variant: fewer parts, wider gaps, heavier strokes.
- `referencePath` (workspace PNG/JPEG/WebP) with `referenceMode: "side_by_side" | "overlay"` and
  `referenceOpacity` compares a redraw against its source.

## Headless limits

No interactive node dragging, Shape Builder, or freehand drawing; path edits are numeric.
`text-convert-to-glyphs` is never used. LPE geometry is not recomputed by this server.
