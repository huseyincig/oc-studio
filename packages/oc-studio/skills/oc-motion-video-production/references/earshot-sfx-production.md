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
earshot build                                   # see its --help
earshot pack                                    # see its --help
```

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
