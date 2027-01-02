# Carousel Design Recipes

Production here uses native local tools only; there is no separate carousel runner. Treat text length
as a legibility judgment on the rendered slide, not a character cap.

## 1. Single-argument angle briefing

One carousel has a coherent thread (story, explanation, journey, portfolio, reflection, comparison or argument). For persuasive work with an open angle, brief 2-3 options:

| Angle pattern | Opens with |
| --- | --- |
| Counterintuitive stat | A verified number that contradicts an assumption |
| Customer proof | A real result or quote from a real customer |
| Practical checklist | A task the audience can act on today |
| Deadline / compliance | A real date or obligation and what it requires |

For each angle give the **literal slide-1 hook**, **why it earns attention**, and its **explicit
weakness** (for example: needs a source, narrow audience, ages fast). Recommend one. If the request
already fixes the angle, proceed without a separate briefing. Choose the sequence logic first
(`problem→proof`, `value/checklist stack`, `process/demo walkthrough`, `proof-led case`) and let the
argument determine slide count — 3 slides if 3 suffice, never pad to 8 — then fill §2 archetypes.

## 2. Slide archetypes

| # | Archetype | Content |
| --- | --- | --- |
| 1 | `cover/hook` | The hook and a reason to swipe |
| 2 | `statement/body` | One claim with short support |
| 3 | `points` | ✓ / ✗ pairs (drawn or Lucide icons) |
| 4 | `stat/number` | One hero number per slide, with its context and source |
| 5 | `ranked` | At most 8 rows, one callout |
| 6 | `comparison` | A vs. B on the same criteria |
| 7 | `process` | Ordered steps with connectors |
| 8 | `list` | 3-5 action items |
| 9 | `checklist` | Saveable checks |
| 10 | `case/quote` | A real quote with attribution |
| 11 | `image` | Real screenshot or photo with a caption |
| 12 | `cta` | One next step; name the brand in the body so someone landing on this slide has full context |

Use only the archetypes the argument needs.

## 3. Swipe rhythm and visual variety

- Vary composition and card treatment when the content changes; repeated stable layouts can be ideal for comparisons, photo essays or a coherent sequence. Avoid mindless repetition of identical unaligned photo+slab templates across slides when pacing or variety is needed, ungraded mismatched thumbnails, and unlabeled decorative clutter. Never alternate colors merely to satisfy a recipe.
- Background treatments: `none`, `blobs`, `grid`, `lines`, `paper`, `noise`, `bignumber`
  (watermark), `glow`. Keep them behind the text and quiet enough to preserve contrast.
- Compose the style on three axes, **font × color × purpose** (for example editorial serif × warm
  neutral × customer proof), and hold it across the set.
- Keep margins, page marker, and brand position stable while layouts vary.
- **Series-wide grid, alignment, and copy-density discipline:** keep slide body copy scannable for
  mobile viewing instead of packing dense encyclopedia paragraphs onto every slide (trim or split
  editable copy — or flag length conflicts on locked supplied copy — rather than shrinking containers
  around collisions). When varying layout rhythm or clearing focal landmarks (such as bridge towers
  in a seamless panorama), stay on a shared column grid, consistent top baseline/margin, and coherent
  heading-to-body alignment axis — do not warp box widths/heights ad-hoc slide-by-slide or mix
  unaligned left/center/right heading axes against mismatched containers. Where photography already
  provides a calm sky or negative-space band, prefer clean typography over a subtle continuous
  gradient scrim rather than stamping heavy opaque boxes over the image (intentional graphic plates
  remain valid when the design calls for them).

## 4. Format presets

| Preset | Ratio | Size (px) |
| --- | --- | --- |
| Instagram / Meta feed | 4:5 | `1080×1350` |
| LinkedIn document (outcome + proof; one `(d)` option: `problem → proof → mechanism → next step`) | 4:5 | `1080×1350` |
| Square feed | 1:1 | `1080×1080` |
| Story | 9:16 | `1080×1920` |
| TikTok photo | 9:16 | `1080×1920` |
| Widescreen / deck | 16:9 | `1920×1080` |

On 9:16 Stories, top/bottom safe zones (~250 px / ~320 px) protect **essential text, badges, and interactive cues** — let background photography, atmospheric texture, or balanced composition flow through the full vertical frame rather than cramping all content into the upper-middle band and leaving an empty bottom third. Treat this as craft balance guidance, not a rigid template; confirm each platform's current upload rules.

## 5. Production

Read palette, typography, logo rules, and disclosures from `brand/brand-kit.json` first. Then pick
the path that fits the chosen visual approach (none is the default), with editable masters in the
project's `sources/`:

- **Editable vector slides:** `oc-inkscape` MCP, with `.svg` masters.
- **Photo-led slides:** GIMP (`oc-gimp`), with layered `.xcf` masters.
- **Illustrated slides:** Krita (`oc-krita`), with `.kra` masters.
- **Mixed / hybrid slides:** prepare photo or illustration layers in GIMP or Krita, then give one
  tool the final layout so each slide has a single export owner.
- **Auto-layout / multi-artboard text-led slides:** OpenPencil (`openpencil`, `.fig` master;
  see `openpencil-design-guide.md`) or HyperFrames HTML/CSS with Chromium. Pick one as the export
  owner of each slide.
- **Paginated document carousels (multi-page PDF, multilingual editions):** Typst with a `.typ`
  master (see `static-design-recipes.md`); check text expansion and overflow on every page.
- **Data or screenshot slides:** HyperFrames HTML, with `oc_infographic` for data graphics where the
  tool is available (see `infographic-design-guide.md`), exported with `hyperframes snapshot` at 2x
  PNG (confirm flags with `--help`).

For multi-slide or editorial carousels, weigh the installed paths above against this job's actual
needs. Habit is not a reason: a distinct follow-up carousel in the same client workspace is a fresh choice,
not an automatic repeat of the earlier project's engine.

When a brief asks for editable copy across several artboards and ratios, assess the shared
component/text editing path (OpenPencil or reproducible HTML/CSS where compatible) before creating
separate sessions/documents. Existing vector or photo masters remain valid if they satisfy the same
editability and composition. Recompose each ratio: reposition the focal subject, heading, supporting
text and action using that ratio's space and UI safety; do not place the unchanged feed layout inside
a taller canvas with arbitrary blank bands. Inspect first/last and every actual exported slide,
including line/object intersections, near-tangents, margin and baseline rhythm. A deliberate quiet
margin is valid; empty space that merely pads the wrong ratio is not. Keep one master/export owner
and avoid redundant intermediate full-resolution previews.

### OpenPencil `.fig` component recipe

**Selection rule:** when the paths above fit equally well, choose OpenPencil if `.fig` or PPTX handoff
is requested, or if 3+ slides or 2+ aspect ratios share editable brand components or tokens. Otherwise
keep the owner that suits the visual approach. Follow the 3-Tier Authoring Ladder in
`openpencil-design-guide.md`:

1. **Tier 1 — Reuse an existing template or master:** check workspace `assets/templates/`,
   `sharedLibraryDir/templates/`, or `projects/.../sources/*.fig` first. Copy the chosen template
   into `sources/` before editing; never mutate shared originals.
2. **Tier 2 — Author natively via `openpencil tool call render` (primary route):** prepare photo or
   art components with their own masters at final pixel size, then author frames with Design JSX
   (`defineVars`/`defineMode` tokens; load the `open-pencil` skill's `references/design-authoring.md`
   or adapt `openpencil/editorial-carousel-blueprint.jsx` from `[Studio templates]` when its rhythm
   fits the brief). Make header, page marker, brand lockup and CTA components; keep slide-specific
   copy as instance overrides.
3. **Tier 3 — HTML import (existing HTML/CSS only):** run
   `openpencil import sources/page.html --components --variables -o sources/<name>.fig` **only**
   when porting existing HTML/CSS or when structured HTML flow is genuinely cleaner — never as the
   default blank-canvas step.
4. Build each extra ratio as its own frames from the same components and recompose them.
5. Save with `-w`, export every slide by node id with `--font-policy strict`, then check `fonts`,
   `lint`, `analyze overlaps` and the rendered sequence.

Name exports in swipe order (`01-cover.png`, `02-stat.png`, ...; with one layout master,
`<name>-01.png`, `<name>-02.png`, ...), then view them in sequence and at thumbnail size.

For publish-ready caption packaging, follow `oc-creative-direction` §6 (Present the result).
