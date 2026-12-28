---
name: oc-voiceover-captions
description: Produce multilingual voiceover and synced Reels/Shorts captions with primary Turkish seslen-tts 0.3.18, doctor-managed edge-tts fallback, pronunciation-map preparation, central whisper.cpp alignment, 9:16 safe-zone caption design, a caption leak gate, single-owner loudness, licensing and AI-voice disclosure, and FFmpeg/HyperFrames/MakeMyClip handoff.
---

# Voiceover and Synced Captions Method

Use this method whenever a deliverable needs spoken voiceover, narration, or captions synced to
speech. It is role-agnostic and local-first: prefer engines already installed, keep the stack light
for CPU or <=4 GB VRAM machines, and hand the finished audio and caption files to HyperFrames,
MakeMyClip Editor, or `oc-ffmpeg-production`.

**Spoken-video rule:** when a brief requests spoken narration, voiceover Reels/Shorts, or talking
captions (unless silent video is explicitly requested), execute the full chain in §4 — TTS ->
caption alignment -> editorial timing (local beat sync where music-driven) -> appropriate mix (duck any bed under speech) -> `ffprobe` QC. Never deliver an
accidentally silent "spoken" video.

**Audio-only work:** for requested standalone voice track, podcast excerpt or audio spot, author
or preserve the literal spoken content, fit voice/pauses/ambience, edit the real source or synthesize
only missing planned speech. Use existing FFmpeg mixing/encoding and one loudness owner; deliver
the requested audio container, not a compulsory video. Captions are a separate transcript/SRT
only when requested or needed for a downstream visual asset. Check actual audio, duration, speech
intelligibility and tail; no video frame, 9:16 or visual hook requirement.

## Voiceover Performance & Timing Contract

Applies to every engine and to every later edit, mix or render step:

1. **Tone and speed are independent.** Choosing an emotion, tone or style never changes speaking
   speed: `seslen-tts` (`-t`/`-u` vs `--hiz`), `edge-tts` (voice choice vs `--rate`),
   and `hyperframes tts` (voice choice vs its speed setting).
2. **Energetic is not faster.** Lively or promotional delivery comes from wording, phrasing,
   voice/tone selection and visual pacing, never from an automatic speed-up.
3. **Default rate.** Keep each engine's default natural speaking rate (`1.0x`, default `--hiz`,
   default `--rate`) unless the user explicitly asks for faster or slower speech.
4. **No second-pass speed shift.** Never apply FFmpeg `atempo`, MakeMyClip speed/time-stretch or
   HyperFrames `playbackRate`/time-stretch to synthesized TTS audio unless the user explicitly
   requested a speed change.
5. **Measured duration leads.** Synthesize, measure the real duration (`ffprobe`), then build scene
   and video timing from it. When copy overflows a fixed duration and editing is allowed, rewrite
   or trim the editable text, or split/extend within the allowed scope; never accelerate the voice.
   If neither text nor duration may change, report the conflict.
6. **Upstream tolerance is not permission.** HyperFrames upstream's `0.85x–1.15x` speech-rate
   tolerance is not permission to automatically speed up or slow down synthesized speech.
7. **Honest listening status.** Technical verification (`ffprobe`, loudness, decode, Whisper
   transcript) is never auditory performance verification. When listening cannot be performed,
   including audio-only work, report `Listening check: NOT_RUN`.

## 1. Engine selection and the `seslen-tts 0.3.18` command block

For authored speech, use the script's speaker, tone, language, phrasing, and pauses; a script's
pace note shapes wording and pauses, not engine speed, unless the user explicitly asked for a
different rate. Choose and listen
to a short real sample before committing to a long render; check names, numbers, acronym
pronunciation, speaker distinction, natural stress and sentence breaks. Measure actual voice
duration (not text-only estimates) against each beat; when it does not fit, follow the timing
contract above. Keep comprehension holds and do not animate lip-sync without
verifying it. Keep original spelling in visible captions and pronunciation aliases only in the
speech track. Preserve clean speech and room tone; select licensed music/SFX when the direction
calls for them. No engine is assumed to support arbitrary emotional control or voice cloning.

Choose the smallest suitable engine; do not install multiple TTS stacks for one job. For Turkish,
use `seslen-tts` when `oc_doctor` reports it installed (optional doctor target "seslen-tts");
otherwise use the doctor-managed `edge-tts` Turkish voices when online synthesis is permitted.
For English, German, and other languages use `edge-tts` by default. Offline alternatives when the
script must stay local or `edge-tts` is unavailable: `hyperframes tts` (Kokoro-82M) for its
supported locales, and `pocket-tts-turkish` only when its extra size and consent terms are accepted. Paid
cloud TTS (Azure AI Speech, ElevenLabs) is strictly opt-in: only when the client explicitly
requests an SLA-backed vendor or commercial voice cloning and approves vendor, voice, and cost.

For doctor-managed engines, follow the `/oc-doctor` / `oc_doctor` report directive; never install any
other engine without approval. Optional Python engines go in isolated `uv tool` /
`pipx` / managed venvs only — never global system Python and never the Python bundled with GIMP or
Krita, which can break the host applications and their MCP bridges.

**`edge-tts` honesty (EN/DE and every other locale):** `edge-tts` is an unofficial Microsoft online
service — the script leaves the machine to an online endpoint with no SLA and no offline guarantee,
and voices or endpoints can change or disappear without notice. Use it only when online synthesis
is permitted, and name a concrete offline fallback per locale before relying on it: EN —
`hyperframes tts` (Kokoro) when the installed build covers the voice; TR — `seslen-tts`, else
`pocket-tts-turkish` subject to the size and consent terms above; DE — an installed offline voice only when the
doctor report and `hyperframes tts --help` confirm German coverage, otherwise a recorded human
stem or explicitly approved online synthesis, reporting offline DE as unavailable instead of
implying a guarantee.

### Primary Turkish synthesis (`seslen-tts 0.3.18`)

Always prepare the speech text first, then synthesize with the exact `seslen-tts` path reported by
`oc_doctor` so an unmanaged copy on `PATH` cannot shadow the verified managed install:

```bash
node "<skill-dir>/scripts/prepare-tts-text.mjs" script.txt --out vo_tr \
  --map brand/pronunciation.json --python "<managed venv python>" \
  --cmudict "<cmudict path from oc_doctor>"
"<seslen-tts path from oc_doctor>" -d vo_tr.tts.txt -s nehir -o vo_tr.wav
```

- Pass only `--map` files that exist, for example `brand/pronunciation.json` and
  `projects/<slug>/pronunciation.json` when present; omit a missing map instead of failing the run.
- The managed Python sits beside the reported `seslen-tts` CLI — `python` on macOS/Linux,
  `python.exe` on Windows — after resolving symlinks on the CLI path. Pass that interpreter with
  `--python` so preparation uses the same managed environment as synthesis.
- `--cmudict` is optional: pass the CMUdict path reported by `oc_doctor`, or omit it to
  auto-discover the OC-Studio managed cache when installed (see §2 step 7).
- Keep `<base>.caption.txt` (for example `vo_tr.caption.txt`) beside the script: it is the frozen
  approved display text used to restore caption cues in §3. The `.tts.txt` output is speech-only
  and must never become caption, cover, or description copy.

Exact supported `seslen-tts 0.3.18` CLI flags:

- `-s` — voice; default `nehir`. Run `--sesler` to list the installed voices before choosing.
- `-t` — tone: `otomatik` (default) or `notr`, `neseli`, `heyecan`, `uyari`, `merak`, `ozur`,
  `uzgun`, `kizgin`, `fisilti`.
- `-u` — style: `otomatik` (default) or `haber`, `bilgi`, `talimat`, `deneme`, `anlati`, `masal`,
  `sohbet`.
- `--hiz` — speaking speed; `--perde` — pitch. Leave `--hiz` at its default unless the user asks
  for a different speed.
- `-o` — output WAV path.
- `--sesler` — list available voices.
- `-d` / `--dosya` — read UTF-8 input text directly from a file (e.g. `-d vo_tr.tts.txt`); always prefer this over shell command substitution (`$(cat ...)`) so Turkish diacritics stay intact across Linux, macOS, and Windows PowerShell.
- `--denetim` — verify a synthesis with the bundled recognizer (downloads ~360 MB on first use).
- `--denetimsiz` — skip that recognizer check; use on compact or low-RAM machines (see §2).
- `--paragraf-ezgisiz` — disable paragraph melody where a flatter read is wanted.

**Live discovery (never hardcode the catalog):** run `"<seslen-tts path from oc_doctor>" --sesler`
to list the installed voices before choosing — 16 Turkish voices × 9 emotional tones
(`notr`/`neseli`/`heyecan`/`uyari`/`merak`/`ozur`/`uzgun`/`kizgin`/`fisilti`) × 7 styles
(`haber`/`bilgi`/`talimat`/`deneme`/`anlati`/`masal`/`sohbet`), confirmed live on the installed
build instead of copied from prose. Routing stays single-owner: TR via `seslen-tts` +
`prepare-tts-text.mjs` + CMUdict (§2), DE/EN via `edge-tts` (honestly, there is no guaranteed
offline German TTS — report DE offline as unavailable unless doctor/`--help` confirm coverage),
one central `whisper-cli` (`ggml-small.bin`) transcription, and one loudness owner (§4).

```bash
"<seslen-tts path from oc_doctor>" --sesler
"<seslen-tts path from oc_doctor>" --help  # confirm flags on the installed build before use
edge-tts --voice tr-TR-EmelNeural --text "Onaylanmış metin." \
  --write-media vo_tr.mp3 --write-subtitles vo_tr.srt
```

> **Unsupported inline studio tags:** tags such as `[yavaş]`, `[duraklama 1.5]`, and `[neşeli]`
> are **unsupported in CLI** and get spoken aloud if not stripped. `prepare-tts-text.mjs` strips
> them before synthesis. For natural pauses use punctuation (commas, periods, question marks), or
> assemble separate stems with FFmpeg when a level or pause change is truly needed.

**Other-language notes:**

- Turkish online fallback: `edge-tts --voice tr-TR-EmelNeural`, only when online synthesis is
  permitted (the script is sent to Microsoft's online speech service; no API key or local weights).
  Keep the default `--rate` unless the user asks for a different speed.
- Full English sentences may use an English voice segment matched in loudness to the Turkish stem,
  choosing a voice whose default pace fits it. Short English terms inside Turkish copy should first be tested in the Turkish
  voice for natural flow before reaching for a separate segment.
- Optional offline Kokoro (`hyperframes tts`): text is positional, `--voice` is a voice id such as
  `af_heart`, `--lang` is a language code such as `en-us`. Confirm flags with
  `hyperframes tts --help`.
- Isolated installs: `/oc-doctor` installs `edge-tts` in an isolated environment. Recognize the
  central `whisper.cpp` runtime (`whisper-cli` plus the single shared `ggml-small.bin`, read from
  `oc_doctor`'s `whisper-model` item) as the only Whisper model; never download a duplicate.
- **Production language preferences** are a setup optimization, never a restriction: when a
  different language is requested, verify existing engines (`edge-tts`, the shared
  `whisper.cpp` `ggml-small.bin`, or `seslen-tts` + `cmudict` for Turkish) and prepare only
  missing dependencies via `oc_doctor_apply` — never re-ask preferences or reinstall existing tools.

## 2. Turkish pronunciation resolution order

Normalize Turkish speech text in exactly this order. Do not hand-build a per-word phonetic table
in the script copy, and never let respellings reach the display script (step 1).

1. **Freeze the approved display script as the caption source.** Save the script-author-approved
   text unchanged as `<base>.caption.txt`. Never let phonetic spellings or engine markers leak
   into captions, covers, or descriptions.
2. **Strip unsupported inline studio tags** with `prepare-tts-text.mjs` (see §1 warning).
3. **Apply project pronunciation overrides** from `projects/<slug>/pronunciation.json` if present.
4. **Apply brand pronunciation overrides** from `brand/pronunciation.json` for remaining terms.
5. **Expand standalone `V1`–`V5`** to `versiyon N` (for example `V2` -> `versiyon 2`). Leave `V6+`
   and dotted versions such as `1.2.3` alone.
6. **Leave words already covered by `turkce_normalize.telaffuz.VARSAYILAN_SOZLUK`** (the upstream
   native dictionary) untouched; do not add map entries that fight the built-in dictionary.
7. **Resolve CamelCase and foreign terms with CMUdict** (`prepare-tts-text.mjs` +
   `cmudict-tr.mjs`): split CamelCase brand/product names part by part (for example
   `OpenCode` -> `Open Code`) and respell foreign-signal terms from CMUdict. Preserve Turkish
   words and homographs, upstream `VARSAYILAN_SOZLUK` entries, and Turkish apostrophe
   suffixes; blocked obscenity respellings stay unrespelled and are reported unresolved.
   Even when CMUdict or the upstream Python dictionary is missing, `prepare-tts-text.mjs`
   still reports unmapped foreign and CamelCase candidate words in `unresolvedTerms` alongside
   its warning, so you always know which terms still require research or `--map` entries.
   Research ONLY terms reported in `unresolvedTerms` (trusted dictionary/brand sources or a
   free lookup when online; never send confidential full scripts to third parties). Even a
   single confidential client or brand codename in `unresolvedTerms` requires user approval
   before looking it up on an external third-party service. Test a
   short clip on the target voice/speed, and save only persistent brand-unique exceptions to
   `pronunciation.json`.
8. **Let `seslen-tts` normalize once.** Its `turkce-vurgu[tam]` + `turkce-normalize` pipeline
   handles numbers, dates, times, money, percentages, phones, and acronyms. NEVER double-normalize:
   do not pre-spell those values in the script and do not run a second normalizer over its output.
9. **Synthesize a short check** on the risky terms with the chosen voice and speed. Verify with
   `--denetim` or the central `whisper-cli`, and listen when audio playback is available.
10. **Fix remaining defects at the source.** Prefer copy rewording or punctuation (with
    script-author approval) or a single project/brand map entry tested on that exact voice and
    speed. Never auto-substitute meaning-changing synonyms, and never corrupt Turkish
    `ı/i`, `ö/o`, `ü/u`, `ğ`, `ş`, `ç` distinctions or blanket-circumflex text to please the voice.

**Regression guidance:** specifically check `hafıza` for model-side syllable drops and `OpenCode V2`
for merged names or dropped/mangled versions (heard as `ve iki`). Inflected Turkish forms written
without an apostrophe need their own map entry; an entry for the bare stem does not cover them.
Test any respelling on the target voice and speed before saving it to a project or brand map.

**Resource & hardware note:** `oc_doctor_apply` with `targets: ["seslen-tts"]` installs the
managed venv and pre-warms the ~330 MB Turkish voice weights (download-only, without loading
ONNX into RAM); if the package is already installed, the same target pre-warms the weights
alone. Once cached, offline synthesis without network checks can set `HF_HUB_OFFLINE=1` (or
`SESLEN_TTS_MODEL=<cached-dir>`). The optional `--denetim` recognizer (~360 MB, opt-in) still
downloads on first use. On compact or low-RAM machines (for example <=4 GB
RAM or tight free memory), pass `--denetimsiz`, run one synthesis at a time, and fall back to
`edge-tts` (when online synthesis is permitted) if RAM is insufficient.

**German and English (brief):** expand abbreviations and symbols before synthesis (`z. B.` ->
"zum Beispiel", `MwSt.` -> "Mehrwertsteuer", `19,90 €` -> "neunzehn Euro neunzig"), respect the
`Sie`/`du` register from the approved copy, and use punctuation as deliberate pauses. For English,
spell out prices, dates, units, and acronyms the voice would misread, and keep contractions
consistent with the approved tone. This general smoothing never overrides the Turkish order above.

**DE/EN pre-synthesis normalization hygiene:**

- **German spelling:** preserve umlauts and Eszett (`ä ö ü Ä Ö Ü ß ẞ`) exactly in the approved script
  and in captions; never strip them to be safe for a voice. Expand numbers, decimals, dates, ranges,
  currencies, and versions to their spoken forms before synthesis (`19,90 €`, `1.2.3`, `12.03.`),
  and test-read long compounds aloud: where a compound would be mis-stressed or swallowed, set a
  natural punctuation break or reword with script-author approval instead of letting the voice rush
  it.
- **German caption wrap:** long compounds overflow a two-line, <= 20 chars/s cue faster than English
  equivalents. Re-break cues at phrase or compound boundaries, retime to the spoken duration, and
  shorten the spoken line when a cue still overflows; verify the result on rendered cue frames at
  phone size rather than shrinking text to force a fit.
- **English acronyms and pauses:** decide the spoken form of every brand acronym or initialism
  (letter by letter or as a word), record it in the pronunciation map, and test it on the target
  voice; spell out numbers, dates, and units the voice would misread. Use punctuation for natural
  pauses at phrase boundaries, and keep contractions consistent with the approved tone.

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
  or articles.
- **Timing:** set starts and ends to spoken word boundaries; enforce **<= 20 characters/second**
  (roughly 1.0 s minimum for 1-2 short words, scaling up for longer beats), leave a small gap
  between beats, and never end mid-word.
- **Typography:** high-contrast bold sans-serif with a solid outline or box; white fill, dark
  outline, and a single accent color for the optional active word (`\k`/`\kf` in `.ass`).

Get timing from the synthesis path when possible (`edge-tts --write-subtitles`). For `seslen-tts`
or recorded audio without word timing, transcribe locally with the central `whisper-cli`
(multilingual `ggml-small.bin`; never the English-only default `small.en` from
`hyperframes transcribe` for non-English audio) and cache the word timestamps:

```bash
ffmpeg -i vo_track.mp4 -vn -ac 1 -ar 16000 -c:a pcm_s16le vo_track_16k.wav
whisper-cli -m "<whisper-model-path>" -f vo_track_16k.wav -l tr -ojf -osrt -sow
```

- **One alignment pass only:** run **at most ONE** Whisper alignment pass per audio track
  (`clip timeline transcribe` or central `whisper-cli` — never both on the same clip, never slice
  audio into sub-second chunks for repeated Whisper retries, and never plot PIL/matplotlib
  waveforms to hand-measure syllables). Correct minor ASR spelling errors directly in the
  transcript/SRT text and proceed straight to caption rendering.

**Caption leak gate (mandatory before burn-in):** timing tools transcribe what was *spoken*,
including any pronunciation-map respellings. Restore every SRT cue text from the frozen
`<base>.caption.txt`, then prove no phonetic spelling or engine marker survived:

```bash
node "<skill-dir>/scripts/prepare-tts-text.mjs" --check-srt <file.srt> --caption <base>.caption.txt
```

Fix every reported cue against the caption source and re-run the check; never burn in, describe,
or publish cue text taken directly from ASR output or the `.tts.txt` speech file.

## 4. Spoken-video execution and single-owner loudness

**Mandatory chain for spoken deliverables** (unless silent video is explicitly requested):

1. **Synthesize** per §1-§2 (Turkish: `seslen-tts` when installed, else permitted `edge-tts` or an
   accepted offline fallback; other languages: `edge-tts`).
2. **Align captions** from `--write-subtitles` or one central `whisper-cli` pass; restore cue text
   from `<base>.caption.txt`, pass the §3 leak gate, and write UTF-8 `.srt`/`.ass` in 9:16 zones.
3. **Timing:** use actual voice phrases, action, silence and reaction holds; when a music-driven section calls for beat sync, run `hyperframes beats <audio> --json` locally and time the intended hits.
4. **Mix:** voiceover stem plus appropriate optional ambience, ducked music and/or subtle SFX; time music-driven hits to beats, other cues to action or speech, as audio
   elements in the HyperFrames composition or with FFmpeg `adelay` + `amix`. Source SFX from
   HyperFrames' bundled royalty-free assets, workspace/shared audio libraries, or subtle
   FFmpeg-synthesized cues when no file exists.
5. **QC:** `ffprobe` confirms an audible voice stream and tail integrity; check loudness and
   caption timing before delivery (see §5).

**Single loudness-normalization owner (never double-normalize):**

| Production path | Sole loudness owner | Rule |
| --- | --- | --- |
| MakeMyClip timeline | MakeMyClip (-14 LUFS) | Hand off clean stems/mix; no second `loudnorm` |
| HyperFrames, standalone renders, final muxing | `oc-ffmpeg-production` two-pass `loudnorm` (-14 LUFS, <= -1.0 dBTP) | Only when the mix is not already normalized |

Prepare every voiceover as a clean, unnormalized stem before mixing: high-pass at 80 Hz
(`highpass=f=80`), light compression (for example
`acompressor=threshold=-18dB:ratio=3:attack=10:release=120`), and **-1.5 dBTP stem headroom** so
the single owner can land at -14 LUFS integrated and <= -1.0 dBTP in the final container in one
pass. Export stems at 48 kHz stereo PCM (48 kHz stereo AAC 192 kbps on final delivery).

**Handoff:** pass the approved voice stem, any chosen music/ambience stem, gated caption file, and relevant beat/word timing
JSON to the HyperFrames composition, the MakeMyClip timeline (16 kHz WAV + cached word timestamps
+ `.srt` for transcript-driven edits), or `oc-ffmpeg-production` (ducking, muxing, burn-in,
encoding, `ffprobe` QC) as applicable. Keep source scripts, `.caption.txt`, map files, and clean
stems alongside the delivery so a wording or timing change does not require a full re-render.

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
| Codec | 48 kHz stereo AAC 192 kbps in the final container |
| Loudness | ~-14 LUFS integrated, <= -1.0 dBTP final; normalized once by the §4 owner only |
| Glyphs | Every script character renders in burned-in frames with no boxes or garbling |
| Caption layout | 2-4 words/beat, max 2 lines, <= 20 chars/s, inside 9:16 safe zones, clear of the rail |
| Leak gate | `--check-srt` passes against `<base>.caption.txt` before burn-in |

> **Honesty rule:** *A written WAV, `ffprobe` pass, loudness reading, clean decode or matching
> Whisper transcript is not auditory verification. If nobody listened to the audio, report
> `Listening check: NOT_RUN`.*

## 6. Licensing, compliance, and delivery notes

- **`seslen-tts` licensing:** code is MIT; model weights and the `turkce-vurgu` lexicon are
  **CC BY-SA 4.0** (attribution / share-alike). Record the engine, voice, and license in the
  delivery notes, and honor share-alike terms for redistributed audio or weights.
- **CMUdict licensing:** BSD-2-Clause (`cmusphinx/cmudict`, Copyright 1993–2015 Carnegie
  Mellon University); keep its attribution with redistributed dictionary data.
- **AI-voice disclosure (mandatory):** synthetic or cloned speech must be disclosed to listeners
  (in the video description, captions, or spoken/end-card notice as the platform requires). A
  delivery without the disclosure note is incomplete.
- **No impersonation:** never clone or imitate a real person's voice, or synthesize speech that
  implies a real person said something they did not say, without that person's explicit consent
  and a lawful basis. Third-party or cloned voices require documented consent.
- **Other engines:** `edge-tts` sends the script to Microsoft's online service (online permission
  required, no API key); `FreyaTTS-small` is Apache-2.0; `pocket-tts-turkish`
  is CC-BY-4.0 with attribution and voice consent. Paid cloud TTS (Azure/ElevenLabs) only when
  explicitly opted in, approved, and recorded; it is never required for delivery.
- **Final gate:** verify audible voiceover, the honesty-rule listening status, loudness (single
  owner), sync, leak-gate pass, preview-frame glyphs, license coverage, and AI-voice disclosure
  before final presentation.

## Quality checklist

- Engine chosen per §1 (Turkish: `seslen-tts` when installed, else permitted `edge-tts` or an
  accepted offline fallback); synthesis run through the prepared `.tts.txt`, never raw script copy.
- Turkish text prepared in the §2 order: caption source frozen, tags stripped, project map before
  brand map, `V1`-`V5` expanded, built-in dictionary respected, CamelCase/foreign terms resolved
  via CMUdict (`unresolvedTerms` researched only), numbers and acronyms normalized once by the
  engine only — no hand-built phonetic word table in display copy.
- Short risky-term check synthesized on the target voice/speed and verified (`--denetim` or
  central `whisper-cli`); `hafıza` and `OpenCode V2` regressions explicitly checked.
- Resource limits respected: `--denetimsiz` and one synthesis at a time on <=4 GB RAM machines,
  with the documented fallbacks when memory is insufficient.
- Spoken-video chain executed end to end (voice -> gated captions -> editorial timing / beat sync when music-driven -> appropriate mix ->
  `ffprobe` QC) unless silent video was explicitly requested.
- Captions restored from `<base>.caption.txt`, leak gate passed, UTF-8 without BOM, <= 20 chars/s,
  max 2 lines, inside 9:16 safe zones; preview frames checked for glyphs and rail clearance.
- Voiceover mastered to 48 kHz stereo at -14 LUFS (-1.5 dBTP stem headroom, <= -1.0 dBTP final),
  normalized once by the §4 owner; honest listening status reported (`NOT_RUN` when unlistened).
- `seslen-tts` MIT code / CC BY-SA 4.0 weights and lexicon recorded, listener AI-voice disclosure
  included, no impersonation, and any paid cloud voice explicitly opted in and approved.
