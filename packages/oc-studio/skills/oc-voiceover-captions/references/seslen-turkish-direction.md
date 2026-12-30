# Seslen: Turkish voice direction

Read this for any Turkish narration or dialogue. The timing contract, routing, captions, loudness and
disclosure rules in [`../SKILL.md`](../SKILL.md) apply unchanged.

## Engine

- Upstream `seslen-tts` `0.3.20`; `turkce-normalize >= 0.1.19` improves decimal TL/TRY amounts,
  negative numbers and ordinals. The `seslen-tts[hepsi]` extra installs the native `turkce-duygu`
  (emotion) and `turkce-uslup` (style) classifiers; without them every sentence degrades to a flat
  neutral read.
- The installed version is whatever `oc_doctor` reports; its manifest pin is authoritative.
- Output is native 24 kHz mono PCM16 WAV.

## Casting

16 voices. Both guidance columns are audition starting points guessed from the voice name, not
verified traits. List the live voices with `--sesler` and each voice's tones with `s.tonlar(voice)`,
then cast by ear on a real sample. When the brief requires a gender or age, state that it is unverified
until someone has listened.

| Voice | Gender / register (by name) | Audition first for |
| --- | --- | --- |
| `nehir` (default) | female, neutral | General narration, explainers, brand reads |
| `ege` | male, neutral (unisex name) | General narration, product walkthroughs |
| `ayse` | female, informative | Informative and service messages |
| `serdar` | male, formal | Corporate and news-like reads |
| `zeynep` | female, lively | Commercials, lifestyle |
| `emre` | male, lively | Commercials, tech intros |
| `selin` | female, casual | Conversational social shorts |
| `fatma` | female, warm | Stories, warm guidance |
| `hasan` | male, measured | Documentary, measured narration |
| `elif` | female, clear | Education, tutorials |
| `can` | male, casual | Casual dialogue |
| `ece` | female, light | Light promotional reads |
| `pitircik` | character, small and high | Children's content, small characters |
| `koca` | character, big and low | Large or weighty characters |
| `firfir` | character, playful | Playful characters |
| `kara` | character, dark | Darker or dramatic characters |

For dialogue, give each speaker a distinct voice and keep it for the whole project.

## Tones and styles

- **Tones (`-t`), 10:** `otomatik` (default), `notr`, `neseli`, `heyecan`, `uyari`, `merak`, `ozur`,
  `uzgun`, `kizgin`, `fisilti`.
- **Styles (`-u`), 8:** `otomatik` (default), `haber`, `bilgi`, `talimat`, `deneme`, `anlati`,
  `masal`, `sohbet`.

Initial direction by content type (starting points; adjust after listening, and never compensate
with speed):

| Content | Tone | Style |
| --- | --- | --- |
| Commercial | `neseli` or `heyecan` | `sohbet` |
| Corporate | `notr` | `bilgi` |
| Educational explainer | `merak` or `notr` | `anlati` |
| Safety instruction | `uyari` | `talimat` |
| News | `notr` | `haber` |
| Documentary | `notr` | `anlati` |
| Children's story | `otomatik` or `neseli` | `masal` |
| Conversational short | `otomatik` | `sohbet` |
| Apology / service notice | `ozur` | `bilgi` |

Vary tone per sentence or section only when the script calls for it; `otomatik` is a valid choice for
mixed material.

## CLI

```bash
"<seslen-tts path from oc_doctor>" --sesler
"<seslen-tts path from oc_doctor>" --help   # confirm flags on the installed build
"<seslen-tts path from oc_doctor>" -d vo.tts.txt -s nehir -t notr -u anlati -o vo_raw.wav
```

| Flag | Meaning |
| --- | --- |
| `-s`, `--ses` | Voice (default `nehir`) |
| `-t`, `--ton` | Tone |
| `-u`, `--uslup` | Style |
| `-o`, `--cikti` | Output WAV path |
| `-d`, `--dosya` | Read UTF-8 input from a file; prefer it over `$(cat ...)` so diacritics survive on Linux, macOS and PowerShell |
| `--sesler` | List voices |
| `--denetim` / `--denetimsiz` | Run or skip the bundled recognizer check (~360 MB on first use) |
| `--paragraf-ezgisiz` | Disable paragraph melody for a flatter read |
| `--perde` | Pitch; leave unset unless the user asks |

`--hiz` (speed) is omitted by default, including `--hiz 1.0`, which would override the style's own
tempo. Use it only when the user explicitly asks for faster or slower speech.

Intensity (`yogunluk`, 0–1) is **Python API only**; there is no CLI flag for it.

## Python API

Use it only when a job needs intensity or per-segment control, with the managed venv's Python. The
surface is `Seslen`, `wav_yaz`, `s.tum`, `s.seslendir`, `s.tonlar`, and the `yogunluk` and `perde`
parameters. Confirm the installed signatures before writing a script:

```python
from seslen_tts import Seslen, wav_yaz

s = Seslen()
print(s.tonlar("nehir"))
help(Seslen.seslendir)
help(Seslen.tum)
help(wav_yaz)
```

## Offline control

Once the doctor reports the voice weights cached, set `SESLEN_TTS_INDIRME=0` on each synthesis
command to block downloads. Set it per command, never globally: a global value would break the
doctor's pre-warm. `SESLEN_TTS_MODEL` is a user override for the model location; respect it.

## Pronunciation repair

Resolve in this order. Do not hand-build a per-word phonetic table, and never let respellings reach
the display copy.

1. **Freeze the approved display script** as `<base>.caption.txt`.
2. **Strip unsupported inline studio tags** (the helper does this).
3. **Apply brand terms**, then **project overrides**: when both maps exist pass `--map brand/pronunciation.json --map projects/<slug>/pronunciation.json` in that order; later keys win.
4. **Let the native `turkce-normalize` / `turkce-vurgu[tam]` pipeline work once.** It handles
   numbers, dates, times, money, percentages, phones and acronyms. Never pre-spell those values or
   run a second normalizer over its output.
5. **English loanwords and CamelCase inside Turkish** go through
   `prepare-tts-text.mjs --lang tr` with the local CMUdict (`--cmudict`, or the auto-discovered
   OC-Studio cache). CamelCase names are split part by part (`OpenCode` -> `Open Code`). Standalone
   `V1`–`V5` become `versiyon N`; `V6+` and dotted versions such as `1.2.3` are left alone. Words
   covered by `turkce_normalize.telaffuz.VARSAYILAN_SOZLUK`, Turkish words, homographs and
   apostrophe suffixes stay untouched; blocked obscenity respellings stay unrespelled and are
   reported unresolved. Without the dictionaries, candidates are still listed in `unresolvedTerms`.
6. **Test a short clip** on the target voice, verify with `--denetim` or the central `whisper-cli`,
   and offer it to the user.
7. **Fix at the source:** reword or repunctuate (with script-author approval) or add one tested
   project/brand map entry; then resynthesize only the affected sentence or section, not the whole
   narration. Never substitute meaning-changing synonyms, corrupt `ı/i`, `ö/o`, `ü/u`, `ğ`, `ş`,
   `ç`, or blanket-circumflex the text. Save only persistent brand-unique exceptions.

```bash
node "<skill-dir>/scripts/prepare-tts-text.mjs" script.txt --lang tr --out vo_tr \
  --map brand/pronunciation.json --python "<managed venv python>" \
  --cmudict "<cmudict path from oc_doctor>"
```

The managed Python sits beside the reported CLI (`python`, or `python.exe` on Windows) after
resolving symlinks.

**Regression checks:** listen for or transcribe `hafıza` (model-side syllable drops) and
`OpenCode V2` (merged names, or a version heard as `ve iki`). Inflected Turkish forms written without
an apostrophe need their own map entry.

For English sentences inside a Turkish piece, try the Turkish voice first for short terms. A full
English segment is English narration: route it to Piper and match loudness.

## Low-RAM machines

On <=4 GB RAM or tight free memory, pass `--denetimsiz` and run one synthesis at a time. If it still
runs out of memory, report an explicit blocker. Do not switch engines.

## License and disclosure

Code is MIT; voice weights are CC BY-SA 4.0. Output audio is commercially usable. Record
attribution and the AI-voice disclosure in delivery notes only (never on video frames, end-cards,
captions, or visuals unless explicitly requested), and never impersonate a real person.
