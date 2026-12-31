# Cross-Tool Handoffs

Load this when one deliverable needs more than one tool. A single-tool build does not need it, and no
tool below is mandatory.

**Core rule: split for pixels and assets, unify for layout and final export.** Several tools may
prepare components; one owner sets typography and layout and writes the final file. Rasterize once,
at final size. Do not round-trip a finished layout (for example OpenPencil -> GIMP or Inkscape ->
re-export); fix the defect in its master.

## Matrix

| Work | Component preparation (only if needed) | Layout and export owner |
| --- | --- | --- |
| Artistic painting | Sketch references; no extra layout tool | Krita (`.kra`) |
| Reference-faithful drawing | Inspect the source; Inkscape paths or Krita painting | The same tool that holds the drawing |
| Product or ad composite | rembg cutout, Real-ESRGAN if undersized, G'MIC repair, Krita or Inkscape art | GIMP (`.xcf`) for photographic layers, or one layout owner for reusable ad variants |
| Carousel | GIMP photos, Krita art, Inkscape or chart graphics | One of OpenPencil (`.fig`), Inkscape, HTML/CSS or Typst (`.typ`) |
| Single social still | Cutout or retouch | The tool already holding the main medium |
| Corporate identity | Inkscape mark and construction (`.svg`) | Inkscape for single pieces; OpenPencil or Typst for multi-page kits |
| Photo retouch or restoration | G'MIC masked repair, Real-ESRGAN only if justified | GIMP (`.xcf`) |

## Pixel handoffs

- **Vector to GIMP or OpenPencil:** export PNG from Inkscape at the exact pixel size it will occupy.
  Never upscale a small export; keep the `.svg` as the component master.
- **Raster to Inkscape:** place it with the `place_image` op of `doc_edit_batch` (workspace PNG, JPEG
  or WebP, within the size limit the tool states) instead of tracing or hand-written data URIs.
- **Krita to GIMP:** a `.kra` file cannot be opened directly in GIMP. Export a flattened PNG from
  Krita first and open that single file in GIMP; keep the `.kra` as the painting master. Krita's
  `layers_png` profile (which requires the live Krita bridge) is not a single layered file: it
  writes one PNG per visible layer into an output directory, and each PNG must be loaded and
  stacked individually in GIMP to rebuild the layer stack.
- **Into Krita (`doc_open`):** accepted inputs are `.kra`, `.png`, `.jpg`, `.jpeg`, `.psd` and `.ora`;
  `.webp` and `.tiff` are not accepted — convert those to PNG/JPEG first.
- **Typst:** compile with `--root .` from the project folder so `sources/*.typ` can read
  `../assets/*`.
- **Masks:** `rembg i -om` writes only the mask. Load it in GIMP with `doc_mask_ops`
  `mask_from_file` (workspace PNG sized like the layer or canvas). In the other direction,
  `export_mask` writes a GIMP mask as PNG for a G'MIC masked repair; bring the repaired pixels back
  as a new layer.

## Color, print and alpha hygiene

- Mixed-profile photos: normalize to sRGB with `doc_color_grade` `convert_color_profile` before
  compositing. This is not a CMYK conversion or a press proof.
- A4 print raster: 300 DPI with 3 mm bleed is `2551x3579` (GIMP preset `print_a4_300dpi_bleed`). Keep
  essential content inside the safe margin.
- Check cutout edges over dark and light backgrounds after compositing. Remove fringe at the source
  mask, not with a second cutout of the composite.
- Keep transparency through handoffs (PNG); JPEG only as a requested final format.

## Component lineage

- Keep each component master (`.kra`, `.xcf`, `.svg`) in `sources/` and its export in `assets/`.
- The layout master (`.fig`, `.typ`, `.svg` or `.xcf`) shares its file stem with the final exports.
  Give component masters different stems so the lineage stays unambiguous.
- Record which component feeds which layout (layer names or `decisions.md`). On revision: fix the
  component master, re-export at the same size, update the layout, export once.
