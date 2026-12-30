# Procedural SFX with earshot

Custom sound effects from the base procedural synthesizer of `Leonxlnx/earshot` (MIT): offline,
CPU-only, no shipped audio files and no ML model downloads. Its procedural designs cover UI sounds,
foley, ambience beds, film/motion hits and whooshes, and a film sound bank with kits; run
`earshot sounds` for the live catalog.

Run the managed `earshot` CLI path reported by `oc_doctor` (`earshot` below stands for that path);
the version is pinned in `upstream-manifest.json`. A missing CLI is reported, not installed by hand.

## When to use it

Use it when the bundled HyperFrames SFX and workspace or shared libraries lack the needed sound, or
when a piece needs a cohesive custom set. FFmpeg-synthesized cues remain fine for simple tones.

## Core usage

Confirm commands and flags with `earshot --help`.

```bash
earshot sounds                                  # discover families
earshot make "<request>" -o out.wav             # a single sound, or a set described by a spec
earshot recipe                                  # see its --help
earshot pack                                    # see its --help
```

Craft for `earshot make` (check `earshot make --help`):

- Write requests in English or German, thing first, then surface and adjectives: "footsteps on
  gravel, slow, soft"; "door, wooden, heavy, close".
- `--set key=value` overrides a design parameter, `--events N` sets how many events one render holds,
  and `--n` renders several takes to pick from or alternate.
- Use only local procedural synthesis: not `listen`, CLAP, `forge` or `build`, which need extra models.

**Original percussive pulse** from single hits (two beats per second, 120 BPM):

```bash
earshot make "kick drum, deep, short" -o kick.wav
earshot make "hi-hat, closed, crisp" -o hat.wav
ffmpeg -i kick.wav -i hat.wav -filter_complex "[0:a]asplit=2[k1][k2];[1:a]asplit=2[h1][h2];[k2]adelay=1000:all=1[k2d];[h1]adelay=500:all=1[h1d];[h2]adelay=1500:all=1[h2d];[k1][h1d][k2d][h2d]amix=inputs=4:duration=longest:normalize=0,alimiter=limit=0.9,apad=whole_dur=2[bar]" -map "[bar]" -t 2 bar.wav
ffmpeg -stream_loop 7 -i bar.wav -c copy pulse.wav
hyperframes beats pulse.wav --json
```

Cut picture to the reported beats; vary a take or accent so the loop does not sound mechanical.

- The first run can be slow while Numba compiles (JIT warm-up); later runs are fast.
- Keep generated files in the project's `assets/sfx/` and note the description used, so a sound can
  be regenerated or revised.
- Place effects as `<audio>` elements in the composition, or with FFmpeg `adelay` + `amix`, timed to
  action or beats.

## Lightweight policy

Only base procedural synthesis is supported. Never install `earshot[listen]`, `torch` or CLAP, and
never require multi-GB listening models.

## Honest QA

`earshot` generates assets; it never verifies them by listening.

- Keep `Listening check: NOT_RUN` whenever no human listened.
- Run `ffprobe` on the files and the final mix, check loudness on the final mix (-14 LUFS unless the
  destination says otherwise, normalized once by the single owner), and keep speech intelligible over
  every effect.
