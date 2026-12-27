import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toAssetRows } from "../src/asset-rows.js";
import { parseProbe } from "../src/qa/qa-media.js";
import { mergeQaReport, writeQaReport } from "../src/qa/qa-report.js";
import type { QaResult } from "../src/qa/qa-types.js";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? {} : loadGui(id, cache, dirname(resolved))),
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

const REPORT = "projects/p1/qa/qa-report.json";
const REEL = "projects/p1/exports/reel.mp4";
const METADATA = { width: 1080, height: 1920, durationSec: 15, fps: 30, codec: "H.264" };
const FIELDS = ["width", "height", "durationSec", "durationSeconds", "fps", "codec"];

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-meta-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};

const probed = (content: string): QaResult => {
  const info = parseProbe(JSON.stringify({
    streams: [{ codec_type: "video", codec_name: "h264", width: 1080, height: 1920, avg_frame_rate: "30/1" }],
    format: { format_name: "mov,mp4", duration: "15.000000" },
  }))!;
  return {
    status: "pass",
    findings: [],
    files: [{
      path: REEL, kind: "video", status: "pass",
      sha256: createHash("sha256").update(content).digest("hex"), sizeBytes: Buffer.byteLength(content), ...info,
    }],
  };
};

/** Lists the workspace through the RPC row shaping and GUI normalization. */
async function listed() {
  const assets = [REPORT, REEL].map((path) => ({
    path, absolutePath: join(root, path), kind: path === REEL ? "video" : "document", sizeBytes: statSync(join(root, path)).size,
  }));
  const cache = new Map<string, unknown>();
  const rows = loadGui("shell/studio-state.js", cache).normalizeAssetRows(await toAssetRows(assets as never, root), [root]);
  const reel = rows.find((row: any) => row.path === REEL);
  const report = rows.find((row: any) => row.path === REPORT);
  const host = { state: { assets: rows, textPreviews: {} }, t: (key: string) => key };
  const spec = Object.fromEntries(loadGui("modules/preview-spec-sheet.js", cache).specRows(host, reel)
    .map((row: any) => [row.id, row.value]));
  return { reel, report, spec };
}

describe("QA media metadata from ffprobe to the Spec Sheet", () => {
  it("records only valid measurements on a report proof", () => {
    const result = probed("one");
    expect(mergeQaReport({}, result, "now").merged.fileHashes).toEqual([expect.objectContaining(METADATA)]);
    const invalid = { ...result, files: [{ ...result.files[0]!, width: 0, height: -1, durationSec: NaN, fps: Infinity, codec: " " }] };
    const [proof] = mergeQaReport({}, invalid, "now").merged.fileHashes as object[];
    for (const field of FIELDS) expect(proof).not.toHaveProperty(field);
  });

  it("records no duration for a still, whose ffprobe duration is nominal", () => {
    const file = { ...probed("one").files[0]!, path: "a.jpg", kind: "image" as const, fps: undefined, durationSec: 0.04 };
    const [proof] = mergeQaReport({}, { ...probed("one"), files: [file] }, "now").merged.fileHashes as object[];
    expect(proof).not.toHaveProperty("durationSec");
    expect(proof).toMatchObject({ width: 1080, height: 1920 });
  });

  it("shows the measured values while the checked bytes are unchanged", async () => {
    put(REEL, "one");
    await writeQaReport(root, REPORT, probed("one"), "now");
    const { reel, report, spec } = await listed();
    expect(reel).toMatchObject({ width: 1080, height: 1920, durationSeconds: 15, fps: 30, codec: "H.264" });
    expect(reel.qa.files).toEqual([expect.objectContaining({ hashStatus: "match", fps: 30, codec: "H.264" })]);
    expect(spec).toMatchObject({ dimensions: "1080×1920", duration: "15 s", fps: "30", codec: "H.264" });
    for (const field of FIELDS) expect(report).not.toHaveProperty(field);
  });

  it("drops the measurements once the file changes", async () => {
    put(REEL, "one");
    await writeQaReport(root, REPORT, probed("one"), "now");
    put(REEL, "edited");
    const { reel, spec } = await listed();
    expect(reel.qa.hashStatus).toBe("stale");
    for (const field of FIELDS) {
      expect(reel).not.toHaveProperty(field);
      expect(reel.raw).not.toHaveProperty(field);
      expect(reel.qa.files[0]).not.toHaveProperty(field);
    }
    for (const id of ["dimensions", "duration", "fps", "codec"]) expect(spec).not.toHaveProperty(id);
  });
});
