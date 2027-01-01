/** Sequence export overwrite protection, import header checks and heavy-op bridge timeouts. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcKritaServer, PNG_SIGNATURE, type JsonObject, type KritaBinary, type KritaBridgeStatus,
  type KritaCommandExecutor, type OcKritaBridgeClient, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
function makeTempDir(): string { const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-audit-"))); tempDirs.push(dir); return dir; }
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, "ascii"); data.copy(out, 8);
  return out;
}
function png(width = 1, height = 1): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), chunk("IHDR", ihdr), chunk("sRGB", Buffer.from([0])), chunk("IDAT", deflateSync(Buffer.from([0, 1, 2, 3, 4]))), chunk("IEND", Buffer.alloc(0))]);
}
const binary: KritaBinary = {
  executablePath: "/opt/krita/bin/krita", version: "5.2.9",
  versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" },
  platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9",
};

function harness(running: boolean, layerNames = ["a", "b"]) {
  const root = makeTempDir(), calls: Array<{ op: string; args: JsonObject; timeoutMs?: number }> = [];
  const status = { installed: true, enabledInKritaRc: true, running } as KritaBridgeStatus;
  const write = (dir: string, name: string): string => { mkdirSync(dir, { recursive: true }); const file = path.join(dir, name); writeFileSync(file, png()); return file; };
  const bridgeClient: OcKritaBridgeClient = {
    status: async () => status, install: async () => status, uninstall: async () => status,
    call: async (op, args, options) => {
      calls.push({ op, args, timeoutMs: options?.timeoutMs });
      const dir = String(args.outputDir);
      if (args.profile === "layers_png") {
        const outputs = layerNames.map((name) => ({ layer: name, outputPath: write(dir, `${name}.png`) }));
        return { ok: true, data: { directory: dir, outputs, files: outputs.map((item) => item.outputPath) } };
      }
      if (args.op === "export_frame_sequence") {
        const frames = [0, 1].map((frame) => ({ frame, path: write(dir, `frame-000${frame}.png`) }));
        return { ok: true, data: { directory: dir, frames, count: 2 } };
      }
      return { ok: true, data: {} };
    },
  };
  const executor: KritaCommandExecutor = (invocation) => {
    const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
    for (const frame of [0, 1]) writeFileSync(`${target.slice(0, -8)}000${frame}.png`, png());
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcKritaServer({ workspaceRoot: root, bridgeClient, binary, executor });
  const session = runtime.store.createSession({ title: "audit", initialBuffer: Buffer.from("KRA") });
  const rpc = async (method: string, params: Record<string, unknown>): Promise<any> => ((await server.handleMessage({ jsonrpc: "2.0", id: 1, method, params })) as any).result;
  const call = (name: string, args: Record<string, unknown>): Promise<ToolResult> => rpc("tools/call", { name, arguments: { docId: session.id, ...args } });
  return { root, calls, rpc, call };
}
const textOf = (result: ToolResult): string => (result.content[0] as { text: string }).text;
const sequences: Array<[string, Record<string, unknown>]> = [
  ["doc_animation_ops", { op: "export_frame_sequence", outputDir: "out" }],
  ["doc_render_export", { mode: "export", profile: "animation_frames_png", outputDir: "out" }],
];

describe("sequence exports honour overwrite", () => {
  const variants = [
    ...sequences.flatMap(([tool, args]) => [[tool, args, true, "frame-0001.png"], [tool, args, false, "frame-0001.png"]] as const),
    ["doc_render_export", { mode: "export", profile: "layers_png", outputDir: "out" }, true, "b.png"] as const,
  ];
  it.each(variants)("%s %o bridge=%s keeps existing files unless overwrite is set", async (tool, args, running, victim) => {
    const { root, call } = harness(running), out = path.join(root, "out");
    mkdirSync(out); writeFileSync(path.join(out, victim), "keep me");
    const refused = await call(tool, args);
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("overwrite");
    expect(readFileSync(path.join(out, victim), "utf8")).toBe("keep me");
    expect(readdirSync(out)).toEqual([victim]);
    const allowed = await call(tool, { ...args, overwrite: true });
    expect(allowed.isError, textOf(allowed)).toBeUndefined();
    expect(readFileSync(path.join(out, victim)).equals(png())).toBe(true);
    expect(readdirSync(out)).toHaveLength(2);
    expect(textOf(allowed)).not.toContain(".tmp");
    for (const file of JSON.parse(textOf(allowed)).frames?.map((frame: { path: string }) => frame.path) ?? []) expect(existsSync(file)).toBe(true);
  });

  it("rejects outputs that resolve to the same file name", async () => {
    const { root, call } = harness(true, ["same", "same"]);
    const result = await call("doc_render_export", { mode: "export", profile: "layers_png", outputDir: "out", overwrite: true });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("same.png");
    expect(readdirSync(path.join(root, "out"))).toEqual([]);
  });

  it("declares overwrite on doc_animation_ops", async () => {
    const { tools } = await harness(true).rpc("tools/list", {});
    expect(tools.find((tool: { name: string }) => tool.name === "doc_animation_ops").inputSchema.properties).toHaveProperty("overwrite");
  });
});

describe("import header checks", () => {
  it.each(["import_file_layer", "import_reference_layer"])("%s rejects SVG and oversized headers before the bridge", async (op) => {
    const { root, calls, call } = harness(true);
    writeFileSync(path.join(root, "vector.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
    writeFileSync(path.join(root, "disguised.png"), "<svg><image href='file:///etc/passwd'/></svg>");
    writeFileSync(path.join(root, "wide.png"), png(20000, 1));
    writeFileSync(path.join(root, "area.png"), png(16000, 16000));
    for (const file of ["vector.svg", "disguised.png", "wide.png", "area.png"]) {
      const result = await call("doc_layer_ops", { op, path: file });
      expect(result.isError, file).toBe(true);
      expect(textOf(result), file).toMatch(/raster image|exceeds/);
    }
    expect(calls).toHaveLength(0);
  });
});

describe("heavy paint ops", () => {
  it("get a longer bridge timeout than light calls", async () => {
    const { calls, call } = harness(true);
    await call("doc_paint_ops", { op: "list_brush_presets" });
    await call("doc_paint_ops", { op: "flood_fill", color: "#ffffff" });
    await call("doc_layer_ops", { op: "mask_gradient", layer: "a" });
    const timeout = (op: string, kind: string): number => calls.find((item) => item.op === op && item.args.op === kind)!.timeoutMs!;
    expect(timeout("doc_paint_ops", "list_brush_presets")).toBeLessThanOrEqual(30_000);
    for (const value of [timeout("doc_paint_ops", "flood_fill"), timeout("doc_layer_ops", "mask_gradient")]) {
      expect(value).toBeGreaterThan(60_000);
      expect(value).toBeLessThanOrEqual(120_000);
    }
  });
});
