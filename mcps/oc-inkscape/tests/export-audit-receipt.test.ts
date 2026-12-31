import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { callTool, cleanupTempDirs, createProHarness, data, makeTempDir, newDoc, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);

const CROSSED = `${SVG_HEAD}<g id="layer-a" inkscape:groupmode="layer" inkscape:label="a"><line id="leader" x1="80" y1="60" x2="80" y2="140" stroke="#000000"/><text id="label-2" x="50" y="100" font-size="20">Label text</text></g><g id="layer-b" inkscape:groupmode="layer" inkscape:label="b"><rect x="20" y="150" width="20" height="20"/></g></svg>`;
const GEOMETRY = "label-2,50,84,110,24\n";
const measured = () => createProHarness(undefined, () => GEOMETRY);
const auditDir = (root: string) => path.join(root, ".oc-inkscape", "export-audits");
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const receipt = (root: string, file: string) => JSON.parse(readFileSync(path.join(auditDir(root), `${sha(file)}.json`), "utf8"));

describe("doc_export audit receipt", () => {
  it.each(["png", "pdf", "svg", "plain-svg"])("completes a failing %s export and writes a receipt keyed by the final bytes", async (format) => {
    const { server, workspaceRoot } = measured();
    const { docId } = await newDoc(server, CROSSED);
    const out = `exports/final.${format === "plain-svg" ? "svg" : format}`;
    const result = data(await callTool(server, "doc_export", { docId, format, outputPath: out }));
    expect(result.ok).toBe(true);
    expect(result.audit).toMatchObject({ passed: false, errors: 1, blockingCodes: ["text_leader_overlap"] });
    const stored = receipt(workspaceRoot, result.outputPath);
    expect(stored).toMatchObject({ schemaVersion: 1, tool: "oc-inkscape", sha256: sha(result.outputPath), outputPath: out, format, passed: false });
    expect(Object.keys(stored.summary).sort()).toEqual(["errors", "infos", "warnings"]);
    expect(stored.issues).toContainEqual(expect.objectContaining({ code: "text_leader_overlap", severity: "error", elementId: "label-2", message: expect.any(String) }));
    expect(new Date(stored.createdAt).toISOString()).toBe(stored.createdAt);
    expect(readdirSync(auditDir(workspaceRoot)).every((name) => name.endsWith(".json"))).toBe(true);
  });

  it("writes receipts for every icon_pack size", async () => {
    const { server, workspaceRoot } = measured();
    const { docId } = await newDoc(server, CROSSED);
    const result = data(await callTool(server, "doc_export", { docId, profile: "icon_pack", sizes: [32], outputDir: "icons" }));
    expect(result.audit.passed).toBe(false);
    expect(receipt(workspaceRoot, result.files[0])).toMatchObject({ passed: false, format: "png" });
  });

  it("audits each isolated layer for layers_png", async () => {
    const { server } = measured();
    const { docId } = await newDoc(server, CROSSED);
    const result = data(await callTool(server, "doc_export", { docId, profile: "layers_png", outputDir: "layers" }));
    expect(result.outputs.map((entry: any) => [entry.layerId, entry.audit.passed])).toEqual([["layer-a", false], ["layer-b", true]]);
    expect(result.audit).toMatchObject({ passed: false, errors: 1, blockingCodes: ["text_leader_overlap"] });
  });

  it("keeps only the newest 200 receipts", async () => {
    const { server, workspaceRoot } = createProHarness();
    mkdirSync(auditDir(workspaceRoot), { recursive: true });
    for (let index = 0; index < 205; index += 1) {
      const file = path.join(auditDir(workspaceRoot), `old-${String(index).padStart(3, "0")}.json`);
      writeFileSync(file, "{}");
      utimesSync(file, 1000 + index, 1000 + index);
    }
    const { docId } = await newDoc(server, CROSSED);
    const result = data(await callTool(server, "doc_export", { docId, outputPath: "exports/a.png" }));
    const names = readdirSync(auditDir(workspaceRoot));
    expect(names).toHaveLength(200);
    expect(names).toContain(`${sha(result.outputPath)}.json`);
    expect(names).not.toContain("old-000.json");
  });

  it("still exports, with a warning, when the receipt directory escapes the workspace", async () => {
    const { server, workspaceRoot } = createProHarness();
    const outside = makeTempDir();
    const { docId } = await newDoc(server, CROSSED);
    symlinkSync(outside, auditDir(workspaceRoot), "dir");
    const result = data(await callTool(server, "doc_export", { docId, outputPath: "exports/a.png" }));
    expect(existsSync(result.outputPath)).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/receipt/i);
    expect(readdirSync(outside)).toEqual([]);
  });
});
