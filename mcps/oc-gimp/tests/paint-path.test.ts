import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildGimpPythonScript } from "../src/gimp-python-gen";
import {
  createEditTools, createOcGimpServer, type GimpBinary, type GimpCommandExecutor, type TextContent, type ToolResult,
} from "../src/index";
import { assertSafeSvg } from "../src/svg-input";
import { findPython3 } from "./python-probe";

const fakeGiRoot = fileURLToPath(new URL("./fake_gi", import.meta.url));
const python3 = findPython3();
const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

type Call = Record<string, any> & { kind: string };
function run(action: string, op: Record<string, unknown>, env: Record<string, string> = {}) {
  const root = tempDir("oc-gimp-paint-");
  const script = path.join(root, "job.py"), jobFile = path.join(root, "job.json");
  const resultFile = path.join(root, "result.json"), logFile = path.join(root, "calls.ndjson");
  writeFileSync(script, buildGimpPythonScript(), "utf8");
  writeFileSync(jobFile, JSON.stringify({ action, params: { ops: [op] }, workingXcfPath: path.join(root, "work.xcf") }), "utf8");
  const child = spawnSync(python3 ?? "python3", ["-B", script], {
    encoding: "utf8", timeout: 20000,
    env: {
      ...process.env, PYTHONPATH: fakeGiRoot, PYTHONDONTWRITEBYTECODE: "1", OC_GIMP_JOB_FILE: jobFile,
      OC_GIMP_RESULT_FILE: resultFile, FAKE_GIMP_LOG: logFile, FAKE_CANVAS_W: "20", FAKE_CANVAS_H: "10", ...env,
    },
  });
  const payload = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) as { ok: boolean; data: any; error: string | null } : null;
  const calls = existsSync(logFile)
    ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call)
    : [];
  const of = (kind: string) => calls.filter((call) => call.kind === kind);
  const context = () => Object.fromEntries(of("context").map((call) => [call.name, call.value]));
  const ok = () => { expect(payload?.ok, `${child.stderr}\n${payload?.error}`).toBe(true); return payload!.data; };
  const fails = (message: RegExp) => {
    expect(payload?.ok).toBe(false);
    expect(payload?.error).toMatch(message);
    expect(of("file_save")).toHaveLength(0);
    expect(of("context_pop")).toHaveLength(of("context_push").length);
  };
  return { calls, of, context, ok, fails };
}
const edit = (op: Record<string, unknown>, env?: Record<string, string>) => run("edit_batch", { layer: "base", ...op }, env);
const select = (op: Record<string, unknown>, env?: Record<string, string>) => run("selection_ops", op, env);
const line = [{ x: 3, y: 4 }, { x: 5, y: 6 }];
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L9 9"/><path d="M1 1 L2 2"/></svg>';

describe.skipIf(python3 === null)("brush paint ops", () => {
  it("dodges and burns in drawable coordinates inside a restored context", () => {
    const job = edit({ kind: "dodge_burn", mode: "burn", range: "shadows", exposure: 30, brushSize: 9, hardness: 0.2, opacity: 70, points: line }, { FAKE_LAYER_OFFSETS: "2,1" });
    expect(job.ok().results[0]).toMatchObject({ destructive: true, points: 2 });
    expect(job.of("dodgeburn")).toMatchObject([{ target: "base", exposure: 30, type: "Gimp.DodgeBurnType.BURN", mode: "Gimp.TransferMode.SHADOWS", strokes: [1, 3, 3, 5] }]);
    expect(job.context()).toMatchObject({ brush_size: 9, brush_hardness: 0.2, opacity: 70 });
    expect(job.of("context_push")).toHaveLength(1);
    expect(job.of("context_pop")).toHaveLength(1);
  });

  it("defaults to a midtone dodge at exposure 50 from a single x/y", () => {
    const job = edit({ kind: "dodge_burn", x: 4, y: 5 });
    job.ok();
    expect(job.of("dodgeburn")).toMatchObject([{ exposure: 50, type: "Gimp.DodgeBurnType.DODGE", mode: "Gimp.TransferMode.MIDTONES", strokes: [4, 5] }]);
  });

  it("smudges with a pressure", () => {
    const job = edit({ kind: "smudge_stroke", points: line, pressure: 65 });
    job.ok();
    expect(job.of("smudge")).toMatchObject([{ target: "base", pressure: 65, strokes: [3, 4, 5, 6] }]);
  });

  it("airbrushes with the requested color, black by default", () => {
    const colored = edit({ kind: "airbrush_stroke", points: line, color: "#ff8800" });
    colored.ok();
    expect(colored.of("airbrush")).toMatchObject([{ pressure: 50, strokes: [3, 4, 5, 6] }]);
    expect(colored.of("context_set_foreground")).toMatchObject([{ color: "#ff8800" }]);
    const plain = edit({ kind: "airbrush_stroke", points: line });
    plain.ok();
    expect(plain.of("context_set_foreground")).toMatchObject([{ color: "#000000" }]);
  });

  it.each([
    ["dodge_burn", { mode: "lighten" }, /mode/],
    ["dodge_burn", { range: "all" }, /range/],
    ["dodge_burn", { exposure: 101 }, /exposure/],
    ["smudge_stroke", { pressure: -1 }, /pressure/],
    ["smudge_stroke", { points: [{ x: 1, y: 1 }] }, /2 to 1024/],
    ["airbrush_stroke", { color: "sparkly" }, /color/],
    ["airbrush_stroke", { brushSize: 1001 }, /brushSize/],
    ["airbrush_stroke", { points: [] }, /points/],
  ])("rejects %s with %j", (kind, extra, message) => { edit({ kind, points: line, ...extra }).fails(message); });

  it.each([["dodge_burn", "dodgeburn"], ["smudge_stroke", "smudge"], ["airbrush_stroke", "airbrush"]])(
    "fails %s and restores the context when GIMP returns False", (kind, method) => {
      edit({ kind, points: line }, { FAKE_FALSE_METHODS: method }).fails(/returned False/);
    });
});

describe.skipIf(python3 === null)("vector path ops", () => {
  it("imports only the validated SVG string and reports the new paths", () => {
    const job = edit({ kind: "import_svg_path", svg: SVG });
    expect(job.ok().results[0]).toMatchObject({ paths: ["Imported Path", "Imported Path #1"] });
    expect(job.of("import_paths_from_string")).toMatchObject([{ svg: SVG, length: -1, merge: false, scale: false }]);
    expect(job.of("import_paths_from_file")).toHaveLength(0);
  });

  it("merges into one named path when a name is given", () => {
    const job = edit({ kind: "import_svg_path", svg: SVG, name: "logo", scale: true });
    expect(job.ok().results[0]).toMatchObject({ paths: ["logo"] });
    expect(job.of("import_paths_from_string")).toMatchObject([{ merge: true, scale: true }]);
  });

  it.each([
    ["no svg", {}, /svg/],
    ["no importable path", { svg: "<svg/>" }, /no importable paths/],
    ["a name without merging several paths", { svg: SVG, name: "logo", merge: false }, /merge/],
  ])("rejects an import with %s", (_label, extra, message) => { edit({ kind: "import_svg_path", ...extra }).fails(message); });

  it("strokes a path with a line inside a restored context", () => {
    const job = edit({ kind: "stroke_path", pathName: "logo", color: "#112233", lineWidth: 6, opacity: 80 }, { FAKE_PATHS: "logo" });
    job.ok();
    expect(job.of("edit_stroke_item")).toMatchObject([{ target: "base", item: "Path", name: "logo" }]);
    expect(job.context()).toMatchObject({ stroke_method: "Gimp.StrokeMethod.LINE", line_width: 6, opacity: 80 });
    expect(job.of("context_set_foreground")).toMatchObject([{ color: "#112233" }]);
    expect(job.of("context_push")).toHaveLength(1);
    expect(job.of("context_pop")).toHaveLength(1);
  });

  it("strokes a path with the brush paint method", () => {
    const job = edit({ kind: "stroke_path", pathName: "logo", strokeMethod: "paint", brushSize: 12 }, { FAKE_PATHS: "logo" });
    job.ok();
    expect(job.context()).toMatchObject({ stroke_method: "Gimp.StrokeMethod.PAINT_METHOD", brush_size: 12 });
    expect(job.context()).not.toHaveProperty("line_width");
  });

  it.each([
    ["a missing path", { pathName: "nope" }, /Path not found/],
    ["no pathName", {}, /pathName/],
    ["a bad method", { pathName: "logo", strokeMethod: "dash" }, /strokeMethod/],
    ["a bad line width", { pathName: "logo", lineWidth: 0 }, /lineWidth/],
  ])("rejects stroking %s", (_label, extra, message) => { edit({ kind: "stroke_path", ...extra }, { FAKE_PATHS: "logo" }).fails(message); });

  it("turns a path into a selection with the requested channel op", () => {
    const job = select({ kind: "path_to_selection", pathName: "logo", operation: "subtract" }, { FAKE_PATHS: "logo" });
    job.ok();
    expect(job.of("select_item")).toMatchObject([{ item: "Path", name: "logo", operation: "Gimp.ChannelOps.SUBTRACT" }]);
    expect(job.of("context_set_antialias")).toMatchObject([{ value: true }]);
    expect(job.of("context_pop")).toHaveLength(1);
  });

  it.each([
    ["a missing path", { pathName: "nope" }, /Path not found/],
    ["a bad operation", { pathName: "logo", operation: "xor" }, /operation/],
  ])("rejects selecting %s", (_label, extra, message) => { select({ kind: "path_to_selection", ...extra }, { FAKE_PATHS: "logo" }).fails(message); });
});

const BINARY: GimpBinary = {
  cliPath: "/opt/mock/gimp-console-3.2", guiPath: "/opt/mock/gimp-3.2", version: "3.2.2",
  versionParts: { major: 3, minor: 2, patch: 2, raw: "GIMP 3.2.2 (mock)" }, platform: "linux",
  source: "env", supported: true, pythonFuAvailable: true, rawVersion: "GIMP 3.2.2 (mock)",
};

function harness() {
  const workspaceRoot = tempDir("oc-gimp-paint-tools-");
  const jobs: Array<{ action: string; params: Record<string, any> }> = [];
  const executor: GimpCommandExecutor = (invocation) => {
    jobs.push(JSON.parse(readFileSync(String(invocation.env.OC_GIMP_JOB_FILE), "utf8")));
    writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: {}, error: null, steps: [] }));
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const { server, runtime } = createOcGimpServer({ workspaceRoot, binary: BINARY, executor });
  const session = runtime.store.createSession({ title: "Paint" });
  writeFileSync(session.workingPath, "XCF");
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: { docId: session.id, ...args } } });
    const result = (response as unknown as { result: ToolResult }).result;
    return { isError: result.isError === true, text: (result.content[0] as TextContent).text };
  };
  const batch = (op: Record<string, unknown>) => call("doc_edit_batch", { ops: [op] });
  return { workspaceRoot, jobs, runtime, call, batch };
}

describe("paint and path tool surface", () => {
  it("publishes the new kinds and limits in the tool schemas", () => {
    const tools = createEditTools(harness().runtime);
    const schema = (name: string) => tools.find((tool) => tool.name === name)!.inputSchema as any;
    const props = schema("doc_edit_batch").properties.ops.items.properties;
    expect(props.kind.enum).toEqual(expect.arrayContaining(["dodge_burn", "smudge_stroke", "airbrush_stroke", "import_svg_path", "stroke_path"]));
    expect(props.kind.enum).not.toContain("path_to_selection");
    expect(props.mode.enum).toEqual(["dodge", "burn"]);
    expect(props.range.enum).toEqual(["shadows", "midtones", "highlights"]);
    expect(props.strokeMethod.enum).toEqual(["line", "paint"]);
    for (const key of ["exposure", "pressure"]) expect(props[key]).toMatchObject({ minimum: 0, maximum: 100 });
    expect(props.lineWidth).toMatchObject({ minimum: 0.1, maximum: 1000 });
    expect(props.points.maxItems).toBe(1024);
    for (const key of ["svg", "path", "pathName", "color", "merge", "scale", "name"]) expect(props).toHaveProperty(key);
    const selection = schema("doc_selection_ops").properties;
    expect(selection.op.enum).toContain("path_to_selection");
    expect(selection).toHaveProperty("pathName");
  });

  it.each([
    { kind: "dodge_burn", points: line, mode: "dodge", range: "highlights", exposure: 0 },
    { kind: "smudge_stroke", points: line, pressure: 100 },
    { kind: "airbrush_stroke", x: 1, y: 2, color: "#fff" },
    { kind: "import_svg_path", svg: SVG },
    { kind: "stroke_path", pathName: "logo", lineWidth: 0.1 },
  ])("forwards a valid $kind", async (op) => {
    const { jobs, batch } = harness();
    const result = await batch(op);
    expect(result.isError, result.text).toBe(false);
    expect(jobs[0].params.ops[0]).toMatchObject(op);
  });

  it.each([
    [{ kind: "dodge_burn", points: line, exposure: 101 }, /exposure/],
    [{ kind: "dodge_burn", points: line, exposure: "50" }, /exposure/],
    [{ kind: "dodge_burn", points: line, mode: "lighten" }, /mode/],
    [{ kind: "dodge_burn", points: line, range: "all" }, /range/],
    [{ kind: "dodge_burn" }, /points/],
    [{ kind: "smudge_stroke", points: line, pressure: -1 }, /pressure/],
    [{ kind: "smudge_stroke", x: 1, y: 1 }, /points/],
    [{ kind: "airbrush_stroke", points: line, brushSize: 0 }, /brushSize/],
    [{ kind: "airbrush_stroke", points: line, hardness: 2 }, /hardness/],
    [{ kind: "airbrush_stroke", points: line, opacity: 101 }, /opacity/],
    [{ kind: "airbrush_stroke", points: line, color: "url(x)" }, /color/],
    [{ kind: "airbrush_stroke", points: Array(1025).fill({ x: 1, y: 1 }) }, /1024/],
    [{ kind: "airbrush_stroke", points: [{ x: 1 }] }, /points\[0\]/],
    [{ kind: "stroke_path" }, /pathName/],
    [{ kind: "stroke_path", pathName: "a", lineWidth: 1001 }, /lineWidth/],
    [{ kind: "stroke_path", pathName: "a", strokeMethod: "dash" }, /strokeMethod/],
  ])("rejects invalid op #%# before launching GIMP", async (op, message) => {
    const { jobs, batch } = harness();
    const result = await batch(op);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(message);
    expect(jobs).toHaveLength(0);
  });

  it("validates path_to_selection arguments", async () => {
    const { jobs, call } = harness();
    for (const bad of [{}, { pathName: "" }, { pathName: "a", operation: "xor" }, { pathName: "a", antialias: "yes" }]) {
      expect((await call("doc_selection_ops", { op: "path_to_selection", ...bad })).isError).toBe(true);
    }
    expect(jobs).toHaveLength(0);
    expect((await call("doc_selection_ops", { op: "path_to_selection", pathName: "a", operation: "add" })).isError).toBe(false);
    expect(jobs[0].params).toMatchObject({ kind: "path_to_selection", pathName: "a", operation: "add" });
  });
});

describe("SVG input safety", () => {
  const wrap = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg">${body}<path d="M0 0L1 1"/></svg>`;

  it("sends a workspace SVG file to Python as its validated content only", async () => {
    const { workspaceRoot, jobs, batch } = harness();
    const source = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- logo -->\n${wrap('<use href="#a"/><rect fill="url(#g)"/>')}`;
    writeFileSync(path.join(workspaceRoot, "logo.SVG"), source);
    const result = await batch({ kind: "import_svg_path", path: "logo.SVG", sourcePath: "/etc/passwd" });
    expect(result.isError, result.text).toBe(false);
    const sent = jobs[0].params.ops[0];
    expect(sent.svg).toBe(source);
    expect(sent).not.toHaveProperty("path");
    expect(sent).not.toHaveProperty("sourcePath");
  });

  it.each([
    ["a script element", wrap("<script>alert(1)</script>"), /script/],
    ["a namespaced script element", wrap("<s:SCRIPT/>"), /script/],
    ["a DOCTYPE with an external entity", `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${wrap("&x;")}`, /DOCTYPE|ENTITY/],
    ["an entity declaration", `<!ENTITY x "y">${wrap("")}`, /DOCTYPE|ENTITY/],
    ["a file URL", wrap('<image src="file:///etc/passwd"/>'), /file:/],
    ["a remote href", wrap('<image href="https://example.com/a.png"/>'), /external/],
    ["a relative xlink:href", wrap("<use xlink:href='../a.svg#b'/>"), /external/],
    ["an entity-encoded href", wrap('<image href="&#102;ile:///etc/passwd"/>'), /external/],
    ["a remote CSS url()", wrap('<rect style="fill:url(http://example.com/g)"/>'), /external/],
    ["a CSS import", wrap("<style>@import 'x.css';</style>"), /external/],
    ["a decimal character reference in url()", wrap('<rect style="fill:&#117;rl(http://example.com/g)"/>'), /character references/],
    ["a hex character reference in url()", wrap("<style>rect{fill:&#x75;rl(http://example.com/g)}</style>"), /character references/],
    ["an upper-case hex character reference", wrap('<rect fill="&#X75;rl(http://example.com/g)"/>'), /character references/],
    ["a character-referenced CSS import", wrap("<style>&#64;import 'x.css';</style>"), /character references/],
    ["a CSS escape in a style attribute", wrap('<rect style="fill:u\\72l(http://example.com/g)"/>'), /CSS escapes/],
    ["a CSS escape in a single-quoted style attribute", wrap("<rect STYLE = 'fill:u\\72l(http://example.com/g)'/>"), /CSS escapes/],
    ["a CSS escape in a style element", wrap("<style>rect{fill:u\\72l(http://example.com/g)}</style>"), /CSS escapes/],
    ["a CSS escape in a namespaced style element", wrap("<s:style>@\\69mport 'x.css';</s:style>"), /CSS escapes/],
    ["a CSS escape after a decoy closing tag", wrap("<style><![CDATA[/*</style>*/ rect{fill:u\\72l(http://example.com/g)}]]></style>"), /CSS escapes/],
    ["a stylesheet instruction", `<?xml-stylesheet href="#x"?>${wrap("")}`, /stylesheet/],
    ["a non-SVG root", "<html><svg/></html>", /not an SVG/],
    ["plain text", "hello", /not an SVG/],
    ["a NUL byte", wrap("\0"), /UTF-8/],
    ["an oversized document", wrap(" ".repeat(1024 * 1024)), /1048576/],
  ])("rejects %s, inline and from a file", async (_label, source, message) => {
    const { workspaceRoot, jobs, batch } = harness();
    writeFileSync(path.join(workspaceRoot, "bad.svg"), source);
    for (const input of [{ svg: source }, { path: "bad.svg" }]) {
      const result = await batch({ kind: "import_svg_path", ...input });
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(message);
    }
    expect(jobs).toHaveLength(0);
  });

  it("allows named entities, and backslashes outside CSS", () => {
    const source = wrap('<title>a\\b &amp; &lt;c&gt;</title><style>rect{fill:url(#g)}</style><desc>d\\e</desc><rect style="fill:red"/>');
    expect(() => assertSafeSvg(source)).not.toThrow();
  });

  it("checks a comment-heavy prolog in linear time", () => {
    const started = Date.now();
    expect(() => assertSafeSvg(`${"<!---->".repeat(26)}x`)).toThrow(/not an SVG/);
    expect(() => assertSafeSvg("<!--".repeat(50_000))).toThrow(/not an SVG/);
    expect(() => assertSafeSvg(`\ufeff<?xml version="1.0"?>\n${"<!---->".repeat(50_000)}<svg/>`)).not.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("confines the source path to regular workspace .svg files", async () => {
    const { workspaceRoot, jobs, batch } = harness();
    const outside = tempDir("oc-gimp-paint-outside-");
    writeFileSync(path.join(outside, "secret.svg"), SVG);
    symlinkSync(outside, path.join(workspaceRoot, "linked"), "junction");
    writeFileSync(path.join(workspaceRoot, "logo.xml"), SVG);
    mkdirSync(path.join(workspaceRoot, "dir.svg"));
    writeFileSync(path.join(workspaceRoot, "utf16.svg"), Buffer.from(`\ufeff${SVG}`, "utf16le"));
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ path: path.join(outside, "secret.svg") }, /outside workspace/],
      [{ path: "../secret.svg" }, /outside workspace/],
      [{ path: "linked/secret.svg" }, /outside workspace/],
      [{ path: "logo.xml" }, /\.svg/],
      [{ path: "dir.svg" }, /regular file/],
      [{ path: "missing.svg" }, /regular file/],
      [{ path: "utf16.svg" }, /UTF-8/],
      [{}, /exactly one/],
      [{ path: "logo.svg", svg: SVG }, /exactly one/],
      [{ svg: 7 }, /svg/],
      [{ svg: SVG, merge: "yes" }, /merge/],
    ];
    for (const [input, message] of bad) {
      const result = await batch({ kind: "import_svg_path", ...input });
      expect(result.isError, JSON.stringify(input)).toBe(true);
      expect(result.text).toMatch(message);
    }
    expect(jobs).toHaveLength(0);
  });
});
