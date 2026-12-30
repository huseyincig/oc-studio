import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: any, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)))
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

const KINDS = ["badge", "row", "col", "button", "segmented", "tabs", "box", "virtualList", "canvas", "chart", "progressBar", "image", "frame"];

function makeUi(omit: string[] = []): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  for (const kind of KINDS) if (!omit.includes(kind)) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props?.key === key)[0];
const startingWith = (root: any, pattern: RegExp): any[] => findAll(root, (node) => pattern.test(String(node.props?.key || "")));

function makeEnv(state: Record<string, any> = {}, options: { omit?: string[]; reducedMotion?: boolean } = {}) {
  const ui = makeUi(options.omit);
  const cache = new Map<string, unknown>();
  const calls = { open: [] as any[], images: [] as string[], fired: 0 };
  const images = {
    LoadWorkspace: (path: string) => { calls.images.push(path); return "img:" + path; },
    State: () => ({ status: "loaded" }),
    Release: () => undefined
  };
  const app = { ReducedMotion: () => options.reducedMotion === true };
  const svc = (name: string) => (name === "Images" ? images : name === "App" ? app : null);
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", workspaceRoot: "/ws", ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    svc,
    openInspect: () => undefined,
    openSubagentSession: () => undefined,
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true }; }
  };
  const load = (entry: string) => loadGui(entry, ui, cache);
  return { host, load, calls, svc };
}

const at = (minute: number, second = 0) => new Date(Date.UTC(2026, 11, 26, 9, minute, second)).toISOString();
const worker = (id: string, start: string, end = "", extra: Record<string, unknown> = {}) =>
  ({ id, label: id, roleId: "copywriter", status: end ? "completed" : "running", startedAt: start, endedAt: end, ...extra });
const file = (workerId: string, path: string, minute: number) => ({ id: "f" + minute, kind: "preview", text: "Preview " + path, path, workerId, timestamp: at(minute) });

describe("inspector produced files, stat rows, cadence and attempts", () => {
  const inspect = (env: ReturnType<typeof makeEnv>, row: any, options: any = {}) =>
    env.load("modules/team-inspector.js").renderInspector(env.host, row, { sessionId: "s1", ...options });
  const files = (tree: any) => startingWith(tree, /^team-inspector-file-\d+$/);

  it("lists the worker's deduplicated workspace files, visuals first, and opens them in Studio Preview", async () => {
    const env = makeEnv({ activity: [
      file("w1", "notes/brief.md", 5), file("w1", "/ws/out/hero.png", 1), file("w1", "out/hero.png", 2),
      file("other", "out/foreign.png", 3), file("w1", "../escape.png", 4), file("w1", "/etc/passwd", 6), file("w1", "https://x.test/a.png", 7)
    ] });
    const tree = inspect(env, { id: "w1", roleId: "copywriter", status: "completed" });
    expect(files(tree).map((n) => n.props.help)).toEqual(["out/hero.png", "notes/brief.md"]);
    await files(tree)[0].props.onPress();
    expect(env.calls.open).toEqual([{ sessionId: "s1", path: "out/hero.png", mode: "studio" }]);
  });

  it("falls back to role-attributed rows only when no row names the worker", () => {
    const activity = [file("copywriter", "out/role.png", 1)];
    const env = makeEnv({ activity });
    expect(files(inspect(env, { id: "w1", roleId: "copywriter", status: "completed" })).map((n) => n.props.help)).toEqual(["out/role.png"]);
    env.host.state.activity = [...activity, file("w1", "out/own.png", 2)];
    expect(files(inspect(env, { id: "w1", roleId: "copywriter", status: "completed" })).map((n) => n.props.help)).toEqual(["out/own.png"]);
  });

  it("shows a thumbnail only when it is already cached and never loads images while rendering", () => {
    const env = makeEnv({ activity: [file("w1", "out/hero.png", 1)] });
    const row = { id: "w1", status: "completed" };
    expect(byKey(inspect(env, row), "team-inspector-file-thumb-0")).toBeUndefined();
    expect(env.calls.images).toEqual([]);
    const cache = env.load("shell/media-cache.js");
    cache.thumbFor(env.svc, "out/hero.png", env.load("rpc-helpers.js").workspaceScopeKey(env.host.state));
    expect(byKey(inspect(env, row), "team-inspector-file-thumb-0").props).toMatchObject({ fit: "contain", image: "img:out/hero.png" });
    expect(env.calls.images).toEqual(["out/hero.png"]);
  });

  it("omits unreported rows and keeps live signals above configuration", () => {
    const env = makeEnv();
    const tree = inspect(env, { id: "w1", label: "Copy", status: "running", task: "Write", model: "m/x", toolCount: 3, lastTool: "read" });
    const keys = startingWith(tree, /^team-inspector-[a-zA-Z]+-value$/).map((n) => n.props.key.slice("team-inspector-".length, -"-value".length));
    expect(keys).toEqual(["task", "tools", "lastTool", "model"]);
    expect(findAll(tree, (n) => n.kind === "text" && String(n.props.text).includes("Not reported"))).toEqual([]);
    expect(byKey(tree, "team-inspector-tools-value").props.mono).toBe(true);
  });

  it("draws a cadence strip only from two or more real timestamps", () => {
    const env = makeEnv({ activity: [file("w1", "out/a.png", 1)] });
    const row = { id: "w1", status: "completed" };
    expect(byKey(inspect(env, row), "team-inspector-cadence-canvas")).toBeUndefined();
    env.host.state.activity = [file("w1", "out/a.png", 1), { id: "x", text: "no time", workerId: "w1" }];
    expect(byKey(inspect(env, row), "team-inspector-cadence-canvas")).toBeUndefined();
    env.host.state.activity = [file("w1", "out/a.png", 1), file("w1", "out/b.png", 2), file("w1", "out/c.png", 9)];
    const shapes = byKey(inspect(env, row), "team-inspector-cadence-canvas").props.shapes;
    expect(shapes.length).toBeGreaterThanOrEqual(2);
    expect(shapes.length).toBeLessThanOrEqual(16);
  });

  it("keeps bounded attempt summaries on role nodes and expands them in the inspector", () => {
    const env = makeEnv({ workerDetails: Array.from({ length: 11 }, (_, i) => worker("c" + i, at(i), at(i, 30), { status: i ? "completed" : "failed" })) });
    const graph = env.load("modules/team-graph-model.js").buildRunGraph(env.host, env.host.state, "s1");
    const node = graph.nodes.find((n: any) => n.key === "copywriter");
    expect(node.attemptCount).toBe(11);
    expect(node.runs).toHaveLength(8);
    expect(node.runs[0].id).toBe("c10");

    env.host.state.teamSelection = { kind: "worker", id: "c10" };
    const render = () => env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { contentWidth: 640 });
    expect(byKey(render(), "team-inspector-attempts")).toBeUndefined();
    byKey(render(), "team-graph-selected-inspect").props.onPress();
    // More than one run opens the history by default; the user can still close it.
    expect(startingWith(render(), /^team-inspector-attempt-\d+$/)).toHaveLength(8);
    byKey(render(), "team-inspector-attempts-toggle").props.onPress();
    expect(startingWith(render(), /^team-inspector-attempt-\d+$/)).toHaveLength(0);
    byKey(render(), "team-inspector-attempts-toggle").props.onPress();
    const rows = startingWith(render(), /^team-inspector-attempt-\d+$/);
    expect(rows).toHaveLength(8);
    rows[1].props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "c9" });
    expect(startingWith(render(), /^team-inspector-attempt-\d+$/)).toHaveLength(8);
    expect(byKey(render(), "team-graph-node-copywriter").props.border).toBe("accent");
  });
});

describe("resource gate slot bars", () => {
  const gate = (active: number, limit: number | null) => ({ heavy: { active, queued: 0, limit }, krita: { active: 0, queued: 0, limit: 1 }, static: { active: 0, limit: 0 } });
  const render = (raw: unknown, omit?: string[]) => {
    const env = makeEnv({ resourceGate: raw }, { omit });
    return env.load("modules/team-resource-grid.js").render(env.host);
  };

  it.each([[1, 1, 100, "accent"], [1, 4, 25, "accent"], [4, 5, 80, "warning"], [2, 2, 100, "accent"], [5, 2, 100, "danger"]])(
    "fills %i of %i slots", (active, limit, percent, tone) => {
      expect(byKey(render(gate(active, limit)), "team-gate-heavy-bar").props).toMatchObject({ value: percent, max: 100, tone });
    });

  it("draws no bar without a positive limit, and never names GPU or VRAM", () => {
    const tree = render(gate(1, null));
    expect(byKey(tree, "team-gate-heavy-bar")).toBeUndefined();
    expect(byKey(tree, "team-gate-static-bar")).toBeUndefined();
    expect(byKey(tree, "team-gate-queue-bar")).toBeUndefined();
    expect(JSON.stringify(render(gate(1, 2)))).not.toMatch(/GPU|VRAM/i);
  });

  it("falls back to a track and fill without ui.progressBar", () => {
    const bar = byKey(render(gate(4, 5), ["progressBar"]), "team-gate-heavy-bar");
    expect(bar.props).toMatchObject({ w: "full", minW: 0 });
    expect(bar.children[0].props).toMatchObject({ grow: 80, fill: "status-warning" });
    expect(bar.children[1].props.grow).toBe(20);
  });
});

describe("graph lineage, camera, wheel zoom and pulse", () => {
  const family = () => ({ workerDetails: [
    { id: "a", roleId: "art-director", status: "running" },
    { id: "b", roleId: "copywriter", status: "running", parentId: "a" },
    { id: "c", roleId: "motion-designer", status: "completed" }
  ] });
  const setup = (state: Record<string, any> = family(), options = {}) => {
    const env = makeEnv(state, options);
    const render = () => env.load("modules/team-taskgraph.js").renderTaskGraph(env.host, "s1", { contentWidth: 640 });
    return { env, render };
  };
  const canvas = (tree: any) => byKey(tree, "team-graph-canvas").props;
  const edges = (tree: any) => canvas(tree).shapes.filter((s: any) => s.kind === "path" && !/h0$/.test(s.d));

  it("dims everything outside the selected delegation chain", () => {
    const { env, render } = setup();
    expect(startingWith(render(), /^team-graph-node-[a-z-]+$/).every((n) => n.props.opacity === undefined)).toBe(true);
    env.host.state.teamSelection = { kind: "worker", id: "b" };
    const tree = render();
    for (const key of ["director", "art-director", "copywriter"]) expect(byKey(tree, "team-graph-node-" + key).props.opacity).toBeUndefined();
    expect(byKey(tree, "team-graph-node-motion-designer").props.opacity).toBe(0.35);
    const dimmed = edges(tree).filter((s: any) => s.stroke === "border-weak");
    expect(dimmed).toHaveLength(1);
    expect(dimmed[0].d.match(/M /g)).toHaveLength(1);
  });

  it("pans only when a newly selected node is off screen and never fights a manual pan", () => {
    const env = makeEnv();
    const geometry = env.load("modules/team-graph-layout.js");
    const layout = { rects: { n: { x: 900, y: 40, w: 100, h: 80 }, m: { x: 10, y: 10, w: 100, h: 80 } }, box: { x: 0, y: 0, w: 1000, h: 200 } };
    const camera = { scale: 1, x: 0, y: 0 }, viewport = { w: 400, h: 300 };
    expect(geometry.panToShow(layout, camera, "m", viewport)).toBe(camera);
    expect(geometry.panToShow(layout, camera, "missing", viewport)).toBe(camera);
    const moved = geometry.panToShow(layout, camera, "n", viewport);
    expect(moved.x + 900).toBeGreaterThanOrEqual(0);
    expect(moved.x + 1000).toBeLessThanOrEqual(400);

    const { env: live, render } = setup();
    live.host.state.teamGraphCamera = { scale: 1.6, x: -2000, y: -2000 };
    const before = byKey(render(), "team-graph-node-copywriter").props.pin;
    live.host.state.teamSelection = { kind: "worker", id: "b" };
    const panned = byKey(render(), "team-graph-node-copywriter").props;
    expect(panned.pin).not.toEqual(before);
    expect(panned.pin.left).toBeGreaterThanOrEqual(0);
    expect(live.host.state.teamGraphCamera).toEqual({ scale: 1.6, x: -2000, y: -2000 });

    const view = canvas(render());
    view.onPointerDown({ x: 10, y: 10, buttons: 1 });
    view.onPointerMove({ x: 400, y: 10, buttons: 1 });
    view.onPointerUp();
    expect(live.host.state.teamGraphCentered).toBe("b");
    const manual = byKey(render(), "team-graph-node-copywriter").props.pin;
    expect(manual.left - panned.pin.left).toBeGreaterThan(100);
    expect(byKey(render(), "team-graph-node-copywriter").props.pin).toEqual(manual);
  });

  it("zooms around the pointer with the wheel", () => {
    const { env, render } = setup();
    env.host.state.teamGraphCamera = { scale: 1, x: 10, y: 10 };
    canvas(render()).onScroll({ x: 100, y: 60, dy: 100 });
    const camera = env.host.state.teamGraphCamera;
    expect(camera.scale).toBeGreaterThan(1);
    expect((100 - camera.x) / camera.scale).toBeCloseTo(90, 5);
    canvas(render()).onScroll({ x: 100, y: 60, dy: -100 });
    expect(env.host.state.teamGraphCamera.scale).toBeCloseTo(1, 5);
    const fired = env.calls.fired;
    canvas(render()).onScroll({ x: 100, y: 60, dy: 0 });
    expect(env.calls.fired).toBe(fired);
  });

  it("wheel-zooms from the auto-centered camera instead of snapping back to stale state", () => {
    const { env, render } = setup();
    env.host.state.teamGraphCamera = { scale: 1, x: -900, y: -500 };
    env.host.state.teamSelection = { kind: "worker", id: "b" };
    const centeredTree = render();
    const centeredLeft = byKey(centeredTree, "team-graph-node-copywriter").props.pin.left;
    expect(centeredLeft).toBeGreaterThanOrEqual(0);
    canvas(centeredTree).onScroll({ x: 100, y: 60, dy: 100 });
    const zoomedLeft = byKey(render(), "team-graph-node-copywriter").props.pin.left;
    expect(Math.abs(zoomedLeft - centeredLeft)).toBeLessThan(200);
  });

  it("clears Lab media and roving cursors on project and session resets", () => {
    const env = makeEnv({});
    const teamUi = env.load("shell/team-ui-state.js");
    const state: any = { labExpandedMedia: "a.png", labMediaShowAll: true, filmCursor: "b.png", assetCursor: "c.png" };
    teamUi.resetProjectTeamUiState(state);
    expect(state).toMatchObject({ labExpandedMedia: "", labMediaShowAll: false, filmCursor: "", assetCursor: "" });
    Object.assign(state, { labExpandedMedia: "a.png", labMediaShowAll: true, filmCursor: "b.png", assetCursor: "c.png" });
    teamUi.resetTeamUiState(state);
    expect(state).toMatchObject({ labExpandedMedia: "", labMediaShowAll: false, filmCursor: "", assetCursor: "" });
  });

  const dot = (tree: any, key: string) => byKey(tree, `team-graph-node-${key}-dot`).props;

  it("pulses only actively running nodes and respects reduced motion", () => {
    const moving = setup();
    expect(dot(moving.render(), "copywriter").loop).toMatch(/^blink:/);
    expect(dot(moving.render(), "motion-designer").loop).toBeUndefined();
    moving.env.host.state.stale = true;
    expect(dot(moving.render(), "copywriter").loop).toBeUndefined();
    const still = setup(family(), { reducedMotion: true });
    expect(dot(still.render(), "copywriter").loop).toBeUndefined();
    const stalled = setup({ workerDetails: [{ id: "s", roleId: "copywriter", status: "running", health: "stalled_warning" }] });
    expect(dot(stalled.render(), "copywriter").loop).toBeUndefined();
  });

  it("offers one roving keyboard group for node cards, with Escape clearing the selection", () => {
    const { env, render } = setup();
    expect(byKey(render(), "team-graph-viewport").props).toMatchObject({ focusGroup: true });
    expect(byKey(render(), "team-graph-viewport").props.keys).toBeUndefined();
    env.host.state.teamSelection = { kind: "worker", id: "b" };
    const roving = byKey(render(), "team-graph-viewport").props;
    expect(Array.from(roving.keys)).toEqual(["Escape"]);
    roving.onKey({ keyName: "Escape" });
    expect(env.host.state.teamSelection).toBeNull();
  });
});

describe("timeline pan, stepping, focus and concurrency facts", () => {
  const spans = () => [worker("a", at(0), at(10)), worker("b", at(2), at(4)), worker("c", at(3), at(5), { roleId: "art-director" })];
  const setup = (state: Record<string, any> = {}) => {
    const env = makeEnv({ workerDetails: spans(), activity: [{ id: "m", kind: "export", text: "Exported", timestamp: at(1) }], ...state });
    const render = () => env.load("modules/team-trajectory.js").renderTrajectory(env.host, "s1", { contentWidth: 640 });
    return { env, render };
  };
  const canvas = (tree: any) => byKey(tree, "team-trajectory-canvas").props;

  it("drag-pans a zoomed axis past a 2pt dead zone", () => {
    const { env, render } = setup({ teamTimelineView: { zoom: 4, start: 0.5 } });
    const view = canvas(render());
    view.onPointerDown({ x: 300, buttons: 1 });
    view.onPointerMove({ x: 301, buttons: 1 });
    expect(env.host.state.teamTimelineView.start).toBe(0.5);
    view.onPointerMove({ x: 400, buttons: 1 });
    expect(env.host.state.teamTimelineView.start).toBeLessThan(0.5);
    view.onPointerMove({ x: 200, buttons: 1 });
    expect(env.host.state.teamTimelineView.start).toBeGreaterThan(0.5);
    view.onPointerMove({ x: 200, buttons: 0 });
    expect(env.host.state.teamTimelineDrag).toBeNull();
  });

  it("scrolls horizontally, zooms with a modifier and leaves plain vertical wheel alone", () => {
    const { env, render } = setup({ teamTimelineView: { zoom: 4, start: 0.25 } });
    canvas(render()).onScroll({ dx: 0, dy: -100 });
    expect(env.host.state.teamTimelineView).toEqual({ zoom: 4, start: 0.25 });
    canvas(render()).onScroll({ dx: -100, dy: 0 });
    expect(env.host.state.teamTimelineView.start).toBeGreaterThan(0.25);
    canvas(render()).onScroll({ dx: 0, dy: 100, alt: true });
    expect(env.host.state.teamTimelineView.zoom).toBe(8);
  });

  it("steps through events in collectEvents order and focuses the selected span", () => {
    const { env, render } = setup();
    const order = env.load("modules/team-trajectory.js").collectEvents(env.host.state, env.host, "s1").map((e: any) => e.id);
    expect(order).toEqual(["worker-a", "activity-m", "worker-b", "worker-c"]);
    env.host.state.teamSelection = { kind: "event", id: "activity-m" };
    byKey(render(), "team-trajectory-detail-next").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "event", id: "worker-b" });
    expect(byKey(render(), "team-trajectory-detail-label").props.text).toBe("b");
    byKey(render(), "team-trajectory-detail-focus").props.onPress();
    expect(env.host.state.teamTimelineView.zoom).toBeGreaterThan(1);
    const shapes = canvas(render()).shapes.filter((s: any) => s.kind === "rect" && s.radius === 3);
    expect(shapes.length).toBeGreaterThan(0);
    for (let i = 0; i < 3; i += 1) byKey(render(), "team-trajectory-detail-prev").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "event", id: "worker-c" });
  });

  it("zoomToSpan centres the requested range", () => {
    const { env } = setup();
    const trajectory = env.load("modules/team-trajectory.js");
    const scale = env.load("modules/team-timeline-scale.js");
    const workers = trajectory.collectSpans(env.host.state);
    const model = scale.buildTimeline(workers, [], 0);
    const view = scale.zoomToSpan(model, Date.parse(at(4)), Date.parse(at(6)), 500);
    const map = scale.createMapping(model, 500, view);
    expect((map.x(Date.parse(at(4))) + map.x(Date.parse(at(6)))) / 2).toBeCloseTo(250, 3);
    expect(map.x(Date.parse(at(6))) - map.x(Date.parse(at(4)))).toBeCloseTo(400, 3);
  });

  it("reports peak concurrency and the lone tail only from known spans", () => {
    const { env, render } = setup();
    const scale = env.load("modules/team-timeline-scale.js");
    const item = (start: number, end: number, shape = "solid") => ({ start, end, shape, span: { id: String(start) } });
    expect(scale.peakConcurrency([item(0, 10), item(10, 20)])).toBe(1);
    expect(scale.peakConcurrency([item(0, 10), item(2, 4), item(3, 5)])).toBe(3);
    expect(scale.tailAlone([item(0, 10), item(2, 5)])).toMatchObject({ durationMs: 5 });
    expect(scale.tailAlone([item(0, 2), item(3, 5)])).toBeNull();
    expect(scale.tailAlone([item(0, 10), item(2, 5), item(4, 4, "marker")])).toBeNull();
    const line = byKey(render(), "team-trajectory-concurrency").props;
    expect(line.text).toBe("Peak concurrency: 3 · copywriter alone at the end: 5m");
    env.host.state.workerDetails = [worker("a", at(0), at(10))];
    expect(byKey(render(), "team-trajectory-concurrency")).toBeUndefined();
  });
});

describe("queue pinned attention and blocker reason", () => {
  const state = () => ({ workerDetails: [
    worker("run", at(0)),
    { id: "bad", label: "Art Lead", roleId: "art-director", status: "failed", failureClass: "timeout", taskSummary: "Render" },
    { id: "slow", label: "Cut", roleId: "motion-designer", status: "running", health: "stalled_warning", stallReason: "No output for 5m" },
    { id: "loop", label: "Loop", roleId: "copywriter", status: "running", health: "loop_detected" }
  ] });
  const setup = (extra: Record<string, any> = {}) => {
    const env = makeEnv({ ...state(), ...extra });
    const render = (contentWidth = 360) => env.load("modules/team-queue.js").renderQueue(env.host, "s1", { contentWidth });
    return { env, render };
  };
  const row = (tree: any, list: string, index: number) => byKey(tree, list).props.renderRow(index);

  it("pins the top attention items above the tabs while another lane is active", () => {
    const { env, render } = setup();
    const tree = render();
    const keys = byKey(tree, "team-queue-col").children.map((n: any) => n?.props.key);
    expect(keys.indexOf("team-queue-pinned")).toBe(keys.indexOf("team-queue-tabs") - 1);
    expect(byKey(tree, "team-queue-pinned-title").props.text).toBe("3 need attention");
    expect(startingWith(tree, /^team-queue-pinned-item-\d+$/)).toHaveLength(2);
    byKey(tree, "team-queue-pinned-item-0").props.onPress();
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "bad" });
    byKey(render(), "team-queue-pinned-view").props.onPress();
    expect(env.host.state.teamQueueLane).toBe("attention");
    expect(byKey(render(), "team-queue-pinned")).toBeUndefined();
  });

  it("omits the strip on wide columns or without attention items", () => {
    expect(byKey(setup().render(800), "team-queue-pinned")).toBeUndefined();
    expect(byKey(setup({ workerDetails: [worker("run", at(0))] }).render(), "team-queue-pinned")).toBeUndefined();
  });

  it("puts the real blocker reason first on line 2", () => {
    const tree = setup({ teamQueueLane: "attention" }).render();
    const summary = (index: number) => byKey(row(tree, "team-queue-list", index), "queue-summary-" + index).props.text;
    expect(summary(0)).toBe("timeout · art-director · Render");
    expect(summary(1)).toBe("No output for 5m · motion-designer");
    expect(summary(2)).toBe("Loop detected · copywriter");
  });

  it("makes each lane a roving keyboard list", () => {
    expect(byKey(setup().render(), "team-queue-list-roving").props).toMatchObject({ focusGroup: true, role: "list", w: "full", minW: 0 });
  });
});

describe("overview chart hover", () => {
  it("shows the hovered bucket's time and event count", () => {
    const activity = [1, 2, 10].map((minute) => ({ id: "e" + minute, text: "e", timestamp: at(minute) }));
    const env = makeEnv({ activity });
    const render = () => env.load("modules/team-overview.js").statusCard(env.host, [], { contentWidth: 360 });
    const chart = () => byKey(render(), "team-activity-chart").props;
    expect(byKey(render(), "team-chart-detail")).toBeUndefined();
    chart().onHover({ index: 0 });
    expect(chart().hoveredIndex).toBe(0);
    const clock = env.load("modules/team-trajectory-gantt.js").formatClock(Date.parse(at(1)));
    expect(byKey(render(), "team-chart-detail").props.text).toBe(clock + " — 2 events");
    const fired = env.calls.fired;
    chart().onHover({ index: 0 });
    expect(env.calls.fired).toBe(fired);
    chart().onHover({ index: null });
    expect(byKey(render(), "team-chart-detail")).toBeUndefined();
    expect(chart().hoveredIndex).toBeUndefined();
  });
});

describe("team UI state for the upgrades", () => {
  it("resets transient camera, drag and hover state and never snapshots drag or hover", () => {
    const env = makeEnv();
    const uiState = env.load("shell/team-ui-state.js");
    const state: any = { sessionId: "s1", teamGraphCentered: "w", teamTimelineDrag: { x: 1 }, teamChartHover: 2 };
    const snap = JSON.stringify(uiState.snapshotTeamUiState(state));
    expect(snap).toContain("teamGraphCentered");
    expect(snap).not.toMatch(/teamTimelineDrag|teamChartHover/);
    uiState.resetProjectTeamUiState(state);
    expect(state).toMatchObject({ teamGraphCentered: "w", teamTimelineDrag: null, teamChartHover: null });
  });
});
