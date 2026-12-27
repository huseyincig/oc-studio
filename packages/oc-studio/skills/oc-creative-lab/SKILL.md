---
name: oc-creative-lab
description: Chair an independent-seat creative council for open-ended briefs — decide whether Creative Lab is needed, delegate blind ideation and anonymized critique seats via oc_delegate, cluster by mechanism, enforce quorum and model distinctness, and hand a Pareto shortlist into concepts.md and storyboard.md; skipped for already-concrete production requests.
---

# Creative Lab Council Method (Chair)

This method covers only the chair's job: deciding whether Creative Lab is needed, briefing
independent seats, protecting blindness, and synthesizing a shortlist for production. Seats are
hidden internal participants reached only through `oc_delegate`; they are not production
contributors. Production craft stays in the existing production workflow this method hands off to.

## 1. Decide whether Creative Lab is needed

- **Skip Creative Lab:** the request is already concrete and decisive (fixed message, format,
  assets, deliverables) -> go straight to production. Do not convene seats for execution details.
- **Fast Council (1 round):** 2-3 blind ideation seats, no critique round. Use when speed matters
  more than deep falsification, e.g. a shareable series needing many distinct angles quickly.
- **Full Council (max 2 rounds):** 3-4 blind ideation seats plus a fresh anonymized critique seat.
  Use for high-stakes campaign concepts, ad angles, brand launches, or contested direction.

State the chosen mode and why before delegating. Keep campaign drafts inside
`projects/YYYY-MM-DD-slug/`, never in permanent brand memory.

## 2. One shared brief for every seat

Send every ideation seat the **identical** compact brief: objective, audience, mandatory claims,
channels and formats, approved assets, deadlines, and exact workspace paths. Add:

- **Hard Gates (pass/fail):** brief fidelity; brand safety and licensing; realistic producibility
  with free local tools on <= 4 GB VRAM hardware (no paid cloud generation).
- **Cliché Anti-Goals (mechanism-only ban):** name the 3-5 first obvious category clichés up
  front. A concept whose only engine is a named category cliché (or brief-forbidden/fabricated
  proof) is invalid, not merely lower-scored. A proven simple format (before/after,
  problem-solution, product demo, comparison) is not automatically invalid when execution adds
  a specific, ownable, brand-true detail — judge the execution, not the format label
  (aligning with `oc-creative-ideation`).
- **Soft Criteria:** originality, format-appropriate opening strength (see seat skill; never a
  universal duration rule), audience resonance, visual/verbal clarity, local production effort.
- **Chair-supplied handoff (optional):** the chair may add concise sourced lines to the shared
  blind brief — `Insight:` (viewer tension / decision moment), `Format/Platform:` (with (a)-(d)
  grounding if relevant), and `Unknowns:` — so seats build from the same grounded tension.
  Seats consume these as brief text only: they never expand seat skill scope and never leak
  production or research skills into seats. Never include a researcher's favourite idea or
  another seat's draft in the blind brief.

Rules: no favourite idea, no peer drafts, no rankings, and no `concepts.md` in blind ideation.

## 3. Delegate independent seats via `oc_delegate`

Call each seat independently, in parallel, with its own bare model and temporary lens:

```text
oc_delegate {
  agent: "creative-lab-seat",
  seatModel: "<provider/model>",
  seatRound: "ideation",
  seatLens: "<Lateral/surprising | Audience/shareability | Visual storytelling |
             Story/emotion | Proof/persuasion>",
  seatLabel: "<chair tracking label, stripped before critique>",
  description: "<short seat assignment>",
  prompt: "<identical shared brief + gates + anti-goals>"
}
```

If an optional `global.creativeLab.models` pool is configured, draw `seatModel` values from it;
otherwise use configured, available models. Lenses are prompt-level emphases for one pass, never
fixed identities. Each ideation seat returns Idea Cards (see `oc-creative-ideation`).

## 4. Distinctness, fresh critique context, and quorum

- **Bare-model distinctness:** count distinct bare `seatModel` values before spawning. If fewer
  than 2 distinct models will run, use the single-model divergent path: one pass generating
  divergent mechanisms across lenses, labelled single-model ideation. Never claim a multi-model
  council, and never spawn same-model copies to simulate one.
  With fewer than 2 distinct usable council models, do not call `creative-lab-seat` or pass
  seat-only skills (`oc-creative-ideation`/`oc-creative-critique`) to production roles: delegate
  that pass directly to a production specialist (e.g. the copy or strategy specialist) with its
  own production skill and label the output `single-model ideation`.
- **Fresh critique context:** the critique seat is a new context that was not an ideation seat,
  preferring a distinct model from the ideation seats where one is available.
- **Quorum:** synthesis requires usable cards from at least 2 seats. Retry a failed or empty seat
  once; if still below 2, report that and offer the labelled single-model path. Never present
  1 surviving seat as a council result, and never treat silence as agreement.

## 5. Cluster by mechanism, then anonymize

Before critique, the chair:

1. **Clusters by underlying creative mechanism, not phrasing.** Same trick, different adjectives =
   one mechanism. Collapse echoes from the same model family into one root and log the count;
   repeated phrasing is never consensus or independent validation.
2. **Shuffles and anonymizes** survivors as `Concept A`, `Concept B`, ... Strip seat, model, and
   lens labels so the critic judges mechanisms only.
3. Sends the critique seat (`seatRound: "critique"`, fresh context) only the compact brief,
   anonymized cards, and a <= 200-word running summary — never raw transcripts.

## 6. Critique and falsification (Full Council only)

The critique seat (see `oc-creative-critique`) applies hard gates, soft bands
(`supported | partial | weak | unknown`, never decimal scores), the anti-cliché logo-swap test,
and decisive falsification of the lead against the simplest strong alternative. Preserve minority
dissent. **Stop rules (hard cap 2 rounds):** stop if echo share is high, novelty is diminishing,
or a clear Pareto frontier has emerged. Do not run a third round to chase consensus.

## 7. Synthesis into `concepts.md`, then `storyboard.md`

Write `projects/YYYY-MM-DD-slug/concepts.md` with a Pareto frontier: aim for 3-5 surviving mechanisms; list fewer rather than
padding with a dominated concept. Include a Hybrid row only when critique proposed
that specific blend. Record recommendation/hybrid and why it is non-dominated, comparison matrix (hard gates + soft bands),
strongest rejected concept and why, preserved minority dissent, open questions, participating
seat labels/lenses/bare models, distinct-model count, and collapsed echo count. When concepts get
visual mockups, name alternatives with matching clean stems (`concept-a.*`, `concept-b.*`) so
they pair for comparison.

**Karşı Görüş / Riskler (Dissent & Risks):** every synthesis carries this explicit block: the
strongest case against the recommendation, the assumption that would break it, and open risks.
Quote the critique's falsification as stated; never smooth it into consensus. If there was no
dissent or no critique round, say so instead of leaving the block out.

**Council ID:** each seat result from `oc_delegate` ends with `Council ID: council-...`. Stamp
`<!-- oc-council: <councilId> -->` on line 1 of `concepts.md`, so Creative Lab ties the document to
this council and never to another session's. Copy the returned ID exactly; never invent one.

**Durability:** before a new council in the same campaign overwrites
`projects/YYYY-MM-DD-slug/concepts.md`, archive the existing `concepts.md` to
`projects/YYYY-MM-DD-slug/concepts-YYYY-MM-DD-HHmmss.md` (add an optional `-2` suffix if two
meetings finish in the same second) so same-minute council archives never collide and earlier
council syntheses remain visible in Creative Lab history.

**Pause for user selection (or blend)** unless the user asked to proceed straight through. Then
expand the chosen concept into `projects/YYYY-MM-DD-slug/storyboard.md` — beat-by-beat for video,
slide-by-slide for a carousel, or part-by-part for a series, always with a format-appropriate
opening — and hand off to production without duplicating production steps. Carry the chosen
concept's core mechanism, its opening promise -> proof/payoff function, and its concrete
visual/audio intent intact into `storyboard.md` for specialist execution. Give every
storyboard beat/row an `Owner` (specialist function — e.g. coordinator, researcher, visual
specialist, video specialist, reviewer) so the approved concept transfers into concrete
scene/design/edit instructions without losing its mechanism or visual intent; `Owner` names a
function, never a person or a tool.

Copy-pasteable templates: `references/council-templates.md` (load on demand).
