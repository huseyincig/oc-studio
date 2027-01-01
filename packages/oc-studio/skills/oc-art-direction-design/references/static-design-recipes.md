# Static Design Recipes

Starting points for display ads, social posts, posters, banners, mockups, and thumbnails. Adapt them
to the brief and brand; they are recipes, not rules to satisfy.

Local-first here: fonts come from `oc_fonts` as local files (no font CDN links), icons from
`oc_icons` Lucide SVGs (no emoji as icons), imagery by the Art Direction Decision in the parent
skill (no paid image-generation APIs). Static output carries no hover states or infinite animations.

## 1. Dimensions matrix

Platform specs change; confirm the current placement spec and file-weight limit before final export.

| Family | Placement | Size (px) |
| --- | --- | --- |
| IAB display | Medium rectangle / Large rectangle | `300×250` / `336×280` |
| IAB display | Leaderboard / Billboard | `728×90` / `970×250` |
| IAB display | Mobile banner / Large mobile banner | `320×50` / `320×100` |
| IAB display | Wide skyscraper / Half page | `160×600` / `300×600` |
| Meta | 4:5 feed / 1:1 / 3:4 | `1080×1350` / `1080×1080` / `1080×1440` |
| Meta | 9:16 Stories and Reels | `1080×1920` |
| Google PMax | Landscape / Square / Portrait | `1200×628` / `1200×1200` / `960×1200` |
| LinkedIn | Link image / Square / Portrait | `1200×627` / `1200×1200` / `1080×1350` |
| X | Landscape / Square / Header | `1200×675` / `1080×1080` / `1500×500` |
| Pinterest | Standard pin | `1000×1500` |
| YouTube | Thumbnail | `1280×720` |
| Web | Open Graph | `1200×630` |

Small display sizes (`320×50`, `728×90`) hold one short line, the mark, and one action. Recompose for
each size instead of scaling a master down.

- **Pinterest:** author the 2:3 pin (`1000×1500`) as a standalone saveable piece, never a crop of 4:5.
- **X:** build a single-thought card — one claim, question, or verified visual per card.
- **LinkedIn:** lead with business outcome plus proof (one `(d)` option: `problem → proof → mechanism → next step`; argument decides), with distinctive brand craft over generic corporate templates.

## 2. Poster composition archetypes

| Archetype | Structure | Fits |
| --- | --- | --- |
| Z-pattern | Mark top-left -> offer top-right -> diagonal visual -> CTA bottom-right | Promotions, events |
| Focal centered | One hero object or word, wide quiet margins, support text below | Launches, single message |
| Layered editorial | Oversized headline partly behind a cutout subject, small metadata blocks | Culture, fashion, stories |
| Split / diagonal | Two fields divided by `clip-path: polygon(0 0, 62% 0, 46% 100%, 0 100%)` | Contrast, before/after |
| Two-column grid | Visual column plus text column on a shared baseline | Information-dense pieces |

**Mechanism → Composition**

| Mechanism | Composition |
| --- | --- |
| Founder / Origin note | Portrait or workshop visual, first-person note block, signature/detail |
| Us-vs-Them / With-Without | Split fields on one spine, matched criteria on both sides |
| Problem/Solution & FAQ objection card | Problem headline, solution visual, one objection answered in a card |
| Before/After & stages progression | Paired before/after frames or stepped stages left → right with labels |
| Stat callout | One hero number, short meaning line, source line |
| Feature spotlight with leader lines | Product hero with callouts connected by leader lines to labels |
| Tile grid / B2B portfolio brochure panels | Aligned tiles or panels (services, work, proof) on a shared grid |
| Guarantee/Notice card | Bold notice card; ugly/post-it treatment only for genuine sale windows |
| Exaggerated visual metaphor | One oversized metaphor visual carrying the single message |

Cycle mechanisms by concept job instead of forcing one template.
Skip press-logo walls and generic testimonial stacks without rights or verbatim proof; borrowed
news/meme/UI aesthetics must never mimic real mastheads, fake OS/platform dialogs, or fabricated
screenshots.

**Type scale, four tiers** at 1080 px width (multiply by `width / 1080` for other canvases):

| Tier | Size | Use |
| --- | --- | --- |
| Display | 128-180 px | Hero word or number |
| Headline | 96-112 px | Main message |
| Body | 32-40 px | Support and proof |
| Caption | 24-28 px | Dates, legal, attribution |

Recheck the smallest tier on a phone; a proportional scale can fall below legibility on small canvases.

**Tracking and line length:** start body copy at normal tracking. Open all-caps labels and kickers by
`+0.06` to `+0.1em`; tighten large Latin display headings slightly, from `-0.01em` toward `-0.03em` as
size grows; judge all-caps display by eye. Never track joined scripts such as Arabic, and never
tighten CJK. Aim for about 45-75 characters per line in brochure and PDF body copy. After tightening,
zoom in on `İ`, `Ğ`, `Ş` and umlauts so marks never collide.

**Depth & text-on-image layers**, back to front; choose the technique that fits the concept (do
not treat opaque cards or editorial splits as off-limits — avoid only lazy opaque pills colliding
with focal subjects or added solely to force a contrast check):

- **Mesh:** two or three soft `radial-gradient` fields in brand colors.
- **Text-on-image integration:** natural quiet zone, soft feathered shadow-tinted vignette (e.g.
  `linear-gradient(to top, rgba(16,18,24,.62), rgba(16,18,24,0) 58%)` tinted to the shadow hue),
  subtle local separation, intentional solid graphic plate/card, or intentional editorial split grid.
- **Grain:** SVG `feTurbulence` (`type="fractalNoise"`, `baseFrequency="0.8"`) at 4-10% opacity.
- **Halftone:** a repeated `radial-gradient` dot pattern or SVG `<pattern>` at low opacity.

**Print:** confirm trim, bleed, safe area, color profile and marks with the printer. As starting
points, 3 mm bleed and 300 pixels per inch of raster detail at placed size suit many small-format
print jobs. Calculate effective resolution from pixel dimensions divided by the printed inches;
changing DPI metadata alone adds no detail.

### Company brochure / flyer archetype

A multi-panel print-and-screen piece built from the same poster system, not a separate layout world:

- **Front cover hook + brand lockup:** brand lockup in a consistent corner, one short hook headline,
  and one hero visual; keep cover margins quiet so the piece reads at arm's length.
- **Structured offer/proof panels:** services or offers in aligned panels with icons or numbers,
  proof points (figures, guarantees, testimonial snippets) only where they are verified, and a
  consistent grid and type scale across pages or faces.
- **Clear contact/QR block:** a single contact block with address, phone, web, and email, plus one
  QR code to the landing or contact page at a scannable size; test the scan from the printed-size
  proof before final export, and decode the final export (see **QR and barcodes** below).
- **Print bleed vs digital PDF:** print output follows the trim, bleed, effective raster resolution
  and safe margins confirmed in section 2; the digital PDF is a separate no-bleed screen export. Build the brochure
  with the layout owner chosen by the Art Direction Decision (GIMP, OpenPencil, or Inkscape),
  embedding prepared photos, and confirm that owner meets the bleed and PDF needs before building —
  no other DTP system (paginated flowing text uses Typst, below).

### Identity presentation board

- One clear job per panel, using only what the brand needs: mark, construction logic, color roles,
  type specimen, digital or physical application, imagery direction, essence line.
- Vary panel visual intensity for rhythm: quiet panels beside image-led and detail panels.
- Use the identical approved mark, palette and typography on every application panel; drift across
  mockups is a defect.
- Keep editable masters and label mockups explicitly as mockups.

### Multi-page editorial with Typst

For catalogs, brochures, reports and multilingual editions where text must flow across pages
(including a front/back A4 print PDF), use the `typst` path reported by `oc_doctor` and keep the `.typ`
source, its images and fonts in `sources/` as the reproducible master.

```bash
typst compile --root . --font-path sources/fonts --ignore-system-fonts sources/catalog_v01.typ exports/catalog_v01.pdf
typst compile --root . --font-path sources/fonts --ignore-system-fonts sources/catalog_v01.typ "exports/catalog_v01-p{p}.png" --format png --ppi 150
```

- Run from the project folder: `--root .` lets `sources/*.typ` read `../assets/*`.

- Local files only: no remote `@preview` package imports. Confirm flags with `typst compile --help`.
- **Local Typst Starter Pattern:** when an editorial catalog structure fits the brief and
  `[Studio templates]` includes `typst/editorial-catalog.typ`, you may copy it into `sources/` and
  adapt its structure and tokens; otherwise author a clean, self-contained local `.typ` document
  tailored directly to the brief's layout, tokens, and local font names:

```typst
// sources/catalog_v01.typ — offline, zero @preview imports
#let bg = rgb("#FFFFFF") // replace from brief.md
#let ink = rgb("#111111") // replace from brief.md
#let accent = rgb("#666666") // replace from brief.md
#set page(paper: "a4", margin: (x: 18mm, y: 20mm), fill: bg, numbering: "1")
#set text(font: "Inter", size: 10pt, fill: ink, lang: "en")
#show heading.where(level: 1): it => block(below: 10pt, text(size: 26pt, weight: "bold", it))

= Catalog Title
#text(fill: accent, weight: "bold")[Section 01] — Adapt copy, local images (`../assets/...`), and margins to the brief.
```

- Let text flow; avoid fixed-height boxes. Test the longest language (German and French often run
  much longer than English), check page count, overflow, clipping, widows and missing glyphs on every
  page, and fix the layout instead of shrinking text below legibility.
- A4 print: enlarge the page and margins for the printer-confirmed bleed if needed; verify the
  intended trim size and actual visible bleed.
- `--pdf-standard` can target PDF/A or PDF/UA (archive and accessibility). Neither is a CMYK or PDF/X
  press proof; if the printer requires PDF/X, say this route does not provide it.

### QR and barcodes

Generate (`writeBarcode`) and scan-verify (`readBarcodes`) offline with the managed `zxing`
(`zxing-wasm`) module path reported by `oc_doctor`. Never run `zxing` when `oc_doctor`
reports it as `missing`, `error` or `unsupported`, or its detail says it is unmanaged; a managed
`outdated` copy only if healthy and compatible, else update it via `/oc-doctor`.

Load the module and its WASM from that path on every OS; always pass `wasmBinary`, because the
library's default fetches the WASM from a CDN:

```js
// node qr.mjs <zxing path> "<payload from the brief>" qr.svg
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [zxingDir, payload, out] = process.argv.slice(2);
const { prepareZXingModule, writeBarcode, readBarcodes } = await import(
  pathToFileURL(join(zxingDir, "dist", "es", "full", "index.js")).href
);
const wasmBinary = readFileSync(join(zxingDir, "dist", "full", "zxing_full.wasm"));
await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });

const { svg, error } = await writeBarcode(payload, { format: "QRCode" });
if (error) throw new Error(error);
writeFileSync(out, svg);
```

To verify, use the same loading lines and decode the image bytes:

```js
const results = await readBarcodes(readFileSync("final.png"));
console.log(results.map(({ format, text }) => ({ format, text })));
```

- One owner generates each code, either Inkscape or `zxing-wasm` (SVG/PNG); place that artwork
  without redrawing it. Keep dark-on-light contrast and a clear quiet zone.
- Verify the **final rendered export** (the PNG, a rendered page PNG, or an extracted video frame),
  not the source SVG. The decoded URL or payload must match the brief verbatim.
- For a final PDF, rasterize each page that carries a code with the `oc_doctor` Inkscape path (same on
  every OS), then decode the PNG with `zxing`:
  `inkscape out.pdf --pages=1 --export-type=png --export-dpi=300 --export-filename=out-p1.png`
  (older builds use `--pdf-page`; check `inkscape --help`).

## 3. Banner archetypes

| Archetype | Recipe |
| --- | --- |
| Hero `1440×600`: split | Copy in one half, visual in the other |
| Hero: vignette / quiet zone | Full photo with a natural quiet zone, soft feathered shadow-tinted vignette, or subtle local separation behind left-aligned copy |
| Hero: asymmetric | About 62/38 split; the visual may break the dividing edge |
| Hero: full-bleed | One image or field, one short centered headline |
| Promo: discount | The percentage or price is the largest element; terms stay readable |
| Promo: launch | Product hero, short name, one benefit, date or CTA |
| Promo: countdown | Large figures with `font-variant-numeric: tabular-nums`; use a real deadline only |
| Email `600px` | Table layout, live text, system font fallbacks, `alt` text, solid-color fallback behind images, padded-cell button; no `clip-path` or SVG filters |
| Web strip | One line plus one action, aligned to the page container |
| Sidebar `300×600` | Vertical stack: mark, visual, headline, proof, CTA |

## 4. Device mockup frames

Frame real screenshots from the Desktop Browser or `hyperframes capture`; never redraw the client's
UI. Capture at the screen's aspect ratio so `object-fit: cover; object-position: top` crops little.
The frames are generic, with no manufacturer marks. Sizes are CSS px; scale the whole frame uniformly.

| Frame | Spec |
| --- | --- |
| Phone | Screen `390×844`; 12 px bezel (outer `414×868`); radius outer 56 / screen 44; pill `120×34`, 11 px below screen top |
| Laptop | Screen `1280×800`; lid padding 16 px sides and top, 24 px bottom (outer `1312×840`); radius `20 20 0 0`; base `1520×24` with radius `0 0 16 16`; center notch `200×8` |
| Browser window | Width `1280`; bar 48 px; radius 12; 12 px dots at x = 16, 36, 56; address pill 28 px high; screenshot below |

```css
.stage { perspective: 1600px; }
.tilt  { transform: rotateY(-14deg) rotateX(4deg); transform-style: preserve-3d; }
.tilt  { box-shadow: 40px 48px 80px rgba(0, 0, 0, .28); }

.fan > * { position: absolute; transform-origin: 50% 100%; }
.fan > :nth-child(1) { transform: translateX(-240px) rotate(-8deg); }
.fan > :nth-child(2) { transform: translateY(-32px); z-index: 1; }
.fan > :nth-child(3) { transform: translateX(240px) rotate(8deg); }
```

Keep tilt modest enough that on-screen text stays readable.

## 5. YouTube thumbnail craft

- **3-second rule:** subject and promise read almost instantly.
- **3 elements at most:** for example face or object, headline, and one accent.
- **Headline:** bold and at least 60 px on a `1280×720` canvas; a few words that add to the title.
- Keep the bottom-right corner clear for the duration badge.
- **Downscale check:** export a `168×94` copy and view it at 100%. If the subject or headline is lost,
  enlarge, simplify, or raise contrast.

## 6. Ratios and contrast

- **Color balance:** 60-30-10 is one starting point for a limited palette, not a limit on colors.
- **Hierarchy:** choose headline/body proportions from the actual copy, available area and viewing
  size; use contrast, weight, spacing and position as well as size.
- **More than size:** separate the lead element from the next level on at least two axes (size,
  weight, whitespace, alignment, tracking). Keep one first-place focal point by demoting a competing
  price, headline or badge, and keep spacing within a group visibly tighter than between groups.
- **Proportion:** 1.618 is one possible starting point for splits or scale; use a relation that
  fits the content and confirm with the actual layout.
- **WCAG contrast:** at least `4.5:1` for body text, `3:1` for large text and UI elements. Measure
  against the lightest or darkest part of the image actually behind the text.
- **Line shape:** `text-wrap: balance` on headlines; check for orphans in the rendered output.
