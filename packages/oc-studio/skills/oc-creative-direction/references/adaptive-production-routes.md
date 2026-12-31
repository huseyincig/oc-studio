# Adaptive Production Routes

## 1. Routing contract

Read this contract and the matching task sections before delegating substantive production, analysis, revision or QA. Sections: 2 research/creative; 3 text/script; 4 stills; 5 serial/data; 6 original motion; 7 footage/derivatives; 8 audio; 9 platform/intent modifiers; 10 cross-cutting fallbacks. Do not load every craft guide. The examples are composable choices, not a ranked list, an exhaustive set of permutations, or a mandate to use every tool. For simple questions, a direct answer, a supplied final script, or a settled one-file edit, route only the unmet need. Respect the user's explicit scope, approved text, assets, methods, and output constraints. Do not silently change the brief, create extra outputs, or publish anything externally.

1. Identify the actual deliverable, source type (none, supplied assets, permitted stock, existing master, authorized reference or footage), required editability, content objective, audience, platform, language, and verified tool availability. Sector and platform alone never select a renderer. Use the inventory when a capability is uncertain and Doctor for live status; shipped, healthy and exposed are different states.
2. Use supplied information and assets first. When supplied facts or copy are sufficient for the requested execution, do not send them back for research or rewriting. If the job requires unfamiliar facts, current claims, competitor evidence, platform rules or source interpretation, assign a bounded research packet before making those claims. Do not invent facts, metrics, brand details, testimonial text or visuals masquerading as evidence. Respect media permissions; analyze references without copying another creator's protected expression, brand, music or footage. Editing authorized user material is different from recreating an external reference.
3. Compose a path from matching rows. Choose a condition that is true, not the first row. Re-evaluate for each new deliverable or capability need, including on follow-up turns; habit, convenience and the previous turn's tool are not conditions. Before authoring, state the deciding condition and the chosen owner in the assignment. If an applicable managed tool solves a distinctive requirement, evaluate its documented path before custom implementation; when bypassed, give one concrete fit or availability reason. A tool not needed by the task is not a candidate. Consider feasibility and evidence first, then output fidelity, editability, content craft, resource cost and latency. If multiple paths produce equally suitable work, use the simplest with the fewest transfers; if a harder route visibly adds value, use it. Never force a minimum route count, artificial variation, all installed tools, or a fixed fallback chain.
4. Assign one owner for each source (including transcription/scene extraction), editable master, deliverable export, and final loudness pass. Delegate independent deliverables in parallel where safe; dependent claims, scripts, footage selection and approved dialogue precede production. Preserve the exact user-approved contents; reuse the existing owner/session for revisions. Keep parallel output paths disjoint.
5. For each delegation name the selected task, the relevant `skills[]` (normally 1–3, at most 5 per call), necessary reference file names in the task brief, allowed source assets, expected editable/master and final deliverables, checks, and done/acceptance criteria; the production owner records its medium and asset-source choice (Art Direction Decision in `oc-art-direction-design`). The runtime requests the role's core skill via the skill tool when supported and not user-disabled; the recipient must actually load the requested skills and relevant references; do not inflate context by passing every role default. A method key is not a skill ID; reference filenames are not skill IDs. Resolve the exact role ID from the coordinating prompt. For a medium-open art brief, supply STATIC/SERIES and leave tool-specific skills open until the visual approach is selected by its owner. A request for editable masters means any fitting editable format (`.xcf`, `.pen`, `.kra` or photo-backed `.svg`), not Inkscape-only vector: keep `oc-inkscape-*`, `oc-gimp-*` and other tool skills out of `skills[]` while the medium is open. Resolve upstream skills when actually available. Give the route as a reasoned recommendation, mark what the user locked, and leave unlocked creative and technical choices to the production owner. Pass only what solves this task.
6. Only use managed tools that are healthy and visible now; judge CLI and library availability by `oc_doctor`, never by `$PATH`. Do not substitute an unavailable feature with an unapproved provider or a new dependency; the licensed sources named in the [real visual sourcing chain](../../oc-art-direction-design/references/real-visual-sourcing.md) are approved. Use a qualifying existing path if it preserves the requirement; if accuracy, editability, voice or faithful product identity becomes impossible, disclose the gap rather than fake it. No new cloud/paid inference, TTS, voice cloning, or unmanaged tool for the local workflow; respect existing explicit authorization contracts.
7. Before full rendering, establish the message, evidence, content/shot flow and necessary assets. Use a proportionate draft or sample to catch an actual risk, not a compulsory extra render for every one-off edit. Route each deliverable to independent reviewer QA where the existing gate requires it; a non-client purely mechanical utility may self-check as already allowed. Return defects to the owning session, recheck changed outputs, then verify campaign consistency and present the required final files. Do not claim a modality was observed if it was not.
8. Stop by decision, not by clock or call count: once required checks pass, further work needs a named concrete defect. Research and producer skills own their stop rules; none cuts short a healthy heavy render, long encode or deep reasoning turn, or skips required final render and verification.

### Reading and selection conventions

A row is an eligible path given its condition. Rows with overlapping tasks are equal in priority. The chain names distinct stages, not compulsory conversions: a slash means select the suitable tool, `+` means complementary work only when that stage is needed. The selected production owner is the export owner unless a row specifies otherwise. Common preflight/QA and content/platform modifiers apply to every row; they are not repeated. A finalized user-supplied script/text skips new copywriting; a user-supplied master skips layout recreation.

The coordinator (D) coordinates and runs Creative Lab as chair when needed. The researcher (R) researches; the writer (W) creates or revises actual copy/scripts; the static designer (A) authors static art; the motion/audio producer (M) authors motion, edits and audio; the independent reviewer (Q) reviews client-facing deliverables and is the sole owner of `oc_qa_check`. Creative Lab seats are invoked only by the chair through the existing mode contract, never as production roles.

### Compound chaining

- Chain matching rows across sections into one multi-stage DAG when the deliverable needs it, for example: research/extract (§2/§7) → copy/script (§3) → prep/component assets (§4/§5: GIMP, G'MIC, ECharts/KaTeX/Viz, Krita, or 3D from §6) → master assembly (§4–7: Typst, OpenPencil, HyperFrames or MakeMyClip) → audio/mix (§8) → independent QA (§10).
- Keep one source owner (one transcript and scene map), one editable master owner per component and deliverable, one final export owner and one final loudness owner.
- Hand components straight to the assembly owner, without redundant intermediate re-encodes or forced format conversions. Never chain MakeMyClip → HyperFrames → FFmpeg unless each stage provides a distinct, needed transform.
- Run independent branches in parallel with disjoint output paths. Serialize only true content or timing dependencies, such as approved copy and VO duration before picture timing.

### Skill and reference key

Use exact skill IDs for `skills[]`, and named files in the brief. Core discipline skill per role: R `oc-brand-strategy-research`; W `oc-advertising-copywriting`; A `oc-art-direction-design`; M `oc-motion-video-production`; Q `oc-brand-guardian-qa`. Key below identifies **additional** skills and relevant on-demand references for a selected method; select only the applicable entries. Do not send the complete key to a child.

The recipient loads the named skill and reads the file under that skill's base directory; it is not a workspace path.

| Key | Additional skills when applicable | Reference (`<skill>/<file>`) | Best for / when to choose |
| --- | --- | --- | --- |
| ED | — | oc-creative-direction/references/editorial-direction.md (D plans substantive new/adapted content) | Editorial angle and structure for new or adapted content |
| RES | — | oc-brand-strategy-research/references/editorial-and-reference-research.md | Sourced facts, brand discovery and reference analysis |
| SOCIAL | oc-social-growth-research | oc-social-growth-research/references/content-intelligence.md; platform-creative-evidence.md | Platform, competitor and audience evidence |
| WRITE | — | oc-advertising-copywriting/references/editorial-writing-craft.md | Copy, captions, hooks and editorial prose |
| SCRIPT | — | oc-advertising-copywriting/references/video-and-animation-script-craft.md | Narration, dialogue and beat-by-beat video scripts |
| STATIC | — | oc-art-direction-design/references/static-design-recipes.md | Single stills, print pieces and layout craft |
| SERIES | — | oc-art-direction-design/references/carousel-design-recipes.md | Carousels and multi-asset visual sequences |
| PENCIL | open-pencil (upstream) | oc-art-direction-design/references/openpencil-design-guide.md | OpenPencil: editable multi-artboard layouts and reusable components |
| TYPST | — | oc-art-direction-design/references/static-design-recipes.md, Typst section | Typst: paginated, text-flow or multilingual documents |
| INFO | — | oc-art-direction-design/references/infographic-design-guide.md | AntV: process, timeline, hierarchy and comparison infographics |
| DATA | — | oc-art-direction-design/references/charts-formulas-diagrams-guide.md | ECharts: quantitative plots; KaTeX: formulas; Viz.js: auto-laid-out node graphs |
| PHOTO | oc-local-image-prep; oc-gimp-core; oc-gimp-masks-compositing / oc-gimp-color-retouch / oc-gimp-typography-social / oc-gimp-export-critique (producer pre-export self-check, not independent QA) | selected photo/GIMP skills; not all at once | GIMP: photo compositing/retouch; G'MIC: targeted inpaint/color match; rembg: cutouts; Real-ESRGAN: undersized/soft upscale |
| VECTOR | oc-inkscape-core; oc-inkscape-logo-brand / oc-inkscape-social-ads / oc-inkscape-typography / oc-inkscape-visual-polish | selected Inkscape skill | Inkscape: logos, SVG, exact geometry and vector typography |
| PAINT | oc-krita-core; oc-krita-illustration-painting / oc-krita-concept-art / oc-krita-animation-color / oc-krita-vector-text | selected Krita skill | Krita: illustration, concept art and layered character poses |
| STOCK | oc-pixabay-stock | selected stock skill; attribution and permissions | Pixabay: licensed stock photos, illustrations, vectors and B-roll |
| SHOT | — | oc-motion-video-production/references/editorial-shot-and-animation-craft.md | Shot planning, pacing and animation craft |
| HF | hyperframes; hyperframes-registry (when a reusable block fits); hyperframes-cli (when CLI render/check/measure/capture is used); media-use (when local grading/mixing/logo resolve fits) | installed HyperFrames skill references; look at local registry before rebuilding a suitable visual | HyperFrames: designed motion, HTML compositions and snapshots |
| CUT | oc-scene-analysis | oc-scene-analysis/references/source-footage-editorial-mining.md | PySceneDetect: scene boundaries; Whisper: speech transcripts for footage mining |
| MATCH | oc-scene-analysis | oc-scene-analysis/references/clip-semantic-search-guide.md | CLIP ONNX: English-prompt visual pre-filtering of large media sets |
| EDIT | editor | installed MakeMyClip editor skill; use its references for actual editing | MakeMyClip: footage/talking-head timelines, reframes and captions |
| FF | oc-ffmpeg-production | applicable FFmpeg skill section | FFmpeg: direct trim/convert, custom filters, mixing and encoding |
| VO | oc-voiceover-captions | oc-voiceover-captions/references/seslen-turkish-direction.md or piper-multilingual-direction.md for the actual language | Seslen: Turkish voice; Piper: English/German/French voice; captions |
| SOUND | oc-ffmpeg-production when a mix is needed | oc-motion-video-production/references/earshot-sfx-production.md | Earshot: procedural SFX and ambience, not music |
| SPEECH | oc-ffmpeg-production | oc-motion-video-production/references/audio-cleanup-lipsync-guide.md | DeepFilterNet: noisy raw speech; Rhubarb: 2D mouth cues |
| 3D | hyperframes (when composing motion) | oc-motion-video-production/references/threejs-3d-production.md | Three.js: 3D scenes; glTF Transform: oversized model optimization |
| QR | — | oc-art-direction-design/references/static-design-recipes.md, QR section | ZXing: QR/barcode generation and scan verification |
| QA | oc-ffmpeg-production / oc-voiceover-captions only if applicable | oc-brand-guardian-qa/references/craft-blockers.md | Independent delivery review; Tesseract: advisory text reading |

Skill lists must respect actual role/seat visibility, configured skill scope and user overrides. If a long job needs more than 5 explicit task skills, choose the decisive ones for that delegation; its specialist can discover permitted details when relevant. For an art asset embedded in a video, the art owner reads its craft and exports a component; the motion owner reads the motion references and owns the final video. No blanket load of all skills. No Creative Lab skill outside its designated mode/seat.

## 2. Research, creative development and reference-based work

| Need / condition | Eligible chain | Owner / keys | Evidence and output |
| --- | --- | --- | --- |
| Unfamiliar factual topic, current claim, scientific/technical/religious/historical explanation | Inspect supplied material → bounded source research (research skill access rules) → fact/claim packet | R / RES | source/date, verified claims and uncertainties; on access failure finish a labeled partial evidence packet; no invented statistics |
| Brand, business, product or service discovery | supplied brand/assets → website/browser research if needed → brand brief | R / RES | actual offerings, prices/specs only if verified; explicit assumptions |
| Competitor, creator/channel, Instagram/Facebook/X/YouTube/TikTok/LinkedIn audit | authorized Desktop Browser/Browse when exposed, or a permitted research surface → platform observations → content intelligence → findings | R / SOCIAL | accessible posts, comparison population, dates and metric definitions; don't fabricate private analytics |
| Authenticated platform, ad library or user-lent tab | authorized Browse if exposed or allowed Desktop Browser → observations → evidence; human handles login/2FA | R / SOCIAL | scope and access limits; no credentials or hidden scraping |
| Long competitor video / permitted reference footage | third-party: Desktop Browser viewing + yt-dlp metadata/captions with `--skip-download`; media download or scene/Whisper analysis of a file only for client-owned, user-supplied or explicitly licensed footage → study structure; optional CLIP for large archive | R / SOCIAL, CUT, MATCH if justified | timestamps and transferable principles; never claim protected media may be reused |
| User asks for original content inspired by a reference | source analysis → identify abstract hooks, pacing, framing and content mechanism → original concept/copy → selected production family | R/W/A/M as needed / RES, SOCIAL, ED, appropriate production keys | distinct original execution; no protected asset or distinctive sequence reconstruction |
| User owns/provides a source to edit/convert faithfully | inspect actual source and exact requested edits → in-place owner or appropriate conversion path → QA | A or M / matching keys | user-provided materials only; preserve unchanged portions, no unasked redesign |
| Social topic/idea development or campaign strategy | evidence if needed → R positioning → D creative direction; Creative Lab only when open/contested | R/D / RES, SOCIAL, ED | actionable premise, audience, proof and deliverable direction, not generic brainstorm |
| New ideas with unresolved creative angle | D invokes existing Council mode, independent ideation and critique under seat rules → chair selection | D / oc-creative-lab | distinct feasible concepts with reasoned selection/dissent; no production by seats |
| Existing draft/script/layout needs actual improvements | D invokes existing Enhance mode if creative decisions are needed → literal revised content/structure → owner executes authorized changes | D/W/A/M / existing Lab mode + relevant craft | actual replacement excerpt/panels/beats, retain user-locked details |
| User asks to critique, not change | D invokes existing Review if appropriate → evidence-backed prioritized findings | D / existing Lab mode | no production or modification; cite exact excerpt/frame/slides, do not invent imperfections |
| Campaign whose idea/copy is approved | reuse prior decisions → route only unmet production need | D + relevant owner | do not call Lab or the writing owner to re-approve unchanged work |

## 3. Text, copy and narrative (without requiring graphic/video output)

| Need / condition | Eligible chain | Owner / keys | Output |
| --- | --- | --- | --- |
| Captions, hooks, descriptions, hashtags, ad copy, title variants | brief/evidence → platform-aware actual copy → textual check | W / WRITE, SOCIAL | exact requested text; no obligatory visuals or CTA in noncommercial work |
| Factual explanation, educational series, technical or cultural story, article or thread | sources if needed → logline and argument → sequential writing | W / WRITE, RES upstream | self-contained setup, claims, resolution, audience knowledge |
| Story, traditional joke, sketch, comic, narrated animation | establish setting, characters and stakes → literal narration/dialogue and linked beats → shot/panel feasibility | W / SCRIPT, WRITE | complete playable story with setup and payoff; no mid-scene entry lacking context |
| User provides a finished script or copy and asks execution | copy verbatim → note only genuine blockers → asset production | D/A/M as needed | locked copy; no involuntary rewrite |
| User requests expansion or enhancement of existing script | preserve constraints → W or Lab Enhance where warranted → improved full literal excerpt/sequence | W/D / SCRIPT or WRITE | actionable revision, not advice alone |
| Multilingual copy or narration script | preserve meaning → natural localized wording → glyph/read-time checks | W/A/M as needed / WRITE, VO, SOCIAL | locale-correct display text; separate narration pronunciation copy |

## 4. Static design, personal and corporate visual content

For raster preparation, upscale only undersized/soft assets when it improves the deliverable. Use rembg only when a cutout is needed. GIMP is the compositing/retouch owner. Keep the original source unchanged. Fonts/icons from managed `oc_fonts`/`oc_icons` are support assets, not compulsory stages.

Targeted condition, never a default stage: `tesseract` may help recover wording from a faded or low-contrast raster during intake/prep, confirmed by eye and, for prices, names and contacts, by the user.

Single ad / poster: the tool follows the chosen approach (photo composite, original artwork, or type/shape-led and print work) per the Art Direction Decision in `oc-art-direction-design`; pick the matching row below.

| Need / condition | Eligible chain | Owner / keys | Export owner / handoff |
| --- | --- | --- | --- |
| One photo-led Instagram/Facebook/X/Pinterest/LinkedIn post | supplied or STOCK photo → PHOTO if needed → GIMP composition | A / STATIC, PHOTO (+ STOCK if used) | GIMP; .xcf + PNG/JPEG |
| One vector-led promo, typography-first or icon-led personal/brand post, when that treatment is the chosen idea, not a stand-in for real imagery | Inkscape + fonts/icons as needed | A / STATIC, VECTOR | Inkscape; .svg + raster |
| One illustrated editorial post, story art, cover, painted concept | Krita illustration + optional typography handoff only if needed | A / STATIC, PAINT | Krita or chosen layout owner, not both exporting same asset |
| Editable card with structured text, components or reusable layout | OpenPencil or locally authored HTML/CSS if format permits | A / STATIC, PENCIL or HF | OpenPencil .pen/.fig + export; HTML master + HyperFrames snapshot only for HTML route |
| Product packshot / transparent image | inspect → selective Real-ESRGAN if needed → rembg if cutout needed → GIMP masks/retouch | A / PHOTO | GIMP; true subject/logo/proportions preserved |
| Product photo already clean and sufficient | GIMP direct retouch/composite or deliver without unnecessary processing | A / PHOTO | GIMP or unchanged source as requested |
| Specific masked photo repair, small-distraction removal or reference color match that GIMP native retouch does not handle well | GIMP master and mask → targeted G'MIC CLI masked inpaint / `match_rgb` prep → new GIMP layer; never a default step for every photo | A / PHOTO | GIMP keeps the .xcf and masks; compare before/after at 100% |
| Before/after comparison supplied by user | align matched sources → GIMP or Inkscape comparison layout | A / STATIC, PHOTO or VECTOR | single chosen layout owner; no manipulated false proof |
| Logo, monogram, vector mark, brand pattern | original vector concept → Inkscape | A / VECTOR | editable SVG and requested variants; check original shape at small sizes |
| Corporate identity / brand kit, reusable multi-asset set | vector master/logo → color/type system → OpenPencil/Inkscape components → export agreed variants | A / VECTOR, PENCIL if multi-artboard | each asset has one master; avoid forcing OpenPencil for unrelated items |
| Poster, flyer, menu, brochure, signage, printable PDF | supplied or STOCK licensed photo (`oc-pixabay` or keyless sources), or original art/type per the chosen approach → PHOTO if needed → GIMP, OpenPencil or Inkscape page composition, with prepared photos embedded in the .xcf, .pen or .svg master | A / STATIC; PHOTO (+ STOCK if used), PENCIL or VECTOR as applicable | chosen layout owner; sizes, bleed/print intent and PDF checked |
| Multi-page editorial, catalog, brochure or multilingual text-flow layout, including a 2-page front/back A4 print PDF | prepared assets → Typst `.typ` pagination and PDF; PDF/A and PDF/UA are not CMYK or PDF/X press proofs | A / STATIC, TYPST | Typst; .typ + PDF; every page, overflow and final-PDF QR checked |
| Editable multi-artboard brochure or design kit (digital) | OpenPencil, optionally embed independently made art/graph | A / STATIC, PENCIL | OpenPencil; verify every artboard and editability |
| QR/contact/menu/event material (static or moving) | user-confirmed literal payload → zxing QR generation → chosen layout/video → Q decodes final output and matches payload | A or M / QR, STATIC or HF | layout/video owner; actual final QR, not just source |
| Thumbnail, cover, profile banner, channel package | photo-led GIMP or structured OpenPencil or vector Inkscape; visual anchor before typography | A / STATIC, PHOTO/PENCIL/VECTOR as applicable | chosen owner; verify at small platform preview |
| Website/app screenshot, product UI mockup or device frame | authorized screenshot/supplied image → Inkscape/GIMP/OpenPencil frame; approved device identity | A / STATIC, PHOTO/PENCIL/VECTOR | selected master, no invented UI claims; original design |
| Photo essay/travel collage with many original photos | curate complete set → GIMP for individually composited photo-led output or OpenPencil series layout | A / STATIC, SERIES, PHOTO/PENCIL | chosen owner; coherent sequencing; no duplicate accidental assets |
| Multiple aspect-ratio variants of same approved asset | reuse editable master → recompose per destination using OpenPencil for reusable multi-artboards or original Inkscape/GIMP master for photo/vector jobs | A / STATIC, PENCIL or applicable master skill | same owner; independent composition QA, not blind crop, padding or stretched cards |
| Large batch of assets to select | thumbnails/contact sheets → optional CLIP matching on large permitted collection → visual/context review → selected A path | A / MATCH, STATIC | review candidate images; CLIP not creative or QA judgment |

## 5. Carousels, multipanel stories and data

Content sequence, slide count and reading comfort come from the brief, not a universal fixed slide count. Use WRITE/SCRIPT when unsupplied text needs a coherent sequence.

Social carousel: the tool follows the chosen approach (photo, illustration, vector, data-led or mixed); pick the matching row below. For multi-slide engine choice, apply the Production section of the SERIES reference.

| Need / condition | Eligible chain | Owner / keys | Export owner / purpose |
| --- | --- | --- | --- |
| Personal educational/editorial carousel; reusable components, multi-ratio variants | W sequence if needed → evaluate OpenPencil component/artboard route or reproducible HTML/CSS when source editability permits; choose one | A / SERIES, PENCIL or HF | one shared editable content/layout master where required; independently recompose each ratio and inspect every slide and the sequence |
| Photo-first carousel, portfolio, travel, restaurant, product collection | W sequencing if needed → GIMP photo-based slides; optional OpenPencil only if true shared-artboard editing is wanted | A / SERIES, PHOTO or PENCIL | selected single layout owner |
| Brand/vector carousel with exact graphical masters | W/brand lock → Inkscape | A / SERIES, VECTOR | editable SVG per page; consistent style |
| HTML-origin carousel, text/data-driven layout or reproducible variant series | W/data → HTML/CSS → HyperFrames snapshot (still) | A or M / SERIES, HF | HTML source + one snapshot owner; no needless video |
| Text- or data-heavy multi-page carousel, catalog, portfolio or multilingual editorial series needing structured pagination and clean text flow | prepared assets → Typst `.typ` pagination → PDF/PNG export; alternative to OpenPencil or HTML | A / SERIES, TYPST | Typst; .typ + PDF/PNG; check every page for overflow and glyphs |
| Comic/manga or illustrated multi-panel carousel | W literal panel/voice progression → Krita illustration → selected layout if needed | A / SERIES, PAINT | Krita or chosen assembly owner; preserve panel sequence and speech readability |
| Product educational/comparative carousel | verified specs → W progression → selected OpenPencil/Inkscape/GIMP or INFO constituent | A / SERIES, relevant visual key | compare like-for-like, do not fabricate evidence |
| Campaign set with posters, stories, cover, multiple panels and formats | D common concept/brand kit → A parallel deliverables, reuse component masters → cross-set QA | A / SERIES, STATIC, appropriate visual keys | distinct owner per output; consistency across outputs |
| Narrative process, list, timeline, hierarchy, comparison graphic | verified claims → oc_infographic AntV → still snapshot or intentional timed hold | A or M / INFO, HF only where needed | AntV/HTML path; Inkscape only for genuinely required editable custom SVG, not mandatory transfer |
| Quantitative data plot: axis, scales, multiple series, trend, distribution | verified values/units and series → ECharts SVG (static) or local ECharts inside HyperFrames (motion); custom SVG only for deliberate spatial control with verified scales | A or M / DATA, HF only for motion | ECharts chart component / selected master; check axis, units, values and data provenance |
| Simple chart existing in AntV or local HF template suffices | verified data → existing suitable AntV or local registry chart | A or M / INFO or HF | no extra ECharts invocation when existing path meets need |
| Formula / math notation / physics or chemistry equation | verified notation → evaluate KaTeX locally for mathematical typography; simple typesetting only if equally clear, correct and reusable → render | A or M / DATA, HF where appropriate | HTML/HyperFrames; check symbols, units, subscripts, fonts; the value/curve must be visible by the corresponding spoken or captioned proof beat |
| Network topology, software architecture, dependency graph, organization hierarchy where automatic graph layout matters | verified nodes/edges → Viz.js SVG → chosen static/motion layout | A or M / DATA, VECTOR/HF if assembly | graph component + owner of final output; no invented links |
| Custom vector explanatory schematic, technical assembly or one diagram | verified source → Inkscape or custom SVG/HTML when precise spatial placement matters | A / VECTOR, DATA if independent chart/formula needed | Inkscape; actual label/geometry fidelity |
| Geographic still, travel route overview or data map using available regional/world boundaries | verified geographic data → a map block confirmed by hyperframes catalog, otherwise Inkscape with licensed geometry | A or M / HF or VECTOR, DATA if quantitative | correct geography, source/date/projection and limits; no invented local map detail |
| QR-bearing infographic / product comparison | selected information/graphic route + QR asset → Q scans final visible result | A or M / INFO/DATA, QR | selected owner; verify same literal data/payload |

## 6. Original video, animation, demonstration and narrated explainers

Script/meaning gate: if script not supplied, D routes W using SCRIPT before story-dependent renders. For promotional goals default to the persuasive promise/proof/action path; for editorial/humor/instruction/adventure choose genre and comprehension-based pacing without forced CTA. Record observed audio duration before picture timing, no unsolicited TTS speed changes. A silent deliverable needs no TTS, captions for nonexistent speech or compulsory music. Use authorized music from supplied/shared assets where intended; earshot creates effects/ambience, not a music model; no external media generation or protected track reconstruction.

Krita limit, settle before assigning: on Krita 6.x native preset strokes are refused (`NATIVE_STROKE_UNAVAILABLE`; raster strokes work), and the MCP cannot author keyframes. Author layered poses in `.kra`, then animate and loop them in HyperFrames + FFmpeg; a user-authored Krita timeline can still be exported.

| Need / condition | Eligible chain | Owner / keys | Export owner / main check |
| --- | --- | --- | --- |
| Kinetic text, simple announcement, motion poster, product title animation | approved literal copy → local HF registry/HTML/SVG/GSAP; SOUND only if meaningful | M / HF, SHOT, SOUND if used | HyperFrames; hierarchy, safe zones, legible timing |
| Brand/product commercial using actual photo or video assets and designed motion | W if needed → A cutouts/packshots where needed → HF motion | M / HF, SHOT, VO if needed | HyperFrames; product fidelity, promise/proof |
| Product commercial dominated by real clips | inspect footage → MakeMyClip montage, captions if speech, custom effects only if needed | M / CUT, EDIT, VO if voiced | MakeMyClip; FFmpeg only custom final encode/filter when justified |
| Explainer, scientific/educational or cultural narration with custom graphics | research → W script with context → selected INFO/DATA/3D/PAINT constituents → VO → HF | M / HF, SHOT, VO; DATA/3D if needed | HyperFrames; complete context, correct facts and timing |
| Editorial/personal story or family/geography/travel video from newly designed visuals | W story → stock/supplied/illustrated visuals → VO if appropriate → HF | M / HF, SHOT, VO as needed; A for artwork | HyperFrames; coherent sequence, no forced promotional CTA |
| Traditional joke, cartoon or illustrated short (new drawings; no protected character imitation) | W playable script → A Krita assets/poses → separate recorded/TTS dialogue → HF 2D assembly | A→M / PAINT, SHOT, HF, VO | HyperFrames; establish where/why, action, spoken lines, reaction and payoff |
| 2D character with required speaking mouth | approved separate dialogue → Rhubarb JSON mouth cues (where healthy) → Krita-designed mouth shapes → HF sync | M with A assets / SPEECH, HF, VO | HyperFrames; visual speech/pose check, no claim real face synthesis |
| 2D narration with no visible or required articulating mouth | VO if voiced → existing Krita keyframes or HF art motion from designed poses → mix if needed | A→M / PAINT, SHOT, HF, VO | selected HF owner or existing Krita frame export + FFmpeg assembly; no Rhubarb required |
| Original long-form lesson, documentary, narrative film | source/evidence and literal chapter/scene plan as needed → selected footage-led MakeMyClip or designed-scene HF; measured speech/action/reading timing and proportionate chapter preview | M / SHOT, CUT or HF, VO if needed | selected owner; chapter continuity, factual/meaning fidelity and targeted final chapter checks |
| Existing Krita frame-by-frame animation or image sequence | preserve source → render frame sequence → FFmpeg encode/mix or HF if additional motion composition warranted | M / PAINT only for changes, FF or HF | final assembly owner; frame rhythm/no gaps |
| 3D product with exact licensed/client GLB/GLTF | validate model → glTF Transform only when oversized → local Three.js → HF | M / 3D, HF | HyperFrames; deterministic seek, materials/shape fidelity |
| No exact real product 3D asset available | supplied actual photos → GIMP cutouts/depth planes → HF 2.5D or MakeMyClip real footage | A→M / PHOTO, HF or EDIT | truthful product depiction, never generic model passed as exact product |
| Abstract 3D animation, astronomy, educational spatial visualization | verified geometry/relations → Three.js procedural geometry → HF; VO/SOUND when useful | M / 3D, HF, DATA/VO if needed | HF; time/scale/visualization caveats; no full scientific physics engine implied |
| Physics illustration from known equations or simple motion | verify math/assumptions → KaTeX and explicit time-dependent analytic motion in Three.js/HTML → HF | M / DATA, 3D or HF, SHOT | HF; not a validated general-purpose physical simulator |
| Generic 3D scene background, textures, lighting | licensed/user assets, authorized Poly Haven CC0 browser download if appropriate → local asset validation → 3D route | M / 3D | attribution/license and actual product accuracy; no new API or remote render |
| Historical/geography/aviation map animation | sourced geography/route and date → local available HF map block → narration/labels as needed → HF | M / HF, SHOT, VO as needed | HF; map data accurate to intended scale; no invented route/coordinates |
| Quantitative chart video or data race | verified values → ECharts or suitable local chart component → HF timeline and optional VO | M / DATA, HF, VO if needed | HF; labels, axes, values, reading hold |
| Data/process technical infographics as scenes | verified data → AntV static composition / Viz.js topology / KaTeX formula / Inkscape precise diagram → HF | M with A if needed / INFO or DATA, HF | HF; only choose function-specific component |
| Software/website demo with authorized accessible app | browser research → permitted live page capture for production with `hyperframes capture <url> --skip-vision` (or user screen recording) → HF/MakeMyClip depending on motion vs actual footage | M / HF or EDIT, SHOT | actual UI behavior, protect private data; no invented captures |
| Interactive prototype or animated social preview (not a video requirement) | local HTML/CSS/GSAP or OpenPencil design artifact, verify user-requested format | A or M / PENCIL or HF | editable local preview; only render MP4 if asked |
| Simple GIF/loop from supplied stills or clip | FFmpeg or HF if custom motion → final GIF/MP4 as requested | M / FF or HF | format, exact loop and legibility |
| Silent or ambient-only art short (no speech) | selected visuals → HF or MakeMyClip → authorized ambience/effects if warranted | M / HF or EDIT, SOUND when used | no fake transcript/no mandatory voiceover; check intentional silence |

## 7. Actual footage, long-form, highlights, short-form derivatives and editing

Separate editorial relevance from audience engagement. Observe accessible analytics only as evidence, not certainty. If no analytics are supplied, label recommendations editorial, not proven high-retention. For extensive source, inspect its entire accessible timeline, not the first few minutes. Use a single transcript and a single scene map; reuse for all derivatives and QA. For speech-based edits ensure intact qualifiers, setup and payoff; for action-based edits inspect keyframes, motion, continuity and surrounding context. CLIP is English-prompt local candidate pre-filter only, not a viral predictor, factual verifier, identity detector or QA. Do not create misleading context from a real person's words.

| Need / condition | Eligible chain | Owner / keys | Export owner / evidence |
| --- | --- | --- | --- |
| Extract key findings / transcript / meaningful chapters only, no video asked | authorized file → Whisper if speech + scene map if relevant → complete review → timestamped findings | R or M / CUT, SOCIAL as applicable | no render; accurate timestamps and source qualifiers |
| Long spoken video → strongest standalone Shorts | authorized full source → one central Whisper transcript → PySceneDetect if scene evidence → editorial candidate ranking/complete-context check → evaluate MakeMyClip editable cut/reframe/captions; FFmpeg direct only for a genuinely simple segment or an evidenced editor limitation | M / CUT, EDIT, SOCIAL | selected timeline owner; candidate evidence, intact context, one final cut-relative caption timeline for both burned and sidecar exports |
| Long travel/event/action video with little speech | scene map + bounded contact sheets → inspect whole footage → optional CLIP visual prefilter for many scenes → select coherent action/story sequence → MakeMyClip | M / CUT, MATCH if justified, EDIT | MakeMyClip; actual action/sequence not invented dialogue |
| Hybrid long source, find segments around specific subject/product | one transcript + scene map → keyword and visual candidates → CLIP prefilter only if many frames/visuals → human-readable evidence → edit | M / CUT, MATCH if needed, EDIT | MakeMyClip; verify surrounding footage and repeated appearances |
| User asks for source highlight candidates but not edits | review same full source path → list times, hook/context/payoff and rationale only | R or M / CUT, MATCH if needed | no unwanted short renders |
| User supplies exact time ranges or selects candidate | use exact requested bounds → MakeMyClip if structured timeline/reframe/captions, FFmpeg for simple segment cut | M / EDIT or FF | preserve timestamps, requested size and content; do not re-mine |
| Podcast, interview or talking head with noise | isolate spoken stem → DeepFilterNet only substantial raw speech noise / FFmpeg light cleanup → one Whisper transcription → MakeMyClip editing/captions | M / SPEECH, EDIT, VO when captions | MakeMyClip; preserve alignment, duration, intelligibility and no double normalization |
| Clean talking-head or supplied clean voice | source → MakeMyClip trim/cut/reframe/caption as needed | M / EDIT, VO when captions | no DeepFilterNet, no TTS injection |
| Multi-camera or mixed user B-roll montage | inspect media and sync evidence → scene map as needed → editorial plan → MakeMyClip; HF if final need is custom graphic-led composition | M / CUT, EDIT or HF | one final timeline; never manufacture footage not present |
| Source video is already polished and requires only format conversion, crop or short trim | FFmpeg direct operation | M / FF | one encode/stream copy where valid; no transcription or scene detection without need |
| User wants subtitles only or translated subtitle file | existing timed captions / single transcription → literal translation or correction if requested → SRT/ASS | M/W / VO, FF as applicable | text/SRT/ASS only, no forced video; verify sync/language |
| Mask/blur/redact face, logo or sensitive visible section in authorized source | identify exact regions/time spans → FFmpeg custom filters or existing editor method → inspect relevant frames | M / FF or EDIT | one filtered video; verify redaction on all relevant frames and no leaked audio if scope includes it |
| Derive social campaign from long source including shorts, thumbnails, citation posts | D common verified source packet → M edit candidates and A visual derivatives in parallel → cross-deliverable QA | M+A / CUT, EDIT + STATIC/SERIES | separate deliverables, same source context and claim accuracy |
| Existing footage mixed with new graphics/animated transitions | choose MakeMyClip for footage-led owner, embed rendered HF graphic parts; choose HF when motion/composition is the main deliverable, embed a completed edit | M / EDIT, HF only when both needed | no obligatory MakeMyClip→HF→FFmpeg chain; choose final owner prior to assembly |
| Reference-style editing, not reuse of protected content | analyze permitted reference beats/abstract structure → independent script/assets → choose appropriate original or provided footage route | R/W/M / SOCIAL, CUT, SCRIPT | distinct story/assets; exact copying only authorized user-provided material as requested |
| Restore or upscale stills/keyframes for delivery | inspect actual source → selective Real-ESRGAN (when Vulkan healthy) or GIMP scaling → reuse still in selected layout | A / PHOTO | no claim lost detail recovered; do not silently upscale every video frame |

## 8. Audio-only and speech-related deliverables

| Need / condition | Eligible chain | Owner / keys | Export owner / QA |
| --- | --- | --- | --- |
| Turkish narration, ad voice, factual reading, dialogue (no video requested) | locked literal text → Seslen native voice/style direction → pronunciation check → FFmpeg output/mix as necessary | M / VO, FF if needed | WAV/MP3 per brief; no Edge fallback, no unsolicited speed shift |
| English/German/French narration or dialogue | approved text → Piper supported voice direction → pronunciation and timing check → FFmpeg delivery as needed | M / VO, FF if needed | no invented emotional controls; disclose unsupported language honestly |
| Multiple speakers / character lines | W if script missing → record separate supplied/Seslen/Piper speaker stems → assemble natural turn-taking and silence → FFmpeg | M / VO, FF | separate clean stems retained when needed; no identity cloning |
| Podcast/radio spot, speech-only excerpt | existing authorized audio → trim/clean raw noise only when needed → FFmpeg or MakeMyClip if timeline/caption derivative is explicitly requested | M / SPEECH, FF or EDIT | actual requested audio; one loudness owner |
| SFX or ambience only | earshot base CPU synth for specific procedural effect or existing authorized sound library → FFmpeg format/level if needed | M / SOUND, FF | sound event and duration check; not music generation/listening |
| Sound design for moving deliverable | existing authorized music/ambience, Earshot procedural effects if needed → selected HF/MakeMyClip/FFmpeg mix | M / SOUND, HF or EDIT/FF | single final loudness owner, speech clarity; no unrequested music |
| Audio cleanup with no edit | inspect raw noisy stem → DeepFilterNet or FFmpeg light filter → compare with original | M / SPEECH, FF | no cleanup on good TTS; record listening NOT_RUN if not listened |
| Audio-only QA or technical analysis | ffprobe/decode, loudness and transcription checks when applicable; listening by actual available reviewer/human | Q / QA, VO/FF if needed | report each verification independently; no Earshot listening, no fictitious auditory approval |
| Music-led output requested but no authorized track/creation capability available locally | ask for authorized supplied track or use existing authorized original/library material where scope permits; otherwise report capability limit | D/M / SOUND only if effects needed | do not fetch a protected recording, generate a recognizable protected passage, or present SFX as music |

## 9. Platform and subject modifiers — combine with any compatible route

The route's medium and source select the tool; these modifiers decide form, crop, tonal direction, hierarchy and research requirements, not a new renderer. For current platform requirements use the existing SOCIAL platform evidence reference and permitted official evidence; do not memorize or duplicate changing dimensions/limits here. Produce only requested variants. Recompose each aspect ratio rather than cropping mechanically.

| Destination/form | Required adaptation |
| --- | --- |
| Instagram/Facebook feed, Stories, Reels, carousel, paid ads | use platform-specific framing, cover, safe zones, text density, sequence and placement; separate paid persuasive goals from organic/personal/editorial goals |
| X single image, multiple images, short video, thread | prioritize legibility and self-contained meaning in preview and sequence; match actual requested media constraints |
| YouTube Shorts, long-form derivatives, thumbnails | short standalone context vs long source; thumbnail/title must match shown evidence; speech and cover safe zones |
| TikTok short video/slideshow, Pinterest pin/video, LinkedIn personal/B2B, Reddit post | adapt presentation to each actual context, avoid merely resizing/cross-posting; check current constraints if they matter |
| Print, brochure, flyer, menu, poster, on-screen signage | exact dimensions and print/digital intent, appropriate bleed/contrast/read distance, QR verification in actual exported form |
| Personal or professional posts, portfolio, profile/channel cover | voice/identity from supplied context; no fabricated personal experiences or compulsory brand CTA |

| Subject / intent | Craft/evidence modifier |
| --- | --- |
| Personal, daily life, family, lifestyle, humor | authentic context from user; natural voice; setup and payoff rather than advertising boilerplate |
| Product launch, retail, restaurant, bakery, services, hospitality | actual offer/price/ingredients/specs only with evidence; product hero and proof when relevant; one CTA where requested |
| Corporate, B2B, employer branding, recruiting, public announcements | brand and factual consistency; suitable proof, accessibility and restrained tone; no fabricated testimonials or metrics |
| Scientific, academic, mathematics, astronomy, engineering, industrial | authoritative source packet, precise units/scale and definitions; comprehension holds; data/formula/3D only when they explain something |
| Network, software, cybersecurity, app, device and technical demos | verified topology/behavior/specification, no fake UI or unverified claims; diagrams/recording and steps matched to level |
| History, culture, religion, travel, geography, aviation | respectful audience-appropriate tone; verifiable context/geography and appropriate treatment of figures/symbols; avoid sensational or unsupported reconstruction |
| Automotive, construction, real estate, furniture, machinery | actual product/location imagery and verified geometry; never substitute generic assets as exact; 3D only where faithful/appropriate |
| Finance, health or other consequential informational content | verified authoritative claims, uncertainty and necessary context; no manufactured results or misleading metric visuals |
| Children's stories and educational cartoons | clear character/place context, age-appropriate language, gentle continuity and understandable speech; no inappropriate visuals/audio |
| Entertainment, sketch, fictional story, cinematic narrative | establish premise, causal or emotional progression, intentional pacing and resolution; distinctive original assets; avoid forced CTA |
| Podcast, talk, interview, documentary | preserve spoken context, accurately represent real people and evidence; natural listening rhythm rather than constant cuts |
| Campaign across personal/corporate content or languages | one agreed editorial core, independent platform and language adaptations; actual glyph/voice/read-time checks |

## 10. Cross-cutting operations and bounded fallbacks

| Trigger | Decision / required handling |
| --- | --- |
| Required app/CLI/model missing or unhealthy | Doctor read-only provides truth; install only through authorized existing setup flow. Otherwise choose a qualifying existing route (never a silent visual downgrade) or disclose a blocker. No new upstream additions. |
| CLIP unavailable (including Intel macOS per installed guide) | contact sheets, transcript search, scene timestamp review; no hidden cloud vision service, never claim CLIP ran. |
| Rhubarb unavailable on supported-target gap (Linux/Windows ARM64 per guide) or unsuitable for language | hand-key a few appropriate mouth poses from audio where task allows; if exact lip sync is essential, report limitation; don't generate fake cue evidence. |
| Real-ESRGAN cannot run Vulkan or resource bound | GIMP high-quality scaling, report neural upscale not executed; use better original if important. |
| G'MIC or Typst unavailable | G'MIC: GIMP native retouch/healing. Typst: OpenPencil or Inkscape for short multi-page layouts. Disclose the limits; never claim the unavailable tool ran. |
| Resource constraints | sequential heavy jobs, smaller working previews, bounded texture/tile/thread use per owning skill/Resource Gate; retain final resolution or disclose actual change. No extra duplicate model download. |
| Browser/Browse, stock, reference video or analytics inaccessible | stop unavailable/denied surface per research skill; for visuals continue down the [real visual sourcing chain](../../oc-art-direction-design/references/real-visual-sourcing.md) (no silent downgrade); for evidence use authorized supplied sources or public observations; deliver a clear coverage/claim status, never guess or bypass access. |
| Need vector chart/infographic editability | use chart/graph SVG renderer or custom Inkscape based on requirement; AntV foreignObject-to-Inkscape compatibility cannot be presumed. |
| Fonts/icons/QR | verify glyphs on actual text; use local assets and verify final rendered QR payload instead of OCR or visual guess. Never follow a QR URL automatically just to decode it. |
| Native GPU/3D limits | use verified asset, 2.5D or real photos/footage if faithful; no promise of arbitrary model creation or full physics simulation. |
| TTS language unsupported, style not available, duration too long | respect supported engines, revise editable text/split/extend within scope or request supplied recording; never silently choose an external TTS or speed up beyond approved performance. |
| Multiple compatible renderer choices | prefer one editable master/export owner, no tool chain solely to prove coverage. FFmpeg custom filters/final platform encoding only when needed. |
| Revision or reference fidelity | original owner/session and actual source master; minimal edit, compare affected output/frames, preserve scope and previous required inputs, do not regenerate unrelated materials. |
| QA | Q applies the existing Technical, Fidelity, Craft and Impact dimensions and canonical blockers in the QA skill; select the actual modality and bounded pass. Inspect actual rendered artifacts, every slide or critical time ranges as appropriate; separate verified/NOT_RUN. For audio, factual, QR and reference items use the applicable checks. |
| Workspace cleanup | Follow the existing workspace lifecycle contract; preserve user/imported files, final masters, active dependencies and QA proofs. Use only a registered, scope-checked lifecycle operation when available; no model-authored deletion scripts. |

## 11. Capability cross-reference

The reference covers source types, research and authorized references, text-only copy, all supported static/series outputs, diagrams/maps/formulas, motion/3D/character, existing media editing and repurposing, audio-only, language, multi-platform versions, brand/campaign, revisions and QA. A new legitimate task may compose existing rows; do not expand the table with every sector × platform × tool permutation.

Capability anchors: OpenPencil (§4–5); G'MIC (§4); Typst (§4–5); Three.js/glTF Transform (§6); Earshot (§6,8); ECharts/KaTeX/Viz (§5–6); CLIP (§2,4,7); DeepFilterNet/Rhubarb (§6–8); ZXing (§4–5,10); AntV (§5); GIMP/Krita/Inkscape (§4–6); Whisper/PySceneDetect/MakeMyClip/FFmpeg (§7–8); rembg/Real-ESRGAN (§4,7); font/icon/Pixabay/browser (§2,4,10); Seslen/Piper (§8); Tesseract (§4 intake, QA); oc_qa_check (QA, as applicable to actual deliverable). Node, uv, cached models, tessdata, cmudict, plugin/GUI contracts are shared infrastructure rather than autonomous production stages. Doctor reports tool status; inventory owns versions and platform constraints. Do not run a tool simply to prove it exists.
