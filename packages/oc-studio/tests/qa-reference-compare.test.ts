import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeQaReport } from "../src/qa/qa-report.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";

const HERO = "projects/p1/exports/hero.png";
const REPORT = "projects/p1/qa/qa-report.json";
const REFS = ["projects/p1/sources/mood.jpg"];
const SHEET = "projects/p1/qa/hero/proofs/compare_sheet-0123456789ab.png";
const NEW_SHEET = "projects/p1/qa/hero/proofs/compare_sheet-ba9876543210.png";
const FAKE_SHEET = "projects/p1/qa/hero/proofs/compare_sheet-deadbeef.png";
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-ref-"));
  put(HERO, "one");
  sheet(SHEET);
  sheet(NEW_SHEET);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

const manifestOf = (image: string): string => image.replace(/\.png$/, ".json");

/** A compare_sheet proof as `oc_qa_proof` leaves it on disk. */
function sheet(image: string, sources: string[] = [REFS[0]!, HERO], extra: Record<string, unknown> = {}): void {
  put(image, "png");
  put(manifestOf(image), JSON.stringify({
    tool: "oc_qa_proof", mode: "compare_sheet", deliverable: "post", image,
    sources: sources.map((path) => ({ path })), ...extra,
  }));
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

  const run = (proof: string) => ({ references: REFS, checks: { referenceCompare: "run" }, proofs: [proof] });
  const incomplete = ["incomplete", "incomplete"];

  it("rejects a compare sheet name with no file behind it", async () => {
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
  });

  it("rejects a sheet image without its manifest", async () => {
    put(FAKE_SHEET, "png");
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
  });

  it.each([
    ["an empty manifest", ""],
    ["an oversized manifest", `${" ".repeat(256 * 1024)}{}`],
  ])("rejects %s", async (_name, content) => {
    sheet(FAKE_SHEET);
    put(manifestOf(FAKE_SHEET), content);
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
  });

  it("rejects a listed manifest whose image is gone", async () => {
    sheet(FAKE_SHEET);
    expect(await verdicts(run(manifestOf(FAKE_SHEET)))).toEqual(["pass", "pass"]);
    rmSync(join(root, FAKE_SHEET));
    expect(await verdicts(run(manifestOf(FAKE_SHEET)))).toEqual(incomplete);
  });

  it("rejects a manifest written for another image", async () => {
    sheet(FAKE_SHEET, undefined, { image: SHEET });
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
  });

  it("rejects an empty or symlinked sheet", async () => {
    sheet(FAKE_SHEET);
    put(FAKE_SHEET, "");
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
    const outside = mkdtempSync(join(tmpdir(), "qa-ref-out-"));
    writeFileSync(join(outside, "x.png"), "png");
    rmSync(join(root, FAKE_SHEET));
    symlinkSync(join(outside, "x.png"), join(root, FAKE_SHEET));
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
    rmSync(outside, { recursive: true, force: true });
  });

  it.each([
    ["unrelated files", ["a.png", "b.png"], {}],
    ["no tracked reference", ["a.png", HERO], {}],
    ["another deliverable", [REFS[0]!, "projects/p1/exports/other.png"], {}],
    ["the reference against itself", [REFS[0]!, REFS[0]!], {}],
    ["a single source", [REFS[0]!], {}],
    ["another mode", [REFS[0]!, HERO], { mode: "contact_sheet" }],
    ["another tool", [REFS[0]!, HERO], { tool: "hand" }],
  ])("rejects a manifest with %s", async (_name, sources, extra) => {
    sheet(FAKE_SHEET, sources, extra);
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
    expect(await verdicts(run(manifestOf(FAKE_SHEET)))).toEqual(incomplete);
  });

  it("rejects a malformed manifest", async () => {
    put(FAKE_SHEET, "png");
    put(manifestOf(FAKE_SHEET), "{");
    expect(await verdicts(run(FAKE_SHEET))).toEqual(incomplete);
  });

  it("accepts a manifest that names the deliverable instead of its bytes, as for a video frame", async () => {
    sheet(FAKE_SHEET, [REFS[0]!, "projects/p1/qa/frames/f1.png"], { deliverable: "reel" });
    expect(await verdicts(run(FAKE_SHEET), "projects/p1/exports/reel.mp4")).toEqual(["pass", "pass"]);
  });

  it("resolves project-relative sheet and reference paths", async () => {
    const body = { references: ["sources/mood.jpg"], proofs: ["qa/hero/proofs/compare_sheet-0123456789ab.png"] };
    expect(await verdicts(body)).toEqual(["pass", "pass"]);
  });

  it.each([
    "brand/mark.png", "brand/logo.pdf", "projects/p1/assets/products/a.jpg", "projects/p1/assets/logos/a.svg",
    "projects/p1/sources/product.jpg", "references/client-logo.png", "references/brand-sheet.png",
    "references/hero_master.png",
  ])("never excuses the comparison with the fidelity reference %s", async (reference) => {
    expect(await verdicts({
      references: [...REFS, reference], checks: { referenceCompare: "not_applicable" },
      referenceCompareReason: "This photo only sets the mood and colour palette for the campaign.",
    })).toEqual(incomplete);
  });

  it.each(["brand/moodboard.png", "brand/guide.pdf"])("lets a scoped reason excuse %s", async (reference) => {
    expect(await verdicts({
      references: [reference], checks: { referenceCompare: "not_applicable" },
      referenceCompareReason: "Composition inspiration only",
    })).toEqual(["pass", "pass"]);
  });

  it.each([
    "not applicable here", "original design", "not needed for this one", "skipped this time", "n/a n/a n/a",
    "mood", "a b ses",
  ])("rejects the evasive reason %j", async (referenceCompareReason) => {
    expect(await verdicts({
      references: REFS, checks: { referenceCompare: "not_applicable" }, referenceCompareReason,
    })).toEqual(incomplete);
  });

  it.each([
    "Only the colour palette was borrowed.", "The reference is an audio track.", "Referans yalnızca ruh hali içindi.",
    "Moodboard only", "Palette reference", "Audio only", "Ruh hali.",
    "Competitor pacing study", "Framing inspiration only", "Yalnızca kompozisyon ilhamı.",
  ])("accepts the scoped reason %j", async (referenceCompareReason) => {
    expect(await verdicts({
      references: REFS, checks: { referenceCompare: "not_applicable" }, referenceCompareReason,
    })).toEqual(["pass", "pass"]);
  });

  it("leaves non-visual media and failures alone", async () => {
    expect(await verdicts({ references: REFS }, "projects/p1/exports/voice.mp3")).toEqual(["pass", "pass"]);
    expect(await verdicts({ references: REFS, status: "fail" })).toEqual(["fail", "fail"]);
  });
});
