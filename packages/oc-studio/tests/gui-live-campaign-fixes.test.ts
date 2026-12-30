import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const en: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
const trLocale: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
const WIDTHS = [320, 360, 440, 960];

function makeSignal(): any {
  const listeners: Array<(...args: any[]) => any> = [];
  return {
    Version: () => 0,
    Fire: () => { for (const fn of listeners) fn(); },
    Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => undefined }; },
    emit: (...args: any[]) => { for (const fn of listeners) fn(...args); }
  };
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "select", "divider", "field", "tabs", "loader", "image", "video", "dropZone", "dragItem", "frame", "splitPane", "virtualList", "canvas", "chart", "collapsible", "markdown", "code"]) ui[kind] = node(kind);
  return ui;
}

function makeLoader(ui: any = makeUi()) {
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(resolved)) return cache.get(resolved);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(resolved, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => {
        if (id === "@opencode/ui") return ui;
        if (id === "@opencode/plugin") return { defineWindow: (factory: any) => factory };
        return load(id, dirname(resolved));
      }
    }, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };
  return load;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  if (root.kind === "virtualList") for (let i = 0; i < root.props.count; i += 1) findAll(root.props.renderRow(i), predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props && n.props.key === key)[0];
const matching = (root: any, pattern: RegExp): any[] => findAll(root, (n) => pattern.test(String(n.props?.key || "")));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

const translate = (locale: Record<string, string>) => (key: string, args?: Record<string, unknown>) =>
  (locale[key] || key).replace(/\{\{(\w+)\}\}/g, (match, name) => (args && name in args ? String(args[name]) : match));

function makeEnv(state: Record<string, any> = {}, locale: Record<string, string> = en) {
  const load = makeLoader();
  const calls = { fired: 0, open: [] as any[] };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", projects: [], workerDetails: [], workerHistory: [], activeWorkers: [], activity: [], assets: [], labDetailId: "", labReturnId: "", creativeLabDecision: null, creativeLabMeetings: [], ...state },
    t: translate(locale),
    fire: () => { calls.fired += 1; },
    thumbFor: () => null,
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true }; }
  };
  return { host, load, calls };
}

const asset = (path: string, modifiedAt: string, extra: Record<string, unknown> = {}) => ({ path, modifiedAt, ...extra });

describe("asset path rules", () => {
  const paths = makeLoader()("shell/asset-paths.js");

  it("detects work folders only below a project output area", () => {
    for (const path of [
      "projects/p1/exports/reel-work/a.mp4", "deliverables/social-work/a.png", "projects\\p1\\sources\\x\\gimp-work\\a.xcf",
      "outputs/a/b-work/c.png"
    ]) expect(paths.isWorkPath(path), path).toBe(true);
    for (const path of [
      "projects/2026-12-26-social-work/exports/a.png", "brand/client-work/logo.svg", "exports/network.png",
      "exports/-work/a.png", "exports/final-work.png", "assets/reel-work/a.png"
    ]) expect(paths.isWorkPath(path), path).toBe(false);
  });

  it("counts finished deliverables by area and extension, never by kind", () => {
    expect(paths.areaOf("projects/p1/exports/a.png")).toBe("exports");
    expect(paths.areaOf("a.png")).toBe("");
    for (const path of ["deliverables/a.PDF", "projects/p1/outputs/a.webm", "exports/deep/a.jpeg", "exports/mix.wav", "deliverables/a.mp3", "outputs/a.opus"]) expect(paths.isFinishedDeliverable(path), path).toBe(true);
    for (const path of ["exports/a.kdenlive", "exports/a.prproj", "exports/a.xcf", "exports/reel-work/a.mp4", "assets/a.png", "brand/logo.svg"]) {
      expect(paths.isFinishedDeliverable(path), path).toBe(false);
    }
  });
});

describe("Quick Picks", () => {
  const exportsList = (count: number) => Array.from({ length: count }, (_, i) =>
    asset(`exports/img-${String(i).padStart(2, "0")}.png`, `2026-03-${String(i + 1).padStart(2, "0")}T00:00:00Z`));

  it("lists finished files only, deliverables before outputs before exports, with no fallback", () => {
    const env = makeEnv({ assets: [
      asset("exports/new.png", "2026-03-09T00:00:00Z"),
      asset("outputs/mid.png", "2026-03-02T00:00:00Z"),
      asset("deliverables/old.png", "2026-03-01T00:00:00Z"),
      asset("exports/reel-work/frame.png", "2026-03-10T00:00:00Z"),
      asset("assets/photo.png", "2026-03-11T00:00:00Z")
    ] });
    const picks = env.load("modules/preview-quick-picks.js");
    expect(plain(picks.latestQuickAssets(env.host.state).map((item: any) => item.path))).toEqual(["deliverables/old.png", "outputs/mid.png", "exports/new.png"]);
    env.host.state.assets = [asset("assets/photo.png", "2026-03-11T00:00:00Z")];
    expect(picks.renderQuickPickGallery(env.host, "s1", env.host.state)).toBeNull();
  });

  it("includes finished files of a channel project below <client>/projects/<id>/", () => {
    const env = makeEnv({ assets: [asset("client/projects/p1/exports/done.png", "2026-03-01T00:00:00Z"), asset("client/projects/p1/exports/reel-work/frame.png", "2026-03-02T00:00:00Z")] });
    const picks = env.load("modules/preview-quick-picks.js");
    expect(plain(picks.latestQuickAssets(env.host.state).map((item: any) => item.path))).toEqual(["client/projects/p1/exports/done.png"]);
  });

  it("offers 5 / 10 / 15 only when more than five finished files exist", () => {
    const env = makeEnv({ assets: exportsList(5) });
    const picks = env.load("modules/preview-quick-picks.js");
    const render = () => picks.renderQuickPickGallery(env.host, "s1", env.host.state);
    expect(byKey(render(), "preview-quick-picks-limit")).toBeUndefined();

    env.host.state.assets = exportsList(20);
    const select = byKey(render(), "preview-quick-picks-limit");
    expect(select.kind).toBe("select");
    expect(select.props).toMatchObject({ w: 72, value: "5", label: en["preview.quickPickCount"] });
    expect(select.props.size).toBeUndefined();
    expect(plain(select.props.options)).toEqual([{ value: "5", label: "5" }, { value: "10", label: "10" }, { value: "15", label: "15" }]);
    expect(matching(render(), /^preview-quick-pick-\d+$/)).toHaveLength(5);
    select.props.onChange({ value: "15" });
    expect(env.host.state.quickPickLimit).toBe(15);
    expect(env.calls.fired).toBe(1);
    expect(matching(render(), /^preview-quick-pick-\d+$/)).toHaveLength(15);
    env.host.state.quickPickLimit = 7;
    expect(matching(render(), /^preview-quick-pick-\d+$/)).toHaveLength(5);
  });

  it("holds at least fifteen thumbnails", () => {
    const load = makeLoader();
    let released = 0, next = 0;
    const services: Record<string, any> = {
      Images: { LoadWorkspace: () => ({ id: ++next }), Release: () => { released += 1; }, State: () => ({ status: "loaded" }) }
    };
    const media = load("shell/media-cache.js");
    for (let i = 0; i < 15; i += 1) media.thumbFor((name: string) => services[name], `exports/${i}.png`, "/ws");
    for (let i = 0; i < 15; i += 1) media.thumbFor((name: string) => services[name], `exports/${i}.png`, "/ws");
    expect(next).toBe(15);
    expect(released).toBe(0);
  });

  it("prefers a finished deliverable as the latest project asset, then falls back", () => {
    const load = makeLoader();
    const scope = load("shell/project-scope.js");
    const state = { activeProject: "p1", assets: [
      asset("projects/p1/exports/done.png", "2026-03-01T00:00:00Z"),
      asset("projects/p1/exports/reel-work/frame.png", "2026-03-09T00:00:00Z"),
      asset("projects/p1/research/notes.md", "2026-03-10T00:00:00Z")
    ] };
    expect(scope.latestProjectAsset(state).path).toBe("projects/p1/exports/done.png");
    state.assets.shift();
    expect(scope.latestProjectAsset(state).path).toBe("projects/p1/research/notes.md");
  });

  it("keeps the chosen limit across reloads", () => {
    const load = makeLoader();
    let hot: any = null;
    const signal = makeSignal();
    const services: Record<string, any> = {
      Server: { Connected: makeSignal(), OnEvent: () => makeSignal(), IsLive: () => false },
      Sessions: { Routed: () => null, RoutedChanged: makeSignal(), Get: () => null },
      I18n: { T: (key: string) => key, Changed: makeSignal() },
      Contracts: { Provide: () => ({ Withdraw: () => undefined }), Use: () => { throw new Error("none"); } }
    };
    load("init.js")({
      BindHotState: (get: any, restore: any) => { hot = { get, restore }; },
      AddPanel: () => ({ Refresh: () => undefined }), AddComposerPill: () => ({ Refresh: () => undefined }),
      AddSlot: () => ({ Refresh: () => undefined }), AddTitlebarItem: () => ({ Refresh: () => undefined }),
      AddCommand: () => undefined, AddSettingsPage: () => undefined, AddMcpTool: () => undefined,
      Disposing: signal, CreateSignal: () => makeSignal(),
      CreateEditor: () => ({ Text: () => "", SetText: () => undefined, Version: () => 0 }),
      GetService: (name: string) => services[name] || {}
    });
    expect(hot.get().quickPickLimit).toBe(5);
    hot.restore({ quickPickLimit: 15 });
    expect(hot.get().quickPickLimit).toBe(15);
    signal.emit();
  });
});

describe("Assets folders", () => {
  const assets = [
    asset("projects/p1/exports/done.png", "", { kind: "image" }),
    asset("projects/p1/exports/reel-work/scene.kra", "", { kind: "master", assetRole: "master" }),
    asset("projects/p1/exports/reel-work/cut.mp4", "", { kind: "video" }),
    asset("projects/p1/sources/shot.png", "", { kind: "image", assetRole: "export" }),
    asset("deliverables/reel-work/pass.png", "", { kind: "image" })
  ];
  const listed = (env: ReturnType<typeof makeEnv>, folder: string) => {
    Object.assign(env.host.state, { assetFolder: folder, assetView: "list" });
    const tree = env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width: 960, isWide: true });
    return { tree, text: JSON.stringify(tree), rows: findAll(tree, (n) => n.props.key === "asset-row").length };
  };

  it("keeps work files out of Exports and Deliverables and shows them under Sources", () => {
    const env = makeEnv({ assets });
    expect(listed(env, "exports").rows).toBe(1);
    expect(listed(env, "sources").rows).toBe(4);
    const deliverables = listed(env, "deliverables");
    expect(deliverables.rows).toBe(0);
    expect(deliverables.text).not.toContain("pass.png");
  });

  it("points an empty Deliverables folder at the finished exports", () => {
    for (const [locale, width] of [[en, 320], [trLocale, 360], [en, 440], [trLocale, 960]] as const) {
      const env = makeEnv({ assets, assetFolder: "deliverables" }, locale);
      const tree = env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width, isCompact: width < 440 });
      expect(byKey(tree, "assets-empty")).toBeUndefined();
      expect(byKey(tree, "assets-empty-deliverables").props).toMatchObject({ w: "full", minW: 0, clip: true });
      expect(byKey(tree, "assets-empty-deliverables-text").props.text).toBe(locale["assets.empty.deliverables"]!.replace("{{count}}", "1"));
      byKey(tree, "assets-empty-deliverables-open").props.onPress();
      expect(env.host.state.assetFolder).toBe("exports");
      expect(env.calls.fired).toBe(1);
    }
    expect(trLocale["assets.empty.deliverables"]).toBe("Teslimler klasörü henüz boş. Dışa aktarımlarda {{count}} bitmiş dosya var.");
  });

  it("keeps the plain empty text during a search, without finished exports, or when another kind holds deliverables", () => {
    const search = { Version: () => 0, Text: () => "zzz" };
    const searching = makeEnv({ assets, assetFolder: "deliverables" });
    searching.host.editors = { search };
    const cases = [
      searching,
      makeEnv({ assets: [assets[2]], assetFolder: "deliverables" }),
      makeEnv({ assets: [...assets, asset("deliverables/a.png", "", { kind: "image" })], assetFolder: "deliverables", assetKind: "audio" })
    ];
    for (const env of cases) {
      const tree = env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width: 360 });
      expect(byKey(tree, "assets-empty")).toBeTruthy();
      expect(byKey(tree, "assets-empty-deliverables")).toBeUndefined();
    }
  });
});

describe("missing text preview cache", () => {
  function setup(read: (path: string) => Promise<any>) {
    const load = makeLoader();
    let now = 1000, reads = 0, fired = 0;
    const state: any = load("rpc-helpers.js").createInitialState();
    Object.assign(state, { sessionId: "s1", workspaceRoot: "/ws" });
    const actions = load("shell/media-actions.js").createMediaActions({
      svc: (name: string) => name === "Workspace" ? { ReadFileAsync: (path: string) => { reads += 1; return read(path); } } : name === "System" ? { Now: () => now } : {},
      t: (key: string) => key, state, editors: {}, fire: () => { fired += 1; }, rpc: {},
      ensureSession: () => undefined, setPreviewPath: () => undefined, toastInfo: () => undefined, toastError: () => undefined
    });
    const store = load("shell/text-preview-store.js");
    return { actions, state, store, advance: (ms: number) => { now += ms; }, get reads() { return reads; }, get fired() { return fired; } };
  }
  const gone = async () => ({ error: "ENOENT: no such file or directory" });

  it("answers a known missing file from cache and still redraws", async () => {
    const env = setup(gone);
    await env.actions.readTextPreview("notes/a.md");
    env.state.textPreviews = {};
    const fired = env.fired;
    const record = await env.actions.readTextPreview("notes/a.md");
    expect(env.reads).toBe(1);
    expect(record).toMatchObject({ status: "error", ok: false });
    expect(env.state.textPreviews["/ws::notes/a.md"]).toMatchObject({ status: "error" });
    expect(env.fired).toBe(fired + 1);
  });

  it("reads again when forced, after 30 seconds, or after that file changed", async () => {
    const env = setup(gone);
    await env.actions.readTextPreview("notes/a.md");
    await env.actions.readTextPreview("notes/a.md", { force: true });
    expect(env.reads).toBe(2);
    env.advance(30001);
    await env.actions.readTextPreview("notes/a.md");
    expect(env.reads).toBe(3);
    await env.actions.readTextPreview("notes/b.md");
    env.store.forgetMissing(env.state, "/ws/notes/a.md");
    await env.actions.readTextPreview("notes/a.md");
    await env.actions.readTextPreview("notes/b.md");
    expect(env.reads).toBe(5);
  });

  it("keeps retrying transient errors and stays bounded", async () => {
    const env = setup(async () => { throw new Error("server busy"); });
    await env.actions.readTextPreview("notes/a.md");
    await env.actions.readTextPreview("notes/a.md");
    expect(env.reads).toBe(2);
    const many = setup(async () => { throw new Error("os error 2"); });
    for (let i = 0; i < 70; i += 1) await many.actions.readTextPreview(`notes/${i}.md`);
    expect(Object.keys(many.state.missingText)).toHaveLength(64);
  });

  it("does not remember a miss when the file changed while it was being read", async () => {
    let release: (value: any) => void = () => undefined;
    const env = setup(() => new Promise((done) => { release = done; }));
    const pending = env.actions.readTextPreview("notes/a.md");
    await Promise.resolve();
    env.store.forgetMissing(env.state, "notes/a.md");
    release({ error: "not found" });
    await pending;
    expect(Object.keys(env.state.missingText || {})).toEqual([]);
  });
});

const decision = (id: string) => ({
  projectId: "p1", path: `projects/p1/${id}.md`, title: `Concepts ${id}`, updatedAt: "2026-12-26T10:00:00Z",
  excerpt: `Route ${id}`, hasRecommendation: true, truncated: false, mediaPaths: []
});
const meeting = (id: string, hour: number, extra: Record<string, unknown> = {}) => ({
  id, projectId: "p1", startedAt: `2026-12-26T0${hour}:00:00Z`, updatedAt: `2026-12-26T0${hour}:30:00Z`,
  seatIds: [`${id}-seat`], documentReplaced: false, decision: decision(id), ...extra
});
const seat = (id: string, extra: Record<string, unknown> = {}) => ({
  id, roleId: "creative-lab-seat", label: id, seatLabel: id, status: "completed", resultExcerpt: "Idea " + id,
  startedAt: "2026-12-26T01:00:00Z", endedAt: "2026-12-26T01:01:00Z", ...extra
});

describe("Creative Lab meetings", () => {
  it("normalizes to at most three safe, unique meetings, newest first", () => {
    const state = makeLoader()("shell/worker-state.js");
    const rows = state.normalizeCreativeLabMeetings([
      meeting("a", 1), meeting("d", 4, { documentReplaced: true }), meeting("b", 2), meeting("b", 2), null, { id: "" },
      meeting("c", 3, { decision: { ...decision("c"), path: "../escape.md" }, seatIds: ["x", "x", 7, ""] })
    ]);
    expect(plain(rows.map((row: any) => row.id))).toEqual(["d", "c", "b"]);
    expect(rows[0]).toMatchObject({ documentReplaced: true, projectId: "p1", startedAt: "2026-12-26T04:00:00Z", updatedAt: "2026-12-26T04:30:00Z" });
    expect(rows[1].decision).toBeNull();
    expect(plain(rows[1].seatIds)).toEqual(["x"]);
    expect(plain(state.normalizeCreativeLabMeetings(undefined))).toEqual([]);
  });

  it("bounds seat ids, decision paths and the number of meetings scanned", () => {
    const state = makeLoader()("shell/worker-state.js");
    const long = "s".repeat(300);
    const seatIds = [` ${long} `, long.slice(0, 200), "  ", ...Array.from({ length: 40 }, (_, i) => ` seat-${i} `), "seat-0"];
    const [row] = state.normalizeCreativeLabMeetings([meeting("a", 1, { seatIds })]);
    expect(row.seatIds).toHaveLength(24);
    expect(plain(row.seatIds.slice(0, 3))).toEqual([long.slice(0, 200), "seat-0", "seat-1"]);

    const path = (length: number) => "p/" + "x".repeat(length - 5) + ".md";
    const withPath = (value: string) => state.normalizeCreativeLabDecision({ ...decision("a"), path: value });
    expect(withPath(path(1024)).path).toHaveLength(1024);
    expect(withPath(path(1025))).toBeNull();

    const many = Array.from({ length: 24 }, (_, i) => meeting("m" + i, 1));
    const rows = state.normalizeCreativeLabMeetings([...many, meeting("beyond", 9)]);
    expect(rows).toHaveLength(3);
    expect(plain(rows.map((entry: any) => entry.id))).not.toContain("beyond");
  });

  it("stores meetings and drops another project's when one project is selected", () => {
    const load = makeLoader();
    const studio = load("shell/studio-state.js");
    const state: any = { activeProject: "p1", projects: [] };
    const data = { projects: [{ id: "p1" }, { id: "p2" }], creativeLabMeetings: [meeting("a", 1), meeting("b", 2, { projectId: "p2" })] };
    studio.applyServerState(state, data, 1, (key: string) => key);
    expect(plain(state.creativeLabMeetings.map((row: any) => row.id))).toEqual(["a"]);
    studio.applyServerState(state, { ...data, creativeLabMeetings: [meeting("b", 2, { projectId: "p2" })] }, 2, (key: string) => key);
    expect(plain(state.creativeLabMeetings.map((row: any) => row.id))).toEqual(["a"]);
    state.activeProject = "all";
    studio.applyServerState(state, data, 3, (key: string) => key);
    expect(state.creativeLabMeetings).toHaveLength(2);
    load("shell/team-ui-state.js").resetProjectTeamUiState(state);
    expect(plain(state.creativeLabMeetings)).toEqual([]);
  });

  it("keeps meetings without a project and follows the server's updatedAt order", () => {
    const state = makeLoader()("shell/worker-state.js");
    const unassigned = meeting("open", 2, { projectId: undefined, decision: undefined });
    const docOnly = { id: "doc:projects/p1/concepts.md", projectId: "p1", updatedAt: "2026-12-26T02:45:00Z", seatIds: [], decision: decision("d") };
    const long = meeting("long", 1, { updatedAt: "2026-12-26T03:00:00Z" });
    expect(plain(state.scopeCreativeLabMeetings([unassigned, docOnly, long], [], "p1").map((row: any) => row.id)))
      .toEqual(["long", "doc:projects/p1/concepts.md", "open"]);
  });

  it("shows a running seat of an unlisted meeting and hides superseded seats", () => {
    const env = makeEnv({
      creativeLabMeetings: [meeting("new", 3)],
      workerDetails: [
        seat("new-seat", { councilId: "new" }), seat("stale", { councilId: "new", status: "superseded" }),
        seat("live", { councilId: "unlisted", status: "running", endedAt: "" }), seat("past", { councilId: "unlisted" })
      ]
    });
    const tree = env.load("modules/team-lab.js").renderLab(env.host, "s1", { width: 360, contentWidth: 360 });
    expect(byKey(tree, "team-lab-meeting-count-new").props.text).toBe("Participants: 1");
    expect(byKey(tree, "team-lab-seat-stale")).toBeUndefined();
    expect(byKey(byKey(tree, "team-lab-others"), "team-lab-seat-live")).toBeTruthy();
    expect(byKey(tree, "team-lab-seat-past")).toBeUndefined();
  });

  it("prunes a meeting synthesis selection only when the meeting is gone", () => {
    const load = makeLoader();
    const ui = load("shell/team-ui-state.js");
    const state: any = { labDetailId: "synthesis:a", labReturnId: "synthesis", creativeLabDecision: null, creativeLabMeetings: [meeting("a", 1)] };
    ui.pruneTeamUiState(state, []);
    expect(state).toMatchObject({ labDetailId: "synthesis:a", labReturnId: "synthesis" });
    state.creativeLabMeetings = [];
    ui.pruneTeamUiState(state, []);
    expect(state).toMatchObject({ labDetailId: "", labReturnId: "" });
  });

  it("normalizes council seats apart from worker history and redacts them in snapshots", () => {
    const load = makeLoader();
    const state: any = { activeProject: "all", projects: [] };
    const row = seat("a", { councilId: "m1", taskSummary: "secret task", stallReason: "secret stall" });
    load("shell/studio-state.js").applyServerState(state, { workerHistory: [], councilSeats: [row] }, 1, (key: string) => key);
    expect(plain(state.workerHistory)).toEqual([]);
    expect(state.councilSeats).toHaveLength(1);
    expect(state.councilSeats[0]).toMatchObject({ id: "a", councilId: "m1", resultExcerpt: "Idea a" });
    const [redacted] = load("shell/studio-snapshot.js").redactSnapshot(state).councilSeats;
    for (const key of ["taskSummary", "task", "resultExcerpt", "stallReason"]) expect(redacted).not.toHaveProperty(key);
    expect(state.councilSeats[0].resultExcerpt).toBe("Idea a");
    expect(load("shell/rpc-helpers.js").createInitialState().councilSeats).toHaveLength(0);
    load("shell/studio-session-reset.js").resetSessionFields(Object.assign(state, { projectScopeExpanded: true }), {});
    expect(plain(state.councilSeats)).toEqual([]);
    expect(state.projectScopeExpanded).toBeUndefined();
  });

  it("merges live and restored seats once each", () => {
    const data = makeLoader()("modules/team-data.js");
    const rows = data.mergeCouncilSeats({
      workerDetails: [seat("live", { status: "running" })], workerHistory: [{ id: "w1", roleId: "copywriter" }],
      councilSeats: [seat("live"), seat("restored")]
    });
    expect(plain(rows.map((row: any) => [row.id, row.status]))).toEqual([["live", "running"], ["restored", "completed"]]);
  });

  it("does not add an open restored seat session as an anonymous worker", () => {
    const env = makeEnv({ councilSeats: [seat("restored", { childSessionId: "child-seat" })] });
    const open = [{ id: "child-seat", parentId: "s1", agent: "", busy: false }];
    env.host.svc = (name: string) => name === "Sessions" ? { Get: () => null, Open: () => open } : null;
    const data = env.load("modules/team-data.js");
    expect(plain(data.mergeWorkers(env.host.state, env.host, "s1"))).toEqual([]);
    expect(plain(data.mergeCouncilSeats(env.host.state, env.host, "s1").map((row: any) => row.id))).toEqual(["restored"]);
  });

  it("inspects a finished restored seat with its stored status, model and label", () => {
    const env = makeEnv({
      activeWorkers: ["other"],
      councilSeats: [seat("restored", { seatLabel: "Seat B", model: "openai/gpt-5" })]
    });
    const spec = env.load("modules/instance-tabs.js").buildInspectPanelSpec(env.host, null, {});
    const tree = spec.render({}, { instance: "worker:restored", sessionId: "s1" });
    expect(byKey(tree, "inspect-worker-title").props.text).toBe("Seat B");
    expect(byKey(tree, "inspect-worker-status").props.text).toBe("completed");
    expect(byKey(tree, "inspect-worker-seat-model").props.text).toBe("openai/gpt-5");
    expect(spec.list("s1", ["worker:restored"])[0].title).toBe("restored");

    for (const state of [{}, { workerHistory: [{ id: "restored", status: "" }] }]) {
      Object.assign(env.host.state, { councilSeats: [], workerHistory: [] }, state);
      expect(byKey(spec.render({}, { instance: "worker:restored", sessionId: "s1" }), "inspect-worker-status")).toBeUndefined();
    }
  });

  it("opens restart-restored seats and keeps the detail through a refresh prune", () => {
    const env = makeEnv({
      creativeLabMeetings: [meeting("old", 1)], workerHistory: [], councilSeats: [seat("old-seat", { councilId: "old" })]
    });
    const render = () => env.load("modules/team-lab.js").renderLab(env.host, "s1", { width: 360, contentWidth: 360 });
    const tree = render();
    expect(byKey(tree, "team-lab-meeting-count-old").props.text).toBe("Participants: 1");
    byKey(tree, "team-lab-seat-old-seat").props.onPress();
    expect(env.host.state.labDetailId).toBe("old-seat");

    const data = env.load("modules/team-data.js");
    env.load("shell/team-ui-state.js").pruneTeamUiState(env.host.state,
      data.mergeWorkers(env.host.state, env.host).concat(data.mergeCouncilSeats(env.host.state, env.host)));
    expect(env.host.state.labDetailId).toBe("old-seat");
    expect(byKey(render(), "team-lab-meeting-old")).toBeUndefined();
  });

  it("carries councilId onto merged seat rows", () => {
    const load = makeLoader();
    const rows = load("shell/worker-state.js").normalizeWorkerDetails([seat("a", { councilId: "m1" })]);
    expect(rows[0].councilId).toBe("m1");
    expect(load("modules/team-data.js").mergeWorkers({ workerDetails: rows })[0].councilId).toBe("m1");
  });

  const labState = () => ({
    creativeLabMeetings: [meeting("new", 3), meeting("old", 1, { documentReplaced: true, seatIds: ["old-seat", "old-gone"] })],
    creativeLabDecision: decision("new"),
    workerDetails: [seat("new-seat", { councilId: "new" }), seat("old-seat", { councilId: "old" }), seat("late", { councilId: "new" }), seat("loose")]
  });

  it("stacks each meeting with its synthesis above its own seats", () => {
    for (const width of WIDTHS) {
      const env = makeEnv(labState());
      const render = () => env.load("modules/team-lab.js").renderLab(env.host, "s1", { width, contentWidth: width });
      const collapsed = render();
      expect(plain(matching(collapsed, /^team-lab-meeting-[a-z]+$/).map((n) => n.props.key))).toEqual(["team-lab-meeting-new", "team-lab-meeting-old"]);
      expect(byKey(collapsed, "team-lab-seat-old-seat")).toBeUndefined();
      expect(byKey(collapsed, "team-lab-decision-old")).toBeTruthy();
      const archive = byKey(collapsed, "team-lab-previous");
      expect(archive.props).toMatchObject({ w: "full", minW: 0, clip: true });
      expect(byKey(archive, "team-lab-meeting-count-old").props.text).toBe("Participants: 2");
      byKey(archive, "team-lab-previous-row-old").props.onPress();
      const tree = render();
      expect(plain(matching(tree, /^team-lab-meeting-[a-z]+$/).map((n) => n.props.key))).toEqual(["team-lab-meeting-new", "team-lab-meeting-old"]);
      const expanded = byKey(tree, "team-lab-meeting-old");
      expect(findAll(expanded, (n) => ["team-lab-decision-old", "team-lab-seats-old"].includes(n.props.key)).map((n) => n.props.key))
        .toEqual(["team-lab-decision-old", "team-lab-seats-old"]);
      expect(byKey(expanded, "team-lab-seat-old-seat")).toBeTruthy();
      expect(byKey(expanded, "team-lab-seat-new-seat")).toBeUndefined();
      const card = byKey(tree, "team-lab-meeting-new");
      expect(card.props).toMatchObject({ w: "full", minW: 0, clip: true });
      const order = findAll(card, (n) => ["team-lab-decision-new", "team-lab-seats-new"].includes(n.props.key)).map((n) => n.props.key);
      expect(order).toEqual(["team-lab-decision-new", "team-lab-seats-new"]);
      expect(byKey(card, "team-lab-meeting-count-new").props.text).toBe("Participants: 2");
      expect(byKey(card, "team-lab-seat-new-seat")).toBeTruthy();
      expect(byKey(card, "team-lab-seat-late")).toBeTruthy();
      expect(byKey(card, "team-lab-seat-old-seat")).toBeUndefined();
      const others = byKey(tree, "team-lab-others");
      expect(byKey(others, "team-lab-others-title").props.text).toBe("Other participants");
      expect(plain(matching(others, /^team-lab-seat-loose$/))).toHaveLength(1);
      expect(byKey(others, "team-lab-seat-new-seat")).toBeUndefined();
      expect(byKey(tree, "team-lab-decision")).toBeUndefined();
    }
  });

  it("opens each meeting's own synthesis and hides the document when it was replaced", () => {
    const env = makeEnv(labState());
    const render = () => env.load("modules/team-lab.js").renderLab(env.host, "s1", { width: 360, contentWidth: 360 });
    byKey(render(), "team-lab-decision-old").props.onPress();
    expect(env.host.state.labDetailId).toBe("synthesis:old");
    env.host.state.labDetailId = "";
    byKey(render(), "team-lab-previous-row-old").props.onPress();
    byKey(render(), "team-lab-decision-old").props.onPress();
    expect(env.host.state.labDetailId).toBe("synthesis:old");
    let tree = render();
    expect(byKey(tree, "team-lab-detail-excerpt").props.text).toBe("Route old");
    expect(byKey(tree, "team-lab-open-document")).toBeUndefined();
    expect(byKey(tree, "team-lab-detail-replaced").props.text).toBe(en["team.lab.documentReplaced"]);
    env.host.state.labDetailId = "synthesis";
    tree = render();
    expect(byKey(tree, "team-lab-detail-excerpt").props.text).toBe("Route new");
    expect(byKey(tree, "team-lab-open-document")).toBeTruthy();
    env.host.state.creativeLabDecision = null;
    expect(byKey(render(), "team-lab-detail-excerpt").props.text).toBe("Route new");
    env.host.state.labDetailId = "";
    byKey(render(), "team-lab-seat-old-seat").props.onPress();
    expect(env.host.state.labDetailId).toBe("old-seat");
  });

  it("keeps the single-meeting layout for an older server", () => {
    const env = makeEnv({ creativeLabDecision: decision("a"), creativeLabMeetings: undefined, workerDetails: [seat("x")] });
    const tree = env.load("modules/team-lab.js").renderLab(env.host, "s1", { width: 360, contentWidth: 360 });
    expect(byKey(tree, "team-lab-decision")).toBeTruthy();
    expect(byKey(tree, "team-lab-seats")).toBeTruthy();
    expect(matching(tree, /^team-lab-(meeting|others)/)).toHaveLength(0);
  });
});

describe("Team overview results", () => {
  const done = (id: string, hour: number, extra: Record<string, unknown> = {}) => ({
    id, roleId: "copywriter", label: id, status: "completed", resultExcerpt: "Result " + id,
    endedAt: `2026-12-26T0${hour}:00:00Z`, ...extra
  });

  it("lists the last three completed results without Creative Lab seats", () => {
    for (const width of WIDTHS) {
      const env = makeEnv({
        roles: [{ id: "copywriter", label: "Copywriter" }],
        workerDetails: [
          done("a", 1), done("b", 2), done("c", 3), done("d", 4), done("seat", 9, { roleId: "creative-lab-seat" }),
          done("empty", 8, { resultExcerpt: "" }), done("failed", 7, { status: "failed" })
        ]
      });
      const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width, contentWidth: width });
      const card = byKey(tree, "team-results-card");
      expect(card.props).toMatchObject({ w: "full", minW: 0, clip: true });
      expect(plain([0, 1, 2].map((i) => byKey(card, "team-result-excerpt-" + i).props.text))).toEqual(["Result d", "Result c", "Result b"]);
      expect(byKey(card, "team-result-row-3")).toBeUndefined();
      expect(byKey(card, "team-result-role-0").props).toMatchObject({ text: "Copywriter", truncate: true });
      expect(byKey(card, "team-result-excerpt-0-box").props).toMatchObject({ minW: 0, clip: true });
      expect(byKey(card, "team-result-time-0").props.text).toBeTruthy();
      expect(byKey(card, "team-result-row-0").props).toMatchObject({ role: "button", focusable: true });
      byKey(card, "team-result-row-1").props.onPress();
      expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "c" });
    }
  });

  it("keeps the highlight card for the synthesis only", () => {
    const env = makeEnv({ workerDetails: [done("a", 9)], creativeLabDecision: { ...decision("x"), updatedAt: "2026-12-26T01:00:00Z" } });
    const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width: 360, contentWidth: 360 });
    expect(byKey(tree, "team-result-title").props.text).toBe("Chair synthesis");
    expect(byKey(tree, "team-results-card")).toBeTruthy();
    env.host.state.creativeLabDecision = null;
    const without = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width: 360, contentWidth: 360 });
    expect(byKey(without, "team-result-card")).toBeUndefined();
  });
});

describe("narrow sidebar badges", () => {
  const workers = [{ id: "w1", roleId: "copywriter", label: "w1", status: "running" }];

  it("shows a bare number on the Team tab", () => {
    const env = makeEnv({ activeWorkers: workers, workerDetails: workers }, trLocale);
    let tab: any = null;
    env.load("modules/team-module.js").registerTeamModule({ registerTab: (spec: any) => { tab = spec; } }, env.host);
    expect(tab.badge(env.host)).toBe("1");
    const panel = env.load("studio-panel.js");
    const tree = panel.renderStudioPanel({}, env.host, { sessionId: "s1", width: 320, height: 500 }, null);
    expect(byKey(tree, "studio-tabs").props.items.find((item: any) => item.id === "team").badge).toBe("1");
  });

  it("keeps the active-workers header on one row with a clipped title", () => {
    for (const width of WIDTHS) {
      const env = makeEnv({ workerDetails: workers }, trLocale);
      const tree = env.load("modules/team-module.js").renderTeam({}, env.host, "s1", { width, contentWidth: width });
      expect(byKey(tree, "team-workers-head").props.wrap).not.toBe(true);
      expect(byKey(tree, "team-workers-label").props.truncate).toBe(true);
      expect(byKey(tree, "team-workers-label-box").props).toMatchObject({ minW: 0, clip: true });
      expect(byKey(tree, "team-workers-count").props.shrink).toBe(false);
      expect(byKey(tree, "team-refresh").props.shrink).toBe(false);
    }
  });

  it("does not squeeze status strip badges", () => {
    const env = makeEnv();
    const registry = { statusStrip: () => [{ id: "a", text: "1 aktif" }], tabsSorted: () => [] };
    const tree = env.load("studio-panel.js").renderStudioPanel({}, env.host, { sessionId: "s1", width: 320, height: 500 }, registry);
    expect(byKey(tree, "studio-status-strip").props.px).toBe(2);
    expect(byKey(tree, "studio-status-a-0").props.shrink).toBe(false);
  });
});

describe("Queue lanes after delegated runs", () => {
  const seatActivity = (n: number, extra: Record<string, unknown> = {}) => ({
    id: "seat-act-" + n, kind: "delegation", roleId: "creative-lab-seat", label: "Delegated to creative-lab-seat",
    workerId: "seat-" + n, status: "running", timestamp: "2026-12-29T22:00:00Z", ...extra
  });
  const queue = (state: Record<string, any>) => {
    const env = makeEnv(state);
    return env.load("modules/team-queue-model.js").collectQueue(env.host.state);
  };
  const labels = (rows: any[]) => plain(rows.map((row) => row.label));

  it("keeps completed Creative Lab seat delegations out of the production lanes", () => {
    const lanes = queue({
      councilSeats: [1, 2, 3, 4, 5, 6].map((n) => ({ id: "seat-" + n, roleId: "creative-lab-seat", status: "completed" })),
      activity: [1, 2, 3, 4, 5, 6].map((n) => seatActivity(n))
    });
    for (const lane of ["running", "review", "attention", "done"]) expect(lanes[lane], lane).toHaveLength(0);
  });

  it("keeps production delegations and unmatched seat failures", () => {
    const lanes = queue({
      activity: [
        seatActivity(1),
        seatActivity(2, { status: "failed", label: "Creative Lab seat failed" }),
        { id: "p1", kind: "delegation", roleId: "art-director", label: "Delegated to art-director", status: "running" }
      ]
    });
    expect(labels(lanes.running)).toEqual(["Delegated to art-director"]);
    expect(labels(lanes.attention)).toEqual(["Creative Lab seat failed"]);
  });

  it("drops a seat failure row already covered by a failed seat", () => {
    const lanes = queue({
      councilSeats: [{ id: "seat-1", roleId: "creative-lab-seat", status: "failed" }],
      activity: [seatActivity(1, { status: "failed" })]
    });
    expect(lanes.attention).toHaveLength(0);
  });

  const claimed = (timestamp: string) => ({
    id: "claim", kind: "qa", status: "warning", label: "Claimed files missing from copywriter (child-1): copy.md", timestamp
  });
  const guardian = (status: string) => ({ id: "g1", roleId: "brand-guardian", status, startedAt: "2026-12-29T23:12:00Z", endedAt: "2026-12-29T23:18:00Z" });

  it("supersedes a claimed-files warning only after a later completed guardian run", () => {
    const review = (at: string, rows: any[]) => labels(queue({ workerDetails: rows, activity: [claimed(at)] }).review)
      .filter((label: string) => label.startsWith("Claimed files"));
    expect(review("2026-12-29T23:09:00Z", [guardian("completed")])).toHaveLength(0);
    expect(review("2026-12-29T23:09:00Z", [])).toHaveLength(1);
    expect(review("2026-12-29T23:09:00Z", [guardian("running")])).toHaveLength(1);
    expect(review("2026-12-29T23:15:00Z", [guardian("completed")])).toHaveLength(1);
  });

  const claimedRows = (state: Record<string, any>) => queue(state).review.filter((row: any) => row.label.startsWith("Claimed files"));
  const claim = (files: string, timestamp = "2026-12-29T23:09:00Z") => ({
    ...claimed(timestamp), label: "Claimed files missing from copywriter (child-1): " + files
  });

  it("gives a claimed-files warning no slack after the guardian start", () => {
    const rows = (at: string) => claimedRows({ workerDetails: [guardian("completed")], activity: [claimed(at)] });
    expect(rows("2026-12-29T23:12:00Z")).toHaveLength(0);
    expect(rows("2026-12-29T23:12:01Z")).toHaveLength(1);
  });

  it("does not let a guardian run for another project supersede the warning", () => {
    const rows = (files: string, extra: Record<string, unknown>) =>
      claimedRows({ workspaceRoot: "/ws", workerDetails: [{ ...guardian("completed"), ...extra }], activity: [claim(files)] });
    expect(rows("projects/a/copy.md", { task: "QA projects/b/exports." })).toHaveLength(1);
    expect(rows("projects/a/copy.md", { path: "projects/b/exports/hero.png" })).toHaveLength(1);
    expect(rows("acme/projects/a/copy.md", { task: "QA globex/projects/a/" })).toHaveLength(1);
    expect(rows("projects/a/copy.md, projects/b/copy.md", { task: "QA projects/a/" })).toHaveLength(1);
    expect(rows("projects/a/copy.md", { task: "QA /ws/projects/a." })).toHaveLength(0);
    expect(rows("acme/projects/a/copy.md", { task: "QA `acme/projects/a/exports`" })).toHaveLength(0);
    expect(rows("projects/a/copy.md", { task: "Review the final set" })).toHaveLength(0);
  });

  it("clears the warning once every missing file exists", () => {
    const files = "projects/a/copy.md, projects/a/hooks.md";
    const rows = (state: Record<string, any>) => claimedRows({ activity: [claim(files)], ...state });
    expect(rows({ assets: [{ path: "projects/a/copy.md" }] })).toHaveLength(1);
    expect(rows({
      assets: [{ path: "projects/a/copy.md" }],
      continuity: { verifiedDeliverables: [{ path: "projects/a/hooks.md" }] }
    })).toHaveLength(0);
  });

  it("hides only the failure rows of seats that are themselves failed", () => {
    const failed = (n: number, extra: Record<string, unknown> = {}) =>
      seatActivity(n, { status: "failed", label: "Seat " + n + " failed", ...extra });
    const seat = { id: "seat-1", roleId: "creative-lab-seat", status: "failed" };
    for (const source of ["councilSeats", "workerDetails"]) {
      const lanes = queue({ [source]: [seat], activity: [failed(1), failed(2)] });
      expect(labels(lanes.attention).filter((label: string) => label.endsWith("failed")), source).toEqual(["Seat 2 failed"]);
    }
    // The state normalizer fills a missing workerId with the role id.
    for (const workerId of ["", "creative-lab-seat"]) {
      expect(queue({ councilSeats: [seat], activity: [failed(3, { workerId })] }).attention).toHaveLength(0);
      expect(queue({ activity: [failed(3, { workerId })] }).attention).toHaveLength(1);
    }
  });
});

describe("compact top tabs", () => {
  it("drops tab icons below 380px without touching the source items", () => {
    const env = makeEnv({}, trLocale);
    const tab = { id: "assets", label: "Varlıklar", icon: "folder", badge: () => "66", render: () => null };
    const registry = { statusStrip: () => [], tabsSorted: () => [tab] };
    const panel = env.load("studio-panel.js");
    const items = (width: number, reg: any) => byKey(panel.renderStudioPanel({}, env.host, { sessionId: "s1", width, height: 500 }, reg), "studio-tabs").props.items;
    for (const reg of [registry, null]) {
      for (const item of items(360, reg)) expect(item.icon).toBeUndefined();
      expect(items(440, reg).every((item: any) => Boolean(item.icon))).toBe(true);
    }
    expect(items(360, registry)[0]).toMatchObject({ id: "assets", label: "Varlıklar", badge: "66" });
    expect(tab.icon).toBe("folder");
  });
});

describe("locales", () => {
  it("has identical key sets and no forbidden Turkish root", () => {
    expect(Object.keys(trLocale).sort()).toEqual(Object.keys(en).sort());
    expect(Object.values(trLocale).join(" ").toLocaleLowerCase("tr")).not.toContain("yara" + "t");
  });
});
