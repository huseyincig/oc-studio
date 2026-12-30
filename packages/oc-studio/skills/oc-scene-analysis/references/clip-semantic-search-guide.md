# CLIP Semantic Pre-filtering

Local text-to-image search for narrowing a large keyframe, B-roll or media archive to a shortlist
(Transformers.js Apache-2.0; CLIP ViT-B/32 ONNX weights MIT — see `THIRD_PARTY_NOTICES.md`). Use the `clip-onnx` path and the `Offline cacheDir` reported by
`oc_doctor`; versions are pinned in `upstream-manifest.json`. Never run a tool `oc_doctor`
reports as `missing`, `error` or `unsupported`, or whose detail says it is unmanaged; a managed
`outdated` copy only if healthy and compatible, else update it via `/oc-doctor`.

Platforms: Linux x64/arm64, Apple Silicon macOS (`darwin-arm64`) and Windows x64/arm64; unavailable on
Intel macOS (`darwin-x64`) because `onnxruntime-node` ships no binding for it, so review contact sheets
there.

## Scope and honesty

- Use it **only for English-prompt candidate pre-filtering**, for example cutting dozens or hundreds
  of frames to a small shortlist before looking at them. Translate other requests into a short
  English visual description.
- The quantized `ViT-B/32` model is English-oriented and can misrank plain colors, counts, text in
  images and subtle details.
- **Never** treat a CLIP score as final editorial selection, a viral or performance prediction, or
  visual QA. Inspect every shortlisted frame directly. A low score does not prove that a shot is
  absent.
- Small sets need no CLIP: look at the contact sheet.

## Offline run

CPU only and fully offline, with `@huggingface/transformers` from the `clip-onnx` path and the
pre-cached `Xenova/clip-vit-base-patch32`. Never allow a remote download.

Every image path given to `RawImage.read` (or a `pipeline`) must be a verified local workspace file.
`RawImage.read` fetches URLs, and `allowRemoteModels = false` does not stop that, so check the whole
list before the loop: reject `http://`, `https://` or any other URL, and any path (including through
a symlink) that leaves the workspace.

```js
// Run as an ES module (.mjs). clipOnnxPath and cacheDir come from oc_doctor.
import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const { env, AutoTokenizer, AutoProcessor, CLIPModel, RawImage } = await import(
  pathToFileURL(join(clipOnnxPath, "dist", "transformers.node.mjs")).href
);
env.cacheDir = cacheDir;
env.localModelPath = cacheDir; // read the managed files directly
env.allowRemoteModels = false;

const root = await realpath(workspaceRoot);
const files = await Promise.all(frames.map(async (frame) => {
  // Two or more characters before ":" is a URL scheme; a Windows drive letter is one.
  if (/^[a-z][a-z0-9+.-]+:/i.test(frame)) throw new Error(`Not a local file: ${frame}`);
  const file = await realpath(resolve(root, frame));
  const inside = relative(root, file);
  if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`Outside the workspace: ${frame}`);
  }
  return file;
}));

const id = "Xenova/clip-vit-base-patch32";
const tokenizer = await AutoTokenizer.from_pretrained(id);
const processor = await AutoProcessor.from_pretrained(id);
const model = await CLIPModel.from_pretrained(id, { dtype: "q8" });

const text = tokenizer(["a person holding a coffee cup"], { padding: true, truncation: true });
const scores = [];
for (const file of files) {
  const inputs = await processor(await RawImage.read(file));
  const { logits_per_image } = await model({ ...text, ...inputs });
  scores.push({ file, score: logits_per_image.data[0] });
}
const shortlist = scores.sort((a, b) => b.score - a.score).slice(0, 12);
```

Load the model once per batch, and do not run large CLIP batches alongside heavy renders or encodes.
The example scores the model directly because a single-prompt zero-shot `pipeline` normalizes every
image to the same score. Scores only rank frames for the same prompt; they are not
probabilities. If loading fails, report it and review contact sheets instead.
