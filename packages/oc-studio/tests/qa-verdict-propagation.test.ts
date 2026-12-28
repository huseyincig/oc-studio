import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashFile } from "../src/qa/qa-hash.js";
import { mergeQaReport } from "../src/qa/qa-report.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";

const race = vi.hoisted(() => ({ afterStat: undefined as ((path: string) => void) | undefined }));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    lstatSync: (...args: Parameters<typeof actual.lstatSync>) => {
      const stat = actual.lstatSync(...args);
      race.afterStat?.(String(args[0]));
      return stat;
    },
  };
});

const REPORT = "projects/p1/qa/qa-report.json";
const HERO = "projects/p1/exports/hero.png";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-verdict-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const put = (path: string, content: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const proof = (path: string, content: string) => ({
  path, sha256: createHash("sha256").update(content).digest("hex"), sizeBytes: Buffer.byteLength(content), checkedAt: "now",
});
const report = (body: Record<string, unknown>, path = REPORT) =>
  put(path, JSON.stringify({ checked: [HERO], fileHashes: [proof(HERO, "one")], ...body }));
const annotate = async (paths = [REPORT, HERO], options?: Parameters<typeof annotateQaStatus>[3]) => {
  const rows = await annotateQaStatus(root, paths.map((path) => ({ path })), undefined, options);
  return new Map(rows.map((row) => [row.path as string, row.qa as Record<string, unknown> | undefined]));
};

describe("QA verdict propagation", () => {
  beforeEach(() => put(HERO, "one"));

  it.each(["pass", "fail", "incomplete"])("keeps integrity apart from a %s verdict", async (status) => {
    report({ status });
    const qa = await annotate();
    expect(qa.get(HERO)).toEqual({
      hashStatus: "verified", stale: false, verdict: status, reportPath: REPORT,
      files: [{ path: HERO, hashStatus: "match", verdict: status }],
    });
    expect(qa.get(REPORT)).toMatchObject({ hashStatus: "verified", verdict: status });
  });

  it.each([
    [{}, undefined],
    [{ status: "looks good" }, "unrecognized"],
  ])("never invents a verdict from matching hashes, a technical check or unknown values %j", async (reviewer, issue) => {
    report({ technical: { status: "pass", files: { [HERO]: "pass" } }, ...reviewer });
    const qa = await annotate();
    expect(qa.get(HERO)).toMatchObject({ hashStatus: "verified" });
    for (const path of [HERO, REPORT]) {
      expect(qa.get(path)).not.toHaveProperty("verdict");
      expect(qa.get(path)!.verdictIssue).toBe(issue);
    }
  });

  it("prefers the per-file status over the report status", async () => {
    const other = "projects/p1/exports/other.png";
    put(other, "two");
    report({
      status: "fail", checked: [HERO, other], fileHashes: [proof(HERO, "one"), proof(other, "two")],
      files: [{ path: "exports/hero.png", status: "pass" }],
    });
    const qa = await annotate([REPORT, HERO, other]);
    expect(qa.get(HERO)).toMatchObject({ verdict: "pass" });
    expect(qa.get(other)).toMatchObject({ verdict: "fail" });
    expect(qa.get(REPORT)).toMatchObject({ verdict: "fail" });
  });

  it("reads entries listed only in files[] and project-relative legacy entries", async () => {
    put(REPORT, JSON.stringify({ files: [{ path: "exports/hero.png", status: "fail" }] }));
    expect((await annotate()).get(HERO)).toMatchObject({ hashStatus: "unverified", stale: false, verdict: "fail" });
    put(REPORT, JSON.stringify({ status: "pass", checked: ["exports/hero.png"] }));
    expect((await annotate()).get(HERO)).toMatchObject({ hashStatus: "unverified", verdict: "pass" });
  });

  it("marks a modified deliverable stale", async () => {
    report({ status: "pass" });
    put(HERO, "two");
    expect((await annotate()).get(HERO)).toMatchObject({
      hashStatus: "stale", stale: true, files: [{ path: HERO, hashStatus: "changed" }],
    });
  });

  it("leaves unreported files and unreadable reports alone", async () => {
    const other = "projects/p1/exports/other.png";
    put(other, "one");
    report({ status: "pass" });
    expect((await annotate([REPORT, HERO, other])).get(other)).toBeUndefined();
    put(REPORT, "{nope");
    expect((await annotate()).get(HERO)).toBeUndefined();
  });

  it("uses the newest report, whatever the row order, without rehashing", async () => {
    const newer = "projects/p1/review/qa-report.json";
    report({ status: "pass" });
    report({ status: "fail" }, newer);
    utimesSync(join(root, REPORT), new Date(1_000), new Date(1_000));
    const hash = vi.fn(hashFile);
    for (const order of [[HERO, REPORT, newer], [newer, REPORT, HERO]]) {
      expect((await annotate(order, { hash })).get(HERO)).toMatchObject({ verdict: "fail", reportPath: newer });
    }
    expect(hash).toHaveBeenCalledTimes(1);
  });
});

describe("untrusted report reading", () => {
  beforeEach(() => put(HERO, "one"));
  afterEach(() => {
    race.afterStat = undefined;
  });

  const swapAfterStat = (swap: (path: string) => void) => {
    race.afterStat = (path) => {
      if (!path.endsWith("qa-report.json")) return;
      race.afterStat = undefined;
      rmSync(path);
      swap(path);
    };
  };

  it.skipIf(process.platform === "win32")("does not follow a symlink swapped in after the check", async () => {
    report({ status: "pass" });
    put("elsewhere.json", JSON.stringify({ status: "fail", checked: [HERO] }));
    swapAfterStat((path) => symlinkSync(join(root, "elsewhere.json"), path));
    expect((await annotate()).get(HERO)).toBeUndefined();
  });

  it("does not read a report that grew past the limit after the check", async () => {
    report({ status: "pass" });
    swapAfterStat((path) => writeFileSync(path, JSON.stringify({ status: "fail", checked: [HERO], pad: "x".repeat(70_000) })));
    expect((await annotate()).get(HERO)).toBeUndefined();
  });

  it("never publishes paths that are not workspace-relative", async () => {
    const unsafe = ["/etc/passwd", "\\\\host\\share\\a", "C:\\secret.png", "c:/secret.png", "a/../../b", "..\\b", join(root, HERO)];
    report({
      status: "pass", checked: [HERO, ...unsafe], fileHashes: [proof(HERO, "one"), ...unsafe.map((path) => proof(path, "one"))],
      files: unsafe.map((path) => ({ path, status: "pass" })),
    });
    const files = (await annotate()).get(REPORT)!.files as Array<{ path: string }>;
    expect(files.map((file) => file.path)).toEqual([HERO]);
  });
});

describe("per-file verdicts after a technical recheck", () => {
  const A = "projects/p1/exports/a.png";
  const B = "projects/p1/exports/b.png";
  const result = (sha256: string, status: "pass" | "fail" = "pass") => ({
    status, findings: [], files: [{ path: A, kind: "image" as const, status, sha256, sizeBytes: 1 }],
  });
  const existing = () => ({
    fileHashes: [{ ...proof(A, "one") }, { ...proof(B, "two") }],
    files: [{ path: "exports/a.png", status: "pass", note: "ok" }, { path: B, status: "pass" }],
  });

  it.each([
    ["changed bytes", result(proof(A, "new").sha256)],
    ["a technical failure", result(proof(A, "one").sha256, "fail")],
  ])("drops the reviewer verdict of a file with %s", (_label, next) => {
    const { merged, demotedVerdict } = mergeQaReport(existing(), next, "later");
    expect(demotedVerdict).toBe(true);
    expect(merged.files).toEqual([{ path: "exports/a.png", note: "ok" }, { path: B, status: "pass" }]);
    expect(merged.previousVerdict).toEqual({ files: [{ path: "exports/a.png", status: "pass" }], demotedAt: "later" });
  });

  it("keeps it when the bytes are unchanged and still pass", () => {
    const { merged, demotedVerdict } = mergeQaReport(existing(), result(proof(A, "one").sha256), "later");
    expect(demotedVerdict).toBe(false);
    expect(merged.files).toEqual(existing().files);
  });
});
