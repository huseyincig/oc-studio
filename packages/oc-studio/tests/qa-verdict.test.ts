import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mergeQaReport, resolveQaReportPath, writeQaReport } from "../src/qa/qa-report.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";
import type { QaResult } from "../src/qa/qa-types.js";

const PROJECT = "projects/p1";
const REPORT = `${PROJECT}/qa/qa-report.json`;
const HERO = `${PROJECT}/exports/hero.png`;
const REEL = `${PROJECT}/exports/reel.mp4`;
const VOICE = `${PROJECT}/exports/voice.mp3`;
const BRIEF = `${PROJECT}/brief.md`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-vd-"));
  for (const path of [HERO, REEL, VOICE]) put(path, "one");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const sha = (content: string) => createHash("sha256").update(content).digest("hex");
const proof = (path: string, content = "one") => ({ path, sha256: sha(content), sizeBytes: content.length, checkedAt: "old" });

interface Qa {
  hashStatus: string;
  stale: boolean;
  verdict?: string;
  verdictIssue?: string;
  checks?: Record<string, string>;
  files: Array<{ path: string; verdict?: string; verdictIssue?: string; checks?: Record<string, string> }>;
}
const annotate = async (body: Record<string, unknown> | undefined, path = HERO) => {
  if (body) put(REPORT, JSON.stringify({ checked: [path], fileHashes: [proof(path)], ...body }));
  const [report, row] = await annotateQaStatus(root, [{ path: REPORT }, { path }]);
  return { report: report!.qa as Qa, row: row!.qa as Qa };
};
const expectVerdict = async (body: Record<string, unknown>, verdict?: string, issue?: string, path = HERO) => {
  const { report, row } = await annotate(body, path);
  for (const qa of [report, row, report.files[0]!]) {
    expect([qa.verdict, qa.verdictIssue]).toEqual([verdict, issue]);
  }
};

describe("legacy verdict normalization", () => {
  it.each(["approved-with-notes", "approved with notes"])("reads the archived TUR-11 shape %j as pass", async (status) => {
    await expectVerdict({ status, pass: true }, "pass");
  });

  it.each([
    ["pass", ["pass", "passed", "approved", "approved with notes", "  Approved_With-Notes ", "PASS"]],
    ["fail", ["fail", "failed", "blocked", "rejected", "blocked pending specific corrections", "Blocked--Pending_specific corrections"]],
    ["incomplete", ["incomplete", "Incomplete"]],
  ])("maps synonyms to %s", async (verdict, words) => {
    for (const status of words) await expectVerdict({ status }, verdict);
    for (const word of words) await expectVerdict({ verdict: word }, verdict);
  });

  it.each([[true, "pass"], [false, "fail"]])("reads a legacy boolean pass %s", async (pass, verdict) => {
    await expectVerdict({ pass }, verdict);
  });

  it.each(["approved!", "approved with minor notes", "ok", "not approved"])("flags the unknown word %j", async (status) => {
    await expectVerdict({ status }, undefined, "unrecognized");
    await expectVerdict({ status: "pass", verdict: status }, undefined, "unrecognized");
  });

  it.each([
    { status: "pass", verdict: "blocked" },
    { status: "approved", pass: false },
    { status: "blocked", pass: true },
    { verdict: "incomplete", pass: true },
  ])("reports contradicting reviewer signals %j", async (body) => {
    await expectVerdict(body, undefined, "conflict");
  });

  it("reports a reviewer pass over a technical failure as a conflict", async () => {
    await expectVerdict({ status: "pass", technical: { status: "fail", files: { [HERO]: "fail" } } }, undefined, "conflict");
    await expectVerdict({ status: "fail", technical: { status: "fail", files: { [HERO]: "fail" } } }, "fail");
    const { report, row } = await annotate({
      files: [{ path: HERO, status: "approved" }], technical: { status: "fail", files: { [HERO]: "fail" } },
    });
    expect([row.verdict, row.verdictIssue]).toEqual([undefined, "conflict"]);
    expect(report.verdictIssue).toBeUndefined();
  });

  it("has neither verdict nor issue for a technical-only report", async () => {
    await expectVerdict({ technical: { status: "pass", files: { [HERO]: "pass" } }, status: "", findings: [] });
  });
});

describe("modality honesty", () => {
  it.each([HERO, REEL])("caps a pass on %s without a visual check", async (path) => {
    await expectVerdict({ status: "pass", checks: { visual: "not_run" } }, "incomplete", undefined, path);
    await expectVerdict({ status: "approved", checks: { visual: "NOT_RUN" } }, "incomplete", undefined, path);
    await expectVerdict({ status: "fail", checks: { visual: "not_run" } }, "fail", undefined, path);
  });

  it("does not cap audio or an applicable-free check", async () => {
    await expectVerdict({ status: "pass", checks: { visual: "not_run" } }, "pass", undefined, VOICE);
    await expectVerdict({ status: "pass", checks: { visual: "not_applicable" } }, "pass");
  });

  it("keeps a skipped listening check visible without capping", async () => {
    const checks = { visual: "run", listening: "not_run" };
    const { report, row } = await annotate({ status: "pass", checks: { ...checks, other: "run" } }, REEL);
    for (const qa of [report, row, report.files[0]!]) expect(qa).toMatchObject({ verdict: "pass", checks });
    expect(report.checks).toEqual(checks);
  });
});

describe("per-file verdicts never inherit past their own status", () => {
  const OTHER = `${PROJECT}/exports/other.png`;
  const run = async (entry: Record<string, unknown>) => {
    put(OTHER, "one");
    put(REPORT, JSON.stringify({
      status: "pass", checked: [HERO, OTHER], fileHashes: [proof(HERO), proof(OTHER)],
      files: [{ path: "exports/hero.png", ...entry }],
    }));
    const rows = await annotateQaStatus(root, [{ path: REPORT }, { path: HERO }, { path: OTHER }]);
    const [report, hero, other] = rows.map((row) => row.qa as Qa);
    expect(other!.verdict).toBe("pass");
    expect(report!.verdict).toBe("pass");
    return hero!;
  };

  it.each([
    [{ status: "needs work" }, undefined, "unrecognized"],
    [{ verdict: "??" }, undefined, "unrecognized"],
    [{ status: "pass", pass: false }, undefined, "conflict"],
    [{ status: "blocked" }, "fail", undefined],
    [{ pass: false }, "fail", undefined],
    [{ note: "fine" }, "pass", undefined],
    [{ checks: { visual: "not_run" } }, "incomplete", undefined],
  ])("%j", async (entry, verdict, issue) => {
    const hero = await run(entry);
    expect([hero.verdict, hero.verdictIssue]).toEqual([verdict, issue]);
    expect([hero.files[0]!.verdict, hero.files[0]!.verdictIssue]).toEqual([verdict, issue]);
  });

  it("applies an entry's own status to an unproven project-relative checked path", async () => {
    put(REPORT, JSON.stringify({ status: "pass", checked: ["exports/hero.png"], files: [{ path: HERO, status: "??" }] }));
    const [report, hero] = await annotateQaStatus(root, [{ path: REPORT }, { path: HERO }]);
    expect((report!.qa as Qa).files[0]).not.toHaveProperty("verdict");
    expect((report!.qa as Qa).files[0]!.verdictIssue).toBe("unrecognized");
    expect((hero!.qa as Qa).verdictIssue).toBe("unrecognized");
  });

  it("does not let a duplicate entry hide an unrecognized one", async () => {
    const { row } = await annotate({ files: [{ path: "exports/hero.png", status: "??" }, { path: HERO, status: "pass" }] });
    expect([row.verdict, row.verdictIssue]).toEqual([undefined, "unrecognized"]);
  });
});

const NOW = "2026-12-27T10:00:00.000Z";
const result = (content = "one", status: "pass" | "fail" = "pass"): QaResult => ({
  status, findings: [], files: [{ path: HERO, kind: "image", status, sha256: sha(content), sizeBytes: content.length }],
});
const baseline = (content: string, path = BRIEF) => [{ path, sha256: sha(content) }];
const reviewed = () => ({
  status: "pass", verdict: "approved", notes: ["tighten kerning"], checks: { visual: "run" },
  fileHashes: [proof(HERO)], baseline: baseline("v1"),
});
const demoted = { status: "pass", verdict: "approved", notes: ["tighten kerning"], checks: { visual: "run" }, demotedAt: NOW };

describe("mergeQaReport demotion", () => {
  it.each([
    ["byte change", result("two"), baseline("v1")],
    ["technical failure", result("one", "fail"), baseline("v1")],
    ["brief change", result(), baseline("v2")],
    ["brief removal", result(), []],
  ])("moves the whole reviewer verdict to previousVerdict on %s", (_label, next, current) => {
    const { merged, demotedVerdict } = mergeQaReport(reviewed(), next, NOW, current);
    expect(demotedVerdict).toBe(true);
    expect(merged.previousVerdict).toEqual(demoted);
    for (const key of ["status", "verdict", "notes", "checks", "pass"]) expect(merged).not.toHaveProperty(key);
  });

  it("drops every per-file verdict when the brief changed", () => {
    const { merged } = mergeQaReport(
      { baseline: baseline("v1"), fileHashes: [proof(HERO)], files: [{ path: REEL, verdict: "pass", checks: { visual: "run" } }] },
      result(), NOW, baseline("v2"),
    );
    expect(merged.files).toEqual([{ path: REEL }]);
    expect(merged.baseline).toEqual(baseline("v2"));
  });

  it("keeps the verdict for an unchanged or newly recorded baseline", () => {
    expect(mergeQaReport(reviewed(), result(), NOW, baseline("v1")).demotedVerdict).toBe(false);
    const legacy = mergeQaReport({ status: "pass", fileHashes: [proof(HERO)] }, result(), NOW, baseline("v1"));
    expect(legacy.demotedVerdict).toBe(false);
    expect(legacy.merged.baseline).toEqual(baseline("v1"));
  });
});

describe("nested client project baseline", () => {
  const project = (client: string) => `${client}/projects/2026-12-28-instagram-gorseli`;
  const OURS = project("kirmizi-firin");
  const THEIRS = project("yesil-yaprak");
  const POST = `${OURS}/deliverables/post.png`;
  const reportOf = (base: string) => `${base}/qa/qa-report.json`;
  const stored = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
  const check = (base: string) => {
    const path = `${base}/deliverables/post.png`;
    put(path, "one");
    const [file] = result().files;
    return writeQaReport(root, reportOf(base), { ...result(), files: [{ ...file!, path }] }, NOW);
  };
  const qaOf = async (base: string) => {
    const [row] = await annotateQaStatus(root, [{ path: reportOf(base) }]);
    return row!.qa as Qa & { outdated?: boolean };
  };

  it("hashes the client project's brief and goes outdated when it changes", async () => {
    put(`${OURS}/brief.md`, "v1");
    await check(OURS);
    expect(stored(reportOf(OURS)).baseline).toEqual(baseline("v1", `${OURS}/brief.md`));
    put(`${OURS}/brief.md`, "v2");
    const [report, row] = await annotateQaStatus(root, [{ path: reportOf(OURS) }, { path: POST }]);
    for (const qa of [report!.qa, row!.qa]) expect(qa).toMatchObject({ stale: true, outdated: true });
  });

  it("keeps clients apart and ignores decisions.md", async () => {
    for (const base of [OURS, THEIRS]) {
      put(`${base}/brief.md`, "v1");
      put(`${base}/decisions.md`, "v1");
      await check(base);
    }
    put(`${THEIRS}/brief.md`, "v2");
    put(`${OURS}/decisions.md`, "v2");
    expect(await qaOf(THEIRS)).toMatchObject({ stale: true, outdated: true });
    expect(await qaOf(OURS)).toMatchObject({ stale: false, hashStatus: "verified" });
    expect(stored(reportOf(OURS)).baseline).toEqual(baseline("v1", `${OURS}/brief.md`));
  });

  it("applies a project-relative files[] fail over the report's pass", async () => {
    put(POST, "one");
    put(reportOf(OURS), JSON.stringify({
      status: "pass", checked: [POST], fileHashes: [proof(POST)],
      files: [{ path: "deliverables/post.png", status: "fail" }],
    }));
    const [report, row] = await annotateQaStatus(root, [{ path: reportOf(OURS) }, { path: POST }]);
    expect((row!.qa as Qa).verdict).toBe("fail");
    expect((report!.qa as Qa).files).toMatchObject([{ path: POST, verdict: "fail" }]);
  });

  it("defaults the report to the client project's qa folder", () => {
    expect(resolveQaReportPath(root, [POST, `${OURS}/exports/a.mp4`])).toBe(reportOf(OURS));
  });

  it("derives no default across clients or outside the workspace", () => {
    expect(() => resolveQaReportPath(root, [POST, `${THEIRS}/deliverables/post.png`])).toThrow(/reportPath/);
    expect(() => resolveQaReportPath(root, [POST, "projects/p1/a.png"])).toThrow(/reportPath/);
    for (const file of [`../${POST}`, `/${POST}`, `kirmizi-firin/../${POST}`]) {
      expect(() => resolveQaReportPath(root, [file])).toThrow(/reportPath/);
    }
    const outside = mkdtempSync(join(tmpdir(), "qa-vd-out-"));
    try {
      symlinkSync(outside, join(root, "linked"));
      expect(() => resolveQaReportPath(root, ["linked/projects/x/a.png"])).toThrow(/outside the workspace/i);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("never baselines through a symlink or a path leaving the workspace", async () => {
    const outside = mkdtempSync(join(tmpdir(), "qa-vd-out-"));
    try {
      const slug = "projects/2026-12-28-instagram-gorseli";
      mkdirSync(join(outside, slug), { recursive: true });
      writeFileSync(join(outside, slug, "brief.md"), "v1");
      symlinkSync(outside, join(root, "linked"));
      mkdirSync(join(root, OURS), { recursive: true });
      symlinkSync(join(outside, slug, "brief.md"), join(root, OURS, "brief.md"));
      const escaping = `../${basename(outside)}/${slug}/brief.md`;
      put(REPORT, JSON.stringify({ baseline: [...baseline("v1", `linked/${slug}/brief.md`), ...baseline("v1", escaping)] }));
      const [file] = result().files;
      await writeQaReport(root, REPORT, { ...result(), files: [file!, { ...file!, path: `${OURS}/deliverables/post.png` }] }, NOW);
      expect(stored(REPORT)).not.toHaveProperty("baseline");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("brief baseline on disk", () => {
  const stored = () => JSON.parse(readFileSync(join(root, REPORT), "utf8"));
  const check = () => writeQaReport(root, REPORT, result(), NOW);
  const approve = () => put(REPORT, JSON.stringify({ ...stored(), status: "pass" }));

  it("records brief, concepts and storyboard apart from the proofs, never decisions.md", async () => {
    for (const name of ["brief", "concepts", "storyboard", "decisions"]) put(`${PROJECT}/${name}.md`, name);
    await check();
    const report = stored();
    expect(report.baseline).toEqual(
      ["brief", "concepts", "storyboard"].map((name) => ({ path: `${PROJECT}/${name}.md`, sha256: sha(name) })),
    );
    expect(report.checked).toEqual([HERO]);
    expect(report.fileHashes).toHaveLength(1);
    approve();
    put(`${PROJECT}/decisions.md`, "changed");
    expect((await annotate(undefined)).report).toMatchObject({ stale: false, hashStatus: "verified", verdict: "pass" });
    expect((await check()).demotedVerdict).toBe(false);
  });

  it.each(["brief.md", "concepts.md", "storyboard.md"])("is stale and demotes once %s changes after approval", async (name) => {
    put(`${PROJECT}/${name}`, "v1");
    await check();
    approve();
    put(`${PROJECT}/${name}`, "v2");
    const { report, row } = await annotate(undefined);
    for (const qa of [report, row]) expect(qa).toMatchObject({ stale: true, hashStatus: "stale" });
    expect((await check()).demotedVerdict).toBe(true);
    expect(stored()).not.toHaveProperty("status");
    expect((await annotate(undefined)).report.stale).toBe(false);
  });

  it("is stale when the brief disappears", async () => {
    put(BRIEF, "v1");
    await check();
    rmSync(join(root, BRIEF));
    expect((await annotate(undefined)).report).toMatchObject({ stale: true, hashStatus: "stale" });
    await check();
    expect(stored()).not.toHaveProperty("baseline");
  });
});
