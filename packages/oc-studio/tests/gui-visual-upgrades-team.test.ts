import { readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name + ".json"), "utf8"));

function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, Date,
    // Looked up at call time so fake timers apply inside the VM.
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (handle: any) => clearTimeout(handle),
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)))
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

const KINDS = ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "loader", "virtualList", "canvas", "chart",
  "collapsible", "table", "progressBar", "frame", "switch", "settingsRow"];

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({
    kind, props: props || {}, children: !children ? [] : Array.isArray(children) ? children : [children]
  });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of KINDS) ui[kind] = node(kind);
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
const textOf = (root: any, key: string): string | undefined => byKey(root, key)?.props.text;

function makeEnv(state: Record<string, any> = {}, lang = "en") {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const calls = { opened: [] as any[], fired: 0 };
  const strings = locale(lang);
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", refreshedAt: 1, roles: [], ...state },
    t: (key: string, params?: Record<string, unknown>) =>
      (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => String(params?.[name] ?? match)),
    fire: () => { calls.fired += 1; },
    requestOpen: (target: any) => { calls.opened.push(target); }
  };
  const layout = (width: number) => ({ width, contentWidth: width });
  const render = (width = 360) => load("modules/team-module.js").renderTeam({}, host, "s1", layout(width));
  const graph = (width: number) => load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", layout(width));
  const apply = (data: Record<string, unknown>) =>
    load("shell/studio-state.js").applyServerState(host.state, data, 1000, host.t, {});
  return { host, load, calls, render, graph, apply };
}

/** Wide-pane model cards as display strings: the run badge and the four KPI values. */
const modelRows = (tree: any): any[] => findAll(tree, (node) => /^team-models-card-\d+$/.test(String(node.props?.key)))
  .map((card) => {
    const field = (name: string) => textOf(card, `${card.props.key}-${name}-value`);
    return {
      model: textOf(card, card.props.key + "-name"), status: byKey(card, card.props.key + "-status").props.text, help: card.props.help,
      runs: /^(\d+) runs?$/.exec(String(textOf(card, card.props.key + "-runs")))?.[1],
      input: field("input"), output: field("output"), ttft: field("ttft"), tps: field("tps")
    };
  });

const soon = (ms: number) => Date.now() + ms;
const campaign = () => ({
  verifiedCount: 1, interruptedCount: 1, reconciledAt: "2026-12-26T10:00:00Z",
  verifiedDeliverables: [{ path: "projects/p/a.png", agent: "art-director", verifiedAt: "2026-12-26T09:00:00Z" }],
  interruptedWorkers: [{ childSessionID: "c1", agent: "copywriter", reason: "host restart", producedFiles: ["projects/p/b.md"], recordedAt: "x" }],
  completedWorkers: [{ childSessionID: "c2", agent: "art-director", reason: "done", producedFiles: [], recordedAt: "x" }]
});
const run = (id: string, model: string, extra: Record<string, unknown> = {}) =>
  ({ id, roleId: "copywriter", label: id, status: "completed", model, ...extra });

describe("1.1 continuity drawer", () => {
  it("stays closed by default and opens to clickable files without a resume control", () => {
    const env = makeEnv();
    env.apply({ continuity: campaign() });
    let tree = env.render();
    expect(byKey(tree, "team-continuity-drawer-chevron").props.name).toBe("chevron-right");
    expect(byKey(tree, "team-continuity-file-0")).toBeUndefined();
    byKey(tree, "team-continuity-drawer-head").props.onPress();
    tree = env.render();
    expect(byKey(tree, "team-continuity-drawer-chevron").props.name).toBe("chevron-down");
    expect(textOf(tree, "team-continuity-file-0-proof")).toBe("Delivered");
    expect(byKey(tree, "team-continuity-drawer-body").props).toMatchObject({ gap: 6, w: "full", minW: 0, clip: true });
    expect(textOf(tree, "team-continuity-stopped-0-reason")).toBe("host restart");
    expect(byKey(tree, "team-continuity-finished-0")).toBeTruthy();
    byKey(tree, "team-continuity-file-0").props.onPress();
    byKey(tree, "team-continuity-stopped-0-file-0").props.onPress();
    expect(env.calls.opened.map((target) => target.path)).toEqual(["projects/p/a.png", "projects/p/b.md"]);
    expect(findAll(tree, (node) => node.kind === "button" && /resume|relaunch/i.test(String(node.props.text)))).toEqual([]);
  });

  const proofText = (asset: Record<string, unknown> | null, lang = "en") => {
    const env = makeEnv({ teamSections: { continuity: true } }, lang);
    env.apply({ continuity: campaign() });
    env.host.state.assets = asset ? env.load("shell/studio-state.js").normalizeAssetRows([asset], []) : [];
    return textOf(env.render(), "team-continuity-file-0-proof");
  };
  const file = "projects/p/a.png";

  it("never calls a receipt without a QA hash intact", () => {
    expect(proofText(null)).toBe("Delivered");
    expect(proofText(null, "tr")).toBe("Teslim edildi");
    expect(proofText({ path: file, qa: { hashStatus: "unverified", verdict: "pass", files: [] } })).toBe("Delivered");
    expect(proofText({ path: file, qa: { hashStatus: "verified", verdict: "pass", files: [] } })).toBe("Integrity ✓ · QA Pass");
  });

  it("shows only Stale for a file edited after review", () => {
    const own = { path: file, qa: { hashStatus: "stale", stale: true, verdict: "pass", files: [] } };
    const report = { path: "projects/p/qa-report.json", qa: { hashStatus: "stale", stale: true, files: [{ path: file, hashStatus: "changed" }] } };
    for (const row of [own, report]) {
      expect(proofText(row)).toBe("Stale");
      expect(proofText(row, "tr")).toBe("Güncel değil");
    }
  });

  it("shows the Director failure outside the drawer and the stall reason in the inspector", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w" } });
    env.apply({
      continuity: { ...campaign(), directorFailure: { failureClass: "provider", summary: "529", at: "x", activeWorkerCount: 0 } },
      workerDetails: [{ id: "w", status: "running", health: "stalled", stallReason: "no events" }]
    });
    const tree = env.render();
    expect(textOf(tree, "team-continuity-failure-summary")).toBe("529");
    expect(textOf(tree, "team-inspector-stallReason-value")).toBe("no events");
  });
});

describe("1.2 retry and cooldown countdowns", () => {
  it("draws a determinate cooldown bar, drops expired entries and lists each live switch", () => {
    const env = makeEnv();
    env.apply({ fallback: {
      active: true,
      coolingModels: [
        { model: "a/one", untilMs: soon(720_000), trippedAtMs: soon(-720_000), reason: "quota" },
        { model: "a/old", untilMs: soon(-1000), trippedAtMs: soon(-5000) }
      ],
      fallbacks: [
        { sessionID: "x", agent: "copywriter", primaryModel: "a/one", activeModel: "b/two", reason: "rate_limit" },
        { sessionID: "y", primaryModel: "a/three", activeModel: "b/four", untilMs: soon(45_000) }
      ]
    } });
    const tree = env.render();
    expect(textOf(tree, "team-cooling-0-until")).toBe("12 min left");
    expect(byKey(tree, "team-cooling-0-bar").props.value).toBe(50);
    expect(byKey(tree, "team-cooling-1-model")).toBeUndefined();
    expect(textOf(tree, "team-switch-0-route")).toBe("a/one → b/two");
    expect(textOf(tree, "team-switch-1-route")).toBe("a/three → b/four");
    expect(textOf(tree, "team-switch-1-until")).toBe("45 s left");
    expect(byKey(tree, "team-fallback-dot").props.fill).toBe("status-danger");
  });

  it("hides the card once every cooldown expired", () => {
    const env = makeEnv();
    env.apply({ fallback: { active: false, coolingModels: [{ model: "a/old", untilMs: 1 }] } });
    expect(byKey(env.render(), "team-fallback-card")).toBeUndefined();
  });

  it("shows a pending retry on the worker card and inspector", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w" } }, "tr");
    env.apply({ workerDetails: [{ id: "w", status: "running", retryUntil: soon(45_000) }] });
    const tree = env.render();
    for (const key of ["worker-retry-0", "team-inspector-retry"]) {
      expect(textOf(tree, key + "-chip")).toBe("Yeniden deneme bekleniyor · 45 sn");
      expect(byKey(tree, key + "-bar").props.indeterminate).toBe(true);
    }
  });
});

describe("1.3 and 2.1 per-model telemetry", () => {
  const rows = [
    run("a", "m/fast", { ttftMs: 300, tps: 90, inputTokens: 100, variant: "high" }),
    run("b", "m/slow", { ttftMs: 900, tps: 20 }),
    run("seat", "m/seat", { roleId: "creative-lab-seat" })
  ];
  const open = (width: number, extra: Record<string, unknown> = {}) => {
    const env = makeEnv({ teamSections: { models: true }, ...extra });
    env.apply({ workerDetails: rows });
    return { env, tree: env.render(width) };
  };

  it("includes Creative Lab seats and shows — for unmeasured figures", () => {
    const { tree } = open(800);
    const seat = modelRows(tree).find((row: any) => row.model === "seat");
    expect(seat).toMatchObject({ runs: "1", input: "—", output: "—", ttft: "—", tps: "—" });
    expect(textOf(tree, "team-models-fastest")).toMatch(/^Latency measurement/);
    expect(textOf(tree, "team-models-quickest")).toMatch(/^Speed measurement/);
  });

  it("gives the root session one run and counts it in the donut only while busy", () => {
    const usage = { stepCount: 1, inputTokens: 50, outputTokens: 5, lastModel: "m/root" };
    for (const [rootBusy, status] of [[false, "Finished"], [true, "1 running"]] as const) {
      const env = makeEnv({ teamSections: { models: true }, rootBusy });
      env.apply({ usage, workerDetails: rows.slice(0, 2) });
      const tree = env.render(800);
      const table = modelRows(tree);
      expect(table.find((row: any) => row.help === "m/root · This session")).toMatchObject({ runs: "1", status });
      const runs = table.reduce((sum: number, row: any) => sum + Number(row.runs), 0);
      expect(textOf(tree, "team-donut-total")).toBe(String(rootBusy ? runs : runs - 1));
    }
  });

  it("lists cards at every width, with status on the name line once there is room", () => {
    for (const width of [320, 520, 600, 900]) {
      const { tree } = open(width);
      expect(byKey(tree, "team-models-table")).toBeUndefined();
      expect(byKey(byKey(tree, "team-models-list"), "team-models-card-2")).toBeTruthy();
      expect(Boolean(byKey(tree, "team-models-card-0-status"))).toBe(width >= 600);
    }
  });

  it("offers the speed scatter and describes the picked model", () => {
    const { env, tree } = open(320, { teamModelView: "chart" });
    expect(byKey(tree, "team-models-view").props.value).toBe("chart");
    expect(byKey(tree, "team-models-canvas").kind).toBe("canvas");
    byKey(tree, "team-models-marker-1").props.onPress();
    expect(textOf(env.render(320), "team-models-picked-name")).toBe("slow");
  });

  it("has no chart with a single measured model", () => {
    const env = makeEnv({ teamSections: { models: true }, teamModelView: "chart" });
    env.apply({ workerDetails: [rows[0]] });
    expect(byKey(env.render(800), "team-models-view")).toBeUndefined();
  });

  it("reads unreported session tokens as —", () => {
    const env = makeEnv();
    env.apply({ usage: { stepCount: 1 } });
    expect(textOf(env.render(), "team-usage-input-value")).toBe("—");
  });
});

describe("1.5 timeline and graph glyphs", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 9, minute)).toISOString();

  it("keeps fallback, retry and compaction events with distinct shapes and batch dividers", () => {
    const env = makeEnv();
    env.apply({
      workerDetails: [
        { id: "a", status: "completed", startedAt: at(0), endedAt: at(4) },
        { id: "b", status: "interrupted", startedAt: at(1), endedAt: at(2) }
      ],
      activity: ["fallback", "retry", "compaction"].map((kind, i) => ({ id: kind, kind, label: kind, timestamp: at(20 + i * 2) }))
    });
    const trajectory = env.load("modules/team-trajectory.js");
    expect(trajectory.collectMilestones(env.host.state, []).map((event: any) => event.kind)).toEqual(["fallback", "retry", "compaction"]);
    const tree = trajectory.renderTrajectory(env.host, "s1", { width: 800, contentWidth: 800 });
    const shapes = byKey(tree, "team-trajectory-canvas").props.shapes;
    expect(shapes.some((s: any) => s.kind === "polygon" && s.fill === "accent")).toBe(true);
    const retry = shapes.find((s: any) => s.kind === "arc" && s.stroke === "status-warning");
    expect(retry.endAngle - retry.startAngle).toBeGreaterThan(0);
    expect(retry.endAngle - retry.startAngle).toBeLessThan(2 * Math.PI);
    expect(shapes.some((s: any) => s.kind === "rect" && s.stroke === "status-info")).toBe(true);
    expect(shapes.filter((s: any) => s.kind === "line" && s.color === "status-danger")).toHaveLength(2);
    expect(shapes.some((s: any) => s.kind === "line" && s.color === "border-base" && s.width === 0.5)).toBe(true);
    expect(textOf(tree, "team-trajectory-peak")).toMatch(/^Peak 2× · tail /);
  });

  it("marks waiting, interrupted and fallback nodes without relying on color", () => {
    const env = makeEnv();
    env.apply({
      workerDetails: [
        { id: "a", roleId: "copywriter", status: "running", retryUntil: soon(30_000), childSessionID: "c1" },
        { id: "b", roleId: "art-director", status: "interrupted" }
      ],
      fallback: { active: true, fallbacks: [{ sessionID: "c1", activeModel: "b/two" }] }
    });
    const tree = env.graph(800);
    expect(byKey(tree, "team-graph-node-copywriter-dot").props.shapes[0].dash).toEqual([2, 2]);
    expect(textOf(tree, "team-graph-node-art-director-dot-mark")).toBe("✕");
    expect(textOf(tree, "team-graph-fallback-copywriter")).toBe("◆");
  });
});

describe("1.6 inspector values and write lease", () => {
  it("stacks values longer than 36 characters", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w" } });
    env.apply({ workerDetails: [{ id: "w", status: "running", lastTool: "x".repeat(37), model: "m/short" }] });
    const tree = env.render();
    expect(byKey(tree, "team-inspector-lastTool").kind).toBe("col");
    expect(byKey(tree, "team-inspector-model").kind).toBe("row");
  });

  it("shows the lease line only while a write is held", () => {
    const env = makeEnv();
    const gate = { heavy: { active: 0, queued: 0 }, krita: { active: 0, queued: 0, limit: 1 }, static: { active: 1 } };
    env.apply({ resourceGate: gate });
    expect(byKey(env.render(), "team-gate-lease")).toBeUndefined();
    env.apply({ resourceGate: { ...gate, activeWrites: [{ path: "a/b.png", sessionID: "s", agent: "art-director", waitingCount: 2 }] } });
    expect(textOf(env.render(), "team-gate-lease-text")).toMatch(/^\[W\] a\/b\.png \(.+ · 2 waiting\)$/);
  });
});

describe("2.3 band-wrapped graph", () => {
  const workers = ["copywriter", "art-director", "motion-designer"].map((role) => ({ id: role, roleId: role, status: "running" }));

  it("fits a 320px pane without panning and keeps the free graph when wide", () => {
    const env = makeEnv();
    env.apply({ workerDetails: workers });
    const narrow = env.graph(320);
    const canvas = byKey(narrow, "team-graph-canvas").props;
    expect(canvas.onPointerDown).toBeUndefined();
    for (const node of findAll(narrow, (n) => /^team-graph-node-/.test(String(n.props?.key)) && Boolean(n.props.pin))) {
      expect(node.props.pin.left).toBeGreaterThanOrEqual(0);
      expect(node.props.pin.left + node.props.w).toBeLessThanOrEqual(canvas.w);
      expect(node.props.pin.top + node.props.h).toBeLessThanOrEqual(canvas.h);
    }
    expect(byKey(env.graph(800), "team-graph-canvas").props.onPointerDown).toBeTypeOf("function");
  });

  it("toggles the band view in either width", () => {
    const env = makeEnv();
    env.apply({ workerDetails: workers });
    byKey(env.graph(800), "team-graph-band").props.onPress();
    expect(byKey(env.graph(800), "team-graph-canvas").props.onPointerDown).toBeUndefined();
    byKey(env.graph(320), "team-graph-band").props.onPress();
    expect(byKey(env.graph(320), "team-graph-canvas").props.onPointerDown).toBeTypeOf("function");
  });
});

describe("2.4 attention pill", () => {
  it("is null while healthy, names the warning, opens the Team overview and is withdrawn", () => {
    const env = makeEnv({ tab: "preview", teamView: "graph" });
    env.host.changed = { Version: () => 0, Connect: () => ({ Disconnect: () => undefined }) };
    const pills: Record<string, any> = {};
    const seen = { refreshed: 0, disposed: 0, opened: 0 };
    const handle = () => ({ Refresh: () => undefined });
    const chrome = env.load("shell/init-chrome.js").registerChrome({
      AddComposerPill: (spec: any) => {
        pills[spec.id] = spec;
        return spec.id === "studio-attention"
          ? { Refresh: () => { seen.refreshed += 1; }, Withdraw: () => { seen.disposed += 1; } } : handle();
      },
      AddTitlebarItem: handle, AddCommand: handle, AddSettingsPage: handle, AddMcpTool: handle
    }, env.host, { routedSession: () => ({ id: "s1" }), openStudio: () => { seen.opened += 1; } });
    const pill = pills["studio-attention"];
    expect(pill.order).toBe(21);
    expect(pill.show({ sessionId: "s1" })).toBeNull();
    for (const problem of [
      { fallback: { active: true } },
      { continuity: { interruptedCount: 1 } },
      { continuity: { directorFailure: { summary: "x" } } }
    ]) {
      Object.assign(env.host.state, { fallback: null, continuity: null }, problem);
      const shown = pill.show({ sessionId: "s1" });
      expect(shown.title).toBe(shown.label + " · " + env.host.t("pill.openStudio"));
    }
    pill.run({ sessionId: "s1" });
    expect(env.host.state).toMatchObject({ tab: "team", teamView: "overview" });
    chrome.refresh();
    chrome.dispose();
    expect(seen).toEqual({ refreshed: 1, disposed: 1, opened: 1 });
  });
});

describe("idle expiry redraw", () => {
  const setup = (data: () => Record<string, unknown>) => {
    const env = makeEnv();
    const controller = env.load("shell/studio-refresh.js").createRefreshController({
      state: env.host.state,
      rpc: { getState: async () => data() },
      svc: () => ({ Now: () => 1 }),
      t: env.host.t,
      fire: env.host.fire,
      ensureSession: () => undefined
    });
    const load = () => controller.refresh("s1", "", "", { silent: true, includeAssets: false });
    return { env, controller, load };
  };
  const sources: [string, () => Record<string, unknown>][] = [
    ["cooldown", () => ({ fallback: { active: false, coolingModels: [{ model: "a/one", untilMs: soon(60_000) }] } })],
    ["retry", () => ({ workerDetails: [{ id: "w", status: "running", retryUntil: soon(60_000) }] })]
  ];

  it.each(sources)("redraws once when an idle %s expires", async (_name, data) => {
    vi.useFakeTimers();
    try {
      const { env, controller, load } = setup(data);
      await load();
      expect(vi.getTimerCount()).toBe(1);
      const before = env.calls.fired;
      vi.advanceTimersByTime(59_000);
      expect(env.calls.fired).toBe(before);
      vi.advanceTimersByTime(2_000);
      expect(env.calls.fired).toBe(before + 1);
      expect(vi.getTimerCount()).toBe(0);
      controller.dispose();
    } finally { vi.useRealTimers(); }
  });

  it.each(["reset", "dispose"])("cancels the pending redraw on %s", async (action) => {
    vi.useFakeTimers();
    try {
      const { env, controller, load } = setup(sources[0]![1]);
      await load();
      const before = env.calls.fired;
      controller[action]();
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(120_000);
      expect(env.calls.fired).toBe(before);
    } finally { vi.useRealTimers(); }
  });
});

describe("snapshot security and locales", () => {
  it("redacts QA file paths and drops session ids", () => {
    const env = makeEnv({ workspaceRoot: "/ws" });
    const qa = () => ({ hashStatus: "verified", files: [{ path: "/ws/a.png", hashStatus: "match" }, { path: "/etc/passwd", hashStatus: "match" }, { path: "../x", hashStatus: "match" }] });
    env.host.state.assets = [{ path: "a.png", qa: qa(), raw: { qa: qa() } }];
    env.apply({
      continuity: {
        interruptedCount: 1, interruptedWorkers: [{ childSessionID: "secret-1", agent: "copywriter", reason: "r" }],
        completedWorkers: [{ childSessionID: "secret-2", agent: "art-director", reason: "d" }]
      },
      resourceGate: { heavy: { active: 0, queued: 0 }, krita: { active: 0, queued: 0 }, static: { active: 1 },
        activeWrites: [{ path: "a.png", sessionID: "secret-3", agent: "art-director", waitingCount: 2 }] }
    });
    const snap = env.load("shell/studio-snapshot.js").redactSnapshot(env.host.state);
    for (const proof of [snap.assets[0].qa, snap.assets[0].raw.qa]) expect(proof.files.map((row: any) => row.path)).toEqual(["a.png"]);
    expect(JSON.stringify(snap.continuity)).not.toContain("secret");
    expect(snap.continuity.interruptedWorkers[0]).toMatchObject({ agent: "copywriter", reason: "r" });
    expect(snap.resourceGate.activeWrites).toEqual([{ path: "a.png", agent: "art-director", waitingCount: 2 }]);
    expect(env.host.state.resourceGate.activeWrites[0].sessionID).toBe("secret-3");
  });

  it("keeps only workspace-relative paths and drops posters", () => {
    const env = makeEnv({ workspaceRoot: "/ws" });
    const poster = "data:image/jpeg;base64,/9j/AA==";
    env.host.state.assets = env.load("shell/studio-state.js").normalizeAssetRows(
      [{ path: "a.mp4", videoPosterDataUrl: poster, qa: { hashStatus: "verified", verdict: "pass", reportPath: "qa-report.json", files: [] } }], {});
    env.apply({
      continuity: {
        verifiedCount: 1, interruptedCount: 1,
        verifiedDeliverables: [{ path: "/ws/out/a.png" }, { path: "/etc/passwd" }],
        interruptedWorkers: [{ childSessionID: "c", agent: "x", reason: "lost /home/u/k", producedFiles: ["/ws/b.md", "/root/c"] }]
      },
      resourceGate: { heavy: { active: 0, queued: 0 }, krita: { active: 0, queued: 0 }, static: { active: 0 },
        activeWrites: [{ path: "/tmp/z", sessionID: "s", waitingCount: 0 }] }
    });
    expect(env.host.state.assets[0]).toMatchObject({ videoPosterDataUrl: poster, qa: { verdict: "pass", reportPath: "qa-report.json" } });
    const snap = env.load("shell/studio-snapshot.js").redactSnapshot(env.host.state);
    expect(snap.assets[0]).not.toHaveProperty("videoPosterDataUrl");
    expect(snap.continuity.verifiedDeliverables.map((row: any) => row.path)).toEqual(["out/a.png", ""]);
    expect(snap.continuity.interruptedWorkers[0]).toMatchObject({ reason: "lost [redacted]", producedFiles: ["b.md"] });
    expect(snap.resourceGate.activeWrites[0].path).toBe("");
  });

  it("keeps EN/TR parity and avoids the forbidden root", () => {
    expect(Object.keys(locale("tr")).sort()).toEqual(Object.keys(locale("en")).sort());
    const root = new RegExp(["ya", "rat"].join(""), "i");
    const files = (readdirSync(guiDir, { recursive: true }) as string[]).filter((name) => /\.(js|json|toml)$/.test(name));
    expect(files.filter((name) => root.test(readFileSync(join(guiDir, name), "utf8")))).toEqual([]);
  });
});
