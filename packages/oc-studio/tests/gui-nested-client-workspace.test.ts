import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const KINDS = ["badge", "row", "col", "box", "frame", "button", "segmented", "divider", "field", "splitPane", "loader", "image", "video", "embed", "dropZone", "dragItem", "select", "slider"];

function makeUi(): any {
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...props, text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...props, name }, children: [] }),
  };
  for (const kind of KINDS) ui[kind] = (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  return ui;
}

function loadGui(path: string, ui: unknown, cache: Map<string, unknown>): any {
  if (cache.has(path)) return cache.get(path);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(path, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(resolve(dirname(path), id), ui, cache)),
  }, { filename: path });
  cache.set(path, mod.exports);
  return mod.exports;
}

const ui = makeUi();
const cache = new Map<string, unknown>();
const load = (file: string) => loadGui(join(guiDir, file), ui, cache);
const helpers = load("rpc-helpers.js");
const studioState = load("shell/studio-state.js");

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (!root || typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props.key === key)[0];
const flush = () => new Promise((done) => setTimeout(done, 0));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

const CHANNEL = "yuvana-homes";
const SLUG = "2026-12-29-launch";
const ID = `${CHANNEL}:${SLUG}`;
const ROOT = `${CHANNEL}/projects/${SLUG}`;

describe("nested path classification", () => {
  it("derives a channel-qualified project id and keeps flat ids", () => {
    const path = `${ROOT}/exports/v1.mp4`;
    expect(helpers.projectOfPath(path)).toBe(ID);
    expect(helpers.projectOfPath(ROOT)).toBe(ID);
    expect(helpers.projectOfPath(`/ws/${path}`, "/ws")).toBe(ID);
    expect(helpers.projectOfPath(`projects/${SLUG}/exports/v1.mp4`)).toBe(SLUG);
    expect(helpers.pathInProjectScope(ID, path)).toBe(true);
    expect(helpers.pathInProjectScope(SLUG, path)).toBe(false);
    expect(helpers.pathInProjectScope(ID, `projects/${SLUG}/exports/v1.mp4`)).toBe(false);
    expect(helpers.pathInProjectScope(`other:${SLUG}`, path)).toBe(false);
    expect(helpers.pathInProjectScope("__brand__", path)).toBe(false);
    expect(helpers.assetProjectOf({ path })).toBe(ID);
  });

  it.each([`${CHANNEL}/brand/brand-kit.json`, `${CHANNEL}/assets/logo.png`, "brand/profile.md", "assets/logo.png"])(
    "puts %s in Brand & Shared", (path) => {
      expect(helpers.projectOfPath(path)).toBe("");
      expect(helpers.assetProjectOf({ path })).toBe("__brand__");
      expect(helpers.pathInProjectScope("__brand__", path)).toBe(true);
      expect(helpers.pathInProjectScope(ID, path)).toBe(false);
    });

  it.each([
    "../brand/brand-kit.json",
    "a/b/brand/brand-kit.json",
    "c:/brand/brand-kit.json",
    ".hidden/brand/brand-kit.json",
    "exports/brand/brand-kit.json",
    "capture/assets/logo.png",
    "projects/brand/brand-kit.json/x",
  ])("never treats %s as channel brand memory", (path) => {
    expect(helpers.pathInProjectScope("__brand__", path)).toBe(false);
  });

  it.each(["deliverables", "outputs", "exports", "assets", "sources", "research", "brand", "capture", "Assets", "c:", "a", ".x", ".."])(
    "does not read %s/projects/ as a client campaign", (head) => {
      expect(helpers.projectOfPath(`${head}/projects/x/exports/a.png`)).toBe("");
    });

  it.each(["projects/acme:launch", "projects/.hidden", "projects/a..b", "projects/a\0b", "acme/projects/a..b", "a..b/projects/x"])(
    "rejects the unsafe project path %j", (path) => {
      expect(helpers.projectOfPath(`${path}/exports/a.png`)).toBe("");
      expect(helpers.projectRootOfPath(`${path}/exports/a.png`)).toBe("");
    });

  it("never lets a flat folder pose as a channel project", () => {
    expect(helpers.pathInProjectScope("acme:launch", "projects/acme:launch/exports/a.png")).toBe(false);
  });

  it.each(["node_modules", ".git", ".hg", ".svn", "dist", "build", ".cache", ".opencode", ".hyperframes", "coverage", "__pycache__", ".venv", "target", "Dist", "a..b"])(
    "does not accept %s as a channel folder", (name) => {
      expect(helpers.isChannelSegment(name)).toBe(false);
      expect(helpers.projectOfPath(`${name}/projects/x/exports/a.png`)).toBe("");
    });

  it("returns the project folder of a path", () => {
    expect(helpers.projectRootOfPath(`projects/${SLUG}/qa/qa-report.json`)).toBe(`projects/${SLUG}/`);
    expect(helpers.projectRootOfPath(`${ROOT}/qa/qa-report.json`)).toBe(`${ROOT}/`);
    expect(helpers.projectRootOfPath(`/ws/${ROOT}/exports/a.png`, "/ws")).toBe(`${ROOT}/`);
    expect(helpers.projectRootOfPath(`${CHANNEL}/brand/brand-kit.json`)).toBe("");
  });
});

describe("assets/work internal files", () => {
  const assetPaths = load("shell/asset-paths.js");

  it.each(["assets/work/tmp.png", `projects/${SLUG}/assets/work/tmp.png`, `acme/projects/${SLUG}/assets/work/tmp.png`, "Assets/Work/tmp.png"])(
    "treats %s as internal work", (path) => {
      expect(assetPaths.isWorkPath(path)).toBe(true);
    });

  it.each(["assets/client-work/hero.png", `acme/projects/${SLUG}/assets/client-work/hero.png`, `acme/projects/${SLUG}/assets/sub/work/file.png`])(
    "does not treat %s as internal work", (path) => {
      expect(assetPaths.isWorkPath(path)).toBe(false);
    });
});

describe("channel project QA proofs", () => {
  const report = "acme/projects/x/qa/qa-report.json";
  const acme = "acme/projects/x/exports/a.png";
  const other = "other/projects/x/exports/a.png";
  const listed = [acme, other];
  const qa = { hashStatus: "verified", stale: false, files: [{ path: "exports/a.png", hashStatus: "match" }] };
  const qaStatus = load("shell/qa-status.js");

  it("matches a project-relative entry only inside the report's channel", () => {
    expect(qaStatus.coversPath(["exports/a.png"], acme, report, listed)).toBe(true);
    expect(qaStatus.proofStatus(qa, acme, report)).toBe("verified");
    expect(qaStatus.coversPath(["exports/a.png"], other, report, listed)).toBe(false);
    expect(qaStatus.proofStatus(qa, other, report)).toBe("unverified");
  });

  it("keeps the same bare file name in two channels distinct", () => {
    expect(qaStatus.coversPath(["a.png"], acme, report, listed)).toBe(true);
  });

  it("shows the proof on the delivered file of that channel only", () => {
    const strip = load("modules/team-telemetry-strip.js");
    const host = { state: { assets: [{ path: report, qa: { ...qa, reportPath: report } }] } };
    expect(plain(strip.proofOf(host, acme))).toEqual({ hashStatus: "verified", verdict: "" });
    expect(plain(strip.proofOf(host, other))).toEqual({ hashStatus: "", verdict: "" });
  });
});

describe("brand summary allowlist", () => {
  const kit = (kitPath: string) => studioState.normalizeBrandSummary({ hasKit: true, kitPath }).kitPath;

  it("accepts canonical files at the root and under one client folder", () => {
    const summary = studioState.normalizeBrandSummary({
      hasKit: true, hasVoice: true, hasProfile: true,
      kitPath: `${CHANNEL}/brand/brand-kit.json`,
      voicePath: `${CHANNEL}\\brand\\brand-voice.md`,
      profilePath: `${CHANNEL}/brand/profile.md`,
    });
    expect(summary.kitPath).toBe(`${CHANNEL}/brand/brand-kit.json`);
    expect(summary.voicePath).toBe(`${CHANNEL}/brand/brand-voice.md`);
    expect(summary.profilePath).toBe(`${CHANNEL}/brand/profile.md`);
    expect(kit("brand/brand-kit.json")).toBe("brand/brand-kit.json");
  });

  it.each([
    "a/b/brand/brand-kit.json",
    "ab/cd/brand/brand-kit.json",
    "../brand/brand-kit.json",
    `${CHANNEL}/brand/evil.json`,
    `${CHANNEL}/brand/brand-voice.md`,
    `${CHANNEL}/../brand/brand-kit.json`,
    `/${CHANNEL}/brand/brand-kit.json`,
    "c:/brand/brand-kit.json",
    "https://brand/brand-kit.json",
    ".ssh/brand/brand-kit.json",
    "assets/brand/brand-kit.json",
    "projects/brand/brand-kit.json",
    "bad\0name/brand/brand-kit.json",
  ])("rejects %s", (path) => {
    expect(kit(path)).toBe("");
  });
});

describe("project rows", () => {
  const ids = (rows: unknown[]) => studioState.normalizeProjects(rows).map((row: any) => row.id);

  it("accepts channel-qualified ids and derives their folder", () => {
    expect(plain(studioState.normalizeProjects([ID, { id: SLUG }, { id: `acme:${SLUG}`, path: `acme/projects/${SLUG}/` }])
      .map((row: any) => [row.id, row.path]))).toEqual([
      [ID, ROOT],
      [SLUG, `projects/${SLUG}`],
      [`acme:${SLUG}`, `acme/projects/${SLUG}`],
    ]);
  });

  it.each(["a:x", "c:x", "assets:x", "projects:x", "capture:x", ".h:x", "ab:.x", "ab:", ":x", "ab:cd:ef", "ab:..", "a..b:x", "ab/cd:x", "ab:c\\d", "ab:c\0d", "dist:x", "node_modules:x"])(
    "drops the unsafe id %j", (id) => {
      expect(ids([{ id }])).toEqual([]);
    });

  it.each(["../secret", "a/../../b", "/etc", "\\\\server\\share", "file:///etc", "C:/Users", "javascript:alert(1)", "a\0b"])(
    "replaces the unsafe folder %j with the derived one", (path) => {
      expect(studioState.normalizeProjects([{ id: ID, path }])[0].path).toBe(ROOT);
    });

  it.each([
    [ID, "other-client/private/deep", ROOT],
    [ID, `acme/projects/${SLUG}`, ROOT],
    [ID, `projects/${SLUG}`, ROOT],
    [`acme:${SLUG}`, ROOT, `acme/projects/${SLUG}`],
    [SLUG, ROOT, `projects/${SLUG}`],
  ])("binds %s to its own folder, not %s", (id, path, folder) => {
    expect(studioState.normalizeProjects([{ id, path }])[0].path).toBe(folder);
  });

  it.each([
    [{ id: ID, hasBrief: true }, ROOT],
    [{ id: SLUG, hasBrief: true }, `projects/${SLUG}`],
  ])("opens the brief inside the project folder of %o", async (row, folder) => {
    const scope = load("shell/project-scope.js");
    const opened: any[] = [];
    const state: any = { sessionId: "s1", activeProject: row.id, projects: studioState.normalizeProjects([row]) };
    const host: any = { state, t: (key: string) => key, requestOpen: async (request: unknown) => { opened.push(request); } };
    const button = byKey(scope.renderProjectBar(host, state, "s1", "/ws", { width: 340, isCompact: true }), "studio-project-open-brief");
    expect(button.props.help).toBe(`${folder}/brief.md`);
    await button.props.onPress();
    expect(opened).toEqual([{ sessionId: "s1", path: `${folder}/brief.md`, mode: "studio" }]);
  });
});

describe("assets folders", () => {
  const paths = [
    `${CHANNEL}/brand/guide.pdf`,
    `${CHANNEL}/brand/mark.svg`,
    `${CHANNEL}/assets/logos/logo.png`,
    "brand/root.pdf",
    "assets/root.png",
    "ab/cd/brand/deep.pdf",
    "ab/cd/assets/deep.png",
    "exports/brand/out.pdf",
  ];
  const shown = (assetFolder: string) => {
    const state: any = { sessionId: "s1", activeProject: "all", assetFolder, assetView: "list", assets: paths.map((path) => ({ path, kind: "document" })) };
    const host: any = { state, t: (key: string) => key, fire: () => undefined, svc: () => undefined };
    const tree = load("modules/assets-module.js").renderAssets({}, host, "s1", { width: 440 });
    const keys = findAll(tree, () => true).map((n) => n.props.key);
    return paths.filter((path) => keys.includes(`asset-more-${path}`));
  };

  it("lists client brand memory under Brand", () => {
    expect(shown("brand")).toEqual([`${CHANNEL}/brand/guide.pdf`, `${CHANNEL}/brand/mark.svg`, "brand/root.pdf"]);
  });

  it("lists client assets under Assets", () => {
    expect(shown("assets")).toEqual([`${CHANNEL}/assets/logos/logo.png`, "assets/root.png"]);
  });
});

describe("storyboard", () => {
  const video = `${ROOT}/exports/final.mp4`;
  const draw = async (path: string, data: unknown) => {
    const state: any = { sessionId: "s1", activeProject: "all", textPreviews: {}, assets: [{ path: video, kind: "video" }, { path, kind: "document" }] };
    const host: any = {
      state, t: (key: string) => key, fire: () => undefined, svc: () => undefined,
      readTextPreview: async (target: string) => {
        state.textPreviews[helpers.workspaceCacheKey(state, target)] = { status: "loaded", ok: true, text: JSON.stringify(data) };
      },
    };
    const render = () => load("modules/preview-storyboard.js").renderStoryboard(host, "s1", video, { width: 700 });
    render();
    await flush();
    return render();
  };
  const scenes = [{ n: 1, start: 0, end: 3 }];

  it.each(["exports/final.mp4", video, "../exports/final.mp4"])("attaches shots that name the video as %s", async (source) => {
    const tree = await draw(`${ROOT}/research/shots.json`, { source, scenes });
    expect(byKey(tree, "preview-scene-0")).toBeTruthy();
  });

  it("ignores shots from the same slug of another client", async () => {
    expect(await draw(`acme/projects/${SLUG}/research/final-shots.json`, scenes)).toBeNull();
  });
});
