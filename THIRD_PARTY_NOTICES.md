# Third-Party Notices

OC-Studio itself is licensed under the [MIT License](LICENSE).

## Non-redistribution statement

OC-Studio does **not** vendor, bundle, host, or redistribute external third-party applications, CLI binaries, or machine-learning model weights.

External media tools and local models are installed on the user's machine on explicit user action (`/oc-doctor` or `oc_doctor_apply`), or by the user directly. They come from their upstream distributions or from the package managers and registries that distribute them, and are governed solely by their own licenses and terms. OC-Studio only integrates and orchestrates them locally through CLI and MCP interfaces. Some tools also fetch data on first use (for example model weights, fonts, or icons); the same terms apply to those downloads.

[`packages/oc-studio/upstream-manifest.json`](https://github.com/huseyincig/oc-studio/blob/main/packages/oc-studio/upstream-manifest.json) is the single source of truth for exact pinned versions, upstream download URLs, and SHA-256 verification checksums. This file intentionally does not repeat them.

The licenses below are a summary for orientation. The license text shipped by each upstream project is authoritative.

## Doctor-managed applications, tools, libraries, and models (not bundled)

The **Component** column uses the manifest keys. **Version Policy** means:

- `pinned`: the manifest fixes a specific version or revision.
- `rolling`: OC-Studio does not hold the component to a fixed release.
- `floor`: the manifest sets a minimum version, or a supported range.

### Host and runtime contracts

| Component | Upstream Project | License | Version Policy | Integration Role |
| --- | --- | --- | --- | --- |
| `opencode` | [OpenCode](https://github.com/anomalyco/opencode) (`@opencode/plugin`) | MIT | `floor` | Host application and plugin API |
| `gui-contract` | OpenCode Rune GUI contract | MIT (part of OpenCode) | `pinned` | Desktop Studio host contract |
| `node` | [Node.js](https://nodejs.org) | MIT (bundled dependencies carry their own) | `floor` | Runtime for tools and MCP servers |
| `node-makemyclip` | [Node.js](https://nodejs.org) | MIT (bundled dependencies carry their own) | `floor` | Higher runtime floor for MakeMyClip Editor |

### Desktop creative applications

| Component | Upstream Project | License | Version Policy | Integration Role |
| --- | --- | --- | --- | --- |
| `inkscape` | [Inkscape](https://inkscape.org) | GPL-2.0-or-later | `floor` | Vector, logo, print, and PDF work |
| `gimp` | [GIMP](https://www.gimp.org) | GPL-3.0-or-later | `floor` | Photo retouching and compositing |
| `krita` | [Krita](https://krita.org) | GPL-3.0-or-later | `floor` | Illustration, painting, and frame animation |

### Video, audio, voice, vision, and OCR tools and local models

| Component | Upstream Project | License | Version Policy | Integration Role |
| --- | --- | --- | --- | --- |
| `hyperframes` | [HyperFrames](https://github.com/heygen-com/hyperframes) | Apache-2.0 | `pinned` | Programmatic motion graphics |
| `makemyclip` | [MakeMyClip Editor](https://www.npmjs.com/package/@makemyclip/editor) (`@makemyclip/editor`) | MIT | `pinned` | Video editing and timelines |
| `ffmpeg` | [FFmpeg](https://ffmpeg.org) | LGPL-2.1-or-later or GPL, depending on the build | `rolling` | Encoding, filtering, and media inspection |
| `yt-dlp` | [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Unlicense (some packaged binaries include GPL components) | `rolling` | Public metadata and authorized media pulls |
| `scenedetect` | [PySceneDetect](https://github.com/Breakthrough/PySceneDetect) | BSD-3-Clause | `rolling` | Shot and scene detection |
| `whisper-cpp` | [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | MIT | `pinned` | Local transcription and captions |
| `whisper-model` | [Whisper `ggml-small`](https://huggingface.co/ggerganov/whisper.cpp) (OpenAI Whisper weights) | MIT | `pinned` | Multilingual transcription model |
| `seslen-tts` | [Seslen TTS](https://pypi.org/project/seslen-tts/) | Code: MIT; voice weights: CC BY-SA 4.0 | `pinned` | Offline Turkish voiceover |
| `piper-tts` | [Piper](https://github.com/OHF-Voice/piper1-gpl) | GPL-3.0-or-later | `pinned` | Offline English, German, and French voiceover |
| `piper-voices` | [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) | Per voice (see [below](#output-voice-and-media-asset-licensing)) | `pinned` | Voice models for Piper |
| `cmudict` | [CMUdict](https://github.com/cmusphinx/cmudict) | BSD-2-Clause | `pinned` | English pronunciation in Turkish voiceover |
| `deepfilternet` | [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) | MIT or Apache-2.0 | `pinned` | Speech noise reduction |
| `rhubarb` | [Rhubarb Lip Sync](https://github.com/DanielSWolf/rhubarb-lip-sync) | MIT | `pinned` | 2D lip sync |
| `earshot` | [Earshot](https://github.com/Leonxlnx/earshot) | MIT | `pinned` | Procedural sound effects |
| `realesrgan` | [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (ncnn Vulkan) | BSD-3-Clause (Real-ESRGAN); MIT (ncnn Vulkan port) | `pinned` | Image upscaling |
| `rembg` | [rembg](https://github.com/danielgatis/rembg) | MIT (downloaded models carry their own) | `rolling` | Background removal |
| `tesseract` | [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) | Apache-2.0 | `rolling` | Text recognition |
| `tessdata` | [tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) | Apache-2.0 | `pinned` | OCR language data |
| `clip-onnx` | [Transformers.js](https://github.com/huggingface/transformers.js) | Apache-2.0 | `pinned` | Local inference for media pre-filtering |
| `clip-model` | [CLIP ViT-B/32 ONNX](https://huggingface.co/Xenova/clip-vit-base-patch32) | MIT (OpenAI CLIP) | `pinned` | Image and text matching model |

### Design, data, diagram, 3D, and QR libraries and CLIs

| Component | Upstream Project | License | Version Policy | Integration Role |
| --- | --- | --- | --- | --- |
| `antv-infographic` | [AntV Infographic](https://github.com/antvis/Infographic) | MIT | `pinned` | Offline infographics |
| `openpencil` | [OpenPencil](https://github.com/open-pencil/open-pencil) | MIT | `pinned` | Multi-artboard design layouts |
| `openpencil-skills` | [OpenPencil skill](https://github.com/open-pencil/open-pencil/tree/master/skills/open-pencil) | MIT | `pinned` | Upstream agent skill for OpenPencil |
| `gmic` | [G'MIC](https://gmic.eu) | CeCILL-2.1 | `rolling` | Inpainting and color matching |
| `typst` | [Typst](https://github.com/typst/typst) | Apache-2.0 | `pinned` | Multi-page PDF layout |
| `echarts` | [Apache ECharts](https://github.com/apache/echarts) | Apache-2.0 | `pinned` | Charts |
| `katex` | [KaTeX](https://github.com/KaTeX/KaTeX) | MIT | `pinned` | Math and science formulas |
| `viz` | [Viz.js](https://github.com/mdaines/viz-js) | MIT (includes Graphviz, under the EPL) | `pinned` | Graph diagrams |
| `three` | [Three.js](https://github.com/mrdoob/three.js) | MIT | `pinned` | Offline 3D scenes |
| `gltf-transform` | [glTF Transform](https://github.com/donmccurdy/glTF-Transform) | MIT | `pinned` | 3D asset processing |
| `zxing` | [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) / [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp) | MIT (wrapper); Apache-2.0 (ZXing-C++) | `pinned` | QR and barcode generation and verification |

### Packaging and environment helpers

| Component | Upstream Project | License | Version Policy | Integration Role |
| --- | --- | --- | --- | --- |
| `uv` | [uv](https://github.com/astral-sh/uv) | Apache-2.0 or MIT | `pinned` | Isolated Python tool environments |

## Output, voice, and media asset licensing

You are responsible for meeting license, attribution, and rights obligations when you deliver generated media.

- **Seslen TTS voice weights:** CC BY-SA 4.0 (attribution and share-alike).
- **Piper voices:** check each voice's `MODEL_CARD`, which is installed next to the voice.

  | Voice | License |
  | --- | --- |
  | `en_US-ljspeech-medium` | Public domain |
  | `en_US-joe-medium` | CC0 |
  | `de_DE-thorsten-medium` | CC0 |
  | `de_DE-thorsten_emotional-medium` | CC0 |
  | `de_DE-kerstin-medium` | CC0, with Hi-Fi TTS base-model attribution (CC BY 4.0) |
  | `fr_FR-siwis-medium` | CC BY 4.0, plus Hi-Fi TTS attribution (CC BY 4.0) |
  | `fr_FR-gilles-medium` | CC0 |

- **CMUdict:** BSD-2-Clause, Copyright Carnegie Mellon University.
- **Lucide icons** (fetched by `oc_icons`): ISC; icons derived from Feather are MIT.
- **Fonts** (fetched by `oc_fonts` from Google Fonts / Fontsource): each family has its own license, commonly SIL OFL 1.1.
- **Stock and reference sources:**
  - Pixabay: [Pixabay Content License](https://pixabay.com/service/license-summary/).
  - Openverse and Wikimedia Commons: licensed per item. Verify the license and attribution at the original source.
  - Poly Haven: CC0.

An open content license does not clear third-party trademarks, personality rights, or property rights.

## Runtime npm dependencies

The `oc-studio` package declares [`@opencode/plugin`](https://www.npmjs.com/package/@opencode/plugin) (MIT) as a peer dependency. It and its own dependencies are governed by the licenses shipped with them in `node_modules`. The bundled OC-Studio MCP servers declare no third-party runtime dependencies.

## Open-source craft acknowledgements

Some OC-Studio skill documents draw on concepts and techniques from the projects below. They are rewrites tailored to OC-Studio's local-first tools, not copied files or bundled source code. The license links point to the standard license texts for reference: [MIT](https://opensource.org/license/mit) and [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0).

| Source | License | Use and modification context |
| --- | --- | --- |
| [`ArnavPuri/designskills`](https://github.com/ArnavPuri/designskills) | [MIT](https://opensource.org/license/mit) | Static design concepts, adapted for local-first tools |
| [`moihars/carousel-skill`](https://github.com/moihars/carousel-skill) | [MIT](https://opensource.org/license/mit) | Carousel design concepts, adapted for local-first tools |
| [`mayorXBT/carousel-claude-skill`](https://github.com/mayorXBT/carousel-claude-skill) | [MIT](https://opensource.org/license/mit) | Carousel design concepts, adapted for local-first tools |
| [`aosoficial/agent-infographic-skill`](https://github.com/aosoficial/agent-infographic-skill) | [MIT](https://opensource.org/license/mit) | Infographic design concepts, adapted for local-first tools |
| [`antvis/Infographic`](https://github.com/antvis/Infographic) | [MIT](https://opensource.org/license/mit) | Infographic design concepts, adapted for local-first tools |
| [`Vincentwei1021/video-shotcraft`](https://github.com/Vincentwei1021/video-shotcraft) | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Motion techniques, modified and reimplemented in HTML/CSS/GSAP for OC-Studio |
| [`davidpastorvicente/image-to-svg-skill`](https://github.com/davidpastorvicente/image-to-svg-skill) | [MIT](https://opensource.org/license/mit) | Logo construction techniques, adapted for Inkscape; reference commit `5832eaac5b0f3e7ae5dbb377041c4d4d6d34dae1` |
| LevyBytes | [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0) | Task-phrase routing pattern; only the author and pattern attribution was recorded, without a repository URL |
