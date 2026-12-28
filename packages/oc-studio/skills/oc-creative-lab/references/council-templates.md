# Creative Lab Council — Templates

Copy-pasteable templates for `oc-creative-lab`. Keep ideation seats blind; anonymize before
critique. Chair tracking labels never enter an anonymized packet.

## 1. Independent seat call + Round-1 blind Idea Cards

```text
oc_delegate {
  agent: "creative-lab-seat",
  seatModel: "<provider/model>",
  seatRound: "ideation",
  seatLens: "<temporary prompt angle: dramaturgy, visual storytelling, audience, proof, anti-cliché, feasibility>",
  seatLabel: "<chair tracking label, stripped before critique>",
  description: "<short seat assignment>",
  prompt: "<identical shared brief for every seat>"
}
```

Shared brief sent with every ideation call:

```markdown
Project: projects/YYYY-MM-DD-slug/ | Compact brief: <one paragraph: objective, audience, channels, mandatory claims, format>
Optional chair inputs (brief text only; do not re-mine): Insight: <viewer tension/decision moment> | Format/Platform: <target + (a)-(d) grounding> | Unknowns: <facts to verify>
Hard Gates (pass/fail): brief fidelity | brand safety & licensing | local <= 4 GB VRAM producibility
Task-Specific Invariant (omit when none): <one yes/no test for every element, including harder tiers and upgrades>
Anchoring: <Unanchored council: no prior draft, concept, or example; anti-goals state what failed; the Chair lists none of their paths | Enhance: Locked: <facts, user-chosen core> / Open: <what may be challenged or replaced> + draft>
Selection rule (only when production must select items): <user-supplied or approved rule>
Soft Criteria: originality | format-appropriate opening | audience resonance | visual/verbal clarity | local effort
Cliché Anti-Goals (mechanism-only ban; proven formats allowed with ownable execution): <3-5 first obvious category clichés, named explicitly>
Lens (temporary emphasis): <assigned lens>
Do not read concepts.md, storyboard.md, earlier drafts, prior deliverables in the project, peer drafts, or rankings. Return only your cards.
```

```markdown
### Idea Card <n> (50-250 words)
- Name & one-sentence mechanism: <title; the retellable trick in one sentence>
- Audience insight & promise: <tension or decision moment; what the viewer gains>
- Format-appropriate opening: <static glance / cover + swipe pull / video hook + payoff /
  intro clarity / thumbnail legibility, as applicable>
- Visual & verbal flow: <how image, motion, copy, and sound carry the mechanism>
- Local production route & assets: <free local route on 4 GB VRAM; existing or needed assets>
- Why it stands out: <brand-true detail; why a logo swap would weaken it>
- Strongest self-objection & unknowns: <how it could fail; facts or assets to verify>
```

Return only the cards. No ranking, no favourite, no reference to other seats.
Seat samples are illustrative unless the user supplied or approved them. When production must select items, state the selection rule and mark only the open items. An approved storyboard is the spec.

## 2. Anonymized critique packet (fresh critique seat)

```text
oc_delegate {
  agent: "creative-lab-seat",
  seatModel: "<provider/model; prefer distinct from ideation seats>",
  seatRound: "critique",
  seatLens: "<assigned lens, if any>",
  seatLabel: "<chair tracking label, stripped from the packet>",
  description: "<short critique assignment>",
  prompt: "<anonymized packet below>"
}
```

```markdown
Project: projects/YYYY-MM-DD-slug/ | Running summary (<= 200 words): <mechanisms, collapsed echoes, open risks>
For single-artifact Review: skip multi-concept tables; return verdict (`keep | strengthen | replace`) and `Keep / Change / Why / Local route & cost / Proof` in Upgrade idea.
Submitters, models, lenses, and raw transcripts are withheld.

### Hard Gates (eliminate on any FAIL; state exact reason)
Task-Specific Invariant (omit when none): <the same yes/no test sent to ideation seats>
| Concept | Brief fidelity | Brand safety / licensing | Local <= 4 GB VRAM producibility | Gate |
| --- | --- | --- | --- | --- |
| Concept A | pass/fail | pass/fail | pass/fail | pass / FAIL (<exact reason>) |

### Soft-Band Matrix (supported | partial | weak | unknown; no decimals)
| Concept | Originality vs Anti-Goals | Format-Appropriate Opening | Audience Resonance | Visual/Verbal Clarity | Local Production Effort |
| --- | --- | --- | --- | --- | --- |
| Concept A | <band> | <band> | <band> | <band> | <band> |

### Falsification, synthesis & output
- Leading concept: <Concept X> — <mechanism in one sentence>
- Concrete assumption that would break it: <what, if wrong, disproves the lead>
- Simplest strong alternative: <Concept Y> — <mechanism in one sentence>
- Trade-off: <what the lead gains and what it gives up versus that alternative; where the dissent sits>
- Settling evidence: <the specific observation, test, source, or brief fact that would resolve the disagreement>
- Strengths: <per surviving concept>
- Weaknesses: <exact gate failures; cliché, clarity, fit, feasibility gaps>
- Upgrade idea / synthesis: <concrete strengthening move or blend of two strong elements>
- Recommendation rationale: <lead or simpler alternative, and why non-dominated>
- Valuable dissenting view: <minority position worth preserving, with its condition>
- Unknowns: <unverified claims, assets, or platform constraints>
```

## 3. `projects/YYYY-MM-DD-slug/concepts.md`

```markdown
<!-- oc-council: <councilId: the `Council ID` returned by oc_delegate> -->
# Concept Frontier — <campaign slug>

Brief: <compact brief link or summary> | Council mode: <Fast / Full / Enhance> | Rounds used: <1 / 2>
Distinct bare models: <n> (<2 = labelled single-model divergent path, not a multi-model council)
Anchoring: <unanchored / draft-anchored> (draft-anchored is never an unanchored independent council)
Gate check: <removed or replaced element and reason | no failures>

## Selection Rule (only when production must select items)
- <Rule every selected item must meet; mark only the open items.>

## Karşı Görüş / Riskler (Dissent & Risks)
- <Strongest case against the recommendation, its failing assumption, and open risks.>

## Pareto Frontier (aim for 3-5; fewer is valid — never pad with a dominated concept)
| Label | Concept | Distinct mechanism | Why non-dominated | Hard Gates | Soft bands |
| --- | --- | --- | --- | --- | --- |
| Boldest Original | <Concept A> | <mechanism> | <edge> | pass | <bands> |
| Highest Shareability | <Concept B> | <mechanism> | <edge> | pass | <bands> |
| Fastest Clean Local Execution | <Concept C> | <mechanism> | <edge> | pass | <bands> |
| Hybrid (optional — only if critique proposed this blend) | <blend of A + C> | <mechanism> | <edge> | pass | <bands> |

## Recommendation / Hybrid
<Chosen direction and why; note any user selection or blend.>

## Strongest Rejected & Why
<Best discarded concept, its mechanism, and the exact gate, anti-goal, or falsification reason.>

## Preserved Minority Dissent
<Minority view kept on record, with the condition under which it becomes the lead.>

## Open Questions
- <Fact, asset, claim, or platform constraint to verify before production.>

## Participating Seats (chair record; stripped from critique packets)
| Seat label | Lens | seatModel (bare) | Cards returned | Root concepts kept |
| --- | --- | --- | --- | --- |
| <label> | <lens> | <provider/model> | <n> | <n> |
| <critique label> | <lens or none> | <provider/model> | Round 2 critique | — |

Echo collapse: <n> same-family echoes collapsed into <m> roots (<pct>% echo).
```

## 4. `projects/YYYY-MM-DD-slug/storyboard.md`

```markdown
# Storyboard — <chosen concept>

Source: `concepts.md` -> <Concept label> | Format: <static / carousel / short-form video / intro / series>
Mechanism carried through: <one-sentence engine from chosen concept>
Selection rule (only when production must select items): <rule; mark only the open items below> | An approved storyboard is the spec.

## Beat-by-beat short-form video (when video is the chosen format)
| Beat | Owner | Time | Range | Spoken | On-screen | Action / Demo | Captions/Safe-Zones | Sound Design | Local Tool Route | Source master | Derivative |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Opening beat (format-appropriate) | <specialist function> | <format timing> | <start-end s> | <spoken hook> | <short on-screen hook, distinct from spoken> | <hook frame> | <9:16 safe zone> | <music hit / SFX> | <tool> | <`sources/` path> | <export path> |
| Development | <specialist function> | <timing> | <start-end s> | <one spoken idea> | <on-screen keyword or none> | <visual reset> | <short captions/beat> | <ducked bed> | <tool> | <master> | <export> |
| Proof | <specialist function> | <timing> | <start-end s> | <spoken claim> | <proof detail on screen> | <concrete detail shown> | <UTF-8, readable at phone size> | <beat-locked SFX> | <tool> | <master> | <export> |
| Close / CTA | <specialist function> | <timing> | <start-end s> | <spoken call to action> | <held CTA wording> | <held closing frame> | <clear of UI bands> | <resolve> | <tool> | <master> | <export> |

`Owner` is the beat's specialist function (coordinator, researcher, visual specialist, video specialist, reviewer) — never a person or tool.
Spoken word budget / real TTS check: count spoken words per beat, measure real TTS duration against Range before locking timings, and keep spoken VO and on-screen display copy as separate non-competing tracks.

## Static / carousel / intro variant (when selected)
| Slide / frame | Owner | Range | Visual/Motion | Copy | Captions/Safe-Zones | Local Tool Route | Source master | Derivative |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Opening (glance / cover / intro clarity) | <specialist function> | <slide or frame range> | <focal hierarchy or cover frame> | <promise the viewer gets at once> | <title safe area> | <tool> | <`sources/` path> | <export path> |
| 2..N | <specialist function> | <slide or frame range> | <progression, one idea per slide> | <supporting point or payoff> | <margins, ratio> | <tool> | <master> | <export> |

For a thumbnail deliverable, specify the single focal subject and fewest words legible at small size instead of a timed opening.

## Local Tool Handoff
- Hero subject: <what must be recognized> | Composition / framing: <focal placement, crop, ratio>
- Primary medium & tool: <medium + Inkscape / GIMP / Krita / HyperFrames / MakeMyClip / FFmpeg / oc-pixabay>
- Must-keep mechanism: <the trick> | Must-avoid craft failure: <concrete defect> | Production owner: <specialist function>
- Sources: `projects/YYYY-MM-DD-slug/sources/` | Drafts: `exports/` | Finals: `deliverables/`
- Downstream workflow: <existing production workflow; do not duplicate its technical steps> | Pre-delivery checks: brand memory `brand/`, mandatory disclosures, ratio & safe zones, quality review
```
