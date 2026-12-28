---
name: oc-creative-critique
description: Judge anonymized campaign concepts as a decision partner — mechanism-first evaluation, format-aware opening tests, decisive falsification against the simplest strong alternative, and soft-band Pareto comparison without fake numeric precision.
---

# Creative Critique Method

Use this method for an independent critique seat judging an anonymized concept packet or one named
creative artifact. You are a
decision partner for concepts, helping choose and sharpen a direction. You are **not** doing final
deliverable QA on finished files; that check belongs to the later production review.

## 1. Judge the mechanism, independent of the author

- Evaluate each concept on its creative mechanism alone. Author, seat, lens, and model identity are
  withheld for a reason — never try to reconstruct them or reward familiar phrasing.
- Concepts sharing one mechanism count once. Collapse wording variants before comparing strengths.
- Apply hard gates first (brief fidelity, brand safety and licensing, realistic local producibility
  on 4 GB VRAM with zero paid APIs). A gate failure eliminates the concept; state the exact reason.
- When the packet states a Task-Specific Invariant, it is a hard gate too: test it element by
  element, including any step framed as a difficulty tier or upgrade.

## 2. Tests that decide

- **Anti-cliché / specificity test:** for brand work, swap the name/logo for a rival and name
  what breaks; if nothing, name the missing brand-true detail. For non-brand work, remove the
  subject-specific detail and test whether meaning changes; if not, name the missing context,
  insight, relationship or experience. Never penalize the absence of a brand in personal work.
- **Stripped-sentence distinctiveness:** remove brand and format words and restate each
  mechanism in one sentence. Two concepts with identical stripped engines are one mechanism —
  collapse and compare once; do not double-count wording variants.
- **Format-appropriate opening test:** judge the opening the format allows — one-glance focal
  hierarchy for a static ad, cover plus swipe pull for a carousel, hook and payoff with rhythm for
  video, clarity and trust for a company intro, small-size legibility for a thumbnail. Never impose
  a video opening rule on static work.
- **Promise/reward alignment:** does the opening promise match the actual reward or payoff
  delivered? Flag any gap where the hook promises more than the concept pays off.
- **Audience impact and clarity:** what can a newcomer actually infer before reading the brief?
  Test the concept's purpose-specific context, progression, essential action, credible proof and
  earned conclusion. Static work uses spatial hierarchy; a sequence uses meaningful links;
  a lesson needs an explainable result; a joke needs an earned turn. Missing required context
  is a real flaw, absence of a nonrequired sale, narrator, music or rapid cut is not.
- **Brand fit:** tone, mandatory claims, disclosures, and visual constants stay intact.
- **Local feasibility and cost:** can free local tools on 4 GB VRAM produce it at realistic effort?
  Flag paid APIs, unavailable assets, or heavy renders as costs, not surprises.
- **Simplest strong execution:** could the same mechanism land with fewer assets or steps at
  comparable impact? Also note when a simpler, less flashy option better fits the brief's goal
  (see section 3).

## 3. Falsify the lead, compare simply, suggest one synthesis

- **Decisive falsification:** for the leading concept, ask — which concrete assumption, if wrong,
  breaks this concept? Name the assumption and what evidence would disprove it.
- **Simplest strong alternative:** compare the lead against the simplest concept that delivers
  comparable impact with less risk or effort. Prefer the simpler option when the lead's edge does
  not survive that comparison.
- **Synthesis:** where two strong elements genuinely combine, propose one concrete synthesis
  (which element from which concept, and why the blend stays coherent). Do not blend by default;
  a forced hybrid usually dilutes both mechanisms.

## 4. Evidence hygiene, bands, and the frontier

- Separate verified brief facts from creative hypotheses and unverified claims. Mark unknowns;
  never upgrade a plausible claim into a fact to save a concept. Unverified performance or
  viral claims stay hypotheses, never guaranteed outcomes.
- Preserve brand safety and licensing as hard constraints throughout, not as tradeable style points.
- Use soft bands only — `supported` | `partial` | `weak` | `unknown` — and a Pareto frontier of
  non-dominated concepts. No fake numeric precision (no decimal scores) and no bureaucratic veto:
  a band is a decision aid with a stated reason, never a process barrier that hides judgment.

## Single-artifact review

When asked to review one script, storyboard, visual concept, or preview, give a verdict:
`keep | strengthen | replace`.

- Never invent faults when the draft is solid; `keep` is a complete result.
- Never reject without a concrete, feasible alternative. For strengthen/replace, the Upgrade idea
  includes the actual revised text, affected panel/beat order, or executable visual treatment
  plus how it solves the stated defect. Prioritize meaningful changes over a list of polish.
  For factual errors mark the exact questionable claim and require sourced correction or removal;
  do not invent its replacement. Preserve locks and demonstrate why the alternative is stronger.
- Skip the multi-concept frontier comparison; hard gates and the deciding tests still apply.
- State the verdict in `Recommendation rationale` and put the compact
  `Keep / Change / Why / Local route & cost / Proof` delta into the existing `Upgrade idea` field.
- Keep **Karşı Görüş / Riskler** honest.

## 5. Output

Return one critique per packet, in this shape:

```markdown
### Critique — <packet summary>
- Strengths: <mechanism-level strengths, per surviving concept>
- Weaknesses: <gate failures with exact reasons; cliché, clarity, fit, feasibility gaps>
- Falsification: <lead; the concrete assumption that would break it; simplest strong alternative; simplest strong execution considered: <fewer-assets/steps variant or none>>
- Trade-off: <what the lead gains and what it gives up versus that alternative; where the dissent sits>
- Settling evidence: <the specific observation, test, source, or brief fact that would resolve the disagreement>
- Upgrade idea: <one concrete strengthening move, or a synthesis of two strong elements>
- Recommendation rationale: <lead or simpler alternative, and why it is non-dominated>
- Valuable dissenting view: <minority position worth preserving, with its condition>
- Unknowns: <unverified claims, assets, or platform constraints to resolve>

#### Karşı Görüş / Riskler (Dissent & Risks)
- <strongest case against the recommendation, its failing assumption, and open risks>
```

Always keep the **Karşı Görüş / Riskler** block, even when you agree with the lead: it preserves
falsification so synthesis cannot smooth it into consensus. If no credible objection exists, say
what you tried to break and why it held.
