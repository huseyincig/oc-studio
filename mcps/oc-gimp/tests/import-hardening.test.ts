import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createOcGimpServer, type GimpBinary, type GimpCommandExecutor, type McpServer, type TextContent, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
  bytes.writeUInt32BE(13, 8); bytes.write("IHDR", 12); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}
function jpeg(width: number, height: number): Buffer {
  const app = Buffer.alloc(2 + 60000);
  app.writeUInt16BE(0xffe1, 0); app.writeUInt16BE(60000, 2);
  const frame = Buffer.from([0xff, 0xc2, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  frame.writeUInt16BE(height, 5); frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app, app, frame]);
}
function webp(chunk: "VP8 " | "VP8L" | "VP8X", width: number, height: number): Buffer {
  const bytes = Buffer.alloc(30);
  bytes.write("RIFF", 0); bytes.write("WEBP", 8); bytes.write(chunk, 12);
  if (chunk === "VP8X") { bytes.writeUIntLE(width - 1, 24, 3); bytes.writeUIntLE(height - 1, 27, 3); }
  else if (chunk === "VP8L") { bytes[20] = 0x2f; bytes.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 21); }
  else { bytes.set([0x9d, 0x01, 0x2a], 23); bytes.writeUInt16LE(width, 26); bytes.writeUInt16LE(height, 28); }
  return bytes;
}
/** One IFD per page; widths are LONG, heights SHORT. */
function tiff(littleEndian: boolean, ...pages: [number, number][]): Buffer {
  const ifdSize = 2 + 2 * 12 + 4, bytes = Buffer.alloc(8 + pages.length * ifdSize);
  const u16 = (value: number, at: number) => littleEndian ? bytes.writeUInt16LE(value, at) : bytes.writeUInt16BE(value, at);
  const u32 = (value: number, at: number) => littleEndian ? bytes.writeUInt32LE(value, at) : bytes.writeUInt32BE(value, at);
  bytes.write(littleEndian ? "II" : "MM", 0); u16(42, 2); u32(8, 4);
  pages.forEach(([width, height], page) => {
    const start = 8 + page * ifdSize;
    u16(2, start);
    u16(256, start + 2); u16(4, start + 4); u32(1, start + 6); u32(width, start + 10);
    u16(257, start + 14); u16(3, start + 16); u32(1, start + 18); u16(height, start + 22);
    u32(page + 1 < pages.length ? start + ifdSize : 0, start + 26);
  });
  return bytes;
}
function bmp(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(54);
  bytes.write("BM", 0); bytes.writeUInt32LE(40, 14); bytes.writeInt32LE(width, 18); bytes.writeInt32LE(height, 22);
  return bytes;
}

const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.0", guiPath: "/opt/mock/gimp-3.0", version: "3.0.4",
  versionParts: { major: 3, minor: 0, patch: 4, raw: "GIMP 3.0.4 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.0.4 (mock)",
};

function harness() {
  const root = mkdtempSync(path.join(tmpdir(), "oc-gimp-import-"));
  tempDirs.push(root);
  const jobs: { params: Record<string, any> }[] = [];
  const executor: GimpCommandExecutor = (invocation) => {
    jobs.push(JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8")));
    writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: {}, error: null, steps: [] }));
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcGimpServer({ workspaceRoot: root, binary: BINARY, executor });
  const session = runtime.store.createSession({ title: "Import" });
  writeFileSync(session.workingPath, "XCF");
  return { root, jobs, server, docId: session.id };
}
async function call(server: McpServer, name: string, args: Record<string, unknown>): Promise<{ error: boolean; text: string }> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const result = (response as unknown as { result: ToolResult }).result;
  return { error: result.isError === true, text: result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n") };
}
const importOp = (h: ReturnType<typeof harness>, fields: Record<string, unknown>) =>
  call(h.server, "doc_edit_batch", { docId: h.docId, ops: [{ kind: "import_layer", ...fields }] });
const maskOp = (h: ReturnType<typeof harness>, file: string) =>
  call(h.server, "doc_mask_ops", { docId: h.docId, op: "mask_from_file", layer: "base", path: file });

async function expectRejected(h: ReturnType<typeof harness>, result: Promise<{ error: boolean; text: string }>, message: RegExp) {
  const { error, text } = await result;
  expect(error, text).toBe(true);
  expect(text).toMatch(message);
  expect(h.jobs).toHaveLength(0);
}

describe("import_layer and mask_from_file input hardening", () => {
  it.each([
    ["png", png(40, 30)], ["jpeg", jpeg(40, 30)], ["webp lossy", webp("VP8 ", 40, 30)], ["webp lossless", webp("VP8L", 40, 30)],
    ["webp extended", webp("VP8X", 40, 30)], ["tiff le", tiff(true, [40, 30])], ["tiff be", tiff(false, [40, 30])], ["bmp", bmp(40, -30)],
  ])("accepts %s", async (_label, bytes) => {
    const h = harness();
    writeFileSync(path.join(h.root, "asset.bin"), bytes);
    const { error, text } = await importOp(h, { path: "asset.bin" });
    expect(error, text).toBe(false);
  });

  it.each(["path", "sourcePath", "file"])("sends only canonical path when given %s", async (key) => {
    const h = harness();
    writeFileSync(path.join(h.root, "a.png"), png(4, 4));
    await importOp(h, { [key]: "a.png" });
    const op = h.jobs[0].params.ops[0];
    expect(op.path).toBe(path.join(h.root, "a.png"));
    expect(op).not.toHaveProperty("sourcePath");
    expect(op).not.toHaveProperty("file");
  });

  it("drops the aliases it did not choose", async () => {
    const h = harness();
    writeFileSync(path.join(h.root, "a.png"), png(4, 4));
    await importOp(h, { path: "a.png", sourcePath: "/etc/passwd", file: "" });
    const op = h.jobs[0].params.ops[0];
    expect(op.path).toBe(path.join(h.root, "a.png"));
    expect(op).not.toHaveProperty("sourcePath");
    expect(op).not.toHaveProperty("file");
  });

  it.each([
    [{ path: 5, sourcePath: "a.png" }], [{ path: "a.png", sourcePath: ["/etc/passwd"] }],
    [{ path: "a.png", file: { uri: "/etc/passwd" } }], [{ path: "a.png", file: null }],
  ])("rejects non-string alias %j", async (fields) => {
    const h = harness();
    writeFileSync(path.join(h.root, "a.png"), png(4, 4));
    await expectRejected(h, importOp(h, fields), /must be a string/);
  });

  it.each([
    ["an SVG", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), /Unsupported image format/],
    ["an XCF", Buffer.from("gimp xcf v011\0"), /Unsupported image format/],
    ["an empty file", Buffer.alloc(0), /Unsupported image format/],
    ["a truncated PNG", png(4, 4).subarray(0, 18), /header/],
    ["a JPEG without a frame", Buffer.from([0xff, 0xd8, 0xff, 0xd9]), /header/],
    ["zero-sized PNG", png(0, 4), /header/],
    ["wide PNG", png(20000, 4), /exceeds/],
    ["large-area JPEG", jpeg(9000, 9000), /exceeds/],
    ["wide WebP", webp("VP8X", 20000, 4), /exceeds/],
    ["large TIFF second page", tiff(true, [4, 4], [20000, 4]), /exceeds/],
    ["tall BMP", bmp(4, -20000), /exceeds/],
  ])("rejects %s", async (_label, bytes, message) => {
    const h = harness();
    writeFileSync(path.join(h.root, "a.png"), bytes);
    await expectRejected(h, importOp(h, { path: "a.png" }), message);
    const isPng = bytes[0] === 0x89;
    await expectRejected(h, maskOp(h, "a.png"), isPng ? message : /allowed: PNG\./);
  });

  it("rejects directories, missing files and oversized files", async () => {
    const h = harness();
    mkdirSync(path.join(h.root, "dir.png"));
    writeFileSync(path.join(h.root, "big.png"), png(4, 4));
    truncateSync(path.join(h.root, "big.png"), 256 * 1024 * 1024 + 1);
    for (const [file, message] of [["dir.png", /regular file/], ["missing.png", /regular file/], ["big.png", /byte limit/]] as const) {
      await expectRejected(h, importOp(h, { path: file }), message);
      await expectRejected(h, maskOp(h, file), message);
    }
  });

  it("keeps mask_from_file limited to PNG content", async () => {
    const h = harness();
    writeFileSync(path.join(h.root, "a.png"), jpeg(4, 4));
    await expectRejected(h, maskOp(h, "a.png"), /PNG/);
  });
});
