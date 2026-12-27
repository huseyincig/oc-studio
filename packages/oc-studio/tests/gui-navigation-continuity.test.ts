import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : id === "@opencode/plugin" ? { defineWindow: (factory: any) => factory } : loadGui(id, ui, cache, dirname(resolved)))
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "loader", "field", "image", "video", "embed", "dropZone", "frame", "dragItem", "virtualList", "slider", "openInButton", "markdown", "code", "splitPane", "panelSidebar"]) ui[kind] = node(kind);
  return ui;
}

function findKey(root: any, key: string): any {
  if (Array.isArray(root)) {
    for (const entry of root) { const found = findKey(entry, key); if (found) return found; }
    return undefined;
  }
  if (!root || typeof root !== "object") return undefined;
  return root.props?.key === key ? root : findKey(root.children, key);
}

const fakeEditor = () => { let text = ""; return { Text: () => text, SetText: (value: string) => { text = value; }, Version: () => 0 }; };
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function makeEnv() {
  const cache = new Map<string, unknown>();
  const ui = makeUi();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const calls = { videoPaused: [] as unknown[], imagesReleased: [] as unknown[] };
  const services: Record<string, any> = {
    Server: { RpcAsync: async () => ({ ok: true, json: { output: { ok: true, workspaceRoot: "/ws", assets: [] } } }) },
    I18n: { T: (key: string) => key },
    System: { Now: () => 1000, ClipboardImageAsync: async () => ({ image: { id: "clip" }, width: 1, height: 1 }) },
    Toast: { Info: () => undefined, Error: () => undefined },
    Sessions: { Get: () => null, Routed: () => null, Open: () => [] },
    Layout: { OpenPanel: () => undefined },
    Audio: { Stop: () => undefined, Pause: () => undefined, Position: () => null },
    Video: { Open: () => "vid-1", Release: () => undefined, Pause: (id: unknown) => { calls.videoPaused.push(id); }, State: () => null },
    Images: { LoadWorkspace: () => ({ id: 1 }), Load: () => ({ id: 2 }), Release: (handle: unknown) => { calls.imagesReleased.push(handle); }, State: () => ({ status: "loaded" }) },
    Embeds: { Close: () => undefined, Available: () => false }
  };
  const ctx = {
    CreateSignal: () => ({ Version: () => 0, Fire: () => undefined, Connect: () => undefined }),
    CreateEditor: fakeEditor,
    GetService: (name: string) => services[name] || {}
  };
  const host = load("shell/studio-host.js").createHost(ctx);
  host.ensureSession("s1", "/ws");
  const state = host.state;
  const view = { dark: false, Memo: (_key: string, _version: string, build: () => any) => build() };
  const preview = () => load("modules/preview-module.js").renderPreview(view, host, "s1", { width: 440 });
  const open = (path: string) => host.requestOpen({ sessionId: "s1", path, mode: "studio" });
  const back = () => findKey(preview(), "preview-back").props.onPress();
  return { host, state, load, ui, calls, view, preview, open, back };
}

/** Boots the real window half so hot state goes through init.js BindHotState. */
function bootWindow() {
  const signal = () => {
    const handlers: Array<(...args: any[]) => void> = [];
    return { Version: () => 0, Fire: (...args: any[]) => handlers.forEach((handler) => handler(...args)), Connect: (handler: any) => { handlers.push(handler); return { Disconnect: () => undefined }; } };
  };
  const routed = signal();
  const disposing = signal();
  let hot: { get: () => any; restore: (saved: any) => void } | undefined;
  const services: Record<string, any> = {
    Sessions: { Routed: () => null, RoutedChanged: routed, Get: () => null },
    Server: { Connected: signal(), OnEvent: () => signal(), IsLive: () => false, RpcAsync: async () => ({ ok: false, json: { error: "offline" } }) },
    I18n: { T: (key: string) => key, Changed: signal() },
    System: { Now: () => 1000 }, Audio: { Stop: () => undefined }, Video: { Open: () => "vid-1", Release: () => undefined, Changed: signal() }, Images: { Release: () => undefined }
  };
  const contribution = { Refresh: () => undefined };
  loadGui("init.js", makeUi(), new Map())({
    CreateSignal: signal, CreateEditor: fakeEditor, GetService: (name: string) => services[name] || {},
    BindHotState: (get: any, restore: any) => { hot = { get, restore }; },
    AddPanel: () => contribution, AddComposerPill: () => contribution, AddTitlebarItem: () => contribution,
    AddCommand: () => undefined, AddMcpTool: () => undefined, AddSettingsPage: () => undefined, Disposing: disposing
  });
  return { get: () => plain(hot!.get()), restore: (saved: unknown) => hot!.restore(saved), show: (session: unknown) => routed.Fire(session), dispose: () => disposing.Fire() };
}

const restoredNav = { tab: "assets", previewPath: "out/p.png", compareA: "out/1.png", compareB: "out/2.png", assetFolder: "exports", assetKind: "image" };
const freshNav = { tab: "team", previewPath: "", compareA: "", compareB: "", assetFolder: "all", assetKind: "all" };

function savedFromSessionA() {
  const before = bootWindow();
  before.show({ id: "A", directory: "/wsA" });
  before.restore({ team: { ...restoredNav, sessionId: "A", directory: "/wsA", server: "", activeProject: "all" } });
  const saved = before.get();
  before.dispose();
  return saved;
}

describe("hot reload restores tab and paths only into the saved session", () => {
  it("saves tab and paths inside the identity snapshot", () => {
    expect(savedFromSessionA().team).toMatchObject({ ...restoredNav, sessionId: "A", directory: "/wsA" });
  });

  it("does not leak session A's selections into session B", () => {
    const after = bootWindow();
    after.restore(savedFromSessionA());
    expect(after.get()).toMatchObject(freshNav);
    after.show({ id: "B", directory: "/wsB" });
    expect(after.get()).toMatchObject(freshNav);
    after.show({ id: "A", directory: "/wsA" });
    expect(after.get()).toMatchObject(freshNav);
    after.dispose();
  });

  it("restores once a late directory completes the identity", () => {
    const after = bootWindow();
    after.restore(savedFromSessionA());
    after.show({ id: "A" });
    expect(after.get()).toMatchObject(freshNav);
    after.show({ id: "A", directory: "/wsA" });
    expect(after.get()).toMatchObject(restoredNav);
    after.dispose();
  });

  it("fills in a late directory or server without resetting, but still resets on a change", () => {
    const env = makeEnv();
    env.host.clearSession();
    env.host.ensureSession("s1");
    Object.assign(env.state, { tab: "assets", previewPath: "out/p.png", compareA: "out/1.png" });
    env.host.ensureSession("s1", "/ws");
    env.host.ensureSession("s1", "/ws", "srv");
    expect(env.state).toMatchObject({ sessionDirectory: "/ws", sessionServer: "srv", tab: "assets", previewPath: "out/p.png", compareA: "out/1.png" });
    env.host.ensureSession("s1", "/other", "srv");
    expect(env.state).toMatchObject({ sessionDirectory: "/other", tab: "team", previewPath: "", compareA: "" });
  });

  it("puts restored paths into the editors", () => {
    const env = makeEnv();
    env.host.clearSession();
    env.host.holdTeamSnapshot({ sessionId: "s1", directory: "/ws", server: "", activeProject: "all", previewPath: "out/p.mp4", compareA: "out/1.png", compareB: "out/2.png" });
    env.host.ensureSession("s1", "/ws");
    expect([env.host.editors.path.Text(), env.host.editors.compareA.Text(), env.host.editors.compareB.Text()]).toEqual(["out/p.mp4", "out/1.png", "out/2.png"]);
    expect(env.state.videoId).toBe("vid-1");
  });
});

describe("extension snapshots", () => {
  it("never carry stashed project media or the Back stack", () => {
    const env = makeEnv();
    const secret = { previewPath: "http://127.0.0.1:4100/embed", compareA: "/home/user/secret.png", compareB: "C:\\Users\\me\\b.png" };
    Object.assign(env.state, { projectMediaStash: { all: secret }, returnTo: { tab: "assets", labDetailId: "/home/user/x" } });
    const out = env.load("shell/studio-snapshot.js").redactSnapshot(env.state);
    expect(out.projectMediaStash).toBeUndefined();
    expect(out.returnTo).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/127\.0\.0\.1|secret\.png|Users|home\/user/);
    expect(env.state.projectMediaStash.all).toEqual(secret);
  });
});

describe("chained Back", () => {
  it("unwinds Assets → Preview → Compare one step at a time", async () => {
    const env = makeEnv();
    env.state.tab = "assets";
    await env.open("out/a.png");
    findKey(env.preview(), "preview-compare-b").props.onPress();
    const compare = env.load("modules/compare-module.js").renderCompare(env.view, env.host, "s1", { width: 600 });
    findKey(compare, "compare-back").props.onPress();
    expect(env.state.tab).toBe("preview");
    env.back();
    expect(env.state).toMatchObject({ tab: "assets", previewPath: "out/a.png", returnTo: null });
  });

  it("keeps at most four origins", () => {
    const teamUi = makeEnv().load("shell/team-ui-state.js");
    const state: any = { tab: "team" };
    for (const next of ["assets", "preview", "compare", "preview", "compare", "preview"]) {
      teamUi.rememberReturn(state, next);
      state.tab = next;
    }
    const popped: string[] = [];
    while (teamUi.popReturn(state)) popped.push(state.tab);
    expect(popped).toEqual(["compare", "preview", "compare", "preview"]);
  });
});

describe("finished council seats", () => {
  it("stay selected in the Inspector", () => {
    const env = makeEnv();
    Object.assign(env.state, { councilSeats: [{ id: "seat1", roleId: "creative-lab-seat", status: "completed" }], teamSelection: { kind: "worker", id: "seat1" } });
    expect(env.load("modules/team-inspector.js").selectedWorker(env.host, "s1")?.id).toBe("seat1");
  });
});

describe("Preview Back returns to the originating tab", () => {
  it("returns to Assets and keeps the opened file", async () => {
    const env = makeEnv();
    env.state.tab = "assets";
    await env.open("out/a.png");
    expect(env.state.tab).toBe("preview");
    env.back();
    expect(env.state).toMatchObject({ tab: "assets", previewPath: "out/a.png", returnTo: null });
  });

  it("returns to the Team view with its Inspector selection", async () => {
    const env = makeEnv();
    Object.assign(env.state, { tab: "team", teamView: "graph", teamSelection: { kind: "worker", id: "w1" } });
    await env.open("out/a.png");
    env.back();
    expect(env.state).toMatchObject({ tab: "team", teamView: "graph", teamSelection: { id: "w1" } });
  });

  it("returns to an open Lab detail and pauses video", async () => {
    const env = makeEnv();
    Object.assign(env.state, { tab: "team", teamView: "lab", labDetailId: "w1" });
    await env.open("out/a.mp4");
    env.state.labDetailId = "";
    env.back();
    expect(env.state).toMatchObject({ tab: "team", teamView: "lab", labDetailId: "w1" });
    expect(env.calls.videoPaused).toContain("vid-1");
  });

  it("keeps the origin while moving between files inside Preview", async () => {
    const env = makeEnv();
    env.state.tab = "assets";
    await env.open("out/a.png");
    await env.open("out/b.png");
    env.back();
    expect(env.state.tab).toBe("assets");
  });

  it("still clears a Preview the user opened directly", async () => {
    const env = makeEnv();
    env.state.tab = "preview";
    await env.open("out/a.png");
    env.back();
    expect(env.state).toMatchObject({ tab: "preview", previewPath: "" });
  });

  it("keeps a pasted clipboard image when returning to another tab", async () => {
    const env = makeEnv();
    env.state.tab = "assets";
    await env.host.pasteClipboardImage("s1");
    env.back();
    expect(env.state.tab).toBe("assets");
    expect(env.state.clipboardImage).toBeTruthy();
    expect(env.calls.imagesReleased).toEqual([]);
  });

  it("forgets the origin after a manual tab change", () => {
    const env = makeEnv();
    const state: any = { sessionId: "s1", tab: "preview", returnTo: { tab: "assets" }, assets: [] };
    const fake = { state, t: (key: string) => key, fire: () => undefined, svc: () => ({}), editors: {} };
    const tree = env.load("shell/studio-panel.js").renderStudioPanel(null, fake, { sessionId: "s1", width: 600 }, null);
    const findTabs = (node: any): any => node?.kind === "tabs" ? node : (node?.children || []).map(findTabs).find(Boolean);
    findTabs(tree).props.onChange({ value: "compare" });
    expect(state.returnTo).toBeNull();
  });

  it("pauses video and records Preview when setting Compare B", async () => {
    const env = makeEnv();
    env.state.tab = "preview";
    await env.open("out/a.mp4");
    findKey(env.preview(), "preview-compare-b").props.onPress();
    expect(env.calls.videoPaused).toContain("vid-1");
    expect(env.state).toMatchObject({ tab: "compare", compareB: "out/a.mp4", returnTo: { tab: "preview" } });
  });

  it("records the origin of the attention pill jump", () => {
    const env = makeEnv();
    const pills: any[] = [];
    const ctx = {
      AddComposerPill: (spec: any) => { pills.push(spec); return {}; },
      AddCommand: () => undefined, AddSettingsPage: () => undefined, AddMcpTool: () => undefined
    };
    env.load("shell/init-chrome.js").registerChrome(ctx, env.host, { routedSession: () => ({ id: "s1" }), openStudio: () => undefined });
    env.state.tab = "assets";
    pills.find((pill) => pill.id === "studio-attention").run({ sessionId: "s1", directory: "/ws" });
    expect(env.state).toMatchObject({ tab: "team", returnTo: { tab: "assets" } });
  });

  it("lets the heading shrink inside the header row", () => {
    const box = findKey(makeEnv().preview(), "preview-heading-box");
    expect(box.props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(box.children[0].props.key).toBe("preview-heading");
  });
});

describe("Creative Lab Back", () => {
  const openSynthesis = () => {
    const env = makeEnv();
    Object.assign(env.state, { teamView: "overview", creativeLabDecision: { title: "Concepts", path: "projects/a/concepts.md" } });
    env.load("modules/team-overview.js").resultCard(env.host).props.onPress();
    expect(env.state).toMatchObject({ teamView: "lab", labDetailId: "synthesis", labReturnId: "synthesis" });
    return env;
  };
  const labBack = (env: ReturnType<typeof makeEnv>) => {
    const detail = env.load("modules/team-lab-detail.js").renderSeatDetail(env.host, { id: "w1", roleId: "creative-lab-seat", phase: "completed" });
    findKey(detail, "team-lab-back").props.onPress();
  };

  it("returns to Overview when opened from the synthesis card", () => {
    const env = openSynthesis();
    labBack(env);
    expect(env.state).toMatchObject({ teamView: "overview", labDetailId: "", labReturnView: "" });
  });

  it("stays on the Lab grid after a vanished synthesis was pruned", () => {
    const env = openSynthesis();
    delete env.ui.virtualList;
    env.state.creativeLabDecision = null;
    env.load("shell/team-ui-state.js").pruneTeamUiState(env.state, []);
    expect(env.state).toMatchObject({ labDetailId: "", labReturnView: "" });
    env.state.councilSeats = [{ id: "w1", roleId: "creative-lab-seat", status: "completed" }];
    findKey(env.load("modules/team-lab.js").renderLab(env.host, "s1", { contentWidth: 440 }), "team-lab-seat-w1").props.onPress();
    labBack(env);
    expect(env.state).toMatchObject({ teamView: "lab", labDetailId: "" });
  });

  it("drops a stale return view when a card is opened inside the Lab", () => {
    const env = openSynthesis();
    delete env.ui.virtualList;
    Object.assign(env.state, { labDetailId: "", creativeLabDecision: null, councilSeats: [{ id: "w1", roleId: "creative-lab-seat", status: "completed" }] });
    findKey(env.load("modules/team-lab.js").renderLab(env.host, "s1", { contentWidth: 440 }), "team-lab-seat-w1").props.onPress();
    expect(env.state).toMatchObject({ labDetailId: "w1", labReturnView: "" });
  });

  it("stays in the Lab once the user has changed views in between", () => {
    const env = openSynthesis();
    const teamUi = env.load("shell/team-ui-state.js");
    teamUi.setTeamView(env.state, "graph");
    teamUi.setTeamView(env.state, "lab");
    labBack(env);
    expect(env.state.teamView).toBe("lab");
  });
});

describe("project switches", () => {
  it("keeps the session-wide Team selection and camera", async () => {
    const env = makeEnv();
    Object.assign(env.state, { teamSelection: { kind: "worker", id: "w1" }, teamGraphCamera: { scale: 2, x: 3, y: 4 }, labDetailId: "w1" });
    await env.host.setActiveProject("b", "s1");
    expect(env.state).toMatchObject({ teamSelection: { id: "w1" }, teamGraphCamera: { scale: 2 }, labDetailId: "" });
  });

  it("restores Preview and Compare selections on the way back", async () => {
    const env = makeEnv();
    await env.host.setActiveProject("a", "s1");
    env.host.setPreviewPath("projects/a/p.png");
    Object.assign(env.state, { compareA: "projects/a/1.png", compareB: "projects/a/2.png" });
    await env.host.setActiveProject("b", "s1");
    expect(env.state).toMatchObject({ previewPath: "", compareA: "", compareB: "" });
    expect(env.host.editors.compareA.Text()).toBe("");
    await env.host.setActiveProject("a", "s1");
    expect(env.state).toMatchObject({ previewPath: "projects/a/p.png", compareA: "projects/a/1.png", compareB: "projects/a/2.png" });
    expect([env.host.editors.path.Text(), env.host.editors.compareA.Text(), env.host.editors.compareB.Text()])
      .toEqual(["projects/a/p.png", "projects/a/1.png", "projects/a/2.png"]);
  });

  it("does not replace a selection that is still in scope", async () => {
    const env = makeEnv();
    env.host.setPreviewPath("projects/a/old.png");
    await env.host.setActiveProject("a", "s1");
    env.host.setPreviewPath("projects/a/new.png");
    await env.host.setActiveProject("all", "s1");
    expect(env.state.previewPath).toBe("projects/a/new.png");
  });

  it("does not show the previous project's total in the Assets header", () => {
    const env = makeEnv();
    Object.assign(env.state, { activeProject: "b", assets: [], assetsTotalCount: 40, assetsTotalScope: { kind: "all", project: "a" } });
    const render = () => findKey(env.load("modules/assets-module.js").renderAssets(env.view, env.host, "s1", { width: 440 }), "assets-count").props.text;
    expect(render()).not.toContain("40");
    env.state.assetsTotalScope = { kind: "all", project: "b" };
    expect(render()).toContain("40");
  });
});

describe("session lifecycle", () => {
  it("clears paths and filters on every session reset", () => {
    const env = makeEnv();
    env.host.clearSession();
    Object.assign(env.state, { previewPath: "out/p.png", compareA: "out/1.png", compareB: "out/2.png", assetFolder: "exports", assetKind: "image" });
    env.host.editors.path.SetText("out/p.png");
    env.host.ensureSession("s2", "/ws");
    expect(env.state).toMatchObject({ previewPath: "", compareA: "", compareB: "", assetFolder: "all", assetKind: "all" });
    expect(env.host.editors.path.Text()).toBe("");
  });

  it("resets navigation and view preferences on a session switch", () => {
    const env = makeEnv();
    Object.assign(env.state, { returnTo: { tab: "assets" }, projectMediaStash: { a: {} }, assetView: "list", assetSeriesView: "all", toolsBarOpen: true, teamGraphBand: true });
    env.host.ensureSession("s2", "/ws");
    expect(plain({ returnTo: env.state.returnTo, stash: env.state.projectMediaStash })).toEqual({ returnTo: null, stash: {} });
    for (const key of ["assetView", "assetSeriesView", "toolsBarOpen", "teamGraphBand"]) expect(env.state[key]).toBeUndefined();
  });

  it("clears the Inspector state when its instance tab closes", () => {
    const env = makeEnv();
    env.host.openInspect({ kind: "asset", path: "out/a.png" });
    const spec = env.load("modules/instance-tabs.js").buildInspectPanelSpec(env.host, null, {});
    spec.onClose({ instance: "asset:out/other.png" });
    expect(env.state.inspectOpen).toBe(true);
    spec.onClose({ instance: "asset:out/a.png" });
    expect(env.state).toMatchObject({ inspectOpen: false, inspectTarget: null, selectedAssetPath: "", selectedWorkerId: "" });
  });
});
