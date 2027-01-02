# Editorial shotcraft, animation and continuity

Use for meaningful moving-image sequences in any format. This reference owns editorial motion
decisions, not renderer APIs. Read the actual upstream HyperFrames story, film, motion, character,
data, vertical or review reference for the chosen work; MakeMyClip editor references for footage
and captions; Krita concept/animation skills for drawn sequences. Use existing shotcraft-motion-
recipes.md when an effect/transition is needed, not as an obligatory catalogue of movements. When a
reusable transition, overlay, chart, or map primitive fits, optionally check `hyperframes-registry`
(`hyperframes catalog --query "<English>" --json` offline + on-demand `add --no-clipboard --json`,
falling back cleanly when offline or CDN-bound); bespoke motion stays first-class. For interactive
HTML slide decks rather than timed video, use `slideshow` (self-contained offline HTML +
`hyperframes check --json` + `snapshot --at`; never `render` to MP4 or run background `present`).

## Turn the sequence into shots

Do not start rendering until the actual narrative or visual mechanism is understood. If missing
writing is an upstream dependency, obtain it; if the request is pure visual editing, organize
existing shots without inventing narration. In direct mode make a compact beat plan within scope.
Map each beat to a shot or held composition. Identify what the viewer must see/hear/understand,
what was true at entry, what changes, and what is left for the next shot. Use scene length for
meaning: orient, watch the action, understand the result, react, absorb.

| Shot purpose | Options / decisions |
|---|---|
| Orient | Wide or clear contextual frame, natural narrator/label if needed; enough spatial or topic identity |
| Show action | Medium with visible hands/props/action; cut on a relevant action, not across missing step |
| Detail | Close shot of feature, hand, expression, label, UI control; viewer has context first |
| Explain | Diagram, demonstration, highlight, compare, repeated view for comprehension; show what narration names |
| Emotion | Reaction, held gaze, framing/scale/light/ambient sound; pause before or after turn |
| Move through place/time | Geography, chronological or thematic bridge; match direction unless change is intentional |
| Resolve | Show outcome or reaction, hold for intended understanding; only show action prompt when needed |

For narrative scenes use continuity of position, direction/eyeline, object state, light and
character silhouette. Deliberate shot-scale variation (establishing / medium / close / detail) is a
core storytelling tool when a sequence benefits from progression, never a mandatory fixed-lens
formula — purposeful holds and minimalist single-frame takes remain valid. Camera movement, zoom,
cuts, kinetic type and transitions are choices.
Keep visual **grade and plate cohesion** across cuts per `look.md` and reject stock plates or clips
carrying unrelated third-party logos or watermarks (`real-visual-sourcing.md`). Use a **single
caption channel**: never stack duplicate upper title strips that repeat lower-third subtitles.
A match cut, J/L-cut, visual rhyme, dissolve, fixed frame, time jump or silence can serve this
relationship. A flashy transition that obscures the next action is worse than a cut.
When rhythmic music is central use local beat analysis; for speech or quiet storytelling the unit
is a phrase, pause, action or reaction, not automatically the beat grid. Don't leave a dialogue
line unnaturally cut solely to hit a beat.

- **The meaningful subject carries the action.** After entrances land, if only drift or waiting
  remains, rework the material or event instead of animating wrappers or accents to fake life.
  Reading holds and intentional rests are still deliberate pacing.
- **Hand over the focal point at each seam.** Carry the viewer's attention across the cut or
  transition. In wipes, masks and expanding-shape reveals, inspect partial-cover frames: the outgoing
  scene must not vanish early, nor the incoming one peek prematurely.
- **The camera must not swallow subject motion.** Establish a readable framing, perform the action,
  then reframe. In a multi-element relay, the outgoing element visibly yields focus before the next
  claims it.
- **Hold the grammar, vary with content.** Keep graphic, typographic and motion grammar consistent;
  vary density, scale, depth, intensity and pause length as the content needs. Variety is not a quota.

## Narrated documentary and cinematic sequences

- **One visual focal hero per narration line.** Supporting elements stay subordinate.
- **Sync to the word, not the sentence start.** Land the reveal, cut or motion hit on the spoken
  keyword's timestamp from the cached word timing of the actual voice track.
- **Pace the camera or board by beats.** Start pans, zooms and moves when the idea changes. Keep
  heavy hits and booms rare, and let a quiet beat or music break mark a section turn.
- **Check the beat table before rendering:** chronology is right, spoken numbers are easy to follow,
  each beat names its focal item, and on-screen graphics do not retype the whole narration (required
  captions still match the speech).
- **Label recreations.** A code-drawn document, map, chart or archival reconstruction standing in
  for unavailable footage is visibly marked as a recreation and quotes only verified wording. Never
  present it as documentary evidence.

## Character animation on local tools

- Make a small model sheet or stable reference for a recurring character: shape, face, costume,
  size relative to props, distinctive features, expression range; reuse layers/assets.
- Block key poses first. Establish readable silhouette and weight, show contact/anticipation,
  action, follow-through or held reaction as needed. Check fingers/limbs/face and prop connection
  unless deliberate stylization. Limited animation or a held drawing may be excellent; no
  requirement to simulate a full 3D film or force arbitrary frame counts.
- Build the simplest animatic that checks story: low-cost thumbnails/rough shots + actual dialogue
  or temporary timing, then refine the specific character and action gaps. For speech, use feasible
  mouth/gesture timing if requested; do not claim accurate lip sync unless verified. A narrator can
  carry unseen context but should not describe every visible movement redundantly.
- Maintain scene geography. A character approaching from one side, then looking at another, needs
  plausible eyeline. Prop appearance/disappearance and hand placement should track action.
- Inspect transitions and before/after poses as well as still frames; fix the source character or
  composition before the final encode.

## Timing and sound

Use the measured TTS duration (or actual source speech); assign holds where the
viewer must read, compare or react; preserve intentional rests. If explanation is overloaded,
send the text to its owner for rewrite or expand within the requested duration; add no
unsolicited post-synthesis speed-up or slow-down in HyperFrames, MakeMyClip or FFmpeg. Follow the parent skill's persuasive/music-led and editorial sound defaults. Speech or ambient-only mix may be the intended sound; license all audio. A silent
piece is not a missing voice stream unless spoken narration was part of the brief or intended plan.
Choose camera/framing for vertical, horizontal, square or other delivery, with re-composed
subjects, caption-safe areas and readable labels. For sound-off content, preserve sufficient
visual or caption context without duplicating the prose via giant headlines.

Shape a key graphic or type action as one phrase, using preparation, travel, contact,
follow-through and rest only as the action warrants. Time the main action, secondary response and
copy together. Retune easing in playback for each move's distance and object size rather than reusing
one curve blindly.

## Editorial pass before full render

View the sequence in order, including actual spoken lines if applicable. Ask what a first-time
viewer would infer at each boundary. Inspect action continuity, text-reading window, emotional
turn and clean ending. For a long or complex job a rough animatic/preview pays for itself; for a
one-cut trim the single preview suffices. Reuse existing local previews, not new tooling.
Stills cannot prove motion feel: judge pacing, smoothness and sync at real playback speed, testing
the riskiest passage first. If real-time playback is unavailable, report motion feel as unverified.
A rendered clip with perfect codec, beat sync and legible titles can still fail when a prerequisite
or narrative action is missing. Fix that at the script/storyboard/source, not with effects.
