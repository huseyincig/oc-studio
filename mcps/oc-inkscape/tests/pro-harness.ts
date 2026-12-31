import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import {
  createOcInkscapeServer, PNG_SIGNATURE,
  type InkscapeCommandInvocation, type InkscapeInfo, type McpServer, type TextContent, type ToolResult,
} from "../src/index";

const tempDirs: string[] = [];
export function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "oc-inkscape-pro-"));
  tempDirs.push(dir);
  return dir;
}
export function cleanupTempDirs(): void {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}
export function pngBuffer(width: number, height: number): Buffer {
  const stride = width * 3 + 1, raw = Buffer.alloc(height * stride, 90);
  for (let y = 0; y < height; y += 1) raw[y * stride] = 0;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export const MOCK_BINARY: InkscapeInfo = {
  cliPath: "/opt/mock/inkscape", guiPath: "/opt/mock/inkscape-gui", platform: "linux", source: "env",
  version: "1.4.2", versionParts: [1, 4, 2], actions: ["object-to-path", "path-union", "path-fracture", "path-flatten", "path-split"],
  actionListSupported: true, rawVersion: "Inkscape 1.4.2 (mock)",
};

/** `query` stands in for `inkscape --query-all` stdout; empty output means no live geometry. */
export function createProHarness(binary: InkscapeInfo = MOCK_BINARY, query: (svg: string) => string = () => "") {
  const workspaceRoot = makeTempDir();
  const calls: InkscapeCommandInvocation[] = [];
  const renderedSvgs: string[] = [];
  const runner = (invocation: InkscapeCommandInvocation) => {
    calls.push(invocation);
    const { args } = invocation;
    const output = args.find((arg) => arg.startsWith("--export-filename="))?.slice("--export-filename=".length);
    if (args.includes("--query-all")) return { exitCode: 0, stdout: query(readFileSync(args[args.length - 1], "utf8")), stderr: "" };
    if (output) {
      const source = readFileSync(args[args.length - 1], "utf8");
      renderedSvgs.push(source);
      if (args.some((arg) => arg.startsWith("--actions="))) writeFileSync(output, source);
      else if (args.includes("--export-type=png")) writeFileSync(output, pngBuffer(16, 16));
      else if (args.includes("--export-type=pdf")) writeFileSync(output, "%PDF-1.5\n1 0 obj << /Type /Font >> endobj\n");
      else writeFileSync(output, source);
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcInkscapeServer({ workspaceRoot, binary, runner, fontDirs: [] });
  return { workspaceRoot, calls, renderedSvgs, server, runtime };
}

let rpcId = 0;
export async function callTool(server: McpServer, name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const response = await server.handleMessage({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } });
  if (!response || !("result" in response)) throw new Error(`RPC failed: ${JSON.stringify(response)}`);
  return response.result as ToolResult;
}
export function textOf(result: ToolResult): string {
  return result.content.filter((item): item is TextContent => item.type === "text").map((item) => item.text).join("\n");
}
export function data<T = Record<string, any>>(result: ToolResult): T {
  const text = textOf(result);
  if (result.isError) throw new Error(text);
  return JSON.parse(text) as T;
}
export async function newDoc(server: McpServer, svg?: string, size = 200): Promise<{ docId: string; workingPath: string }> {
  const created = data(await callTool(server, "doc_create", { width: size, height: size }));
  if (svg) data(await callTool(server, "doc_write_svg", { docId: created.docId, svg }));
  return { docId: created.docId, workingPath: created.workingPath };
}
export const SVG_HEAD = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="200" height="200" viewBox="0 0 200 200">`;
