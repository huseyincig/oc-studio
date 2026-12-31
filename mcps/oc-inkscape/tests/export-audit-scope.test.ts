import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { writeExportAuditReceipt } from "../src/export-audit-receipt";
import type { AuditIssue } from "../src/types";
import { callTool, cleanupTempDirs, createProHarness, data, makeTempDir, newDoc, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);

const receiptPath = (root: string, file: string) => path.join(root, ".oc-inkscape", "export-audits", `${createHash("sha256").update(readFileSync(file)).digest("hex")}.json`);
const receipt = (root: string, file: string) => JSON.parse(readFileSync(receiptPath(root, file), "utf8"));
const BROKEN = `<g id="broken"><line id="leader" x1="80" y1="60" x2="80" y2="140" stroke="#000000"/><text id="label" x="50" y="100" font-size="20">Label text</text></g>`;
const DOC = `${SVG_HEAD}${BROKEN}<g id="clean"><rect id="box" x="150" y="150" width="20" height="20"/></g></svg>`;

async function exportDoc(args: Record<string, unknown>, query = "label,50,84,110,24\n", svg = DOC) {
  const harness = createProHarness(undefined, () => query);
  const { docId } = await newDoc(harness.server, svg);
  const result = data(await callTool(harness.server, "doc_export", { docId, outputPath: "out/a.png", ...args }));
  return { harness, result };
}

describe("export audit geometry", () => {
  it("blocks on live Inkscape geometry", async () => {
    const { harness, result } = await exportDoc({});
    expect(result.audit).toMatchObject({ passed: false, errors: 1, geometrySource: "inkscape", complete: true, scope: "full" });
    expect(receipt(harness.workspaceRoot, result.outputPath)).toMatchObject({ geometrySource: "inkscape", complete: true, omittedCount: 0 });
    expect(harness.calls.filter((call) => call.args.includes("--query-all"))).toHaveLength(1);
  });

  it("trusts the measured box over the character-count estimate", async () => {
    const { result } = await exportDoc({}, "label,100,84,60,24\n");
    expect(result.audit).toMatchObject({ passed: true, errors: 0, geometrySource: "inkscape" });
  });

  it.each([["no query output", ""], ["a text the query did not report", "box,150,150,20,20\n"]])("downgrades estimate-based errors with %s", async (_name, query) => {
    const { harness, result } = await exportDoc({}, query);
    expect(result.audit).toMatchObject({ passed: true, errors: 0, geometrySource: "estimated" });
    expect(receipt(harness.workspaceRoot, result.outputPath).issues).toContainEqual(expect.objectContaining({ code: "text_leader_overlap", severity: "warning" }));
  });
});

describe("partial export audit scope", () => {
  const paged = `${SVG_HEAD}<sodipodi:namedview id="nv"><inkscape:page id="p1" x="0" y="0" width="200" height="200"/><inkscape:page id="p2" x="220" y="0" width="200" height="200"/></sodipodi:namedview>${BROKEN}<rect x="250" y="20" width="20" height="20"/></svg>`;

  it.each([
    ["a clean object", { objectId: "clean" }],
    ["a clean area", { area: { x: 140, y: 140, width: 50, height: 50 } }],
    ["a clean area string", { area: "140:140:190:190" }],
    ["a clean object's surroundings", { objectId: "box", exportIdOnly: false }],
  ])("is not blocked by defects outside %s", async (_name, args) => {
    const { result } = await exportDoc(args);
    expect(result.audit).toMatchObject({ passed: true, errors: 0, scope: "partial" });
  });

  it("scopes to the requested page", async () => {
    expect((await exportDoc({ page: 2 }, undefined, paged)).result.audit).toMatchObject({ passed: true, scope: "partial" });
    expect((await exportDoc({ page: 1 }, undefined, paged)).result.audit).toMatchObject({ passed: false, errors: 1 });
  });

  it.each([
    ["the broken object", { objectId: "broken" }],
    ["an area holding the defect", { area: { x: 40, y: 60, width: 80, height: 60 } }],
    ["the drawing", { area: "drawing" }],
  ])("still blocks %s", async (_name, args) => {
    expect((await exportDoc(args)).result.audit).toMatchObject({ passed: false, errors: 1 });
  });

  it("audits everything for an svg export that keeps the whole document", async () => {
    const { result } = await exportDoc({ format: "svg", outputPath: "out/a.svg", area: { x: 140, y: 140, width: 50, height: 50 } });
    expect(result.audit).toMatchObject({ passed: false, scope: "full" });
  });
});

describe("bounded receipt", () => {
  it("keeps errors first, caps issues and strings, and keeps exact counts", () => {
    const workspaceRoot = makeTempDir(), filePath = path.join(workspaceRoot, "a.png");
    writeFileSync(filePath, "bytes");
    const issue = (severity: AuditIssue["severity"], index: number): AuditIssue => ({ code: "c", severity, message: "\u0001".repeat(5000), elementId: `${index}`.repeat(500) });
    const issues = [...Array.from({ length: 500 }, (_, i) => issue("info", i)), ...Array.from({ length: 500 }, (_, i) => issue("warning", i)), ...Array.from({ length: 3 }, (_, i) => issue("error", i))];
    expect(writeExportAuditReceipt({ workspaceRoot, sessionsDir: path.join(workspaceRoot, ".oc-inkscape", "sessions"), filePath, format: "png", geometrySource: "estimated", scope: "full", report: { passed: false, complete: false, issues, summary: { errors: 3, warnings: 500, info: 500 } } })).toBeUndefined();
    const stored = receipt(workspaceRoot, filePath);
    expect(statSync(receiptPath(workspaceRoot, filePath)).size).toBeLessThan(256 * 1024);
    expect(stored).toMatchObject({ summary: { errors: 3, warnings: 500, infos: 500 }, omittedCount: 939, complete: false, geometrySource: "estimated" });
    expect(stored.issues).toHaveLength(64);
    expect(stored.issues.slice(0, 4).map((entry: AuditIssue) => entry.severity)).toEqual(["error", "error", "error", "warning"]);
    expect(stored.issues[0].message).toHaveLength(300);
    expect(stored.issues[0].elementId.length).toBeLessThanOrEqual(120);
  });
});
