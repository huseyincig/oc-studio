# Source footage: semantic discovery, highlights and reference structure

Use for "find the best moments", clips/Shorts/Reels from long-form, reference video breakdown,
asset-led montage or a substantive edit from existing footage. Operate on authorized sources for
production. Public third-party viewability permits analysis, not downloading or reusing protected
media. Reuse the parent skill's one scene owner, one central transcript and existing local
measurement outputs; no new model, external service, cloud reverse tool or GPU requirement.

## 1. Inspect the entire accessible source, not the first attractive cut

Identify duration, source origin/rights, audio/visual access, available transcript, chapters and
the selection purpose (education, entertainment, product evidence, testimony, atmosphere,
narrative, performance, or explicit topical query). Use actual words and timestamps from
provided captions or the one central Whisper pass; verify uncertain words and timing against
the source. Do not transcribe again merely because another contributor received it.
Use existing PySceneDetect keyframes/scene map and relevant local HyperFrames measurements.
Cuts/pixel change, loudness and beats are mechanical signals, not semantic value.

Map the full accessible timeline into coherent topic/action units. On long files work through
manageable contiguous windows (e.g. 1-3 minutes), retaining preceding referents and the open
thought/action across boundaries. Use chapters as clues, not complete coverage. For a single
static talking-head shot use the transcript and periodic frames; for no-speech/visual events
inspect imagery across the full timeline, including holds and quiet action. For montage,
inspect subject, action and progression, not just motion peaks. Sample strategically, then
inspect promising intervals and adjacent context more closely, using the parent skill's
coarse-to-fine inspection budgets and transcript pairing. Record inspected ranges,
unobserved modality and actual gaps; a sparse contact sheet cannot prove absent action.
When the user asks for whole-source discovery, do not claim complete coverage of unseen spans.

For long or multi-take sources, derive a phrase-level reading view from the cached word-level JSON,
with no second transcription: one phrase per line (source, start-end, text), breaking at pauses of
0.5 s or more or at verified speaker changes. Never invent speaker labels. Keep the word timestamps
for exact edges.

## 2. Distinguish audience behavior from editorial strength

Evidence precedence depends on the question:
- Authorized owner analytics/export: actual retention/replay/engaged viewing for the named
  video and date range when accessible. Read metric definition; a spike may reflect confusion
  as well as interest. Corroborate by inspecting the interval and surrounding context.
- If a public Most Replayed/seek heatmap is visibly available, treat its relative peaks as
  clues only. Do not label them private retention percentages or exact view counts.
- Public chapters, comments and overall views may motivate inspection but cannot identify
  the most watched span by themselves.
- Without performance data use editorial selection: explicitly label the result
  "editorial strong candidates; no segment-level audience data available". No invented
  score, retention curve, or viral prediction. Query-relevance is different from salience.

## 3. Identify, test and rank candidates

For each unit ask: what distinct useful, surprising, moving, funny, visually demonstrable
or relevant point occurs here? Locate a meaningful opening, development and endpoint; those may
be words, action or evidence, not simply shot boundaries. Inspect prior/subsequent context.
Record compact candidate rows in existing research/scene notes (no mandatory new schema):
source path/URL + in/out timecodes, viewer value, exact key claim/action, needed prior context,
actual observed signals/limitations, vertical crop/audio feasibility and why keep/reject.

Hard reject or repair a misleading excerpt, unresolvable antecedent, missing qualifier, truncated
demonstration, incomplete punchline, clip with inaccessible essential modality, or unauthorized
material for edit. Preserve uncertainty, negation, conditions, speaker attribution and narrative
cause; never use jump cuts or manufactured reaction to distort meaning. Extend to capture the
necessary setup or add a truthful minimal context label if allowed and not misleading.
A self-contained visual event may qualify without any words. Avoid redundant near-identical clips.

Rank survivors with explicit judgments for task relevance, self-contained clarity, distinct
value/payoff, actual visual or spoken evidence, and feasibility for the requested format. Use
supported/partial/weak/unknown with reasons or a plain prioritized list; observed performance
can break appropriate ties but does not override truth. Aim at the requested count, deliver
fewer with explanation if the source has fewer valid choices. The default 20-55 s is only an
initial envelope (actual thought, format and user duration govern). Refine start/end around
complete clause, action and natural pauses; avoid black tails, mid-word cuts and false hooks.

**Grade cut points by pause.** A pause of 0.4 s or more is a clean cut candidate; 0.15-0.4 s is a
caution zone needing frame and audio inspection; under 0.15 s is a tight boundary, so move the edge.
On a speaker change, allow 0.4-0.6 s of air. Confirm tight edges with FFmpeg `silencedetect` (set
`noise` for the recording's room tone, for example `-35dB`, and `d` below the pause being checked).
These are practical starting values, not rigid cutoffs; the 80-120 ms breath pad still applies.

**A wordless gap is not necessarily empty.** Protect laughs, sighs, applause, gestures and physical
reaction tails after a punchline. Check both audio level and frames before trimming a non-speech gap.

**Choose takes beat by beat.** Group alternate takes by intended narrative beat and compare
completeness, verbal slips, delivery energy, framing/eyeline and audio consistency. Order the chosen
takes by narrative flow, not recording order; retake removal still passes the existing review gate.

| Synthetic source span | Observation | Decision |
|---|---|---|
| 00:00-00:30 | Intro and greeting, no distinct content | Reject unless user needs intro |
| 02:10-02:25 | Surprising quote, refers to "that number" | Not self-contained; inspect before/after |
| 02:02-02:42 | Defines number and limits, then explains consequence | Candidate if evidence/wording intact |
| 06:10-06:20 | Replay spike while host corrects confusing wording | Cue to inspect; not automatic best clip |
| 09:05-09:43 | Quiet continuous demonstration with visible result | Strong even with no cuts/loudness peak |
| 11:15-11:42 | Distinct complete answer; later correction changes meaning | Include correction or reject |
These are invented test intervals, not observed performance data.

## 4. Handoff and verify

For analysis-only give the actual candidate timecodes, explanation, evidence type and limitations.
For authorized editing route selected intervals into MakeMyClip (footage and speech editing)
or existing appropriate motion/FFmpeg flow; preserve original sources and exact time mapping.
Choose B-roll by semantic job: establish the actual location, show the named action/detail,
provide verifiable evidence, bridge time or support atmosphere. Do not insert a visually
similar stock clip that contradicts the speaker. Reframe from actual frames to keep relevant
people, hands, labels, controls and interaction visible; use purposeful pan/crop or layout/pad
if crop removes evidence. Generate/realign captions on the edited timeline; preview as a new
viewer (including mute where necessary), listen to transitions, verify source fidelity, and route
final technical/craft QA through existing ownership. One approved clip is preferable to padded
or misleading alternatives. Deliver requested real exported files, not just a proposed list.

## 5. Reverse-read a reference without guessing

If asked to learn from a reference, map subject, purpose and actual timecoded beats:
opening context/promise, demonstrated action/meaning, shot scale and framing, composition,
camera movement or object movement, type/layout hierarchy, palette/lighting, transitions,
motion cadence, speech and audio roles, payoff/hold. Distinguish visible/audio observations from
estimates or unavailable elements. Use local measure/cuts/frames/curve/energy/look/audio as
already available for authorized local material; for public reference inspect authorized view
only. Note what makes each decision useful, not just its name. Derive a transferable structural
recipe and rebuild with original/authorized copy, art, audio and shots. For user's own editable
material, preserve supplied locks and align to its actual timing/source; exact replication is
not guaranteed if source fonts, layers, voice or licensed media are unavailable.
