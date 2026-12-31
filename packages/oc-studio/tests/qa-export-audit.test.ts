import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeQaReport } from "../src/qa/qa-report.js";
import { runQaCheck } from "../src/qa/qa-runner.js";

const HERO = "projects/p1/exports/hero.png";
let root: string;
let outside: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-audit-"));
  outside = mkdtempSync(join(tmpdir(), "qa-audit-out-"));
  put(HERO, "pixels");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

function put(path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}
const SHA = createHash("sha256").update("pixels").digest("hex");
const RECEIPT = `.oc-inkscape/export-audits/${SHA}.json`;
const issue = (code: string, severity: string, elementId?: string) =>
  ({ code, severity, message: `${code} found`, ...(elementId ? { elementId } : {}) });
const receipt = (issues: unknown, over: Record<string, unknown> = {}) => JSON.stringify({
  schemaVersion: 1, tool: "oc-inkscape", sha256: SHA, outputPath: HERO, format: "png", passed: false,
  summary: { errors: 1, warnings: 0, infos: 0 }, issues, createdAt: "2027-01-01T00:00:00.000Z", ...over,
});

const exec = async (_file: string, args: string[]) => ({
  ok: true, code: 0, stderr: "", truncated: false, timedOut: false, aborted: false, missingBinary: false,
  stdout: args.includes("-show_streams")
    ? JSON.stringify({ streams: [{ codec_type: "video", codec_name: "png", width: 10, height: 10 }], format: {} })
    : "",
});
const check = () => runQaCheck({ files: [HERO] }, { workspaceRoot: root, exec, find: async () => "/bin/tool" });
const audit = async () => (await check()).findings.filter((entry) => entry.source === "oc-inkscape-audit");
const ignored = async () => {
  const result = await check();
  expect(result.status).toBe("incomplete");
  expect(result.files[0]!.status).toBe("incomplete");
  expect(result.findings.filter((entry) => entry.source === "oc-inkscape-audit")).toEqual([]);
  return result.findings.filter((entry) => entry.code === "export-audit-ignored");
};

describe("oc-inkscape export audit receipts", () => {
  it("adds nothing without a receipt", async () => {
    const result = await check();
    expect(result.status).toBe("pass");
    expect(result.findings).toEqual([]);
  });

  it("turns errors into blockers that fail the file", async () => {
    put(RECEIPT, receipt([issue("text_leader_overlap", "error", "label-2")]));
    const result = await check();
    expect(result.status).toBe("fail");
    expect(result.files[0]!.status).toBe("fail");
    expect(result.findings).toEqual([{
      source: "oc-inkscape-audit", severity: "blocker", code: "text_leader_overlap",
      message: "text_leader_overlap found", asset: HERO, location: "label-2",
    }]);
  });

  it("keeps only layout warnings", async () => {
    const kept = ["text_container_overflow", "leader_leader_crossing", "text_leader_overlap", "text_overlap"];
    put(RECEIPT, receipt([
      ...kept.map((code) => issue(code, "warning")), issue("safe_zone_violation", "warning"), issue("note", "info"),
    ], { passed: true, summary: { errors: 0, warnings: 5, infos: 1 } }));
    expect((await audit()).map((entry) => [entry.code, entry.severity])).toEqual(kept.map((code) => [code, "warning"]));
    expect((await check()).status).toBe("pass");
  });

  it("caps many issues, errors first", async () => {
    put(RECEIPT, receipt([
      ...Array.from({ length: 40 }, () => issue("text_overlap", "warning")), issue("late_error", "error"),
    ]));
    const findings = await audit();
    expect(findings.length).toBeLessThanOrEqual(9);
    expect(findings[0]).toMatchObject({ code: "late_error", severity: "blocker" });
    expect(findings.at(-1)).toMatchObject({ code: "export-audit-truncated", severity: "warning" });
  });

  it.each([
    ["broken JSON", "{"],
    ["another hash", receipt([issue("x", "error")], { sha256: "0".repeat(64) })],
    ["another schema", receipt([issue("x", "error")], { schemaVersion: 2 })],
    ["another tool", receipt([issue("x", "error")], { tool: "forged" })],
    ["non-array issues", receipt({})],
    ["an oversized file", receipt([issue("x", "error")], { pad: "a".repeat(256 * 1024) })],
  ])("ignores %s with a warning", async (_name, content) => {
    put(RECEIPT, content);
    expect(await ignored()).toMatchObject([{ source: "oc_qa_check", severity: "warning", asset: HERO }]);
  });

  it("ignores a receipt symlinked from outside the workspace", async () => {
    writeFileSync(join(outside, "r.json"), receipt([issue("x", "error")]));
    mkdirSync(dirname(join(root, RECEIPT)), { recursive: true });
    symlinkSync(join(outside, "r.json"), join(root, RECEIPT));
    expect(await ignored()).toHaveLength(1);
  });

  it.each([
    ["passed false and no issues", [], { passed: false, summary: { errors: 0, warnings: 0, infos: 0 } }],
    ["an error count without error issues", [issue("text_overlap", "warning")], { passed: true }],
  ])("blocks %s", async (_name, issues, over) => {
    put(RECEIPT, receipt(issues, over));
    expect((await check()).status).toBe("fail");
    expect((await audit()).filter((entry) => entry.severity === "blocker"))
      .toMatchObject([{ code: "export-audit-failed", asset: HERO }]);
  });

  it("marks an incomplete audit incomplete", async () => {
    put(RECEIPT, receipt([], { passed: true, complete: false, summary: { errors: 0, warnings: 0, infos: 0 } }));
    const result = await check();
    expect([result.status, result.files[0]!.status]).toEqual(["incomplete", "incomplete"]);
    expect(await audit()).toMatchObject([{ code: "export-audit-incomplete", severity: "warning" }]);
  });

  it("still fails an incomplete audit that has errors", async () => {
    put(RECEIPT, receipt([issue("text_overlap", "error")], { complete: false }));
    expect((await check()).status).toBe("fail");
    expect((await audit()).map((entry) => entry.code)).toEqual(["text_overlap", "export-audit-incomplete"]);
  });

  it("never passes an oversized failing receipt", async () => {
    put(RECEIPT, receipt(Array.from({ length: 4000 }, () => issue("text_overlap", "error", "label"))));
    expect(await ignored()).toHaveLength(1);
  });

  it("replaces earlier audit findings when the file is checked again", async () => {
    put(RECEIPT, receipt([issue("text_overlap", "error")]));
    const report = "projects/p1/qa/qa-report.json";
    for (let run = 0; run < 2; run += 1) await writeQaReport(root, report, await check(), "now");
    const stored = JSON.parse(readFileSync(join(root, report), "utf8"));
    expect(stored.findings).toHaveLength(1);
  });
});
