# Speech Cleanup and 2D Lip Sync

Two local CPU tools. Use the `deep-filter` and `rhubarb` paths reported by `oc_doctor`; versions are
pinned in `upstream-manifest.json`. Never run a tool `oc_doctor` reports as `missing`,
`error` or `unsupported`, or whose detail says it is unmanaged; a managed `outdated` copy only if
healthy and compatible, else update it via `/oc-doctor`. Confirm flags with `--help`.

## DeepFilterNet (`deep-filter`, MIT/Apache-2.0)

A standalone Rust speech denoiser for **noisy raw user recordings**: phone, interview, podcast and
client footage.

- **Never run it on clean TTS** (`seslen-tts`, `piper-tts`); it can only damage the voice.
- For light, steady noise, FFmpeg `afftdn` is enough (`oc-ffmpeg-production`). Use one denoiser, not
  both.
- Input is 48 kHz WAV; resample into a working copy and keep the original:

```bash
ffmpeg -i raw_voice.m4a -ar 48000 -c:a pcm_s16le voice_48k.wav
deep-filter -D -o cleaned/ voice_48k.wav
```

- `-D` (`--compensate-delay`) compensates for the STFT and model lookahead delay, so cleaned speech
  stays aligned with the video frames. Confirm flags with `deep-filter --help`.

- Verify speech clarity afterwards: clipped word endings, swallowed consonants, pumping and metallic
  artifacts. Check duration and sync against the picture.
- Loudness (-14 LUFS) stays with the single mix owner and runs after denoising.
- When nobody listened, record `Listening check: NOT_RUN`. Waveforms, metrics or ASR output do not
  replace listening.

## Rhubarb Lip Sync (`rhubarb`, MIT)

Produces a viseme (mouth-shape) JSON timeline for 2D cartoon characters and mascots.

```bash
# English (default PocketSphinx recognizer)
rhubarb -f json input.wav -o visemes.json

# Turkish, German, French and other non-English speech
rhubarb -r phonetic -f json input.wav -o visemes.json
```

- Input is WAV (or Ogg Vorbis). Cue from the final voice track; re-run after any retiming.
- `mouthCues` entries carry `start`, `end` and `value` (mouth shape). Map each value to the
  character's mouth art and convert seconds to frames at the composition fps.
- Mouth art handoff: whoever draws the mouths delivers one asset per shape, same canvas and anchor,
  named by letter, to whoever animates them (Preston Blair set; `G`, `H`, `X` are Rhubarb's optional
  extended shapes):

| Shape | Mouth | Typical sounds |
| --- | --- | --- |
| `A` | Closed, lips pressed | P, B, M |
| `B` | Slightly open, teeth together | most consonants (K, S, T), "ee" |
| `C` | Open | "eh", "ae" |
| `D` | Wide open | "aa" |
| `E` | Slightly rounded | "ao", "er" |
| `F` | Puckered | "oo", "ow", W |
| `G` | Upper teeth on lower lip | F, V |
| `H` | Open, tongue raised | long L |
| `X` | Relaxed rest | pauses |

- `-r phonetic` is language-independent and **less precise than English recognition**. For Turkish,
  check key mouth cues (lip closures, open vowels, pauses) against rendered animation frames.
- Not available on `linux-arm64` or `win32-arm64`. Report that; animate a few mouth poses by hand
  from the audio timing instead and state that Rhubarb did not run.
