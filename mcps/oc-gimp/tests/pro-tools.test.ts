import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcGimpServer, GIMP_CANVAS_PRESETS, PNG_SIGNATURE,
  type GimpBinary, type GimpCommandExecutor, type McpServer, type TextContent, type ToolResult,
} from "../src/index";
import { inspectPngBuffer } from "../src/png-inspect";

const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), crc = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
/** 2x1 RGB: one pure red pixel, one pure blue pixel. */
function redBluePng(): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 0, 0, 255]))), chunk("IEND", Buffer.alloc(0))]);
}

const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4 (mock)",
};
interface Job { action: string; workingXcfPath: string; outputPath?: string; compareXcfPath?: string; params: Record<string, any>; }

function harness() {
  const workspaceRoot = mkdtempSync(path.join(tmpdir(), "oc-gimp-protools-"));
  tempDirs.push(workspaceRoot);
  const jobs: Job[] = [];
  const executor: GimpCommandExecutor = (invocation) => {
    const job = JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8")) as Job;
    jobs.push(job);
    if (job.action === "create") writeFileSync(job.workingXcfPath, "XCF");
    if (job.outputPath) writeFileSync(job.outputPath, redBluePng());
    writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: { results: [{ destructive: true }] }, error: null, steps: [] }));
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcGimpServer({ workspaceRoot, binary: BINARY, executor });
  const session = runtime.store.createSession({ title: "Pro" });
  writeFileSync(session.workingPath, "XCF");
  return { workspaceRoot, jobs, server, runtime, docId: session.id };
}
async function call(server: McpServer, name: string, args: Record<string, unknown>): Promise<ToolResult> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return (response as unknown as { result: ToolResult }).result;
}
const text = (result: ToolResult): string => result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n");
const json = (result: ToolResult): Record<string, any> => {
  if (result.isError) throw new Error(text(result));
  return JSON.parse(text(result)) as Record<string, any>;
};

describe("oc-gimp pro tool surface", () => {
  it("offers the A4 bleed preset at 300 DPI", async () => {
    expect(GIMP_CANVAS_PRESETS.print_a4_300dpi_bleed).toMatchObject({ width: 2551, height: 3579, dpi: 300 });
    const { server, jobs } = harness();
    json(await call(server, "doc_create", { preset: "print_a4_300dpi_bleed" }));
    expect(jobs.at(-1)?.params).toMatchObject({ width: 2551, height: 3579, dpi: 300 });
  });

  it("forwards new filter parameters", async () => {
    const { server, jobs, docId } = harness();
    json(await call(server, "doc_filter_ops", { docId, op: "add_filter", filter: "gimp:curves", points: [0, 0, 1, 1] }));
    json(await call(server, "doc_filter_ops", { docId, op: "add_filter", filter: "gegl:displace", auxInputLayer: "map", blendMode: "overlay", opacity: 0.5 }));
    expect(jobs[0].params.points).toEqual([0, 0, 1, 1]);
    expect(jobs[1].params).toMatchObject({ auxInputLayer: "map", blendMode: "overlay", opacity: 0.5 });
  });

  it("confines mask_from_file to workspace PNG files", async () => {
    const { server, jobs, docId, workspaceRoot } = harness();
    writeFileSync(path.join(workspaceRoot, "mask.png"), redBluePng());
    writeFileSync(path.join(workspaceRoot, "mask.jpg"), "x");
    json(await call(server, "doc_mask_ops", { docId, op: "mask_from_file", layer: "base", path: "mask.png" }));
    expect(path.isAbsolute(jobs[0].params.path)).toBe(true);
    for (const bad of [undefined, "../outside.png", "/etc/passwd", "mask.jpg"]) {
      expect((await call(server, "doc_mask_ops", { docId, op: "mask_from_file", layer: "base", path: bad })).isError).toBe(true);
    }
    expect(jobs).toHaveLength(1);
  });

  it("exports a mask without snapshotting and guards overwrite and escapes", async () => {
    const { server, jobs, docId, runtime, workspaceRoot } = harness();
    mkdirSync(path.join(workspaceRoot, "masks"));
    const args = { docId, op: "export_mask", layer: "base", outputPath: "masks/m.png" };
    expect(json(await call(server, "doc_mask_ops", args))).toMatchObject({ relativePath: "masks/m.png", width: 2, height: 1 });
    expect(existsSync(path.join(workspaceRoot, "masks", "m.png"))).toBe(true);
    expect(jobs[0].action).toBe("export_mask");
    expect(runtime.store.getSession(docId).snapshotCount).toBe(0);
    expect((await call(server, "doc_mask_ops", args)).isError).toBe(true);
    expect((await call(server, "doc_mask_ops", { ...args, outputPath: "../m.png" })).isError).toBe(true);
    expect((await call(server, "doc_mask_ops", { ...args, outputPath: "masks/m.jpg" })).isError).toBe(true);
  });

  it.each([
    ["doc_selection_ops", "selection_from"], ["doc_selection_ops", "selection_border"], ["doc_selection_ops", "save_channel"],
    ["doc_selection_ops", "load_channel"], ["doc_mask_ops", "gradient_mask"], ["doc_color_grade", "convert_color_profile"],
  ])("accepts %s %s", async (tool, op) => {
    const { server, docId } = harness();
    json(await call(server, tool, { docId, op }));
  });

  it.each(["transform_perspective", "shear_layer", "add_group_layer", "heal_spot", "clone_stroke"])("accepts edit kind %s", async (kind) => {
    const { server, docId } = harness();
    json(await call(server, "doc_edit_batch", { docId, ops: [{ kind }] }));
  });

  it("passes the snapshot path for before/after previews", async () => {
    const { server, jobs, docId, runtime } = harness();
    const snapshot = runtime.store.snapshotWorkingCopy(docId, "before");
    const result = await call(server, "doc_render_preview", { docId, compareSnapshotId: snapshot.id, viewMode: "alpha", inlineImage: false });
    expect(json(result)).toMatchObject({ compareSnapshotId: snapshot.id, viewMode: "alpha" });
    expect(jobs[0].compareXcfPath).toBe(snapshot.path);
    expect((await call(server, "doc_render_preview", { docId, compareSnapshotId: "nope" })).isError).toBe(true);
  });

  it.each([{ zoom: 2 }, { zoom: 5, region: { x: 0, y: 0, width: 4, height: 4 } }, { viewMode: "xray" }, { backdrop: "plaid" }])(
    "rejects preview options %j before launching GIMP", async (options) => {
      const { server, jobs, docId } = harness();
      expect((await call(server, "doc_render_preview", { docId, ...options })).isError).toBe(true);
      expect(jobs).toHaveLength(0);
    });

  it("reports RGB histograms and region means for plate matching", async () => {
    const { server, docId } = harness();
    const result = json(await call(server, "doc_inspect", { docId, includeHistogram: true, regions: [{ x: 0, y: 0, width: 1, height: 1 }] }));
    expect(result.histogram.meanRgb).toEqual({ r: 127.5, g: 0, b: 127.5 });
    expect(result.histogram.rgbHistogram.bins).toBe(32);
    expect(result.histogram.rgbHistogram.r[31]).toBe(1);
    expect(result.histogram.rgbHistogram.b[0]).toBe(1);
    expect(result.histogram.regionStats).toMatchObject([{ x: 0, y: 0, width: 1, height: 1, pixels: 1, meanRgb: { r: 255, g: 0, b: 0 } }]);
  });

  it("rejects a region entirely outside the image", () => {
    expect(() => inspectPngBuffer(redBluePng(), { regions: [{ x: 9, y: 0, width: 1, height: 1 }] })).toThrow(/outside/);
  });
});
