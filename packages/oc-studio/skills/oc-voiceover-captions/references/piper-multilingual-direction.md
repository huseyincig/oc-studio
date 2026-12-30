# Piper: English, German and French voice direction

Read this for any English, German or French narration or dialogue. The timing contract, routing,
captions, loudness and disclosure rules in [`../SKILL.md`](../SKILL.md) apply unchanged.

## Engine

- Upstream `piper-tts` `1.9.3` (`OHF-Voice/piper1-gpl`), GPL-3.0-or-later, run as an external CLI
  process from the managed venv `venvs/piper-tts`.
- Entry points: `piper`, `piper-tts`, or `python -m piper_tts`. `python -m piper` is deprecated.
  Prefer the exact CLI path reported by `oc_doctor`; its manifest pin is authoritative.
- Voices are installed by the doctor. Synthesis is offline; never download a voice mid-production.

## Pinned voices

Seven voices from pinned voice commit `b35e8d70c72a6e090b48d2886a80bce91d8a9593`, all 22,050 Hz,
commercially usable, each shipped with `<voice>.MODEL_CARD`.

| Voice | Character | Fits | License |
| --- | --- | --- | --- |
| `en_US-ljspeech-medium` | Clear classic female narrator | Explainers, documentaries, calm brand and educational narration | Public Domain |
| `en_US-joe-medium` | Warm grounded male | Commercials, product walkthroughs, corporate and tech intros | CC0 |
| `de_DE-thorsten-medium` | Clear neutral male | Corporate, explainers, commercials, documentaries | CC0 |
| `de_DE-thorsten_emotional-medium` | Expressive male, 8 emotions | Dialogue, storytelling, emotional beats | CC0 |
| `de_DE-kerstin-medium` | Warm clear female | Brand stories, tutorials, lifestyle, product explainers | CC0 + Hi-Fi TTS CC BY 4.0 base attribution |
| `fr_FR-siwis-medium` | Articulate warm female | Brand commercials, tutorials, documentaries, lifestyle | CC BY 4.0 + Hi-Fi TTS attribution |
| `fr_FR-gilles-medium` | Clear steady male | Corporate, explainers, narration, product demos | CC0 |

### Emotional German speaker IDs

`de_DE-thorsten_emotional-medium` `speaker_id_map`:

| ID | Emotion |
| --- | --- |
| 0 | `amused` |
| 1 | `angry` |
| 2 | `disgusted` |
| 3 | `drunk` |
| 4 | `neutral` |
| 5 | `sleepy` |
| 6 | `surprised` |
| 7 | `whisper` |

**Critical:** the default speaker `0` is `amused`. Always pass `-s`: `-s 4` for neutral, or the exact
ID of the intended emotion.

## Casting and direction

| Content | English | German | French |
| --- | --- | --- | --- |
| Commercial | `joe` | `thorsten` | `siwis` |
| Corporate | `joe` | `thorsten` | `gilles` |
| Educational explainer | `ljspeech` | `kerstin` or `thorsten` | `gilles` or `siwis` |
| Documentary | `ljspeech` | `thorsten` | `siwis` or `gilles` |
| Storytelling / dialogue | `ljspeech` + `joe` | `thorsten_emotional` (speaker per line) + `kerstin` | `siwis` + `gilles` |
| Social short | `joe` | `kerstin` | `siwis` |
| Apology / notice | `ljspeech` | `kerstin` or `thorsten` | `siwis` or `gilles` |

Only `de_DE-thorsten_emotional-medium` has native multi-emotion speaker IDs. The single-speaker
English, French and German voices carry mood through script phrasing, sentence rhythm, punctuation
and natural pauses (`--sentence-silence` only when justified). Never invent emotion tags, and never
change `--length-scale` to fake energy.

## CLI

```bash
"<piper path from oc_doctor>" --help   # confirm flags on the installed build
"<piper path from oc_doctor>" -m "<voicesDir>/en_US-joe-medium.onnx" -i vo.tts.txt -f vo_raw.wav
"<piper path from oc_doctor>" -m "<voicesDir>/de_DE-thorsten_emotional-medium.onnx" -s 4 \
  -i vo.tts.txt -f vo_raw.wav
```

| Flag | Meaning |
| --- | --- |
| `-m`, `--model` | `<voicesDir>/<voice>.onnx` (its `.onnx.json` sits beside it) |
| `-f`, `--output-file` | Output WAV |
| `-s`, `--speaker` | Speaker ID, multi-speaker voices only |
| `-i`, `--input-file` | UTF-8 spoken copy |
| `--sentence-silence` | Seconds of silence between sentences |

Omit `--length-scale` so the model's `.onnx.json` defaults apply; pass it only when the user
explicitly asks for faster or slower speech. It scales duration: `> 1.0` is slower, `< 1.0` is faster.

Keep the 22.05 kHz raw WAV. Resample to 48 kHz during the final mux without any tempo change:

```bash
ffmpeg -i vo_raw.wav -ar 48000 -ac 2 -c:a pcm_s16le vo_48k.wav
```

## Language-specific text preparation

```bash
node "<skill-dir>/scripts/prepare-tts-text.mjs" script.txt --lang <en|de|fr> --out vo \
  --map brand/pronunciation.json
```

For these languages the helper only strips studio tags and applies explicit `--map` entries (with
`fr`, a map key may also follow an elision such as `d'` or `l'`, and no-break spaces are preserved).
It does **not** expand numbers, currency, dates, ordinals or abbreviations. Read the spoken copy
(`vo.tts.txt`) before synthesis and fix anything the voice would misread there or with a tested map
entry, never in the display copy.

- **English:** spell out numbers, currency, dates, ordinals, units and abbreviations; decide whether
  each brand acronym is read letter by letter or as a word; keep contractions consistent with the
  approved tone.
- **German:** expand numbers, decimals, currency, dates, ranges, ordinals, versions and abbreviations
  (`z. B.` -> "zum Beispiel", `MwSt.` -> "Mehrwertsteuer", `19,90 €` -> "neunzehn Euro neunzig").
  Preserve `ä ö ü Ä Ö Ü ß ẞ` in script and captions; never strip them to be safe for a voice. Respect
  the approved `Sie`/`du` register. Test-read long compounds; if one is mis-stressed, set a natural
  punctuation break or reword with script-author approval.
- **French:** expand numbers, currency, dates, ordinals and abbreviations. Keep elisions intact
  (`d'OpenCode`) and check how the name is pronounced after one. French typography uses non-breaking
  spaces (`U+00A0` / `U+202F`) before some punctuation and inside numbers; keep them in captions and
  make sure they do not split a number in the spoken copy.

Audition names, acronyms and foreign words on the chosen voice before a long render.

## Licensing and exclusions

- The `v1.0.0` voices derived from `lessac` checkpoints (`lessac`, `ryan`, `amy`, `tom`, `eva_k`) are
  excluded: their training lineage is not cleared for commercial use. Do not add them as a
  substitute.
- Keep `<voice>.MODEL_CARD` with each voice. Give Hi-Fi TTS CC BY 4.0 attribution when delivering
  audio from `de_DE-kerstin-medium` or `fr_FR-siwis-medium`, plus the siwis CC BY 4.0 attribution.
- `piper-tts` stays an external GPL process; do not copy its code into a deliverable or a plugin.
- Record voice attribution and the AI-voice disclosure in delivery notes only (never on video
  frames, end-cards, captions, or visuals unless explicitly requested), and never impersonate a
  real person.
