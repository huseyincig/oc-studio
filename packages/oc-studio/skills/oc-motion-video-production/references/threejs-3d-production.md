# Three.js and glTF Transform in HyperFrames

Offline 3D for product, science and spatial motion, rendered inside a HyperFrames composition. Use
the `three` module path and the `gltf-transform` path reported by `oc_doctor`; versions are pinned
in `upstream-manifest.json`. HyperFrames remains the single renderer and timeline owner.

## Offline-first setup

- Never load Three.js, loaders, decoders or textures from a CDN.
- Copy `build/three.module.js` and the `build/three.core.js` it imports into the HyperFrames project.
- Copy only the needed `examples/jsm/` modules (for example `examples/jsm/loaders/GLTFLoader.js`)
  plus the files they import, keeping their relative paths. These modules import `three` by name, so add a local import map.
- Keep copied code, models and textures under the project so it renders with no network.

## Deterministic frame-stepping (critical)

- Register each composition timeline on `window.__timelines[compositionId]` (for example a paused
  GSAP timeline or a seekable timeline object implementing `duration()`, `time(t)`, `seek(t)`,
  `pause(t)`, and `progress(p)`) and call `renderer.render(scene, camera)` inside that seek/update
  path. Unregistered compositions trigger a 45 s readiness timeout and stall on frame 0; confirm
  any additional hooks in the installed `hyperframes` core skill.
- Never drive animation with `requestAnimationFrame`, `performance.now()`, `Date.now()` or
  `THREE.Clock`.
- Derive every pose, camera, material and particle state from the seek time alone; use seeded values
  instead of `Math.random()`.
- Load all assets before the first captured frame.

## Headless Chromium and <= 4 GB VRAM

- Verify the WebGL context exists and the frame is actually drawn at capture time; set
  `preserveDrawingBuffer: true` when captures come out blank.
- Cap texture resolution (1024 px by default, 2048 px only where the shot needs it), draw calls and
  shadow-map size.
- Seek the same frame repeatedly and out of order; the captures must match.
- Keep SwiftShader/CPU render time bounded: render a short range first, then the full piece.

## Untrusted models and tool health

Before processing a third-party `.gltf`, inspect its buffer and texture URIs and reject absolute,
parent-traversal (`..`) or remote references; prefer self-contained `.glb` files and never enable
network fetches for untrusted models: never pass `gltf-transform`'s `--allow-net` on them. Do not run a tool `oc_doctor` reports as `missing`,
`error` or `unsupported`, or whose detail says it is unmanaged; a managed `outdated` copy only if
healthy and compatible, else update it via `/oc-doctor`.

## Optimizing assets with glTF Transform

Optimize oversized `.glb`/`.gltf` files before rendering, writing to a new file and keeping the
original. Confirm flags with `--help`.

- `gltf-transform inspect <in>`: see what is actually heavy.
- `gltf-transform optimize <in> <out>`: general cleanup and compression.
- `gltf-transform resize <in> <out> --width 1024 --height 1024`: cap textures.
- Draco and Meshopt shrink geometry file size, not GPU memory. Reducing texture dimensions cuts VRAM;
  KTX2 textures also stay compressed on the GPU, while WebP only shrinks the file.
- Compressed output needs the matching local decoder (Draco, Meshopt or KTX2 transcoder files) wired
  into the loader. KTX2 encoding may need an external encoder; if it is unavailable, resize instead.
- Compare renders before and after for broken materials, normals or silhouettes.

## Truthful products and assets

For a real client product, use the client's verified 3D model or a licensed model of that exact
product. Never substitute a generic 3D car, sofa or device for it; without a correct model, use real
product photography or a 2.5D treatment. Record the model's source and license with the project
attribution.

CC0 HDRIs, PBR textures (`diffuse/albedo`, `nor_gl`, `rough`, optional `metal`/`arm`), and generic environment props from Poly Haven follow the keyless download and licensing workflow in [real visual sourcing](../../oc-art-direction-design/references/real-visual-sourcing.md) (`dl.polyhaven.org`, HTTPS only, source and license recorded in `ATTRIBUTION.md`, no extra API or MCP integration). Cap downloaded textures at `<= 1K–2K` for the 4 GB VRAM budget (1024 px default, 2048 px only where the shot requires it), and match the HDRI sun direction and color temperature to the scene key light and `brief.md` **Visual Direction / Style Lock**. Client products still require verified exact models or real photography.

## SwiftShader-Safe 3D Lookdev & Staging Options

These are creative craft options and situational tools — choose only what serves the shot, mood,
and brief (never a mandatory 4-slot setup or fixed lens formula). When a studio-stage or cyclorama
baseline fits the brief and `[Studio templates]` includes `threejs/studio-stage-starter.html`, you
may copy and adapt it into `sources/`; otherwise start from a clean scene built directly for the
subject and environment.

- **Color management:** keep `renderer.outputColorSpace = THREE.SRGBColorSpace` standard. For PBR
  lookdev, `renderer.toneMapping = THREE.ACESFilmicToneMapping` (with tuned `toneMappingExposure`)
  is one solid option; prefer `THREE.NeutralToneMapping` or `THREE.NoToneMapping` when exact brand,
  flat, or stylized colors are desired.
- **Environment reflections (situational PBR option, offline):** for PBR or reflective materials,
  load a local Poly Haven **1K HDRI** with `PMREMGenerator` or generate a lightweight neutral
  studio map using `RoomEnvironment` — never fetch environments from a CDN.
- **Grounded staging options** (avoid unintended floating floor edges, horizon void seams, or
  detached shadows):
  - *Seamless cyclorama cove:* curved sweep mesh bridging floor into background gradient.
  - *Full environment kit:* CC0/CC-BY modular rooms, props, or landscapes from Poly Pizza
    (`/explore/Scenes-and-Levels`), Quaternius, or Kenney.
  - *Architectural plinth with contact shadow:* elevated matte pedestal plus soft grounded shadow
    plane for focused product or specimen studies.
- **Motivated lighting rigs (situational PBR option):** when modelling three-dimensional form with
  physical materials, pairing one directional key light (casting bounded soft shadows) with
  fill/environment bounce and an optional rim light matched to the HDRI or `brief.md` color
  temperature works well — adapt or simplify the rig for high-key, dramatic, flat, or documentary
  moods.
- **Atmospheric depth (optional):** subtle `THREE.FogExp2(bgColor, density)` blends distant geometry
  into the backdrop without extra render passes.
- **Lightweight finishing:** prefer CSS/SVG vignette and subtle grain overlays over heavy
  multi-pass CPU `EffectComposer` post-processing under SwiftShader.
- **Lens & framing options:** vary focal length or shot scale (wide context / normal narrative /
  telephoto detail) when the sequence benefits from progression, while keeping fixed single-frame
  or minimalist camera holds fully valid.

## Acceptance

Run `hyperframes check`, snapshot key frames, and verify product shape, color, logo and proportions
against the client's references.
