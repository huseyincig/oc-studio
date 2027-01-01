import { deflateSync } from "node:zlib";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcKritaServer, PNG_SIGNATURE,
  type KritaBinary, type KritaBridgeResponse, type KritaBridgeStatus, type KritaCommandExecutor,
  type OcKritaBridgeClient,
} from "../src/index";
import type { JsonObject } from "../src/types";

const tempDirs: string[] = [];
function makeTempDir(prefix = "oc-krita-truth-"): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type, "ascii"), data]), crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
function makePng(width = 16, height = 16): Buffer {
  const rowBytes = width * 3, raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * (rowBytes + 1) + 1 + x * 3;
    raw[p] = (x * 17) % 256; raw[p + 1] = (y * 17) % 256; raw[p + 2] = 120;
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
function makePngWithSrgb(width = 32, height = 32): Buffer {
  const base = makePng(width, height);
  const ihdrEnd = 8 + 12 + 13;
  return Buffer.concat([base.subarray(0, ihdrEnd), pngChunk("sRGB", Buffer.from([0])), base.subarray(ihdrEnd)]);
}
function pngChunkTypes(buffer: Buffer): Array<{ type: string; data: Buffer; crcValid: boolean }> {
  const out: Array<{ type: string; data: Buffer; crcValid: boolean }> = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset), type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    out.push({ type, data, crcValid: buffer.readUInt32BE(offset + 8 + length) === crc32(buffer.subarray(offset + 4, offset + 8 + length)) });
    offset += 12 + length;
    if (type === "IEND") break;
  }
  return out;
}
function makeKra(width: number, height: number, colorSpace = "RGBA", profile = "sRGB-elle-V2-srgbtrc.icc"): Buffer {
  const maindoc = `<image width="${width}" height="${height}" x-res="144" y-res="144" colorspacename="${colorSpace}" colorspacedepth="U8" profile="${profile}"><stack><layer name="Background" nodetype="paintlayer" visible="1" opacity="255" compositeop="normal"/></stack></image>`;
  const entries: Array<[string, string]> = [["mimetype", "application/x-krita"], ["maindoc.xml", maindoc]];
  const chunks: Buffer[] = [], centrals: Buffer[] = []; let offset = 0;
  for (const [nameText, text] of entries) {
    const name = Buffer.from(nameText, "utf8"), raw = Buffer.from(text, "utf8"), crc = crc32(raw);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14); local.writeUInt32LE(raw.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26); name.copy(local, 30);
    chunks.push(local, raw);
    const cd = Buffer.alloc(46 + name.length);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(raw.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42); name.copy(cd, 46);
    centrals.push(cd); offset += local.length + raw.length;
  }
  const directory = Buffer.concat(centrals), eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6); eocd.writeUInt32LE(entries.length, 8); eocd.writeUInt32LE(entries.length, 10); eocd.writeUInt32LE(directory.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, directory, eocd]);
}
const TIFF_BYTES = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const runningStatus: KritaBridgeStatus = {
  installed: true, enabledInKritaRc: true, running: true,
  pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop",
  kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json",
};
const offlineStatus: KritaBridgeStatus = { ...runningStatus, running: false };
const binary: KritaBinary = {
  executablePath: "/opt/krita/bin/krita", version: "5.2.9",
  versionParts: { major: 5, minor: 2, patch: 9, raw: "krita 5.2.9" },
  platform: "linux", source: "env", supported: true, rawVersion: "krita 5.2.9",
};
function bridgeClient(status: KritaBridgeStatus, onCall: (op: string, args: JsonObject) => KritaBridgeResponse | Promise<KritaBridgeResponse>): OcKritaBridgeClient {
  return {
    status: async () => status,
    call: async (op, args) => onCall(op, args),
    install: async () => status,
    uninstall: async () => status,
  };
}
function parsePayload(result: { content: { type: string; text?: string }[] }): Record<string, unknown> {
  const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

describe("honest export profiles, dpi/scale and unsupported-option rejection (TS)", () => {
  it("sends scale: 2 to the bridge for social_png_2x and reports it", async () => {
    const root = makeTempDir(), calls: Array<{ op: string; args: JsonObject }> = [];
    const client = bridgeClient(runningStatus, (op, args) => {
      calls.push({ op, args });
      writeFileSync(String(args.outputPath), makePng(32, 32));
      return { ok: true, data: { scale: args.scale } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "social", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const result = await renderTool.handler(
      { docId: session.id, mode: "export", profile: "social_png_2x", outputPath: "exports/social.png", overwrite: true },
      { requestId: 1 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toMatchObject({ format: "png", profile: "social_png_2x", scale: 2 });
    expect(parsePayload(result)).toMatchObject({ ok: true, profile: "social_png_2x", format: "png", scale: 2, verified: true, source: "bridge" });
  });

  it("fails cleanly instead of a false 2x claim when social_png_2x falls back to the offline CLI", async () => {
    const root = makeTempDir(), cliCalls: unknown[] = [];
    const executor: KritaCommandExecutor = (invocation) => {
      cliCalls.push(invocation);
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, makePng(16, 16));
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "social-offline", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", profile: "social_png_2x", outputPath: "exports/social.png", overwrite: true },
      { requestId: 2 },
    )).rejects.toThrow(/scale/);
    expect(cliCalls).toHaveLength(0);
    expect(existsSync(path.join(root, "exports", "social.png"))).toBe(false);
  });

  it("sends dpi: 300 to the bridge for print_tiff_300dpi and reports it", async () => {
    const root = makeTempDir(), calls: Array<{ op: string; args: JsonObject }> = [];
    const client = bridgeClient(runningStatus, (op, args) => {
      calls.push({ op, args });
      writeFileSync(String(args.outputPath), TIFF_BYTES);
      return { ok: true, data: { dpi: args.dpi } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "print", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const result = await renderTool.handler(
      { docId: session.id, mode: "export", profile: "print_tiff_300dpi", outputPath: "exports/print.tiff", overwrite: true },
      { requestId: 3 },
    );
    expect(result.isError).toBeUndefined();
    expect(calls[0].args).toMatchObject({ format: "tiff", profile: "print_tiff_300dpi", dpi: 300 });
    expect(parsePayload(result)).toMatchObject({ ok: true, profile: "print_tiff_300dpi", format: "tiff", dpi: 300, verified: true });
  });

  it("rejects dpi on the offline CLI fallback instead of falsely verifying print_tiff_300dpi", async () => {
    const root = makeTempDir(), cliCalls: unknown[] = [];
    const executor: KritaCommandExecutor = (invocation) => {
      cliCalls.push(invocation);
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, TIFF_BYTES);
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "print-offline", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", profile: "print_tiff_300dpi", outputPath: "exports/print.tiff", overwrite: true },
      { requestId: 4 },
    )).rejects.toThrow(/dpi/);
    expect(cliCalls).toHaveLength(0);
  });

  it("rejects region/maxDimension on non-PNG exports and on layers_png before calling the bridge", async () => {
    const root = makeTempDir(), calls: JsonObject[] = [];
    const client = bridgeClient(runningStatus, (op, args) => { calls.push(args); return { ok: true, data: {} }; });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "reject", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", format: "jpg", maxDimension: 640, outputPath: "exports/x.jpg" },
      { requestId: 5 },
    )).rejects.toThrow(/maxDimension/);
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", format: "tiff", region: { x: 0, y: 0, width: 4, height: 4 }, outputPath: "exports/x.tiff" },
      { requestId: 6 },
    )).rejects.toThrow(/region/);
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", profile: "layers_png", region: { x: 0, y: 0, width: 4, height: 4 }, outputDir: "layers" },
      { requestId: 7 },
    )).rejects.toThrow(/layers_png/);
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", profile: "layers_png", maxDimension: 640, outputDir: "layers" },
      { requestId: 8 },
    )).rejects.toThrow(/layers_png/);
    expect(calls).toHaveLength(0);
  });

  it("allows region on a PNG bridge export but rejects maxDimension on the offline CLI fallback", async () => {
    const root = makeTempDir(), calls: Array<{ op: string; args: JsonObject }> = [];
    const client = bridgeClient(runningStatus, (op, args) => {
      calls.push({ op, args });
      writeFileSync(String(args.outputPath), makePng(8, 8));
      return { ok: true, data: {} };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "region", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const region = { x: 0, y: 0, width: 8, height: 8 };
    const ok = await renderTool.handler(
      { docId: session.id, mode: "export", format: "png", region, outputPath: "exports/crop.png", overwrite: true },
      { requestId: 9 },
    );
    expect(ok.isError).toBeUndefined();
    expect(calls[0].args).toMatchObject({ format: "png", region });
    expect(parsePayload(ok)).toMatchObject({ ok: true, region, verified: true });

    const offlineRoot = makeTempDir(), cliCalls: unknown[] = [];
    const executor: KritaCommandExecutor = (invocation) => {
      cliCalls.push(invocation);
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, makePng(16, 16));
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const offlineClient = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const offline = createOcKritaServer({ workspaceRoot: offlineRoot, binary, bridgeClient: offlineClient, executor });
    const offlineSession = offline.runtime.store.createSession({ title: "region-offline", initialBuffer: Buffer.from("KRA") });
    const offlineRender = offline.tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(offlineRender.handler(
      { docId: offlineSession.id, mode: "export", format: "png", maxDimension: 800, outputPath: "exports/small.png", overwrite: true },
      { requestId: 10 },
    )).rejects.toThrow(/maxDimension/);
    expect(cliCalls).toHaveLength(0);
  });

  it("reports transformed: true for a previewMode-only offline preview transform", async () => {
    const root = makeTempDir();
    const executor: KritaCommandExecutor = (invocation) => {
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, makePng(16, 16));
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "gray", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const result = await renderTool.handler(
      { docId: session.id, mode: "preview", previewMode: "grayscale", inlineImage: false },
      { requestId: 11 },
    );
    expect(result.isError).toBeUndefined();
    expect(parsePayload(result)).toMatchObject({ ok: true, mode: "preview", previewMode: "grayscale", transformed: true });
  });

  it("preserves the actual color profile and computes profileFallback for convert_color_space", async () => {
    const root = makeTempDir();
    let bridgeProfile: JsonObject = {
      colorModel: "RGBA", colorDepth: "U8",
      colorProfile: "sRGB-elle-V2-srgbtrc.icc",
      requestedColorProfile: "Custom.icc", profileFallback: true,
    };
    const client = bridgeClient(runningStatus, (op) => {
      if (op === "doc_filter_color") return { ok: true, data: bridgeProfile };
      return { ok: true, data: {} };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "color", initialBuffer: Buffer.from("KRA") });
    const filterTool = tools.find((tool) => tool.name === "doc_filter_color")!;
    const args = { docId: session.id, op: "convert_color_space", colorModel: "RGBA", colorDepth: "U8", colorProfile: "Custom.icc" };
    const first = await filterTool.handler({ ...args }, { requestId: 12 });
    expect(first.isError).toBeUndefined();
    expect(parsePayload(first)).toMatchObject({
      ok: true, op: "convert_color_space",
      colorProfile: "sRGB-elle-V2-srgbtrc.icc", requestedColorProfile: "Custom.icc", profileFallback: true,
    });

    // An older bridge that only reports the actual profile: TS must still derive the truthful fallback flag.
    bridgeProfile = { colorModel: "RGBA", colorDepth: "U8", colorProfile: "sRGB-elle-V2-srgbtrc.icc" };
    const second = await filterTool.handler({ ...args }, { requestId: 13 });
    expect(second.isError).toBeUndefined();
    expect(parsePayload(second)).toMatchObject({
      ok: true, op: "convert_color_space",
      colorProfile: "sRGB-elle-V2-srgbtrc.icc", requestedColorProfile: "Custom.icc", profileFallback: true,
    });
  });

  it("requires positive bridge acknowledgement of scale and dpi (a stale bridge must not verify)", async () => {
    const root = makeTempDir(), cliCalls: unknown[] = [];
    const executor: KritaCommandExecutor = (invocation) => {
      cliCalls.push(invocation);
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, makePng(32, 32));
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    // Stale bridge: writes a file but never echoes scale/dpi back.
    const client = bridgeClient(runningStatus, (op, args) => {
      const target = String(args.outputPath);
      writeFileSync(target, target.endsWith(".tiff") ? TIFF_BYTES : makePng(32, 32));
      return { ok: true, data: {} };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    const social = runtime.store.createSession({ title: "stale-scale", initialBuffer: Buffer.from("KRA") });
    await expect(renderTool.handler(
      { docId: social.id, mode: "export", profile: "social_png_2x", outputPath: "exports/social.png", overwrite: true },
      { requestId: 20 },
    )).rejects.toThrow(/scale/);
    const print = runtime.store.createSession({ title: "stale-dpi", initialBuffer: Buffer.from("KRA") });
    await expect(renderTool.handler(
      { docId: print.id, mode: "export", profile: "print_tiff_300dpi", outputPath: "exports/print.tiff", overwrite: true },
      { requestId: 21 },
    )).rejects.toThrow(/dpi/);
    expect(cliCalls).toHaveLength(0);
    expect(existsSync(path.join(root, "exports", "social.png"))).toBe(false);
    expect(existsSync(path.join(root, "exports", "print.tiff"))).toBe(false);
  });

  it("rejects a bridge-reported transformed: false when a region transform was requested", async () => {
    const root = makeTempDir(), cliCalls: unknown[] = [];
    const executor: KritaCommandExecutor = (invocation) => {
      cliCalls.push(invocation);
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      writeFileSync(target, makePng(8, 8));
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const client = bridgeClient(runningStatus, (op, args) => {
      writeFileSync(String(args.outputPath), makePng(8, 8));
      return { ok: true, data: { transformed: false } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const session = runtime.store.createSession({ title: "no-transform", initialBuffer: Buffer.from("KRA") });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", format: "png", region: { x: 0, y: 0, width: 8, height: 8 }, outputPath: "exports/crop.png", overwrite: true },
      { requestId: 22 },
    )).rejects.toThrow(/region/);
    expect(cliCalls).toHaveLength(0);
  });

  it("verifies scaled PNG dimensions against the known canvas size and preserves an sRGB chunk", async () => {
    const root = makeTempDir();
    let written: Buffer = makePng(32, 32);
    const client = bridgeClient(runningStatus, (op, args) => {
      writeFileSync(String(args.outputPath), written);
      return { ok: true, data: { scale: 2, transformed: true } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;

    // Bridge claims a 2x scale but ships the unscaled 16x16 canvas: dimension check must fail.
    const wrongSession = runtime.store.createSession({ title: "wrong-size", initialBuffer: makeKra(16, 16) });
    written = makePng(16, 16);
    await expect(renderTool.handler(
      { docId: wrongSession.id, mode: "export", profile: "social_png_2x", outputPath: "exports/wrong.png", overwrite: true },
      { requestId: 23 },
    )).rejects.toThrow(/dimensions|expected/);
    expect(existsSync(path.join(root, "exports", "wrong.png"))).toBe(false);

    // Correct 32x32 output without an sRGB chunk: TS must insert a valid one after IHDR.
    const session = runtime.store.createSession({ title: "right-size", initialBuffer: makeKra(16, 16) });
    written = makePng(32, 32);
    const result = await renderTool.handler(
      { docId: session.id, mode: "export", profile: "social_png_2x", outputPath: "exports/social.png", overwrite: true },
      { requestId: 24 },
    );
    expect(result.isError).toBeUndefined();
    expect(parsePayload(result)).toMatchObject({ ok: true, scale: 2, width: 32, height: 32, verified: true });
    const chunks = pngChunkTypes(readFileSync(path.join(root, "exports", "social.png")));
    expect(chunks[0].type).toBe("IHDR");
    expect(chunks[1]).toMatchObject({ type: "sRGB", crcValid: true });
    expect(chunks[1].data).toEqual(Buffer.from([0]));

    // An already-sRGB-tagged scaled PNG must not gain a duplicate chunk.
    const taggedSession = runtime.store.createSession({ title: "tagged", initialBuffer: makeKra(16, 16) });
    written = makePngWithSrgb(32, 32);
    const tagged = await renderTool.handler(
      { docId: taggedSession.id, mode: "export", profile: "social_png_2x", outputPath: "exports/tagged.png", overwrite: true },
      { requestId: 25 },
    );
    expect(tagged.isError).toBeUndefined();
    const taggedChunks = pngChunkTypes(readFileSync(path.join(root, "exports", "tagged.png")));
    expect(taggedChunks.filter((chunk) => chunk.type === "sRGB")).toHaveLength(1);

    // maxDimension applies before scale (16 -> 8 -> 16); a bridge shipping 32x32 ignored the cap.
    const cappedSession = runtime.store.createSession({ title: "capped", initialBuffer: makeKra(16, 16) });
    written = makePng(32, 32);
    await expect(renderTool.handler(
      { docId: cappedSession.id, mode: "export", profile: "social_png_2x", maxDimension: 8, outputPath: "exports/capped.png", overwrite: true },
      { requestId: 27 },
    )).rejects.toThrow(/dimensions|expected/);
    expect(existsSync(path.join(root, "exports", "capped.png"))).toBe(false);
  });

  function offlineCli(written: () => Buffer) {
    const root = makeTempDir();
    const executor: KritaCommandExecutor = (invocation) => {
      const target = invocation.args[invocation.args.indexOf("--export-filename") + 1];
      const sequence = invocation.args.includes("--export-sequence");
      for (const file of sequence ? ["0000", "0001"].map((frame) => target.replace("0000", frame)) : [target]) writeFileSync(file, written());
      return { exitCode: 0, stdout: "ok", stderr: "" };
    };
    const client = bridgeClient(offlineStatus, async () => ({ ok: false, code: "NO_BRIDGE", error: "offline" }));
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, binary, bridgeClient: client, executor });
    const session = (colorSpace?: string, profile?: string) => runtime.store.createSession({ title: "cli", initialBuffer: makeKra(16, 16, colorSpace, profile) });
    const tool = (name: string) => tools.find((item) => item.name === name)!;
    return { root, session, tool };
  }

  it("tags untagged sRGB PNGs from the CLI fallback, including sequence frames", async () => {
    const { root, session, tool } = offlineCli(() => makePng(16, 16));
    const docId = session().id;
    const single = await tool("doc_render_export").handler(
      { docId, mode: "export", format: "png", outputPath: "exports/cli.png" }, { requestId: 30 });
    await tool("doc_render_export").handler(
      { docId, mode: "export", profile: "animation_frames_png", outputDir: "frames" }, { requestId: 31 });
    await tool("doc_animation_ops").handler(
      { docId, op: "export_frame_sequence", outputDir: "ops-frames" }, { requestId: 32 });
    const files = ["exports/cli.png", "frames/frame-0000.png", "frames/frame-0001.png", "ops-frames/frame-0000.png", "ops-frames/frame-0001.png"];
    for (const file of files) {
      const chunks = pngChunkTypes(readFileSync(path.join(root, file)));
      expect(chunks[1], file).toMatchObject({ type: "sRGB", crcValid: true });
    }
    expect(parsePayload(single)).toMatchObject({ source: "krita-cli", sizeBytes: readFileSync(path.join(root, "exports/cli.png")).length });
  });

  it("leaves CLI PNGs byte-identical when already profiled or when the document is not RGB", async () => {
    const plain = makePng(16, 16), ihdrEnd = 8 + 12 + 13;
    const profiled = Buffer.concat([plain.subarray(0, ihdrEnd), pngChunk("iCCP", Buffer.concat([Buffer.from("icc\0\0", "latin1"), deflateSync(Buffer.alloc(132))])), plain.subarray(ihdrEnd)]);
    for (const [written, colorSpace] of [[profiled, "RGBA"], [plain, "CMYK"], [plain, "GRAYA"]] as const) {
      const { root, session, tool } = offlineCli(() => written);
      const docId = session(colorSpace).id;
      await tool("doc_render_export").handler({ docId, mode: "export", format: "png", outputPath: "exports/cli.png" }, { requestId: 33 });
      await tool("doc_animation_ops").handler({ docId, op: "export_frame_sequence", outputDir: "frames" }, { requestId: 34 });
      for (const file of ["exports/cli.png", "frames/frame-0000.png"]) expect(readFileSync(path.join(root, file)), `${colorSpace} ${file}`).toEqual(written);
    }
  });

  function liveBridge(written: () => Buffer) {
    const root = makeTempDir();
    const client = bridgeClient(runningStatus, (op, args) => {
      if (args.outputDir === undefined) {
        writeFileSync(String(args.outputPath), written());
        return { ok: true, data: {} };
      }
      const items = ["0000", "0001"].map((name) => {
        const file = path.join(String(args.outputDir), `${name}.png`);
        writeFileSync(file, written());
        return { outputPath: file, path: file, sizeBytes: written().length };
      });
      return { ok: true, data: op === "doc_animation_ops" ? { frames: items, count: 2 } : { outputs: items, files: items.map((item) => item.path), count: 2 } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = (colorSpace?: string) => runtime.store.createSession({ title: "live", initialBuffer: makeKra(16, 16, colorSpace) });
    const tool = (name: string) => tools.find((item) => item.name === name)!;
    const exportAll = async (docId: string) => ({
      single: parsePayload(await tool("doc_render_export").handler({ docId, mode: "export", format: "png", outputPath: "exports/live.png" }, { requestId: 40 })),
      layers: parsePayload(await tool("doc_render_export").handler({ docId, mode: "export", profile: "layers_png", outputDir: "layers" }, { requestId: 41 })),
      frames: parsePayload(await tool("doc_render_export").handler({ docId, mode: "export", profile: "animation_frames_png", outputDir: "frames" }, { requestId: 42 })),
      ops: parsePayload(await tool("doc_animation_ops").handler({ docId, op: "export_frame_sequence", outputDir: "ops-frames" }, { requestId: 43 })),
    });
    const files = ["exports/live.png", ...["layers", "frames", "ops-frames"].flatMap((dir) => [`${dir}/0000.png`, `${dir}/0001.png`])];
    return { root, runtime, session, exportAll, files };
  }

  type Sized = { outputPath: string; sizeBytes: number };

  it("tags untagged RGB PNGs from the live bridge and reports the published sizes", async () => {
    const { root, session, exportAll, files } = liveBridge(() => makePng(16, 16));
    const { single, layers, frames, ops } = await exportAll(session().id);
    for (const file of files) {
      expect(pngChunkTypes(readFileSync(path.join(root, file)))[1], file).toMatchObject({ type: "sRGB", crcValid: true });
    }
    const reported = [single, ...(layers.outputs as Sized[]), ...(frames.frames as Sized[]), ...(ops.frames as Sized[])] as Sized[];
    expect(reported).toHaveLength(files.length);
    for (const item of reported) expect(item.sizeBytes, item.outputPath).toBe(readFileSync(item.outputPath).length);
  });

  it("leaves bridge PNGs byte-identical when already profiled or when the document is not RGB", async () => {
    const plain = makePng(16, 16), ihdrEnd = 8 + 12 + 13;
    const profiled = Buffer.concat([plain.subarray(0, ihdrEnd), pngChunk("iCCP", Buffer.concat([Buffer.from("icc\0\0", "latin1"), deflateSync(Buffer.alloc(132))])), plain.subarray(ihdrEnd)]);
    for (const [written, colorSpace] of [[profiled, "RGBA"], [makePngWithSrgb(16, 16), "RGBA"], [plain, "CMYKA"], [plain, "GRAYA"]] as const) {
      const { root, session, exportAll, files } = liveBridge(() => written);
      await exportAll(session(colorSpace).id);
      for (const file of files) expect(readFileSync(path.join(root, file)), `${colorSpace} ${file}`).toEqual(written);
    }
  });

  it("never tags a grayscale PNG as sRGB, even when the .kra is unreadable", async () => {
    for (const colorType of [0, 4]) {
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = colorType;
      const gray = Buffer.concat([Buffer.from([...PNG_SIGNATURE]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(Buffer.alloc(colorType === 4 ? 3 : 2))), pngChunk("IEND", Buffer.alloc(0))]);
      const { root, runtime, exportAll, files } = liveBridge(() => gray);
      await exportAll(runtime.store.createSession({ title: "unreadable", initialBuffer: Buffer.from("KRA") }).id);
      for (const file of files) expect(readFileSync(path.join(root, file)), `${colorType} ${file}`).toEqual(gray);
    }
  });

  it("does not tag CLI PNGs from a linear or wide-gamut RGB document as sRGB", async () => {
    for (const profile of ["sRGB-elle-V2-g10.icc", "Rec2020-elle-V4-g10.icc", "Adobe RGB (1998)"]) {
      const plain = makePng(16, 16);
      const { root, session, tool } = offlineCli(() => plain);
      const docId = session("RGBA", profile).id;
      await tool("doc_render_export").handler({ docId, mode: "export", format: "png", outputPath: "exports/cli.png" }, { requestId: 44 });
      await tool("doc_animation_ops").handler({ docId, op: "export_frame_sequence", outputDir: "frames" }, { requestId: 45 });
      for (const file of ["exports/cli.png", "frames/frame-0000.png"]) expect(readFileSync(path.join(root, file)), `${profile} ${file}`).toEqual(plain);
    }
  });

  it("refreshes sizeBytes for the bridge frame shape that only carries `path`", async () => {
    const root = makeTempDir(), plain = makePng(16, 16);
    const client = bridgeClient(runningStatus, (_op, args) => {
      const file = path.join(String(args.outputDir), "frame-0000.png");
      writeFileSync(file, plain);
      return { ok: true, data: { frames: [{ frame: 0, path: file, sizeBytes: plain.length }], count: 1 } };
    });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const docId = runtime.store.createSession({ title: "frames", initialBuffer: makeKra(16, 16) }).id;
    const result = await tools.find((item) => item.name === "doc_animation_ops")!.handler({ docId, op: "export_frame_sequence", outputDir: "frames" }, { requestId: 46 });
    const published = path.join(root, "frames", "frame-0000.png"), size = readFileSync(published).length;
    expect(size).toBeGreaterThan(plain.length);
    expect(parsePayload(result).frames).toEqual([{ frame: 0, path: published, sizeBytes: size }]);
  });

  it("rejects a scaled export exceeding the canvas limits before calling the bridge when size is known", async () => {
    const root = makeTempDir(), calls: JsonObject[] = [];
    const client = bridgeClient(runningStatus, (op, args) => { calls.push(args); return { ok: true, data: { scale: 2, transformed: true } }; });
    const { runtime, tools } = createOcKritaServer({ workspaceRoot: root, detect: async () => null, bridgeClient: client });
    const session = runtime.store.createSession({ title: "too-big", initialBuffer: makeKra(9000, 10) });
    const renderTool = tools.find((tool) => tool.name === "doc_render_export")!;
    await expect(renderTool.handler(
      { docId: session.id, mode: "export", profile: "social_png_2x", outputPath: "exports/big.png", overwrite: true },
      { requestId: 26 },
    )).rejects.toThrow(/16384|exceeds/);
    expect(calls).toHaveLength(0);
  });
});
