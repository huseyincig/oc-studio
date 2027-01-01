---
name: oc-voiceover-captions
description: Use for Turkish, English, German, or French narration, voiceover, character dialogue, synced Reels/Shorts captions, and audio validation. Routes Turkish to seslen-tts and English/German/French to piper-tts, with a timing contract, central whisper.cpp alignment, 9:16 caption safe zones, a caption leak gate, single-owner loudness, licensing and AI-voice disclosure, and FFmpeg/HyperFrames/MakeMyClip handoff.
---

# Voiceover and Synced Captions Method

Use this method whenever a deliverable needs spoken voiceover, narration, character dialogue, or
captions synced to speech. It is role-agnostic and local-first: keep the stack light for CPU or
<=4 GB VRAM machines, and hand the finished audio and caption files to HyperFrames, MakeMyClip
Editor, or `oc-ffmpeg-production`.

**Spoken-video rule:** when a brief requests spoken narration, voiceover Reels/Shorts, or talking
captions (unless silent video is explicitly requested), execute the applicable chain in §4 — existing speech or TTS for missing authored lines ->
required caption alignment -> editorial timing (local beat sync where music-driven) -> appropriate mix (duck
any bed under speech) -> `ffprobe` QC. Never deliver an accidentally silent "spoken" video.

**Audio-only work:** for a requested standalone voice track, podcast excerpt or audio spot, author
or preserve the literal spoken content, fit voice/pauses/ambience, edit the real source or synthesize
only missing planned speech. Use existing FFmpeg mixing/encoding and one loudness owner; deliver
the requested audio container, not a compulsory video. Captions are a separate transcript/SRT
only when requested or needed for a downstream visual asset. Check actual audio, duration, speech
intelligibility and tail; no video frame, 9:16 or visual hook requirement.

**Engine direction (read the one that matches the language before casting):**

- Turkish: [`references/seslen-turkish-direction.md`](references/seslen-turkish-direction.md) —
  voices, tones, styles, CLI and Python API, pronunciation repair.
- English, German, French: [`references/piper-multilingual-direction.md`](references/piper-multilingual-direction.md)
  — pinned voices, casting, CLI, text preparation, voice licenses.

## Voiceover Performance & Timing Contract

Applies to every engine and to every later edit, mix or render step:

1. **Tone and speed are independent.** Choosing an emotion, tone or style never changes speaking
   speed: `seslen-tts` (`-t`/`-u` vs `--hiz`) and `piper-tts` (voice/speaker choice vs
   `--length-scale`). Never pass an explicit speed flag because of tone or style: omit `--hiz`
   (including `hiz=1.0`, which overrides a style's own natural tempo) and omit `--length-scale`
   unless the user explicitly asks for faster or slower speech.
2. **Energetic is not faster.** Lively or promotional delivery comes from wording, phrasing,
   voice/tone selection and visual pacing, never from an automatic speed-up.
3. **Default rate.** Keep each engine's default natural speaking rate (`1.0x`, default `--hiz`,
   default `--length-scale`) unless the user explicitly asks for faster or slower speech.
4. **No second-pass speed shift.** Never apply FFmpeg `atempo`, MakeMyClip speed/time-stretch or
   HyperFrames `playbackRate`/time-stretch to synthesized TTS audio unless the user explicitly
   requested a speed change. The same applies to unsolicited pitch shifting.
5. **Measured duration leads.** Synthesize, measure the real duration (`ffprobe`), then build scene
   and video timing from it. When copy overflows a fixed duration and editing is allowed, rewrite
   or trim the editable text with its meaning preserved, or split/extend within the allowed scope;
   never accelerate the voice. If neither text nor duration may change, report the conflict.
6. **Upstream tolerance is not permission.** HyperFrames upstream's `0.85x–1.15x` speech-rate
   tolerance is not permission to automatically speed up or slow down synthesized speech.
7. **Audition and honest listening status.** Audition risky terms (names, acronyms, numbers, units,
   versions, dates, foreign words) and, for long narration, a representative sample. Verify with
   `ffprobe` plus one Whisper transcript and offer the clip to the user. Technical verification
   (`ffprobe`, loudness, decode, Whisper transcript) is never auditory performance verification.
   When listening cannot be performed, including audio-only work, report
   `Listening check: NOT_RUN`. In OpenCode Desktop, present finished or audition audio clips with
   `oc_studio_preview { path, mode: "studio" }` (native audio player) rather than `open_file`, which
   is only for when Studio Preview is unavailable.

## 1. Two-engine routing

| Language | Engine | Voices |
| --- | --- | --- |
| Turkish (`tr`) | `seslen-tts`, exclusively | Installed Seslen voices |
| English (`en`), German (`de`), French (`fr`) | `piper-tts`, exclusively | Doctor-pinned, commercial-clean ONNX voices |
| Any other language | **Explicit blocker** | See below |

- **Turkish:** use `seslen-tts` when `oc_doctor` reports it installed (doctor target "seslen-tts").
- **English, German, French:** use `piper-tts` when `oc_doctor` reports it installed (doctor
  target "piper-tts"). A full setup installs both; use one only when the route needs speech.
- **Unsupported language:** say so and offer a recorded human stem, silent captions, adding a
  reviewed pinned voice, or a paid cloud TTS that the user explicitly approves (vendor, voice, cost).
- **Never silently fall back** to any other engine or cloud API. Paid cloud TTS (Azure AI Speech,
  ElevenLabs) is strictly opt-in, including for supported languages.
- **Offline by design:** `oc_doctor_apply` installs engines and installs or pre-warms voices;
  synthesis then runs offline. A missing engine or voice is a blocker to report — never download an
  unpinned model mid-production.

For authored speech, use the script's speaker, tone, language, phrasing, and pauses; a script's
pace note shapes wording and pauses, not engine speed, unless the user explicitly asked for a
different rate. Audition a short real sample before committing to a long render; check names,
numbers, acronym pronunciation, speaker distinction, natural stress and sentence breaks. Measure
actual voice duration (not text-only estimates) against each beat; when it does not fit, follow the
timing contract above. Keep comprehension holds and do not animate lip-sync without verifying it.
Preserve clean speech and room tone; select licensed music/SFX when the direction calls for them.
No engine is assumed to support arbitrary emotional control or voice cloning.

Follow the `/oc-doctor` / `oc_doctor` report directive for installs; never install any other engine
without approval. Python engines live in isolated managed venvs only — never global system Python and
never the Python bundled with GIMP or Krita, which can break the host applications and their MCP
bridges. **Production language preferences** are a setup optimization, never a restriction: for a
different supported language, verify the existing engine and report missing dependencies to the coordinator for the authorized `oc_doctor_apply` flow (direct mode follows that flow). Never re-ask preferences or reinstall existing tools.

## 2. Pre-synthesis text preparation (both engines)

Always separate the visible copy from the spoken copy:

```bash
node "<skill-dir>/scripts/prepare-tts-text.mjs" script.txt --lang <tr|en|de|fr> --out vo \
  --map brand/pronunciation.json --python "<managed venv python>" \
  --cmudict "<cmudict path from oc_doctor>"   # --python and --cmudict apply to Turkish only
```

- For `tr` the helper also handles versions, CamelCase and foreign terms. For `en`, `de` and `fr` it
  only strips studio tags and applies explicit `--map` entries: it does not expand numbers, dates,
  currency or abbreviations (see the Piper reference).

- `vo.caption.txt` is the frozen, approved display text (`caption.txt`). `vo.tts.txt` is the spoken
  copy (`spoken.txt`): speech only, never used as caption, cover, or description copy.
- Never globally rewrite the original copy. Never hand-build large pronunciation dictionaries in
  context, and never call external APIs or LLMs to normalize a script.
- **Foreign-term & brand pronunciation gate (Turkish):** before synthesizing Turkish speech, scan
  the script (and `prepare-tts-text.mjs` `unresolvedTerms`) for foreign loanwords, acronyms, and
  brand/product names (for example `resort`, `WhatsApp`, `CTA`, foreign brand/project names). When
  any such term needs an explicit Turkish reading (e.g. `"resort": "rizort"`), write those entries
  into `brand/pronunciation.json` (persistent brand terms) or `projects/<slug>/pronunciation.json`
  (campaign-specific terms) **before** running `seslen-tts` and pass `--map`; when both exist, pass brand first and project second (later keys win); omit `--map` only
  when no map file is needed or present. Still never hand-build huge dictionaries or send
  confidential codenames to third parties without user approval.
- Research only the terms reported in `unresolvedTerms`. Even a single confidential client or brand
  codename in `unresolvedTerms` requires user approval before looking it up on an external
  third-party service; never send confidential full scripts to third parties.
- Inline studio tags such as `[yavaş]`, `[duraklama 1.5]`, or `[neşeli]` are not engine syntax and
  get spoken aloud if not stripped; the helper strips them. Use punctuation for natural pauses.
- **Boundary breath padding (no clipped syllables):** avoid splitting every line unnecessarily;
  when assembling line-based TTS clips, never apply aggressive `silenceremove` or tight `atrim`
  that swallows opening or closing syllables. Keep a short natural breath/tail pad (~80–120 ms) or
  soft fade at each clip boundary.
- **Audio joins:** cut on word boundaries. Join clips with a ~30 ms fade-out then fade-in that do not
  overlap, inside the breath pad; never use overlapping crossfades, which shorten spoken duration and
  desync captions.

Then synthesize the spoken copy with the exact CLI path reported by `oc_doctor`, so an unmanaged
copy on `PATH` cannot shadow the verified install:

```bash
# Turkish
"<seslen-tts path from oc_doctor>" -d vo.tts.txt -s nehir -o vo_raw.wav
# English / German / French
"<piper path from oc_doctor>" -m "<voicesDir>/<voice>.onnx" -i vo.tts.txt -f vo_raw.wav
```

On compact or low-RAM machines run one synthesis at a time, add `--denetimsiz` for Seslen, and
report an explicit blocker if memory is insufficient. Keep the raw WAV separate from the final mix.

## 3. Caption design, timing, safe zones, and the leak gate

Captions are part of the picture. Design them for muted phone viewing and update them in sync with
each spoken phrase.

**Burned-in video captions (`ASS`/`SRT` on `1080x1920`)** use a video-specific clearance standard:
top ~150 px, bottom 260-320 px, right 180-240 px, left >= 96 px. This is **distinct** from static
9:16 story/Reels cover graphics (top 250 px, bottom 380 px, right 140 px, left 54 px); do not
merge the two standards.

- **Format:** deliver UTF-8 `.srt` or `.ass`, written without a BOM so diacritics and non-Latin
  scripts never garble in FFmpeg/libass. Name an installed font with verified coverage of the real
  caption copy (for example via `oc_fonts { action: "list", checkText: "<real copy>" }`).
- **Density:** 2-4 words per beat, maximum 2 lines. Break at phrase boundaries, not inside words
  or articles, and avoid awkward orphan trailing words (re-balance the line break). For long German
  compounds, re-break at phrase or compound boundaries.
- **Timing:** set starts and ends to spoken word boundaries; enforce **<= 20 characters/second**
  (roughly 1.0 s minimum for 1-2 short words, scaling up for longer beats), leave a small gap
  between beats, and never end mid-word.
- **Typography:** high-contrast bold sans-serif defaulting to clean **`BorderStyle=1`** crisp
  outline + soft drop shadow (white fill, dark outline, subtle shadow depth, optional single accent
  color for the active word via `\k`/`\kf` in `.ass`). Intentional styled graphic subtitle
  bars/cards remain valid when part of the art direction; avoid clunky default opaque boxes and
  duplicate stacked caption/title strips (single caption channel).

**Unified timing for both engines** (and for recorded audio): transcribe locally with the central
`whisper-cli` and cache the word timestamps. Use the single shared `ggml-small.bin` from
`oc_doctor`'s `whisper-model` item; never download a duplicate, and never use the English-only
`small.en` default of `hyperframes transcribe` for non-English audio.

```bash
ffmpeg -i vo_raw.wav -vn -ac 1 -ar 16000 -c:a pcm_s16le vo_16k.wav
whisper-cli -m "<whisper-model-path>" -f vo_16k.wav -l <lang> -ojf -osrt -sow
```

- **One alignment pass only:** run **at most ONE** Whisper alignment pass per audio track
  (`clip timeline transcribe` or central `whisper-cli` — never both on the same clip, never slice
  audio into sub-second chunks for repeated Whisper retries, and never plot PIL/matplotlib
  waveforms to hand-measure syllables). Correct minor ASR spelling errors directly in the
  transcript/SRT text and proceed straight to caption rendering.

**Caption leak gate (mandatory before burn-in):** timing tools transcribe what was *spoken*,
including any pronunciation respellings. Restore the exact cue text of every SRT cue from the frozen
`<base>.caption.txt`, then prove no phonetic spelling or engine marker survived:

```bash
node "<skill-dir>/scripts/prepare-tts-text.mjs" --check-srt <file.srt> --caption <base>.caption.txt
```

Fix every reported cue against the caption source and re-run the check; never burn in, describe,
or publish cue text taken directly from ASR output or the spoken copy.

## 4. Spoken-video execution and single-owner loudness

**Mandatory chain for spoken deliverables** (unless silent video is explicitly requested):

1. **Prepare speech:** preserve supplied audio; synthesize missing authored speech per §1-§2.
2. **Align required captions** from verified existing word timing or one central `whisper-cli` pass. For edited derivatives use the approved cut-specific caption text; restore cues, pass the §3 leak gate (text only, not timing), and verify actual timing and UTF-8 in applicable safe zones.
3. **Timing:** use actual voice phrases, action, silence and reaction holds; when a music-driven
   section calls for beat sync, run `hyperframes beats <audio> --json` locally and time the
   intended hits.
4. **Mix:** voiceover stem plus appropriate optional ambience, ducked music and/or subtle SFX; time
   music-driven hits to beats, other cues to action or speech, as audio elements in the HyperFrames
   composition or with FFmpeg `adelay` + `amix`. Source SFX from HyperFrames' bundled royalty-free
   assets, workspace/shared audio libraries, or subtle FFmpeg-synthesized cues when no file exists.
5. **QC:** check the final muxed deliverable, not only the raw WAV: `ffprobe` confirms stream and tail metadata; check measured non-silent signal, loudness, required cue timing and separate listening evidence (see §5).
6. **Multi-aspect consistency (e.g. 16:9 + 9:16):** when companion aspect ratios share a script,
   reuse the same `pronunciation.json`, voice casting, direction, and natural speaking speed (or
   the same approved stem); when a shorter cut uses trimmed copy, still apply the same
   `pronunciation.json` and verify every clip keeps complete, unclipped opening and closing
   syllables.

**Loudness targets:** -14 LUFS integrated by default for web, social, and YouTube, true peak
<= -1 dBTP. Use -16 LUFS only when a brief or destination platform explicitly specifies it.
Normalize exactly once:

| Production path | Sole loudness owner | Rule |
| --- | --- | --- |
| MakeMyClip timeline | MakeMyClip (-14 LUFS) | Hand off clean stems/mix; no second `loudnorm` |
| HyperFrames, standalone renders, final muxing | `oc-ffmpeg-production` two-pass `loudnorm` at the destination target | Only when the mix is not already normalized |

Prepare every voiceover as a clean, unnormalized stem before mixing: high-pass at 80 Hz
(`highpass=f=80`), light compression (for example
`acompressor=threshold=-18dB:ratio=3:attack=10:release=120`), and **-1.5 dBTP stem headroom** so
the single owner can land on target in one pass. Export stems at 48 kHz stereo PCM (48 kHz stereo
AAC 192 kbps on final delivery); resampling must not change tempo.

**Handoff:** pass the approved voice stem, any chosen music/ambience stem, gated caption file, and
relevant beat/word timing JSON to the HyperFrames composition, the MakeMyClip timeline (16 kHz WAV
+ cached word timestamps + `.srt` for transcript-driven edits), or `oc-ffmpeg-production` (ducking,
muxing, burn-in, encoding, `ffprobe` QC). Keep source scripts, `.caption.txt`, map files, raw WAV
and clean stems alongside the delivery so a wording or timing change does not require a full
re-render.

## 5. QA, verification, and the honesty rule

Inspect both metadata and rendered frames before delivery:

```bash
ffprobe -v error -show_entries format=duration:stream=codec_name,sample_rate,channels -of json mix_delivery.m4a
ffmpeg -i delivery.mp4 -af ebur128=peak=true -f null -
ffprobe -v error -show_entries format=duration:stream=codec_type,start_time,duration -of json delivery.mp4
ffmpeg -ss 00:00:02 -i delivery.mp4 -frames:v 1 glyph_check.png
```

| Check | Expected result |
| --- | --- |
| Audible voiceover | Real, non-silent voice stream aligned with the captions |
| Duration and tail | `ffprobe` start times aligned; voice ends cleanly, no clipped tail |
| Sync | Cue boundaries verified against word timestamps and spot-checked at cue frames |
| Codec | Requested container/codec; 48 kHz stereo AAC 192 kbps for social MP4 speech |
| Loudness | On the §4 destination target, <= -1 dBTP final; normalized once by the owner only |
| Glyphs | Every script character renders in burned-in frames with no boxes or garbling |
| Caption layout | 2-4 words/beat, max 2 lines, <= 20 chars/s, inside target safe zones (for 9:16, clear of the rail) |
| Leak gate | `--check-srt` passes against `<base>.caption.txt` before burn-in |

> **Honesty rule:** *A written WAV, `ffprobe` pass, loudness reading, clean decode or matching
> Whisper transcript is not auditory verification. If nobody listened to the audio, report
> `Listening check: NOT_RUN`.*

## 6. Licensing, disclosure, and delivery notes

- **Seslen:** code is MIT; voice weights are **CC BY-SA 4.0** (attribution / share-alike). Output
  audio is commercially usable; AI-voice disclosure is required and impersonation is not allowed.
  Honor share-alike terms for redistributed weights or lexicon data.
- **Piper:** `piper-tts` is GPL-3.0-or-later and runs as an external CLI process. Each pinned
  EN/DE/FR voice carries its own verified commercial-clean license and shipped `MODEL_CARD`;
  `de_DE-kerstin-medium` and `fr_FR-siwis-medium` require Hi-Fi TTS CC BY 4.0 attribution.
- **CMUdict:** BSD-2-Clause (`cmusphinx/cmudict`, Copyright 1993–2015 Carnegie Mellon University);
  keep its attribution with redistributed dictionary data.
- **AI-voice disclosure (delivery notes only — never on video):** record the AI-voice disclosure
  **strictly in delivery notes** (`ATTRIBUTION.md`, delivery report, or a separate platform
  description note for the user). **Never** burn, render, or speak any AI/model notice (such as
  "made with AI", "AI voice", or engine/model credits) onto video frames, end-cards, burned
  captions, or client visuals unless the user explicitly asks for on-screen text.
- **No impersonation:** never clone or imitate a real person's voice, or synthesize speech that
  implies a real person said something they did not say, without that person's explicit consent
  and a lawful basis. Third-party or cloned voices require documented consent.
- **Internal delivery notes only (never on screen):** record technical TTS engine, version, voice
  model ID, direction (tone/style/speaker), license, disclosure and QC results **strictly in
  internal delivery notes** (`ATTRIBUTION.md`, delivery notes, or the QA report; do not create a
  separate manifest file). Never print internal engine, CLI, or voice-model identifiers
  (`seslen-tts`, `piper-tts`, `fr_FR-siwis-medium`, `de_DE-kerstin-medium`, etc.) or unsolicited
  AI/model notices onto rendered video frames, end-cards, burned captions, or client visuals.

## Quality checklist

- Engine matches the language per §1; no silent fallback; missing engine or voice reported.
- Spoken copy prepared per §2 and used for synthesis, never raw script copy.
- Risky terms auditioned and verified; no unrequested speed flag or post-synthesis speed/pitch change.
- Low-RAM limits respected (`--denetimsiz` for Seslen, one synthesis at a time).
- Spoken-video chain executed end to end unless silent video was explicitly requested.
- Captions restored from `<base>.caption.txt`, leak gate passed, UTF-8 without BOM, <= 20 chars/s,
  max 2 lines, inside 9:16 safe zones; preview frames checked for glyphs and rail clearance.
- Raw WAV kept; final muxed deliverable on loudness target, normalized once; honest listening status
  (`NOT_RUN` when unlistened).
- Voice license, attribution, and AI-voice disclosure recorded in delivery notes only (never burned
  onto video frames, end-cards, captions, or client visuals unless explicitly requested), no
  impersonation, and any paid cloud voice explicitly opted in and approved.
