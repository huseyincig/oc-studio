# Visual Iteration Craft

On-demand guide for diagnosing substantive draft proofs before handoff across stills, carousels,
illustrations, posters, and designed panels inside motion frames. Mechanical edits, crops, and
minor text swaps do not need this pass. Producer self-check improves the work before delivery; it
is never independent QA.

For composition principles, load [graphic design craft](graphic-design-craft.md). For complex
constructed subjects or redraws, load [illustration and form craft](illustration-and-form-craft.md).
Check palette, lighting temperature, and surface consistency against `brief.md` **Visual Direction /
Style Lock** when defined.

## Artistic Defect Taxonomy

Name defects specifically instead of reacting to vague feelings ("looks plain", "needs pop").

| # | Defect | Observable signal | Master fix |
| --- | --- | --- | --- |
| 1 | **Collapsed 3-value separation** | Foreground, subject, and background merge into similar midtones in grayscale | Separate dark, mid, and light masses by value before adjusting chroma or effects |
| 2 | **Weak/ambiguous silhouette at 240 px** | Subject, mark, or key gesture blurs into an unreadable shape at thumbnail scale | Simplify contour overlap, clarify pose/negative space, widen value break against ground |
| 3 | **Competing first reads** | Headline, hero, badge, and accent fight equally for the eye | Demote secondary elements in scale, weight, or contrast so one first read wins |
| 4 | **Flat/unmotivated lighting or missing contact shadow** | Subject floats, planes show no key direction, or shadows contradict the environment | Set one key direction, add grounded contact/occlusion shadow, and align ambient tint |
| 5 | **Pasted-on composite** | Cutout shows matte halo, mismatched black floor, missing grain, or color-temperature clash | Refine edge mask/defringe, match black/white points, grain, and color temperature to plate |
| 6 | **Mechanical/uniform strokes or crude primitives** | Equal-weight outlines, jitter-free stock ellipses, or geometric stand-ins for organic forms | Vary contour weight/taper, rebuild landmarks with deliberate Bezier curves or painted form |
| 7 | **Typography strain** | Accidental tangencies, orphans/widows, cramped leading, tight tracking, or diacritic collisions | Adjust measure, leading, line breaks, or optical padding; preserve locked copy verbatim |
| 8 | **Unbalanced visual weight / trapped negative space** | Frame tips heavily to one side or leaves an awkward closed pocket of empty space | Rebalance mass vs high-contrast type, open edges so space flows intentionally |
| 9 | **Template monotony across a series** | Slides or variants repeat identical card grids, scale, and focal placement | Vary crop, focal scale, and layout rhythm while keeping shared type, spacing, and color roles |
| 10 | **Scale/perspective/mockup-plane break** | Inserted object, text, or UI ignores horizon, vanishing point, curvature, or real-world scale | Align projection/warp to the surface plane and match foreshortening and relative size |

## Bounded 2-Beat Self-Critique Protocol

Run at most two beats on a substantive draft proof:

### Beat 1 — Draft Proof Diagnosis

1. **Inspect visually** at full delivery size and reduced thumbnail (~240 px); add a grayscale
   view when tonal hierarchy or readability is at risk, and 100% crops for joins, edges, or small
   type. Metadata, SVG/code text, and tool success responses are not visual inspection.
2. **Name at most the top 3 concrete defects** from the taxonomy above. Record each as:
   `exact region + observable issue + master fix` (for example: *"lower-left card headline: Defect 7
   — diacritic `İ` touches top border by 1 px -> increase top padding by 12 px"*).
3. **Revise the editable master** (never patch over exported PNGs with ad-hoc overlays) and
   re-inspect the affected export or preview to confirm each defect cleared without introducing a
   new one.

### Beat 2 — Convergence & Pivot

1. **Converge:** once required checks and the named draft defects clear, stop. If a single focused
   polish pass is genuinely worthwhile, stop after that pass.
2. **Pivot or escalate:** if a named defect survives one materially changed approach (for example,
   swapping stock, rebuilding geometry, or shifting composition), do not keep tweaking the same
   failed path. Pivot to a better-fitting tool/asset route with one recorded reason, or stop and
   report the concrete trade-off honestly.

## Boundary with Stop discipline

Fixing named taxonomy defects discovered on a **first draft proof** before handoff is **concrete
defect remediation**, not "optional polish". It resolves any apparent tension with polish passes
such as `oc-inkscape-visual-polish`:

- **Before handoff (draft proof):** Beat 1 resolves up to 3 named, observable taxonomy defects in
  the editable master.
- **After checks pass (`Stop discipline`):** another edit or re-export requires a new named,
  concrete defect, and optional polish is capped at **one** focused pass.
- **Hygiene:** overwrite trial files inside the assigned work path instead of numbering endless
  variants. Never cut short a healthy heavy export or skip final export inspection.
