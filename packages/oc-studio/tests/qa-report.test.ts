import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { mergeQaReport, resolveQaReportPath, writeQaReport } from "../src/qa/qa-report.js";
import { registerQaTool } from "../src/qa/qa-tool.js";
import type { QaResult } from "../src/qa/qa-types.js";

const NOW = "2026-12-26T10:00:00.000Z";
const HERO = "projects/p1/exports/hero.png";
const A = "a".repeat(64);
const B = "b".repeat(64);
const resultFor = (sha256: string | undefined = A, over: Partial<QaResult> = {}): QaResult => ({
  status: "pass",
  files: [{ path: HERO, kind: "image", ...(sha256 ? { sha256, sizeBytes: 3 } : {}) }],
  findings: [],
  ...over,
});
const proof = (sha256: string) => ({ path: HERO, sha256, sizeBytes: 3, checkedAt: "old" });

describe("mergeQaReport", () => {
  it("keeps checked as deduplicated strings and preserves unknown keys", () => {
    const { merged } = mergeQaReport({ checked: ["exports/a.png", HERO, HERO, 4], notes: "keep" }, resultFor(), NOW);
    expect(merged.checked).toEqual(["exports/a.png", HERO]);
    expect(merged.notes).toBe("keep");
    expect(merged.fileHashes).toEqual([{ path: HERO, sha256: A, sizeBytes: 3, checkedAt: NOW }]);
    expect(merged.technical).toEqual({ status: "pass", checkedAt: NOW, files: { [HERO]: "pass" } });
    expect(merged).not.toHaveProperty("pass");
    expect(merged).not.toHaveProperty("status");
  });

  it("does not list a missing file and keeps its old proof", () => {
    const gone = resultFor(undefined);
    gone.files[0] = { path: HERO, kind: "image", missing: true };
    expect(mergeQaReport({}, gone, NOW).merged.checked).toEqual([]);
    expect(mergeQaReport({ fileHashes: [proof(A)] }, gone, NOW).merged.fileHashes).toEqual([proof(A)]);
  });

  it("replaces only its own findings for re-checked assets", () => {
    const own = (asset: string, message: string) => ({ source: "oc_qa_check", asset, message, severity: "warning", code: "black" });
    const human = { asset: HERO, message: "CTA clipped", severity: "blocker" };
    const other = own("projects/p1/exports/other.png", "other");
    const fresh = own(HERO, "new") as QaResult["findings"][number];
    const { merged } = mergeQaReport(
      { findings: [human, "plain note", own(HERO, "old"), other] }, resultFor(A, { findings: [fresh] }), NOW,
    );
    expect(merged.findings).toEqual([human, "plain note", other, fresh]);
  });

  it("demotes a verdict when a proof is new or changed", () => {
    const changed = mergeQaReport({ pass: true, status: "approved", fileHashes: [proof(B)] }, resultFor(), NOW);
    expect(changed.demotedVerdict).toBe(true);
    expect(changed.merged.previousVerdict).toEqual({ pass: true, status: "approved", demotedAt: NOW });
    expect(changed.merged).not.toHaveProperty("pass");
    expect(changed.merged).not.toHaveProperty("status");
    const added = mergeQaReport({ pass: false }, resultFor(), NOW);
    expect(added.merged.previousVerdict).toEqual({ pass: false, demotedAt: NOW });
  });

  it("demotes a legacy verdict string and checks, leaving free notes without a verdict", () => {
    const { merged } = mergeQaReport({ verdict: "approved", checks: { visual: "run" }, notes: ["n"] }, resultFor(), NOW);
    expect(merged.previousVerdict).toEqual({ verdict: "approved", checks: { visual: "run" }, notes: ["n"], demotedAt: NOW });
    expect(merged).not.toHaveProperty("verdict");
    expect(merged).not.toHaveProperty("notes");
    const free = mergeQaReport({ notes: ["n"] }, resultFor(), NOW);
    expect(free.demotedVerdict).toBe(false);
    expect(free.merged.notes).toEqual(["n"]);
  });

  it("keeps the verdict when hashes are identical", () => {
    const same = mergeQaReport({ pass: true, fileHashes: [proof(A)] }, resultFor(), NOW);
    expect(same.demotedVerdict).toBe(false);
    expect(same.merged.pass).toBe(true);
    expect(same.merged).not.toHaveProperty("previousVerdict");
  });
});

describe("aggregate technical status", () => {
  const one = (path: string, status: QaResult["status"]): QaResult => ({
    status, files: [{ path, kind: "video", status, sha256: A, sizeBytes: 3 }], findings: [],
  });
  const chain = (...results: QaResult[]) =>
    results.reduce<Record<string, unknown>>((report, result) => mergeQaReport(report, result, NOW).merged, {});

  it("keeps a failure when another file passes later", () => {
    const merged = chain(one("A.mp4", "fail"), one("B.mp4", "pass"));
    expect(merged.technical).toEqual({ status: "fail", checkedAt: NOW, files: { "A.mp4": "fail", "B.mp4": "pass" } });
  });

  it("ranks incomplete below fail and clears a file only when it is re-checked", () => {
    expect(chain(one("A.mp4", "incomplete"), one("B.mp4", "pass")).technical).toMatchObject({ status: "incomplete" });
    expect(chain(one("A.mp4", "incomplete"), one("B.mp4", "fail")).technical).toMatchObject({ status: "fail" });
    expect(chain(one("A.mp4", "fail"), one("A.mp4", "pass")).technical).toMatchObject({ status: "pass" });
  });

  it.each([
    ["missing", { status: "fail", missing: true }],
    ["mutated", { status: "incomplete" }],
    ["failing", { status: "fail", sha256: A, sizeBytes: 3 }],
    ["incomplete", { status: "incomplete", sha256: A, sizeBytes: 3 }],
  ] as const)("demotes an existing pass when a re-checked file is %s", (_label, over) => {
    const result: QaResult = { status: over.status, files: [{ path: HERO, kind: "image", ...over }], findings: [] };
    const { merged, demotedVerdict } = mergeQaReport({ pass: true, fileHashes: [proof(A)] }, result, NOW);
    expect(demotedVerdict).toBe(true);
    expect(merged).not.toHaveProperty("pass");
    expect(merged.previousVerdict).toEqual({ pass: true, demotedAt: NOW });
  });
});

describe("report persistence", () => {
  let root: string;
  let outside: string;
  const report = "projects/p1/qa/qa-report.json";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "qa-rep-"));
    outside = mkdtempSync(join(tmpdir(), "qa-rep-out-"));
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const seed = (content: string, path = report) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const read = () => JSON.parse(readFileSync(join(root, report), "utf8"));
  const write = (result = resultFor(), path = report) => writeQaReport(root, path, result, NOW);

  it("defaults to the single project's qa folder", () => {
    expect(resolveQaReportPath(root, [HERO, "projects/p1/a.mp4"])).toBe(report);
  });

  it("requires an explicit reportPath across or outside projects", () => {
    expect(() => resolveQaReportPath(root, [HERO, "projects/p2/a.mp4"])).toThrow(/reportPath/);
    expect(() => resolveQaReportPath(root, ["exports/a.png"])).toThrow(/reportPath/);
    expect(resolveQaReportPath(root, ["exports/a.png"], "qa/qa-report.json")).toBe("qa/qa-report.json");
  });

  it("enforces the file name, containment and never reports on itself", () => {
    expect(() => resolveQaReportPath(root, [HERO], "qa/report.json")).toThrow(/qa-report\.json/);
    expect(() => resolveQaReportPath(root, [HERO], "../qa-report.json")).toThrow(/outside the workspace/i);
    expect(() => resolveQaReportPath(root, [report], report)).toThrow(/itself/i);
  });

  it("writes and then merges, serialized per path", async () => {
    const second = resultFor(B);
    second.files[0]!.path = "projects/p1/exports/b.png";
    await Promise.all([write(), write(second)]);
    expect(read().checked).toEqual([HERO, "projects/p1/exports/b.png"]);
  });

  it.each(["{not json", "[1]", "null"])("refuses to overwrite unusable JSON %s", async (content) => {
    seed(content);
    await expect(write()).rejects.toThrow(/not overwritten/i);
    expect(readFileSync(join(root, report), "utf8")).toBe(content);
  });

  it("rejects a symlinked target or parent directory", async () => {
    mkdirSync(join(root, "projects/p1/qa"), { recursive: true });
    writeFileSync(join(root, "real.json"), "{}");
    symlinkSync(join(root, "real.json"), join(root, report));
    await expect(write()).rejects.toThrow(/symlink/i);
    expect(readFileSync(join(root, "real.json"), "utf8")).toBe("{}");
    mkdirSync(join(root, "projects/p2"), { recursive: true });
    mkdirSync(join(root, "elsewhere"));
    symlinkSync(join(root, "elsewhere"), join(root, "projects/p2/qa"));
    await expect(write(resultFor(), "projects/p2/qa/qa-report.json")).rejects.toThrow(/symlink/i);
    expect(existsSync(join(root, "elsewhere/qa-report.json"))).toBe(false);
    rmSync(join(root, "projects/p2/qa"));
    symlinkSync(outside, join(root, "projects/p2/qa"));
    await expect(write(resultFor(), "projects/p2/qa/qa-report.json")).rejects.toThrow(/symlink|outside/i);
    expect(existsSync(join(outside, "qa-report.json"))).toBe(false);
  });

  const spanned = (code: string, count: number): QaResult["findings"][number] => ({
    source: "oc_qa_check", severity: "warning", code, message: code, asset: HERO, location: "0.00s",
    spans: Array.from({ length: count }, (_, at) => ({ startSec: at, endSec: at + 0.5, durationSec: 0.5 })),
  });
  const size = () => Buffer.byteLength(readFileSync(join(root, report)));

  it("retains 200 spans within the cap", async () => {
    await write(resultFor(A, { findings: [spanned("black", 200)] }));
    expect(read().findings[0].spans).toHaveLength(200);
    expect(read().findings[0]).not.toHaveProperty("spansOmitted");
    expect(size()).toBeLessThanOrEqual(64 * 1024);
  });

  it("trims spans fairly, records the omissions and leaves room for a verdict", async () => {
    const findings = [spanned("black", 3000), spanned("freeze", 2), spanned("silence", 2000)];
    await write(resultFor(A, { findings }));
    const [black, freeze, silence] = read().findings;
    expect(freeze.spans).toHaveLength(2);
    expect(freeze).not.toHaveProperty("spansOmitted");
    expect(black.spans.length).toBe(silence.spans.length);
    expect(black.spans.length).toBeGreaterThan(50);
    expect(black.spans.length + black.spansOmitted).toBe(3000);
    expect(silence.spans.length + silence.spansOmitted).toBe(2000);
    expect(size()).toBeLessThanOrEqual(56 * 1024);
    expect(findings[0]!.spans).toHaveLength(3000);
  });

  it("keeps counting omissions when an earlier finding is trimmed again", async () => {
    await write(resultFor(A, { findings: [spanned("black", 3000)] }));
    const other = resultFor(B, { findings: [{ ...spanned("black", 3000), asset: "projects/p1/b.mp4" }] });
    other.files[0]!.path = "projects/p1/b.mp4";
    await write(other);
    for (const finding of read().findings) expect(finding.spans.length + finding.spansOmitted).toBe(3000);
    expect(size()).toBeLessThanOrEqual(64 * 1024);
  });

  it("drops every span rather than failing when other content fills the report", async () => {
    seed(JSON.stringify({ notes: "x".repeat(60_000) }));
    await write(resultFor(A, { findings: [spanned("black", 200)] }));
    expect(read().findings[0]).toMatchObject({ spansOmitted: 200, location: "0.00s" });
    expect(read().findings[0]).not.toHaveProperty("spans");
    expect(size()).toBeLessThanOrEqual(64 * 1024);
  });

  it("enforces the 64 KB cap without truncating the existing report", async () => {
    const content = JSON.stringify({ notes: "x".repeat(65_400) });
    seed(content);
    await expect(write()).rejects.toThrow(/64 KB/);
    expect(readFileSync(join(root, report), "utf8")).toBe(content);
  });
});

describe("oc_qa_check report location", () => {
  const input = "sources/ad-for-review.png";
  const campaign = "projects/2026-12-29-bulutkalkan-review/qa/ad-for-review/qa-report.json";
  const warning = "reportPath points inside sources/assets/brand; campaign QA reports belong under qa/<deliverable>/qa-report.json";
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "qa-loc-"));
    mkdirSync(join(root, "sources"));
    writeFileSync(join(root, input), "reviewed bytes");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const sha = () => createHash("sha256").update(readFileSync(join(root, input))).digest("hex");
  const tool = (): any => {
    const tools: any[] = [];
    const stdout = JSON.stringify({
      streams: [{ codec_type: "video", width: 320, height: 240, codec_name: "png", pix_fmt: "rgb24" }],
      format: { format_name: "png_pipe" },
    });
    registerQaTool({ add: (entry: unknown) => tools.push(entry) }, {
      workspaceDir: root, ctx: {}, config: createDefaultConfig(),
      runner: {
        find: async (name) => name,
        exec: async (file) => ({
          ok: true, code: 0, stdout: file === "ffprobe" ? stdout : "", stderr: "",
          truncated: false, timedOut: false, aborted: false, missingBinary: false,
        }),
      },
    });
    return tools[0];
  };
  const check = (reportPath: string) => tool().execute({ files: [input], reportPath });

  it("tells the model where reports belong", () => {
    const { description } = tool().input.properties.reportPath;
    for (const text of [
      "projects/<slug>/qa/<deliverable>/qa-report.json",
      "<client>/projects/<slug>/qa/<deliverable>/qa-report.json",
      "Flat legacy workspace: qa/<deliverable>/qa-report.json",
      "Never inside sources/, assets/ or brand/",
    ]) expect(description).toContain(text);
  });

  it("writes a campaign report for an input under sources/ without touching it", async () => {
    const before = sha();
    const { content, output } = await check(campaign);
    expect(output.reportPath).toBe(campaign);
    expect(output).not.toHaveProperty("warnings");
    expect(content).not.toContain(warning);
    const saved = JSON.parse(readFileSync(join(root, campaign), "utf8"));
    expect(saved.fileHashes).toEqual([expect.objectContaining({ path: input, sha256: before })]);
    expect(sha()).toBe(before);
    expect(existsSync(join(root, "sources/qa"))).toBe(false);
  });

  it.each([
    "sources/qa/ad-for-review/qa-report.json",
    "assets/qa-report.json",
    "Brand/qa/qa-report.json",
    "projects/p1/sources/qa/qa-report.json",
    "acme/projects/p1/assets/qa/qa-report.json",
    "acme/brand/qa-report.json",
  ])("honours the explicit %s but warns", async (reportPath) => {
    const before = sha();
    const { content, output } = await check(reportPath);
    expect(output.reportPath).toBe(reportPath);
    expect(output.warnings).toEqual([warning]);
    expect(content).toContain(warning);
    expect(tool().output.properties).toHaveProperty("warnings");
    expect(existsSync(join(root, reportPath))).toBe(true);
    expect(sha()).toBe(before);
  });

  it.each([
    "qa/ad-for-review/qa-report.json",
    "qa/brand/qa-report.json",
    "projects/p1/qa/assets/qa-report.json",
    "acme/projects/p1/qa/ad/qa-report.json",
    "exports/assets/qa-report.json",
    "projects/brand/qa/qa-report.json",
  ])("does not warn for %s", async (reportPath) => {
    const { output } = await check(reportPath);
    expect(output).not.toHaveProperty("warnings");
  });
});
