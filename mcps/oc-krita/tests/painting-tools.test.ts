/** MCP-layer schemas, validation and preview inspection modes for the painting upgrade. */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer, type KritaBridgeStatus, type OcKritaBridgeClient, type ToolResult } from "../src/index";
import { transformPngPreview } from "../src/png-transform";

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-paint-ts-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, "ascii"); data.copy(out, 8);
  return out;
}
function png(width: number, height: number, pixels: number[][], bitDepth = 8): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = bitDepth; ihdr[9] = 6;
  const rows: number[] = [];
  for (let y = 0; y < height; y += 1) {
    rows.push(0);
    for (let x = 0; x < width; x += 1) for (const value of pixels[y * width + x]) rows.push(...(bitDepth === 16 ? [value, value] : [value]));
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))]);
}
function pixelsOf(buffer: Buffer): number[][] {
  const width = buffer.readUInt32BE(16), length = buffer.readUInt32BE(33), raw = inflateSync(buffer.subarray(41, 41 + length));
  return Array.from({ length: width }, (_, x) => [...raw.subarray(1 + x * 4, 5 + x * 4)]);
}

function harness() {
  const workspaceRoot = makeTempDir(), calls: Array<{ op: string; args: Record<string, any> }> = [];
  writeFileSync(path.join(workspaceRoot, "art.kra"), "kra-bytes");
  writeFileSync(path.join(workspaceRoot, "ref.png"), png(1, 1, [[1, 2, 3, 255]]));
  const status = { installed: true, enabledInKritaRc: true, running: true } as KritaBridgeStatus;
  const options = { omitHidden: false };
  const bridgeClient: OcKritaBridgeClient = {
    status: async () => status, install: async () => status, uninstall: async () => status,
    call: async (op, args) => {
      calls.push({ op, args });
      if (op !== "doc_render_export") return { ok: true, data: {} };
      writeFileSync(args.outputPath as string, png(2, 1, [[255, 0, 0, 255], [0, 0, 0, 0]]));
      return { ok: true, data: args.hideLayers && !options.omitHidden ? { hiddenLayers: args.hideLayers as string[] } : {} };
    },
  };
  const { server } = createOcKritaServer({ workspaceRoot, bridgeClient });
  const rpc = async (method: string, params: Record<string, unknown>): Promise<any> => ((await server.handleMessage({ jsonrpc: "2.0", id: 1, method, params })) as any).result;
  const call = (name: string, args: Record<string, unknown>): Promise<ToolResult> => rpc("tools/call", { name, arguments: args });
  const open = async (): Promise<string> => JSON.parse(((await call("doc_open", { path: "art.kra" })).content[0] as { text: string }).text).docId;
  return { workspaceRoot, calls, options, status, rpc, call, open };
}

describe("painting tool schemas", () => {
  it("declares every operation parameter for single and batched calls", async () => {
    const { tools } = await harness().rpc("tools/list", {});
    const schema = (name: string) => tools.find((tool: { name: string }) => tool.name === name).inputSchema.properties;
    const expected: Record<string, string[]> = {
      doc_layer_ops: ["name", "parent", "layer", "target", "direction", "visible", "opacity", "blendMode", "inheritAlpha", "alphaLocked", "locked", "animated", "passThrough", "newName", "path", "filter", "config", "children", "x", "y", "width", "height", "scaleX", "scaleY", "rotate", "flipH", "flipV", "fit", "guide", "vanishingPoint", "vanishingPoints", "horizonY", "rays", "heads", "columns", "rows", "color", "strokeWidth", "colors", "stops", "from", "to", "gradientType"],
      doc_paint_ops: ["layer", "name", "points", "size", "color", "opacity", "flow", "hardness", "spacing", "scatter", "tip", "grain", "seed", "mirror", "axis", "sizePressure", "opacityPressure", "minSize", "smoothing", "strength", "from", "to", "colors", "stops", "gradientType", "fill", "stroke", "strokeWidth", "tolerance", "sampleLayer", "gapClose", "x", "y", "width", "height", "bounds", "shape"],
      doc_filter_color: ["layer", "parent", "name", "nonDestructive", "config", "curves", "master", "red", "green", "blue"],
    };
    for (const [tool, keys] of Object.entries(expected)) {
      const properties = schema(tool);
      for (const key of keys) {
        expect(properties, `${tool}.${key}`).toHaveProperty(key);
        if (tool !== "doc_filter_color") expect(properties.ops.items.properties, `${tool}.ops[].${key}`).toHaveProperty(key);
      }
    }
    expect(schema("doc_layer_ops").op.enum).toEqual(expect.arrayContaining(["add_clipping_group", "mask_from_selection", "mask_gradient", "transform_layer", "import_reference_layer", "add_guide_layer"]));
    expect(schema("doc_paint_ops").op.enum).toContain("smudge");
    expect(schema("doc_filter_color").op.enum).toEqual(expect.arrayContaining(["gradientmap", "noise"]));
    expect(schema("doc_layer_ops").blendMode.enum).toContain("soft_light_svg");
    expect(schema("doc_render_export").previewMode.enum).toEqual(["normal", "grayscale", "silhouette", "flip_horizontal"]);
  });

  it("normalises blend modes and rejects bad values before reaching the bridge", async () => {
    const { calls, call, open, workspaceRoot } = harness(), docId = await open();
    await call("doc_layer_ops", { docId, op: "set_layer_props", layer: "a", blendMode: "Addition" });
    expect(calls.find((item) => item.op === "doc_layer_ops")!.args.blendMode).toBe("add");
    await call("doc_layer_ops", { docId, op: "import_reference_layer", path: "ref.png" });
    expect(calls.filter((item) => item.op === "doc_layer_ops").at(-1)!.args.path).toBe(path.join(workspaceRoot, "ref.png"));
    const before = calls.length;
    for (const [tool, args] of [
      ["doc_layer_ops", { op: "set_layer_props", layer: "a", blendMode: "sparkle" }],
      ["doc_layer_ops", { op: "import_reference_layer", path: "../outside.png" }],
      ["doc_paint_ops", { op: "smudge" }],
      ["doc_paint_ops", { op: "paint_stroke", points: [[1, 1]], tip: "laser" }],
      ["doc_paint_ops", { op: "paint_stroke", points: [[1, 1]], mirror: "z" }],
      ["doc_paint_ops", { op: "paint_stroke", points: [[1, 1]], hardness: 3 }],
      ["doc_paint_ops", { op: "flood_fill", x: 1 }],
    ] as Array<[string, Record<string, unknown>]>) {
      expect((await call(tool, { docId, ...args })).isError, JSON.stringify(args)).toBe(true);
    }
    expect(calls).toHaveLength(before);
  });
});

describe("preview inspection modes", () => {
  const source = [[255, 0, 0, 255], [0, 0, 0, 0]];
  it.each([
    ["grayscale", [[54, 54, 54, 255], [0, 0, 0, 0]]],
    ["silhouette", [[0, 0, 0, 255], [255, 255, 255, 255]]],
    ["flip_horizontal", [source[1], source[0]]],
  ] as const)("applies %s to 8 and 16 bit PNGs", (mode, expected) => {
    for (const depth of [8, 16]) {
      const file = path.join(makeTempDir(), "p.png");
      writeFileSync(file, png(2, 1, source, depth));
      expect(transformPngPreview(file, undefined, undefined, mode)).toMatchObject({ transformed: true, width: 2, height: 1 });
      expect(pixelsOf(readFileSync(file))).toEqual(expected);
    }
  });

  it("renders the requested mode, forwards hideLayers and never mutates the document", async () => {
    const { calls, call, open } = harness(), docId = await open();
    const result = await call("doc_render_export", { docId, previewMode: "flip_horizontal", hideLayers: ["01-background"], inlineImage: false });
    const meta = JSON.parse((result.content[0] as { text: string }).text);
    expect(meta).toMatchObject({ previewMode: "flip_horizontal", hiddenLayers: ["01-background"], source: "bridge" });
    expect(pixelsOf(readFileSync(meta.outputPath))).toEqual([[0, 0, 0, 0], [255, 0, 0, 255]]);
    expect(calls.map((item) => item.op)).toEqual(["doc_open", "doc_render_export"]);
  });

  it("refuses to fake hideLayers or a mode on export", async () => {
    const live = harness(), liveId = await live.open();
    expect((await live.call("doc_render_export", { docId: liveId, mode: "export", previewMode: "grayscale" })).isError).toBe(true);
    live.options.omitHidden = true;
    expect((await live.call("doc_render_export", { docId: liveId, hideLayers: ["a"] })).isError).toBe(true);
    const offline = harness(), offlineId = await offline.open();
    offline.status.running = false;
    const result = await offline.call("doc_render_export", { docId: offlineId, hideLayers: ["a"] });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("live bridge");
  });
});
