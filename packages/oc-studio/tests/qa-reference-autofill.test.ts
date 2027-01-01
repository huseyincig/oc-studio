import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createAfterExecuteHook, createBeforeExecuteHook } from "../src/delegation.js";
import { recordReferences, referencesOf } from "../src/delegation-references.js";
import { rollbackTrackedCall } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { encodePng } from "../src/qa/proof-png.js";
import { createRaster } from "../src/qa/proof-raster.js";
import { registerQaProofTool } from "../src/qa/proof-tool.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";
import { writeQaReport } from "../src/qa/qa-report.js";
import { registerStudioTools } from "../src/tool-registration.js";

const HERO = "projects/p1/exports/hero.svg";
const REPORT = "projects/p1/qa/qa-report.json";
const PIPE = "references/Klasik kavisli pipo illüstrasyonu.png";
const BOWL = "references/Üç parçalı pipo ve konik meerschaum hazne.png";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-autofill-"));
  put(HERO, "<svg/>");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content = "x"): string {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
  return path;
}

const stored = (): Record<string, any> => JSON.parse(readFileSync(join(root, REPORT), "utf8"));

function harness() {
  const effortState = new EffortStateManager();
  const ctx = {
    location: { directory: root },
    session: { get: async ({ sessionID }: { sessionID: string }) => (sessionID === "s1" ? {} : { parentID: "s1" }) },
  };
  const config = createDefaultConfig();
  const options = { ctx: ctx as never, config, effortState };
  const before = createBeforeExecuteHook(options);
  const after = createAfterExecuteHook(options);
  const tools: any[] = [];
  registerStudioTools({ add: (tool: unknown) => tools.push(tool) }, {
    workspaceDir: root, packageRoot: root, ctx, config, effortState, listModels: () => [], seatSummary: "",
  });
  const qaTool = tools.find((tool) => tool.name === "oc_qa_check");
  let calls = 0;
  const delegate = async (agent: string, prompt: string, extra: Record<string, unknown> = {}) => {
    calls += 1;
    const event: any = {
      tool: "oc_delegate", sessionID: "s1", agent: "creative-director", callID: `c${calls}`,
      input: { agent, description: "task", prompt, ...extra },
    };
    await before(event);
    return event;
  };
  const check = (sessionID: string, agent = "brand-guardian", file = HERO) =>
    qaTool.execute({ files: [file] }, { sessionID, agent });
  return { effortState, delegate, after, check };
}

describe("oc_qa_check references[] auto-fill", () => {
  it("fills a fresh brand-guardian child's report from production and QA-assignment references", async () => {
    put(PIPE);
    put(BOWL);
    const { delegate, check } = harness();
    await delegate("art-director", `Referanslar:\n- ${PIPE}`);
    await delegate("brand-guardian", `Review ${HERO} against ${BOWL}.`);
    await check("child-1");
    expect(stored().references).toEqual([PIPE, BOWL]);
  });

  it("associates the union with root and child once the child is known", async () => {
    put(PIPE);
    put(BOWL);
    const { effortState, delegate, after } = harness();
    await delegate("art-director", `Use ${PIPE}`);
    const event = await delegate("brand-guardian", `Also compare ${BOWL}`);
    await after({
      ...event, status: "completed", result: { output: { status: "running", sessionID: "child-1" } },
    });
    expect(referencesOf(effortState, "s1")).toEqual([PIPE, BOWL]);
    expect(referencesOf(effortState, "child-1")).toEqual([PIPE, BOWL]);
    await effortState.clearSession("child-1");
    expect(referencesOf(effortState, "child-1")).toEqual([]);
  });

  it("associates a reused child at dispatch and undoes it when the call is refused", async () => {
    put(PIPE);
    const { effortState, delegate } = harness();
    await delegate("art-director", `Use ${PIPE}`);
    const event = await delegate("brand-guardian", "Re-check.", { sessionID: "child-1" });
    expect(event.input.sessionID).toBe("child-1");
    expect(referencesOf(effortState, "child-1")).toEqual([PIPE]);
    rollbackTrackedCall(event);
    expect(referencesOf(effortState, "child-1")).toEqual([]);
  });

  it("merges with reviewer entries without duplicates", async () => {
    put(PIPE);
    put(BOWL);
    put(REPORT, JSON.stringify({ references: [`./${PIPE}`] }));
    const { effortState, check } = harness();
    recordReferences(effortState, "s1", [PIPE, BOWL]);
    await check("s1", "creative-director");
    await check("s1", "creative-director");
    expect(stored().references).toEqual([`./${PIPE}`, BOWL]);
  });

  it("writes no references when none are usable", async () => {
    const outside = mkdtempSync(join(tmpdir(), "qa-autofill-out-"));
    writeFileSync(join(outside, "x.png"), "x");
    symlinkSync(join(outside, "x.png"), join(root, "link.png"));
    const { effortState, check } = harness();
    await check("s1", "creative-director");
    expect(stored()).not.toHaveProperty("references");
    recordReferences(effortState, "s1", ["gone.png", "link.png", put("projects/p1/exports/draft.png"), "../x.png", HERO]);
    await check("s1", "creative-director");
    expect(stored()).not.toHaveProperty("references");
    rmSync(outside, { recursive: true, force: true });
  });

  it("never lists a checked file as its own reference", async () => {
    const hero = put("projects/p1/renders/hero.png");
    const sha256 = "0".repeat(64);
    await writeQaReport(root, REPORT, {
      status: "pass", findings: [], files: [{ path: hero, kind: "image", sha256, sizeBytes: 1 }],
    }, "now", [hero]);
    expect(stored()).not.toHaveProperty("references");
  });

  it("keeps one session's projects and clients apart", async () => {
    const one = put("projects/p1/sources/a.png");
    const two = put("projects/p2/sources/b.png");
    const shared = put("references/calabash.png");
    const nested = put("acme/projects/p1/sources/c.png");
    const house = put("acme/brand/logo.png");
    put("projects/p2/exports/hero.svg", "<svg/>");
    put("acme/projects/p1/exports/hero.svg", "<svg/>");
    const { effortState, check } = harness();
    recordReferences(effortState, "s1", [one, two, shared, nested, house]);
    const referencesAfter = async (project: string) => {
      const { output } = await check("s1", "creative-director", `${project}/exports/hero.svg`);
      return JSON.parse(readFileSync(join(root, output.reportPath), "utf8")).references;
    };
    expect(await referencesAfter("projects/p2")).toEqual([two, shared]);
    expect(await referencesAfter("projects/p1")).toEqual([one, shared]);
    expect(await referencesAfter("acme/projects/p1")).toEqual([shared, nested, house]);
  });

  const review = (body: Record<string, unknown>) => put(REPORT, JSON.stringify({ ...stored(), ...body }));
  const verdictOf = async (path = REPORT) => {
    const [row] = await annotateQaStatus(root, [{ path: REPORT }, { path }]).then((rows) => rows.slice(-1));
    return (row!.qa as { verdict?: string }).verdict;
  };
  const excused = {
    status: "pass", checks: { referenceCompare: "not_applicable" },
    referenceCompareReason: "The photo is mood only.",
  };

  /** A technically passing check of HERO with the given byte hash. */
  const passing = (digit: string, references: string[]) => writeQaReport(root, REPORT, {
    status: "pass", findings: [], files: [{ path: HERO, kind: "image", sha256: digit.repeat(64), sizeBytes: 1 }],
  }, "now", references);

  it("retires the reason together with a verdict on revised bytes", async () => {
    await passing("1", [PIPE]);
    review({ ...excused, files: [{ path: HERO, ...excused }] });
    expect((await passing("2", [PIPE])).demotedVerdict).toBe(true);
    expect(stored()).not.toHaveProperty("referenceCompareReason");
    expect(stored().files[0]).not.toHaveProperty("referenceCompareReason");
    expect(stored().previousVerdict).toMatchObject({
      referenceCompareReason: excused.referenceCompareReason,
      files: [{ referenceCompareReason: excused.referenceCompareReason }],
    });
    review({ status: "pass", checks: { referenceCompare: "not_applicable" } });
    expect(await verdictOf()).toBe("incomplete");
  });

  it("demotes recorded verdicts when a new reference is added", async () => {
    await passing("1", [PIPE]);
    review({ ...excused, files: [{ path: HERO, ...excused }] });
    expect((await passing("1", [PIPE])).demotedVerdict).toBe(false);
    expect((await passing("1", [PIPE, BOWL])).demotedVerdict).toBe(true);
    expect(stored()).not.toHaveProperty("status");
    expect(stored().files[0]).toEqual({ path: HERO });
    expect(stored().previousVerdict).toMatchObject({ status: "pass", files: [{ path: HERO, status: "pass" }] });
    expect(stored().references).toEqual([PIPE, BOWL]);
  });

  it("does not let one file borrow another file's reason", async () => {
    put(PIPE);
    const other = put("projects/p1/exports/other.svg", "<svg/>");
    const { effortState, check } = harness();
    recordReferences(effortState, "s1", [PIPE]);
    await check("s1", "creative-director");
    await check("s1", "creative-director", other);
    const bare = { status: "pass", checks: { referenceCompare: "not_applicable" } };
    review({ files: [{ path: HERO, ...excused }, { path: other, ...bare }] });
    expect(await verdictOf(HERO)).toBe("pass");
    expect(await verdictOf(other)).toBe("incomplete");
    review({ referenceCompareReason: excused.referenceCompareReason });
    expect(await verdictOf(other)).toBe("pass");
  });

  it("accepts the manifest the real compare_sheet tool writes for the forwarded reference", async () => {
    const pixels = encodePng(createRaster(4, 4));
    mkdirSync(join(root, "references"), { recursive: true });
    writeFileSync(join(root, PIPE), pixels);
    const candidate = "projects/p1/exports/hero.png";
    writeFileSync(join(root, candidate), pixels);
    const { effortState, check } = harness();
    recordReferences(effortState, "s1", [PIPE]);
    await check("s1", "creative-director", candidate);
    const proofTools: any[] = [];
    registerQaProofTool({ add: (tool: unknown) => proofTools.push(tool) }, {
      workspaceDir: root, ctx: {}, config: createDefaultConfig(),
    });
    const { output } = await proofTools[0].execute(
      { mode: "compare_sheet", deliverable: "hero", referencePath: PIPE, candidatePath: candidate }, undefined,
    );
    review({ status: "pass", checks: { referenceCompare: "run" }, proofs: [output.image] });
    expect(await verdictOf()).toBe("pass");
    rmSync(join(root, output.image));
    expect(await verdictOf()).toBe("incomplete");
  });

  it.each([
    ["missing", undefined, "incomplete"],
    ["blank", "        ", "incomplete"],
    ["too short", "n/a", "incomplete"],
    ["explained", "Reference is a tone-of-voice mood board only.", "pass"],
  ])("judges a not_applicable comparison with a %s reason", async (_name, reason, verdict) => {
    put(PIPE);
    const { effortState, check } = harness();
    recordReferences(effortState, "s1", [PIPE]);
    await check("s1", "creative-director");
    const report = stored();
    expect(report.references).toEqual([PIPE]);
    put(REPORT, JSON.stringify({
      ...report, status: "pass", checks: { referenceCompare: "not_applicable" },
      ...(reason === undefined ? {} : { referenceCompareReason: reason }),
    }));
    const [row] = await annotateQaStatus(root, [{ path: REPORT }]);
    expect((row!.qa as { verdict?: string }).verdict).toBe(verdict);
  });
});
