# Senior Art Direction Critique

A visual lens for stills, series, composites, mockups, print, restoration, and motion/video. Apply
only the sections the deliverable has, in the same review pass, on the actual export.

**Severity discipline:** personal taste is never a Blocker. A finding is `Improvement` (or `Note`)
unless it clearly meets an objective Blocker criterion from the skill's §3 or
[craft-blockers.md](craft-blockers.md): cite the requirement and the visible evidence. A deliberate,
coherent style (flat, hard-shadow, collage, surreal scale) is judged against its own intent.

## Light and integration (composites)

- One believable light direction, hardness and color temperature across elements.
- Grounded objects have a contact shadow and a cast shadow that agree with that light.
- Ambient bounce from the surroundings where surfaces would pick it up.
- Matching grain, noise, sharpness, depth of field and black level.

## Edges

- Inspect the **final composite** at 100%, not only the isolated cutout: halos, color fringe, jagged
  or over-feathered edges, missing fine detail, holes, leftover background.
- Check hair, glass, fur and product outlines against the darkest and lightest areas behind them.

## Typography

- Widows and orphans, uneven rag, awkward breaks and hyphenation.
- Kerning in display sizes and tracking in all-caps lines.
- Optical alignment (punctuation, round glyphs, icons) and a consistent baseline grid.
- Turkish and German long words: wrapping, overflow, clipped or colliding diacritics.

## Hierarchy

- Name the 1st, 2nd and 3rd focal points as you actually read them, then compare with the brief's
  message order. Competing first reads or a lost offer/CTA are findings.

## Perspective and scale

- Shared horizon and vanishing points; plausible relative size; screens, labels and artwork follow
  the surface in mockups, including curvature and occlusion.

## Series and campaign cohesion

- Inspect the full series side-by-side (contact sheet or stitched panorama) for carousels and
  multi-page deliverables. Name the invariants (grid margins, container width/height discipline, top
  baseline alignment, heading-to-container alignment axis, type, color, lockup, page marker, image
  treatment) and check each one across the whole ordered set.
- Name the deliberate variations. Unintended drift is a finding; stylistic monotony alone is an
  `Improvement`. Flag ad-hoc per-slide box warping or contradictory heading/container alignment axes
  as concrete craft defects (`Blocker` when it breaks series coherence or legibility, otherwise
  `Improvement`), alongside broken-template or copy-paste defects (unchanged placeholder art or
  unaligned template cloning that contradicts or obscures slide content) per §3 — while preserving
  intentional, cohesive design systems and repeated layouts (comparisons, catalogs, photo essays,
  quote series).

## Print and restoration realism

- Print: trim, bleed, safe margin, effective DPI at placed size and embedded color profile. A screen
  export is not a press proof.
- Restoration and retouch: compare before and after at 100%. Faces, text, texture and grain keep
  their identity; no invented detail, plastic smoothing or cloning patterns.

## Motion and video craft

Within the existing bounded video pass, check the deliverable frames (and audio evidence when available) against these six points:

1. **Pacing & comprehension holds:** each beat and text card stays readable long enough to comprehend — no rushed flash or dead stall beyond brief intent.
2. **Seam & motion continuity:** exit/entry motion preserves vector continuity across cuts; no premature pop, unintended blank frame, or mid-motion cut-off.
3. **Kinetic type & caption craft:** text honors 9:16, 1:1, and 16:9 safe zones with adequate settle time, clear hierarchy, and zero diacritic clipping.
4. **Cross-shot visual & grade cohesion:** lighting temperature, color grade, grain/texture, and `brief.md` **Visual Direction / Style Lock** stay continuous across scenes and companion stills.
5. **Audio-visual marriage & sound-off clarity:** cuts align cleanly to speech or beats, captions preserve meaning sound-off when placement requires it, and the end-frame holds cleanly. Record `Listening check: NOT_RUN` whenever audio playback is unavailable.
6. **Opening & ending frame craft:** the first frame and opening beats earn attention cleanly; the final frame resolves without clipped motion or a dangling CTA.

## Publish-Readiness Craft Bar

Operationalized directly in `oc-brand-guardian-qa` §3 (`Craft/Meaning Blocker`) so all four criteria are active in every QA session. Personal taste alone is never a Blocker, and deliberate split grids, solid graphic cards/plates, minimalism, purposeful fixed cameras, and deliberate brief-aligned aesthetic styles (whether user-specified or art-directed—such as bold, playful, brutalist, maximalist, retro, monochrome, lo-fi, or stark treatments) when intentionally crafted and cohesive stay protected — cite both the requirement/standard and concrete visible evidence:

1. **Focal & tonal clarity at target viewing size:** the primary subject and figure-ground tonal separation read clearly at thumbnail and feed size (3-value grouping where modeled depth is intended; crisp figure-ground contrast for flat, duotone, or monochrome styles).
2. **Intentional execution:** zero accidental cutout halos, crude geometric clipart or coordinate-stamp raster substitutes, broken perspective/mockup/3D seams (unintended floating floor edges, horizon void seams, detached shadows, or unintended unlit plastic defaults on lit/realistic 3D), leftover third-party stock logos/watermarks, broken arrows/unlabeled stray geometry, or unmotivated opaque overlays colliding with the focal subject.
3. **Typography & spacing discipline:** clean hierarchy, balanced margins, intentional tracking/leading, no duplicate stacked caption strips or 3-line subtitle overflows, and verified target-script glyphs.
4. **Cohesive visual system:** consistent palette, light/grade, and Style Lock across slides, scenes, or companion deliverables, with purposeful editorial variety where sequence rhythm calls for it.
