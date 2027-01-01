# Illustration and Form Craft

Load this reference before constructing a substantive illustrated hero, natural or manufactured object, character, spatial scene, reference-led redraw, technical cutaway or exploded view. It applies to stills, carousels, motion assets and 3D-like illustrations. A tiny decorative icon, a mechanical crop, a simple text edit or a settled local revision does not need a separate planning pass. The Art Direction Decision still owns the medium; the selected existing tool skill owns its operations.

## 1. Choose the representation and fidelity before drawing

| Requested result | Eligible route | Acceptance condition |
| --- | --- | --- |
| Faithful redraw or vector conversion of supplied authorized artwork | Inkscape editable paths/compound paths; inspect the existing SVG directly if supplied; tracing only as a starting point when it fits | Same recognizable silhouette, proportions, part joins, intentional asymmetry and negative spaces; no raster hidden inside a purported pure-vector conversion |
| Stylized, flat, editorial, geometric or dimensional vector illustration | Inkscape, including purposeful Bezier contours, local fills, masks and controlled shading; photo-backed composition when the brief permits | Deliberate simplification of form, not replacement of identity-bearing features; coherent shape language |
| Expressive painting, character or textured story art | Krita sketch, flats, layered shading and lineart; authorized artwork or a hybrid when the actual medium permits | Believable gesture, silhouette, material and intended expressive quality; no fictitious brush-engine result |
| Product or place where photographic identity is essential | Supplied/verified real photo or exact licensed model; GIMP photo treatment, or Three.js snapshot where a model fits | Actual product/place; do not invent an unseen surface or substitute an approximate object |
| Technical, exploded or instructional drawing | Inkscape exact geometry and paths, or a verified Three.js scene when spatial depth is important; genuine diagram where exact relationships are the subject | Correct parts, topology, ordering, scale conventions, callout targets and meaningful action |
| Scene for animation or recurring illustrated subject | Reusable layered vector/Krita assets with fixed character or object model and coordinated pose views; motion owner assembles only the needed layers | Identity, joins, orientation and contact remain intelligible through movement and across panels |

Determine whether the source is a fidelity target, a style/mood reference or only supporting evidence. A requested faithful conversion does not authorize redesign. A requested stylization permits an intentional visual treatment, not an unrequested change to object identity. Inspect the actual supplied image at useful size and preserve required assets. If an essential reference cannot be viewed or is too poor to establish a required feature, request it or report the missing evidence; do not invent fidelity. Respect existing sourcing, licensing and user locks.

## 2. Form construction brief (only as detailed as the subject needs)

Before rendering a complex hero or reusing it across a set, record the following in the existing working plan/decisions or assignment; a short sketch or annotated thumbnail can carry the same information. No mandatory extra file, schema, tool, or new planning role.

- **Recognition:** what the viewer must recognize, which features distinguish this subject from a generic neighbor, what may be simplified and what must stay exact.
- **Landmarks:** source aspect ratio and silhouette; major part sizes and relative positions, attachment points, visible openings, axes, voids and occlusions. For reference fidelity, compare proportional distances against the observed image (e.g. overall width-to-height, join positions as percentages of the bounding box). Use enough landmarks to establish the shape; never claim millimeter measurements from an unscaled photograph.
- **Space:** viewpoint, perspective/foreshortening where applicable, front-to-back order, contact/support and direction of movement. An intentional stylized orthographic view is valid when it communicates the subject.
- **Rendering language:** line/edge system, flat or modeled values, palette/material relationships, focal detail and intended delivery size. Pick useful depth cues; a flat treatment does not need gradients or shadows.
- **Part plan:** meaningful editable groups and shared reusable features, not a list of arbitrary drawing primitives. For an animation/series keep the agreed model sheet or source master stable.

For a complex reference-led object, work in a common source bounding box: mark outer extrema,
centers/axes of visible openings, named part-join locations and the important empty shapes. Sketch
the outer silhouette and part interfaces in that coordinate system, then choose contours that pass
through those landmarks. Use the same accepted component paths or paint layers in a separated,
assembled or alternate panel; move each part from its join, rather than independently redrawing
it from text. Verify the assembled result as well as the separated one. If a reverse side is
unseen, do not make up its factual construction. A flat pictogram only suffices when the brief
actually calls for that degree of abstraction.

Do not let a box, circle, stock icon or automated trace define geometry just because it is easy to author. A primitive is correct when its shape fits the subject or the chosen visual language. An organic or asymmetric feature needs purposeful contours; a real symmetrical mechanism needs deliberate alignment. Model the main silhouettes first, then internal masses/holes and only then local detail.

### Proactive visual reference study

When no user reference is supplied for a complex organic subject, character, architectural space,
or painterly cover/illustration, fetch 1–2 real-world lighting, material, or anatomy references via
`oc-pixabay` or keyless CC0 ([`real-visual-sourcing.md`](real-visual-sourcing.md)) into
`assets/refs/` marked **`reference-only — never pasted or traced/copied as protected art`**.
Before drawing, write a compact 4-line **Material & Lighting Breakdown** in working notes:

- **Silhouette/pose cues:** outer envelope, gesture line, and identifying asymmetry.
- **Key/fill/rim light behavior:** key direction, shadow softness, and ambient bounce tint.
- **Material response:** specular vs matte planes and edge hardness across surfaces.
- **3-value grouping:** dark, mid, and light mass distribution before local color or texture.

Keep this lightweight in existing notes: **No mandatory extra file, schema, tool, or new planning role.**

## 3. Construct the image in the selected tool

### Vector / Inkscape

Use the core skill and visual-polish companion for illustrated form, plus logo-brand only for mark design/tracing or typography only where needed. Start with the actual subject landmarks, not effects.

- Choose primitives for genuinely regular geometry. Use cubic Bezier paths for irregular silhouettes: anchors at meaningful corners, curvature extrema or changes of direction, tangent continuity at smooth joins, purposeful cusps at real corners. Avoid a jagged many-node approximation, accidental self-intersections and micro-slivers. Build negative spaces with correct compound paths or clipping, not a fake background-colored patch that breaks transparency.
- Construct named back-to-front part groups; verify attaching edges, overlaps and clear holes. For multiple related objects use shared dimensions or repeated components only where the reference agrees. Check the visual result of path operations, not just their success status.
- Establish a flat silhouette/value proof. For dimensional treatment, separate local material color, light-facing planes, shadow-facing planes, contact/occlusion and restrained highlights. Use clipped shading within the specific material shape or layered gradients precisely anchored to the form. A uniform gradient across every part does not establish material or volume. Keep material and edge differences readable after downscaling.
- When reconstructing authorized raster art, a trace may provide a starting contour; inspect and simplify/rebuild important joins, holes, repeated details and lettering. Choose a reference-faithful geometric reconstruction for clean editable form rather than blindly tracing photo noise. Keep true vectors editable; do not wrap a bitmap in SVG and claim pure vectorization. Photo-backed editable layouts remain valid when pure-vector geometry was not requested.
- For a transparent or isolated PNG reference of a cutaway or device: trace a temporary `reference-guide` outer contour (`doc_trace_silhouette`); rebuild a clean outer path over it; derive the wall by insetting a copy of that path; draw each internal channel (such as an airway) as one continuous centerline; clip surface textures to their own part; use `create_callout` for simple callouts; delete the guide; then clear the `doc_export` audit errors. If an illustration was requested, say in delivery notes that contours derive from the client reference.
- Use the existing vector tool's document editing or full-SVG import/write path, inspect geometry and render locally. Do not install another renderer or author ad-hoc raster drawing scripts to escape the managed tool. Preserve the requested source/master and export only agreed formats.

### Raster / Krita and photo hybrid

Use the illustration-painting skill for staged sketch, lineart, flat color, shading and texture. Use concept-art only when resolving actual shape, gesture or lighting alternatives. Establish the same landmark/silhouette proof from the actual source or plan. Paint local value transitions and edges inside meaningful layer/group masks; keep real photo plates intact where fidelity is needed. The existing raster strokes implement programmatic strokes/fills, not an arbitrary native brush engine. Respect the live bridge/native-stroke policy. A successful stroke call, a brush preset name or filter stack is not evidence of painterly skill. If the required expressive treatment cannot be produced credibly, try a materially better supported vector/authorized art/photo-hybrid route if the user's medium is open; if it is locked, report the limitation rather than passing a weak substitute.

### Spatial illustration and explanatory views

For an exact product, use verified source imagery or the correct local model. For stylized dimensional graphics or science choose a clear view with coherent shadow and projection. For an exploded diagram, align parts along the actual assembly axes and keep connections recognizable; distinguish schematic separation from a real assembled view. Show only sourced internal structure, labels and dimensions, and explicitly mark schematic/illustrative assumptions where needed. A deliberately non-scale diagram is fine when relationships are accurate and no false measurement is implied. For characters/actions, verify silhouette, joint direction, visible limb count, grip/contact and orientation at critical frames, not just pose names. Avoid inventing unseen anatomy or structure as factual evidence.

## 4. Evidence-first proof and finish

For a substantive constructed hero, check one representative rendered asset at intended display size before multiplying it into slides, variants or shots. Use the owned preview path: Inkscape document preview, Krita rendered preview, GIMP preview or HyperFrames snapshot as appropriate. The image must be model-visible; an export success, SVG source, technical metadata or a user-only preview is not a visual observation. On fidelity work, compare source and render side-by-side at matched framing/aspect, and inspect important joins or ornaments at detail scale when necessary. A silhouette overlay can diagnose drift when source and redraw share a view; no universal pixel-similarity metric or arbitrary threshold can judge stylized art. For reference-led vector illustrations, use `doc_render_preview` with `referencePath` and `referenceMode: "overlay"` (or `"side_by_side"`) already on the first outer-silhouette pass, so drift is caught before internal detail is built. On a poster or layout, align the overlay to the subject, not the page: `referenceRegion` (overlay only, document user units) places the reference and `referenceCrop` (source pixels) isolates the subject within it. Cutaway/internal part placement and domain terminology must be verified against the project `research/`/brand packet rather than assumed; if the packet does not establish them, mark the assumption instead of inventing structure.

Check in this order:

1. Subject recognition and actual input evidence: right thing, essential features, count, exact user locks.
2. Shape relationships: silhouette, part ratios/landmarks, joins, voids, perspective, pose, contact and intended occlusion.
3. Treatment: consistent edge/stroke family, legible material or intentional flat treatment, value hierarchy, depth and focal detail as appropriate. Fix malformed form before adding effects.
4. Integration: scale/placement in the actual layout or shot, readable labels, contrast, safe zones, transparency and shared style across the sequence.
5. Deliverable: correct editable structure and format. Inspect the actual exported file or relevant final frames after changes.

When a material flaw is found, record the visible location, requirement and intended correction, revise the responsible geometry/layer, then compare to the best earlier proof. Do not add more decoration to hide a malformed subject. Apply the existing Stop discipline: stop once required checks pass; after an unsuccessful changed approach report the trade-off, and do not generate endless variants. Preserve accepted source assets and the single final export owner. If a final or required reference could not be visually inspected, record the actual verification status. Independent delivery review remains required wherever the normal QA contract requires it.

## 5. Stress-case examples (decision patterns, not templates)

- A recognizable supplied appliance photo requested as a clean vector diagram: preserve body ratios, opening/control placement and pointing lines; use genuine editable contours. No invented buttons, display values or photo wrapping.
- A leaf or craft object with irregular edges: keep the major silhouette and characteristic attachment; simplify minor texture deliberately. An ellipse with a shadow is not a substitute for the observed outline.
- A flat mascot or children's story: intentional exaggerated body proportions are valid, but recurring features, pose and interaction remain coherent. Reuse the accepted form rather than redrawing the character differently in each panel.
- A multi-part device diagram: named component groups, clear separating axes, correct visible connections and verified labels. A simplified drawing is valid if it still explains the actual relationship.
- A one-color icon whose requested communication is immediately legible: no mandatory painterly texture, photographic sourcing, 3D render or additional sketch. Check the intended small size and negative space.

This guide defines craft evidence, not a guarantee of model skill. A producer must not claim expert drawing or source fidelity merely because the selected editor can export the file.
