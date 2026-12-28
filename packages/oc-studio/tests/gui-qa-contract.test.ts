import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterAll, describe, expect, it } from "vitest";
import { annotateQaStatus } from "../src/qa/qa-status.js";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (id in overrides) return overrides[id];
      if (id.startsWith(".")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
const ui: any = { text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }) };
for (const kind of ["badge", "row", "col", "button", "box", "icon"]) ui[kind] = node(kind);
const load = (entry: string) => loadGui(entry, { "@opencode/ui": ui }, new Map());

const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name), "utf8"));
const en = locale("en.json");
const trLocale = locale("tr.json");
const translator = (table: Record<string, string>) => (key: string, args?: Record<string, unknown>) =>
  String(table[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => (args && name in args ? String(args[name]) : match));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function findAll(root: any, predicate: (n: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (!root || typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}

const HERO = "projects/p1/exports/hero.png";
const REPORT = "projects/p1/qa/qa-report.json";
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A real workspace annotated by the backend; `proof: false` leaves the report without hashes. */
async function annotated(body: Record<string, unknown>, proof = true) {
  const root = mkdtempSync(join(tmpdir(), "oc-gui-qa-"));
  roots.push(root);
  const write = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  write(HERO, "hero-bytes");
  const report = proof
    ? { checked: [HERO], fileHashes: [{ path: HERO, sha256: createHash("sha256").update("hero-bytes").digest("hex"), sizeBytes: 10 }], ...body }
    : body;
  const text = JSON.stringify(report);
  write(REPORT, text);
  const rows = await annotateQaStatus(root, [{ path: HERO, kind: "image" }, { path: REPORT, kind: "document" }]);
  return { rows, text };
}

/** What Preview and Assets each show for one path. */
function surfaces(rows: any[], text: string, path: string, table = en) {
  const assets = load("shell/studio-state.js").normalizeAssetRows(rows);
  const state = {
    sessionId: "s1", assets, activeProject: "p1",
    textPreviews: { [REPORT]: { status: "loaded", ok: true, truncated: false, text } },
  };
  const host = { state, t: translator(table) };
  const tree = load("modules/preview-analysis.js").renderAnalysis(host, "s1", path);
  const preview: string[] = findAll(tree, (n) => n.kind === "badge").map((n) => n.props.text);
  const groups = load("modules/assets-groups.js");
  const asset = assets.find((entry: any) => entry.path === path);
  const status: string = groups.qaStatusOf(state, asset);
  const badge: string = groups.statusBadge(host, status)?.props.text ?? "";
  const strip = load("modules/team-telemetry-strip.js");
  return { host, assets, asset, preview, status, badge, strip };
}

const VERDICT_BADGES = ["Pass", "Fail", "QA Incomplete", "QA unclear"];
const verdictsOf = (badges: string[]) => badges.filter((text) => VERDICT_BADGES.includes(text));

describe("QA projection", () => {
  const rows = (qa: unknown) => load("shell/studio-state.js").normalizeAssetRows([{ path: REPORT, qa }]);

  it("keeps verdictIssue and checks at report and file level", () => {
    const [row] = rows({
      hashStatus: "verified", stale: false, verdictIssue: "conflict", checks: { visual: "run", listening: "not_run" },
      files: [{ path: HERO, hashStatus: "match", verdictIssue: "unrecognized", checks: { visual: "not_applicable" } }],
    });
    expect(plain(row.qa)).toMatchObject({
      verdictIssue: "conflict", checks: { visual: "run", listening: "not_run" },
      files: [{ path: HERO, verdictIssue: "unrecognized", checks: { visual: "not_applicable" } }],
    });
  });

  it("drops unknown values and never keeps a verdict beside an issue", () => {
    const [bad] = rows({ hashStatus: "verified", verdictIssue: "maybe", checks: { visual: "yes", other: "run" }, files: [] });
    expect("verdictIssue" in bad.qa).toBe(false);
    expect("checks" in bad.qa).toBe(false);
    const [both] = rows({ hashStatus: "verified", verdict: "pass", verdictIssue: "conflict", files: [] });
    expect("verdict" in both.qa).toBe(false);
  });
});

describe("Preview and Assets agree on one qa-report.json", () => {
  for (const [field, value] of [["verdict", "approved-with-notes"], ["status", "approved with notes"]] as const) {
    it(`reads ${field}: "${value}" as a pass everywhere`, async () => {
      const { rows, text } = await annotated({ [field]: value });
      for (const path of [HERO, REPORT]) {
        const view = surfaces(rows, text, path);
        expect(view.asset.qa.verdict).toBe("pass");
        expect("verdictIssue" in view.asset.qa).toBe(false);
        expect(verdictsOf(view.preview)).toEqual(["Pass"]);
      }
      const view = surfaces(rows, text, HERO);
      expect(view.badge).toBe("QA Pass");
      expect(view.strip.proofOf(view.host, HERO).verdict).toBe("pass");
    });
  }

  const cases: Array<[string, Record<string, unknown>, string, string, string]> = [
    ["approved", { status: "approved" }, "Pass", "QA Pass", "pass"],
    ["passed", { verdict: "Passed" }, "Pass", "QA Pass", "pass"],
    ["blocked", { status: "blocked" }, "Fail", "QA Failed", "fail"],
    ["rejected", { verdict: "rejected" }, "Fail", "QA Failed", "fail"],
    ["failed", { status: "failed" }, "Fail", "QA Failed", "fail"],
    ["incomplete", { status: "incomplete" }, "QA Incomplete", "QA Incomplete", "incomplete"],
    ["unseen visual", { status: "pass", checks: { visual: "not_run" } }, "QA Incomplete", "QA Incomplete", "incomplete"],
    ["status against pass:false", { status: "pass", pass: false }, "QA unclear", "QA unclear", "unclear"],
    ["pass over a technical fail", { status: "pass", technical: { status: "fail" } }, "QA unclear", "QA unclear", "unclear"],
    ["unknown word", { status: "maybe" }, "QA unclear", "QA unclear", "unclear"],
    ["non-boolean pass", { pass: "yes" }, "QA unclear", "QA unclear", "unclear"],
  ];
  for (const [name, body, previewText, assetsText, status] of cases) {
    it(`agrees on ${name}`, async () => {
      const { rows, text } = await annotated(body);
      for (const path of [HERO, REPORT]) expect(verdictsOf(surfaces(rows, text, path).preview)).toEqual([previewText]);
      const view = surfaces(rows, text, HERO);
      expect(view.status).toBe(status);
      expect(view.badge).toBe(assetsText);
    });

    it(`reads ${name} the same without a server annotation`, () => {
      const view = surfaces([{ path: HERO, kind: "image" }, { path: REPORT, kind: "document" }], JSON.stringify({ checked: [HERO], ...body }), REPORT);
      expect(verdictsOf(view.preview)).toEqual([previewText]);
    });
  }

  it("never shows a technical-only report as a reviewer pass", async () => {
    for (const body of [{ technical: { status: "pass" } }, { technical: { status: "pass" }, passed: true }]) {
      const { rows, text } = await annotated(body);
      for (const path of [HERO, REPORT]) expect(verdictsOf(surfaces(rows, text, path).preview)).toEqual([]);
      expect(surfaces(rows, text, HERO).badge).toBe("Integrity ✓");
      const bare = surfaces([{ path: REPORT, kind: "document" }], JSON.stringify(body), REPORT);
      expect(verdictsOf(bare.preview)).toEqual([]);
    }
  });

  it("judges a file by its own entry", async () => {
    const { rows, text } = await annotated({ status: "pass", files: [{ path: HERO, status: "maybe" }] });
    const view = surfaces(rows, text, HERO);
    expect(verdictsOf(view.preview)).toEqual(["QA unclear"]);
    expect(view.badge).toBe("QA unclear");
    expect(verdictsOf(surfaces(rows, text, REPORT).preview)).toEqual(["Pass"]);
  });

  it("warns in the continuity and overview lines instead of claiming integrity", async () => {
    const { rows, text } = await annotated({ status: "maybe" });
    const view = surfaces(rows, text, HERO);
    expect(view.strip.proofOf(view.host, HERO).verdict).toBe("unclear");
    expect(view.strip.proofLabel(view.host, HERO)).toBe("QA unclear");
    expect(load("modules/assets-groups.js").aggregateStatus(["integrity", "unclear"])).toBe("unclear");
  });

  it("warns without a hash proof and keeps stale ahead of it", async () => {
    const { rows, text } = await annotated({ status: "maybe" }, false);
    expect(surfaces(rows, text, REPORT).badge).toBe("QA unclear");
    const groups = load("modules/assets-groups.js");
    expect(groups.qaStatusOf({}, { qa: { hashStatus: "stale", stale: true, verdictIssue: "conflict" } })).toBe("stale");
  });

  it("says so in the spec sheet instead of only reporting matching hashes", async () => {
    const { rows, text } = await annotated({ status: "maybe" });
    const view = surfaces(rows, text, HERO);
    const spec = load("modules/preview-spec-sheet.js").specRows(view.host, view.asset);
    expect(spec.find((row: any) => row.id === "qa")?.value).toBe("QA unclear");
  });

  it("uses the Turkish wording", async () => {
    const { rows, text } = await annotated({ status: "maybe", checks: { listening: "not_run" } });
    const view = surfaces(rows, text, HERO, trLocale);
    expect(view.badge).toBe("QA belirsiz");
    expect(view.preview).toContain("QA belirsiz");
    expect(view.preview).toContain("Dinleme: yapılmadı");
  });
});

describe("baseline staleness versus a changed sibling", () => {
  const SIBLING = "projects/p1/exports/banner.png";
  const body = JSON.stringify({ status: "pass", checked: [HERO, SIBLING] });
  const match = { path: HERO, hashStatus: "match", verdict: "pass" };
  const report = (extra: Record<string, unknown>, files: unknown[]) => ({
    path: REPORT, kind: "document", qa: { hashStatus: "stale", stale: true, verdict: "pass", files, ...extra },
  });
  const outdated = { outdated: true };
  const own = (qa: Record<string, unknown>) => ({ path: HERO, kind: "image", qa: { reportPath: REPORT, files: [match], ...qa } });
  const specOf = (view: ReturnType<typeof surfaces>) =>
    load("modules/preview-spec-sheet.js").specRows(view.host, view.asset).find((row: any) => row.id === "qa")?.value;

  it("keeps outdated through normalization", () => {
    const normalize = load("shell/qa-status.js").normalizeQa;
    expect(normalize({ hashStatus: "stale", stale: true, outdated: true }).outdated).toBe(true);
    expect("outdated" in normalize({ hashStatus: "stale", stale: true, outdated: "yes" })).toBe(false);
  });

  for (const [name, hero] of [
    ["with its own annotation", own({ hashStatus: "stale", stale: true, ...outdated })],
    ["listed only by the report", { path: HERO, kind: "image" }],
  ] as const) {
    it(`shows a changed brief as stale everywhere, ${name}`, () => {
      const view = surfaces([hero, report(outdated, [match])], body, HERO);
      expect(view.preview).toContain("Outdated");
      expect(view.preview).not.toContain("Pass");
      expect(view.preview).not.toContain("Hashes match");
      expect(specOf(view)).toBe("Outdated");
      expect(view.strip.proofLabel(view.host, HERO)).toBe("Stale");
      if ("qa" in hero) expect(view.badge).toBe("Stale");
    });
  }

  for (const [name, hero] of [
    ["with its own annotation", own({ hashStatus: "verified", stale: false, verdict: "pass" })],
    ["listed only by the report", { path: HERO, kind: "image" }],
  ] as const) {
    it(`keeps a matching file verified when a sibling changed, ${name}`, () => {
      const view = surfaces([hero, report({}, [match, { path: SIBLING, hashStatus: "changed" }])], body, HERO);
      expect(view.preview).toEqual(expect.arrayContaining(["Pass", "Hashes match"]));
      expect(view.preview).not.toContain("Outdated");
      expect(specOf(view)).toBe("Hashes match");
      expect(view.strip.proofLabel(view.host, HERO)).toBe("Integrity ✓ · QA Pass");
      if ("qa" in hero) expect(view.badge).toBe("QA Pass");
    });
  }

  it("matches the server annotation after the brief changes", async () => {
    const brief = "projects/p1/brief.md";
    const { rows, text } = await annotated(
      { status: "pass", baseline: [{ path: brief, sha256: "0".repeat(64) }] },
    );
    const view = surfaces(rows, text, HERO);
    expect(view.preview).toContain("Outdated");
    expect(view.preview).not.toContain("Pass");
    expect(view.badge).toBe("Stale");
    expect(view.strip.proofLabel(view.host, HERO)).toBe("Stale");
  });
});

describe("modality honesty in the Preview QA detail", () => {
  it("shows the checks that were not run, in a wrapping row", async () => {
    const { rows, text } = await annotated({ status: "pass", checks: { visual: "not_run", listening: "not_run" } });
    const view = surfaces(rows, text, REPORT);
    expect(view.preview).toEqual(expect.arrayContaining(["Visual: not run", "Listening: not run", "QA Incomplete"]));
    const tree = load("modules/preview-analysis.js").renderAnalysis(view.host, "s1", REPORT);
    expect(findAll(tree, (n) => n.props.key === "preview-analysis-head-qa")[0].props.wrap).toBe(true);
    expect(tree.props).toMatchObject({ w: "full", minW: 0, clip: true });
  });

  it("stays quiet for run or not applicable checks", async () => {
    const { rows, text } = await annotated({ status: "pass", checks: { visual: "run", listening: "not_applicable" } });
    expect(surfaces(rows, text, HERO).preview.filter((entry) => entry.includes("not run"))).toEqual([]);
  });
});

describe("QA contract locales", () => {
  it("keeps EN/TR parity and no forbidden Turkish root", () => {
    expect(Object.keys(trLocale).sort()).toEqual(Object.keys(en).sort());
    expect([en["assets.qaUnclear"], trLocale["assets.qaUnclear"]]).toEqual(["QA unclear", "QA belirsiz"]);
    const root = ["y", "a", "r", "a", "t"].join("");
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
    for (const file of walk(guiDir)) expect(readFileSync(file, "utf8").toLocaleLowerCase("tr"), file).not.toContain(root);
  });
});
