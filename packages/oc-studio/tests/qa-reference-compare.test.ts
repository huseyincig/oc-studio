import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeQaReport } from "../src/qa/qa-report.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";

const HERO = "projects/p1/exports/hero.png";
const REPORT = "projects/p1/qa/qa-report.json";
const REFS = ["projects/p1/sources/product.jpg"];
const SHEET = "projects/p1/qa/hero/proofs/compare_sheet-0123456789ab.png";
const NEW_SHEET = "projects/p1/qa/hero/proofs/compare_sheet-ba9876543210.png";
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-ref-"));
  put(HERO, "one");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

async function verdicts(body: Record<string, unknown>, path = HERO) {
  put(path, "one");
  const sha256 = createHash("sha256").update("one").digest("hex");
  put(REPORT, JSON.stringify({ checked: [path], fileHashes: [{ path, sha256, sizeBytes: 3 }], status: "pass", ...body }));
  const [report, row] = await annotateQaStatus(root, [{ path: REPORT }, { path }]);
  const of = (value: unknown) => (value as { verdict?: string }).verdict;
  return [of(report!.qa), of(row!.qa)];
}

describe("reference compare completeness", () => {
  it.each([
    ["an explicit not_run", { checks: { referenceCompare: "not_run" } }],
    ["references without a compare proof", { references: REFS }],
    ["references with another proof only", { references: REFS, proofs: ["qa/p/proofs/value_proof-0123456789ab.png"] }],
    ["not_run despite a listed proof", { checks: { referenceCompare: "not_run" }, proofs: [SHEET] }],
    ["a bare run state", { references: REFS, checks: { referenceCompare: "run" } }],
    ["a bare mode name", { references: REFS, checks: { referenceCompare: "run" }, proofs: ["compare_sheet"] }],
    ["an unexplained not_applicable", { references: REFS, checks: { referenceCompare: "not_applicable" } }],
    ["not_applicable explained only in notes", {
      references: REFS, checks: { referenceCompare: "not_applicable" }, notes: ["The photo is mood only."],
    }],
    ["an archived proof listed again", { references: REFS, proofs: [SHEET], previousProofs: [SHEET] }],
  ])("downgrades a pass with %s", async (_name, body) => {
    expect(await verdicts(body)).toEqual(["incomplete", "incomplete"]);
  });

  it.each([
    ["no references", {}],
    ["empty references", { references: [] }],
    ["a run state without references", { checks: { referenceCompare: "run" } }],
    ["not_applicable without references", { checks: { referenceCompare: "not_applicable" } }],
    ["an explained not_applicable", {
      references: REFS, checks: { referenceCompare: "not_applicable" },
      referenceCompareReason: "The photo is mood only.",
    }],
    ["a proof path", { references: REFS, proofs: [SHEET] }],
    ["an evidence object", { references: REFS, evidence: [{ mode: "compare_sheet", image: SHEET }] }],
    ["a per-file proof", { references: REFS, files: [{ path: HERO, proofs: [SHEET] }] }],
    ["a fresh proof beside an archived one", { references: REFS, proofs: [NEW_SHEET], previousProofs: [SHEET] }],
  ])("keeps a pass with %s", async (_name, body) => {
    expect(await verdicts(body)).toEqual(["pass", "pass"]);
  });

  it.each(["report", "file"])("invalidates a %s-level compare proof when the deliverable changes", async (level) => {
    const other = "projects/p1/qa/hero/proofs/value_proof-0123456789ab.png";
    const result = (content: string) => ({
      status: "pass" as const, findings: [],
      files: [{ path: HERO, kind: "image" as const, status: "pass" as const, sizeBytes: 3,
        sha256: createHash("sha256").update(content).digest("hex") }],
    });
    const stored = () => JSON.parse(readFileSync(join(root, REPORT), "utf8")) as Record<string, any>;
    const review = (proofs: string[]) => {
      const report = stored();
      const verdict = { status: "pass" };
      const body = level === "report" ? { ...report, ...verdict, references: REFS, proofs }
        : { ...report, references: REFS, files: [{ path: HERO, ...verdict, proofs }] };
      put(REPORT, JSON.stringify(body));
    };
    const verdict = async () => {
      const [, row] = await annotateQaStatus(root, [{ path: REPORT }, { path: HERO }]);
      return (row!.qa as { verdict?: string }).verdict;
    };
    await writeQaReport(root, REPORT, result("one"), "t1");
    review([SHEET, other]);
    expect(await verdict()).toBe("pass");
    await writeQaReport(root, REPORT, result("one"), "t2");
    expect(await verdict()).toBe("pass");

    put(HERO, "two");
    await writeQaReport(root, REPORT, result("two"), "t3");
    const revised = stored();
    expect(revised.previousProofs).toEqual([SHEET]);
    expect(level === "report" ? revised.proofs : revised.files[0].proofs).toEqual([other]);
    review([other]);
    expect(await verdict()).toBe("incomplete");
    review([SHEET]);
    expect(await verdict()).toBe("incomplete");
    review([NEW_SHEET]);
    expect(await verdict()).toBe("pass");
  });

  it("leaves non-visual media and failures alone", async () => {
    expect(await verdicts({ references: REFS }, "projects/p1/exports/voice.mp3")).toEqual(["pass", "pass"]);
    expect(await verdicts({ references: REFS, status: "fail" })).toEqual(["fail", "fail"]);
  });
});
