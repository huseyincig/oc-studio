---
name: oc-creative-lab
description: Chair independent-seat creative work on creative need or risk — Council for open or contested briefs, Enhance for weak or generic drafts and dull mechanisms, Review for one risky artifact; delegate ideation and critique seats via oc_delegate, enforce quorum and model distinctness, and hand off concepts.md, storyboard.md, or a compact delta; skipped when the direction is settled or the task is purely technical or mechanical.
---

# Creative Lab Council Method (Chair)

This method covers only the chair's job: deciding whether Creative Lab is needed, briefing
independent seats, protecting blindness, and synthesizing a shortlist for production. Seats are
hidden internal participants reached only through `oc_delegate`; they are not production
contributors. Production craft stays in the existing production workflow this method hands off to.

## 1. Choose the mode

Missing facts alone do not make a brief creatively open: resolve blocking facts first and carry the
remaining non-blocking gaps as `Unknowns:`. Creative Lab resolves creative openness, not missing
factual truth.

- **Skip:** the creative direction is settled, or the task is technical, mechanical, or a utility
  -> go straight to production: no seats, no delay. Never convene seats for execution details.
- **Enhance:** sharpen a kept core — a weak or generic draft, or a concrete brief with a dull
  mechanism -> 2 blind ideation seats. Paste the identical draft into both as shared brief input, never as a
  favourite idea, and split it explicitly: **Locked** (verified facts, user-chosen core) versus
  **Open** to challenge or replace.
- **Review:** one script, storyboard, visual concept, or preview with creative risk -> 1 fresh
  critique seat. It also works on the session model; never claim it as a multi-model council.
  At most 1 Review per artifact unless materially revised.
- **Fast Council (1 round):** 2-3 blind ideation seats, no critique round. Use when speed matters
  more than deep falsification, e.g. a shareable series needing many distinct angles quickly.
- **Full Council (max 2 rounds):** 3-4 blind ideation seats plus a fresh anonymized critique seat.
  Use for high-stakes campaign concepts, ad angles, brand launches, or contested direction.

**Review coverage:** choose the distinct unanswered review dimensions, then one fresh critique
seat plus only specialists needed to cover gaps the critique cannot reliably assess (for example
a claim/evidence or accessibility check). Group compatible dimensions into one scoped review where
it can verify them; default to no further specialists for a sufficient critique-only task.
Use independent formal QA where the user asks for it or the delivery gate requires it.
A prior review counts only when an independent reviewer performed it and its recorded hashes match the
current file bytes. Producer receipts save redundant probing; they never replace the reviewer's own
verdict or reduce QA depth (Technical/Fidelity/Craft/Impact). Do not commission a second review of the
same facts when such a review exists, or a review of the chair's review document. For wider multi-dimensional risks, expand only against a
named unresolved dimension. Do not reduce diverse independent ideation for Enhance or Council.
For Enhance of text only, judge the actual revised text, locks, comprehension, read-time and claims
in one scoped content pass; no media build or media QA.

**Mode guard (overrides Enhance):** Use Enhance only when the user wants to keep the existing core.
If they ask for independent or open exploration, or question that core, run a Fast or Full Council
without the prior draft, its examples, or its paths (including `storyboard.md`, earlier drafts, and
prior deliverables). Give only verified constraints and what failed. Calling a draft "not a
favourite" does not remove anchoring.

A concrete brief can still hide a weak idea: name the weakness with a concrete alternative, then
respect the user's choice. In every mode, mechanism comes before medium.
State the chosen mode and why before delegating. Keep campaign drafts inside
`projects/YYYY-MM-DD-slug/`, never in permanent brand memory.

## 2. One shared brief for every seat

Include purpose, target viewer's entry knowledge and intended exit experience; quote locked facts,
exact user constraints and what is open. For Enhance identify the precise shortcoming in the
kept draft and request independently authored replacement content in each card, not advice.
For Review provide the actual artifact or faithful permitted evidence and ask for a concrete fix
to each substantive flaw. For Council ask for executable alternative mechanisms, not production
tips. Research findings are sourced brief inputs, not a preferred concept; seats remain isolated.

Send every ideation seat the **identical** compact brief: objective, audience, mandatory claims,
channels and formats, approved assets, deadlines, and exact workspace paths. Add:

- **Hard Gates (pass/fail):** brief fidelity; brand safety and licensing; realistic producibility
  with free local tools on <= 4 GB VRAM hardware (no paid cloud generation).
- **Task-Specific Invariant** (optional Hard Gate; omit when there is none): If the objective
  contains a non-negotiable rule or exclusion, write it as one yes/no test that applies to every
  element, including harder tiers and upgrades. Do not turn your own taste into a gate.
- **Cliché Anti-Goals (mechanism-only ban):** name the 3-5 first obvious category clichés up
  front. A concept whose only engine is a named category cliché (or brief-forbidden/fabricated
  proof) is invalid, not merely lower-scored. A proven simple format (before/after,
  problem-solution, product demo, comparison) is not automatically invalid when execution adds
  a specific brand-true detail (brand work) or a subject-specific insight/turn (non-brand work) — judge the execution, not the format label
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
Seats cannot read `concepts.md` in either round: paste any needed summary into the brief. Ideation
seats cannot read `storyboard.md` either; a critique seat can, to Review it. For
project work, name exactly one project path (`projects/YYYY-MM-DD-slug/...`) in every seat prompt,
so council grouping never interleaves across projects.

## 3. Delegate independent seats via `oc_delegate`

Call each seat independently, in parallel, with its own bare model and temporary lens:

```text
oc_delegate {
  agent: "creative-lab-seat",
  seatModel: "<provider/model>",
  seatRound: "ideation",
  seatLens: "<temporary prompt angle>",
  seatLabel: "<chair tracking label, stripped before critique>",
  description: "<short seat assignment>",
  prompt: "<identical shared brief + gates + anti-goals>"
}
```

If an optional `global.creativeLab.models` pool is configured, draw `seatModel` values from it;
otherwise use configured, available models. Each ideation seat returns Idea Cards (see
`oc-creative-ideation`). Review uses the same call with `seatRound: "critique"` and the artifact
pasted or named in the prompt.

Pick lenses per brief: dramaturgy/humor, visual storytelling, audience clarity, proof/persuasion,
anti-cliché differentiation, local feasibility, cultural/bilingual tone, strongest counter-case.
A lens is a temporary prompt angle for one pass, never tied to a fixed model.

## 4. Distinctness, fresh critique context, and quorum

- **Bare-model distinctness:** count distinct bare `seatModel` values before spawning. If fewer
  than 2 distinct models will run, use the single-model divergent path: one pass generating
  divergent mechanisms across lenses, labelled single-model ideation. Never claim a multi-model
  council, and never spawn same-model copies to simulate one.
  With fewer than 2 distinct usable council models, Enhance and both Councils do not call
  `creative-lab-seat` or pass seat-only skills (`oc-creative-ideation`/`oc-creative-critique`) to
  production roles: delegate that pass directly to a production specialist (e.g. the copy or
  strategy specialist) with its own production skill and label the output `single-model ideation`.
  Review still runs on the session model.
- **Fresh critique context:** the critique seat is a new context that was not an ideation seat,
  preferring a distinct model from the ideation seats where one is available.
- **Quorum:** Council and Enhance synthesis requires usable cards from at least 2 ideation seats.
  Retry a failed or empty seat once as a fresh call (omit `sessionID`; every council seat starts a new session); if still below 2, report that and offer the labelled
  single-model path. Never present 1 surviving seat as a council result, and never treat silence
  as agreement. A failed Review seat is also retried once, then reported.
- **Vision pre-check (visual artifacts):** when `Review` or `Enhance` evaluates a visual artifact
  (image, storyboard visual, or rendered frame), assign only vision-capable `seatModel`s; if none is
  available, record visual criteria as `unknown` and never let a text-only seat fabricate pixel
  observations.

## 5. Cluster by mechanism, then anonymize

Before critique, the chair:

1. **Clusters by underlying creative mechanism, not phrasing.** Same trick, different adjectives =
   one mechanism. Collapse echoes from the same model family into one root and log the count;
   repeated phrasing is never consensus or independent validation.
2. **Shuffles and anonymizes** survivors as `Concept A`, `Concept B`, ... Strip seat, model, and
   lens labels so the critic judges mechanisms only.
3. Sends the critique seat (`seatRound: "critique"`, fresh context) only the compact brief,
   anonymized cards, and a <= 200-word running summary — never raw transcripts.

## 6. Critique and falsification (Full Council and Review)

Review judges one artifact with a `keep | strengthen | replace` verdict. The critique seat (see `oc-creative-critique`) applies hard gates, soft bands
(`supported | partial | weak | unknown`, never decimal scores), the appropriate brand-swap or non-brand specificity test,
and decisive falsification of the lead against the simplest strong alternative. Preserve minority
dissent. **Stop rules (hard cap 2 rounds):** stop if echo share is high, novelty is diminishing,
or a clear Pareto frontier has emerged. Do not run a third round to chase consensus.

## 7. Synthesis into `concepts.md`, then `storyboard.md`

**Final check (every mode):** immediately before writing `concepts.md` or presenting:

> Check each surviving element against the gates and remove or replace failures. Record one line:
> `Gate check: <removed or replaced element and reason | no failures>`. Say so if any seat saw a
> prior draft.

Seat samples are illustrative unless the user supplied or approved them. When production must select
items, state the selection rule and mark only the open items. An approved storyboard is the spec.

For open Council choices, write `projects/YYYY-MM-DD-slug/concepts.md` with a Pareto frontier: aim for 3-5 surviving mechanisms; list fewer rather than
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

**Enhance and Review handoff:** the chair must convert the strongest allowed contributions into
a coherent, usable improvement (revised actual lines/panels/beats, visual treatment, editorial
order or decision), with provenance to the chosen anonymized cards/critique and the exact
scope kept. Do not merely concatenate ideas or return suggestions when the user requested
an improved artifact. Compare the revised version to the original aim and locks; test the
critic's strongest objection. If Review found no material fault, keep the artifact. If the user
asked for critique only, return the concrete recommendations without applying changes.
For production, delegate the revised content or exact change instructions to the existing owner;
do not make a second council or claim rendered improvement without verification. Pass on the compact delta
`Keep / Change / Why / Local route & cost / Proof`. Archive and restamp `concepts.md` only when the
core concept itself changes. A Review never restamps `concepts.md`. Execution-only deltas update
the affected `storyboard.md` beats only when changes are authorized; a one-off task with no project carries the delta directly in
the specialist assignment.

**Council ID:** each seat result from `oc_delegate` ends with `Council ID: council-...`. When
writing a synthesis from an actual Council or Enhance seat run, stamp
`<!-- oc-council: <councilId> -->` on line 1 of `concepts.md`, so Creative Lab ties the document to
this council and never to another session's. Copy the returned ID exactly; never invent one. The single-model route has no council ID or stamp; deliver the labelled result or authorized delta through the ordinary brief/assignment.

**Durability:** before a new council in the same campaign overwrites
`projects/YYYY-MM-DD-slug/concepts.md`, archive the existing `concepts.md` to
`projects/YYYY-MM-DD-slug/concepts-YYYY-MM-DD-HHmmss.md` (add an optional `-2` suffix if two
meetings finish in the same second) so same-minute council archives never collide and earlier
council syntheses remain visible in Creative Lab history.

**For an unresolved Council choice only, pause for user selection (or blend)** unless the user asked to proceed straight through or delegated the choice ("you decide"); then choose the recommendation and proceed within locks. Then
where sequential production requires a storyboard, expand the chosen concept into `projects/YYYY-MM-DD-slug/storyboard.md` — beat-by-beat for video,
slide-by-slide for a carousel, or part-by-part for a series, always with a format-appropriate
opening — and hand off to production without duplicating production steps. Carry the chosen
concept's core mechanism, its opening promise -> proof/payoff function (or equivalent question/progress/resolution for noncommercial work), and its concrete
visual/audio intent intact into `storyboard.md` for specialist execution. Give every
storyboard beat/row an `Owner` (specialist function — e.g. coordinator, researcher, visual
specialist, video specialist, reviewer) so the approved concept transfers into concrete
scene/design/edit instructions without losing its mechanism or visual intent; `Owner` names a
function, never a person or a tool.

Copy-pasteable templates: `references/council-templates.md` (load on demand).
