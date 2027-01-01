import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const strings: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));

function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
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

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({
    kind, props: props || {}, children: !children ? [] : Array.isArray(children) ? children : [children]
  });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "field", "tabs", "loader", "image", "video",
    "dropZone", "dragItem", "frame", "virtualList", "canvas", "chart", "collapsible", "table", "progressBar"]) ui[kind] = node(kind);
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
const keysOf = (node: any): string[] => findAll(node, () => true).map((entry) => entry.props?.key).filter(Boolean);

function makeEnv(state: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", refreshedAt: 1, roles: [], ...state },
    t: (key: string, params?: Record<string, unknown>) =>
      (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => String(params?.[name] ?? match)),
    fire: () => undefined,
    requestOpen: async () => ({ ok: true })
  };
  const layout = (width: number) => ({ width, contentWidth: width });
  const team = (width: number) => load("modules/team-module.js").renderTeam({}, host, "s1", layout(width));
  const queue = (width: number) => load("modules/team-queue.js").renderQueue(host, "s1", layout(width));
  const graph = (width: number) => load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", layout(width));
  const apply = (data: Record<string, unknown>) =>
    load("shell/studio-state.js").applyServerState(host.state, data, 1000, host.t, {});
  return { host, load, team, queue, graph, apply, layout };
}

const MODEL = "opencode-go/muse-ember-1.1";
const worker = (id: string, status: string, extra: Record<string, unknown> = {}) =>
  ({ id, roleId: "copywriter", label: id, status, model: MODEL, childSessionID: "c-" + id, ...extra });

describe("1. disclosure rows are visibly clickable", () => {
  const expectDisclosure = (tree: any, key: string, open: boolean) => {
    const head = byKey(tree, key + "-head");
    expect(head.props).toMatchObject({
      role: "button", focusable: true, cursor: "pointer", fill: "surface-2", border: "border-weak",
      hover: "surface-hover", px: 8, py: 6, radius: 8
    });
    expect(byKey(head, key + "-chevron").props.name).toBe(open ? "chevron-down" : "chevron-right");
    expect(findAll(tree, (node) => node.kind === "collapsible")).toEqual([]);
  };

  it("draws a chevron row for drawers and Team setup, and toggles the body", () => {
    const env = makeEnv();
    env.apply({ workerDetails: [worker("a", "completed", { inputTokens: 5 })] });
    for (const [key, body] of [["team-models", "team-models-body"], ["team-setup", "team-setup-body"]]) {
      let tree = env.team(360);
      expectDisclosure(tree, key, false);
      expect(byKey(tree, body)).toBeUndefined();
      byKey(tree, key + "-head").props.onPress();
      tree = env.team(360);
      expectDisclosure(tree, key, true);
      expect(byKey(tree, body).props).toMatchObject({ w: "full", minW: 0 });
    }
  });
});

describe("2. per-model telemetry names", () => {
  const open = (width: number, extra: Record<string, unknown> = {}) => {
    const env = makeEnv({ teamSections: { models: true }, ...extra });
    env.apply({
      usage: { stepCount: 1, inputTokens: 50, outputTokens: 5, lastModel: MODEL },
      workerDetails: [worker("a", "completed", { inputTokens: 100 })]
    });
    return { env, tree: () => env.team(width) };
  };
  const session = "session|" + MODEL;

  it("strips the provider, marks the root row and keeps the full id in help", () => {
    const { tree } = open(900);
    const rows = [byKey(tree(), "team-models-card-0"), byKey(tree(), "team-models-card-1")];
    expect(byKey(rows[0], "team-models-card-0-name").props).toMatchObject({ text: "muse-ember-1.1", truncate: true });
    expect(byKey(rows[1], "team-models-card-1-name").props.text).toBe("muse-ember-1.1 · This session");
    expect(rows[0].props.help).toBe(MODEL);
    expect(rows[1].props.help).toBe(MODEL + " · This session");
  });

  it("shows all seven fields in a head row and four KPI columns on wide panes, with no table", () => {
    const tree = open(900).tree();
    expect(byKey(tree, "team-models-table")).toBeUndefined();
    const card = byKey(byKey(tree, "team-models-list"), "team-models-card-0");
    const head = card.children[0];
    const kpis = byKey(card, "team-models-card-0-kpis");
    expect(head.kind).toBe("row");
    expect(head.props).toMatchObject({ justify: "between", align: "center", gap: 8, w: "full", minW: 0 });
    expect(byKey(head, "team-models-card-0-name-box").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(byKey(head, "team-models-card-0-name").props).not.toHaveProperty("w");
    expect(byKey(head, "team-models-card-0-status").props).toMatchObject({ text: "Finished", shrink: false });
    expect(byKey(head, "team-models-card-0-runs").props).toMatchObject({ text: "1 run", shrink: false });
    expect(kpis.props).toMatchObject({ cols: 4, w: "full", minW: 0, clip: true });
    expect(["input", "output", "ttft", "tps"].map((id) => byKey(kpis, `team-models-card-0-${id}-value`).props.text))
      .toEqual(["100", "—", "—", "—"]);
  });

  it("presents rows as toggles with an accent border when picked", () => {
    const { env, tree } = open(900);
    const row = () => byKey(tree(), "team-models-card-1");
    expect(row().props).toMatchObject({ role: "button", focusable: true, hover: "surface-hover", fill: "surface-2", border: "border-weak" });
    row().props.onPress();
    expect(env.host.state.selectedTelemetryModel).toBe(session);
    expect(row().props).toMatchObject({ fill: "surface-selected", border: "accent" });
  });

  it("uses the same short name on narrow cards", () => {
    const { tree } = open(360);
    const card = byKey(tree(), "team-models-card-0");
    expect(byKey(card, "team-models-card-0-name").props.text).toBe("muse-ember-1.1");
    expect(card.props).toMatchObject({ help: MODEL, hover: "surface-hover" });
  });
});

describe("3. narrow status queue", () => {
  const finished = () => ({ workerDetails: [worker("a", "completed")] });
  const active = (tree: any) => ["running", "review", "attention", "done"]
    .filter((lane) => byKey(tree, "team-queue-lane-" + lane)?.props.fill === "surface-selected");

  it("wraps all four lanes so none is cut off", () => {
    const env = makeEnv(finished());
    const tree = env.queue(320);
    const switcher = byKey(tree, "team-queue-tabs");
    expect(switcher.props).toMatchObject({ wrap: true, gap: 4, w: "full", minW: 0 });
    expect(switcher.children.map((node: any) => node.props.key))
      .toEqual(["running", "review", "attention", "done"].map((lane) => "team-queue-lane-" + lane));
    expect(byKey(tree, "team-queue-lane-done-count").props.text).toBe("1");
    expect(byKey(tree, "team-queue-lane-done").props).toMatchObject({ role: "button", focusable: true });
  });

  it("opens on the first non-empty lane and keeps a pressed one", () => {
    for (const unset of [undefined, "", "running"]) {
      expect(active(makeEnv({ ...finished(), teamQueueLane: unset }).queue(320))).toEqual(["done"]);
    }
    const env = makeEnv(finished());
    byKey(env.queue(320), "team-queue-lane-running").props.onPress();
    expect(active(env.queue(320))).toEqual(["running"]);
    env.host.state.sessionId = "s2";
    expect(active(env.queue(320))).toEqual(["done"]);
  });

  it("prefers running, then attention, then review", () => {
    const review = worker("r", "active", { roleId: "brand-guardian" });
    const failed = worker("f", "failed");
    expect(active(makeEnv({ workerDetails: [failed, review, worker("x", "running")] }).queue(320))).toEqual(["running"]);
    expect(active(makeEnv({ workerDetails: [failed, review] }).queue(320))).toEqual(["attention"]);
    expect(active(makeEnv({ workerDetails: [review, worker("d", "completed")] }).queue(320))).toEqual(["review"]);
    expect(active(makeEnv({ workerDetails: [] }).queue(320))).toEqual(["running"]);
  });

  it("applies the same default to the wider pill tabs without writing state", () => {
    const env = makeEnv(finished());
    expect(byKey(env.queue(600), "team-queue-tabs").props.value).toBe("done");
    expect(env.host.state.teamQueueLane).toBeUndefined();
  });
});

describe("3b. explicit lane pick across resets", () => {
  const activeLane = (tree: any) => ["running", "review", "attention", "done"]
    .filter((lane) => byKey(tree, "team-queue-lane-" + lane)?.props.fill === "surface-selected");

  it("keeps a pressed Running lane through s1 -> s2 -> s1", () => {
    const env = makeEnv({ workerDetails: [worker("a", "completed")] });
    const ui = env.load("shell/team-ui-state.js");
    byKey(env.queue(320), "team-queue-lane-running").props.onPress();
    const saved = ui.snapshotTeamUiState(env.host.state);

    ui.resetTeamUiState(env.host.state);
    env.host.state.sessionId = "s2";
    expect(env.host.state.teamQueueLanePicked).toBe("");
    expect(activeLane(env.queue(320))).toEqual(["done"]);

    ui.resetTeamUiState(env.host.state);
    env.host.state.sessionId = "s1";
    expect(ui.restoreTeamUiState(env.host.state, saved)).toBe(true);
    expect(activeLane(env.queue(320))).toEqual(["running"]);
  });

  it("clears the pick on the +N more jump", () => {
    const env = makeEnv({ workerDetails: ["a", "b", "c", "d", "e"].map((id) => worker(id, "running")) });
    byKey(env.queue(320), "team-queue-lane-done").props.onPress();
    byKey(env.team(360), "team-active-more").props.onPress();
    expect(env.host.state).toMatchObject({ teamView: "queue", teamQueueLane: "running", teamQueueLanePicked: "" });
    expect(activeLane(env.queue(320))).toEqual(["running"]);
  });
});

describe("2b. full model ids", () => {
  const FAST = "openai/gpt-5";
  const open = (extra: Record<string, unknown> = {}) => {
    const env = makeEnv({ teamSections: { models: true }, ...extra });
    env.apply({
      usage: { stepCount: 1, inputTokens: 50, outputTokens: 5, lastModel: MODEL, avgTtftMs: 900, avgTps: 40 },
      workerDetails: [worker("a", "completed", { model: FAST, inputTokens: 100, ttftMs: 100, tps: 90 })]
    });
    return env;
  };

  it("puts provider/model in the highlight line tooltips", () => {
    const tree = open().team(900);
    for (const key of ["team-models-fastest", "team-models-quickest"]) {
      expect(byKey(tree, key).props.help).toBe(FAST);
      expect(byKey(tree, key).props.text).toContain("gpt-5");
      expect(byKey(tree, key).props.text).not.toContain("openai/");
    }
  });

  it("puts provider/model in the picked-model line tooltip", () => {
    const tree = open({ selectedTelemetryModel: "session|" + MODEL }).team(900);
    expect(byKey(tree, "team-usage-model").props)
      .toMatchObject({ text: "muse-ember-1.1 · This session", help: MODEL + " · This session" });
  });

  it("puts provider/model on chart markers", () => {
    const marker = byKey(open({ teamModelView: "chart" }).team(900), "team-models-marker-0");
    expect(marker.props.help.startsWith(FAST + " · ")).toBe(true);
    expect(marker.props.label).toBe(marker.props.help);
  });
});

describe("4. narrow preview header", () => {
  const assets = [{ path: "a.md", kind: "document" }, { path: "b.md", kind: "document" }];
  const render = (width: number) => {
    const env = makeEnv({ previewPath: "a.md", assets });
    return env.load("modules/preview-module.js").renderPreview({}, env.host, "s1", env.layout(width));
  };

  it("splits title and navigation into two rows below 460px", () => {
    const header = byKey(render(375), "preview-header");
    expect(header.kind).toBe("col");
    const [title, nav] = header.children;
    expect(keysOf(title)).toContain("preview-back");
    expect(keysOf(title)).toContain("preview-heading");
    expect(keysOf(title)).not.toContain("preview-prev");
    expect(nav.props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    for (const key of ["preview-prev", "preview-nav-counter", "preview-next"]) expect(keysOf(nav)).toContain(key);
  });

  it("keeps one row from 460px", () => {
    const header = byKey(render(460), "preview-header");
    expect(header.kind).toBe("row");
    expect(keysOf(header)).toContain("preview-next");
  });
});

describe("5. live editor hints wrap", () => {
  it("wraps the description and keeps the status badge whole", () => {
    const env = makeEnv({
      toolsBarOpen: true,
      toolSurfaces: [{ id: "hyperframes", title: "HyperFrames Studio", status: "stopped", launchable: false, detail: "" }]
    });
    const tree = env.load("modules/tools-bar.js").renderToolsBar({}, env.host, "s1", { width: 340 });
    expect(byKey(tree, "tool-detail-hyperframes").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(byKey(tree, "tool-status-hyperframes").props.shrink).toBe(false);
    expect(byKey(tree, "tool-title-box-hyperframes").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
  });
});

describe("6. narrow model usage tiles", () => {
  const card = (width: number) => {
    const env = makeEnv();
    env.apply({ usage: { stepCount: 1, inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, avgTtftMs: 200, avgTps: 40 } });
    return byKey(env.team(width), "team-usage-card");
  };

  it("leaves no half-empty row: cache read takes the full width", () => {
    const tree = card(320);
    const tokens = byKey(tree, "team-usage-tokens");
    expect(tokens.props.cols).toBe(2);
    expect(tokens.children).toHaveLength(2);
    expect(byKey(tree, "team-usage-speed").props.cols).toBe(2);
    expect(tree.children.map((node: any) => node?.props.key).filter(Boolean))
      .toEqual(["team-usage-head", "team-usage-tokens", "team-usage-speed", "team-usage-cache", "team-usage-model-box", "team-models"]);
    expect(byKey(tree, "team-usage-model").props.text).toBe("All models (1)");
    expect(byKey(tree, "team-usage-cache").props.w).toBe("full");
  });

  it("keeps the 3 + 2 layout on wider panes", () => {
    const tree = card(600);
    expect(byKey(tree, "team-usage-tokens").props.cols).toBe(3);
    expect(byKey(tree, "team-usage-tokens").children).toHaveLength(3);
  });
});

describe("7. graph node model names", () => {
  const node = (width: number) => {
    const env = makeEnv({ workerDetails: [worker("a", "completed", { roleId: "art-director", label: "Art Lead" })] });
    return byKey(env.graph(width), "team-graph-node-art-director");
  };

  it("drops the provider prefix and keeps the full id in help", () => {
    expect(byKey(node(900), "team-graph-model-art-director").props)
      .toMatchObject({ text: "muse-ember-1.1", help: MODEL, label: MODEL });
  });

  it("gives the model its own line on narrow cards", () => {
    const card = node(340);
    expect(card.props.w).toBeLessThan(168);
    expect(keysOf(byKey(card, "team-graph-node-art-director-meta"))).not.toContain("team-graph-model-art-director");
    expect(keysOf(byKey(card, "team-graph-node-art-director-model-row"))).toContain("team-graph-model-art-director");
    expect(byKey(card, "team-graph-node-art-director-worker")).toBeUndefined();
  });
});

describe("8. graph node cards never clip effort or status (Turkish)", () => {
  const tr: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
  // card width -> pane width; 123 is the band grid, 168 and 200 are the layered columns.
  const SIZES = [[123, 320], [168, 640], [200, 960]] as const;

  const open = (pane: number, state: Record<string, any>, scale = 1) => {
    const env = makeEnv({ ...state, ...(pane >= 560 ? { teamGraphCamera: { scale, x: 0, y: 0 } } : {}) });
    env.host.t = (key: string, params?: Record<string, unknown>) =>
      (tr[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => String(params?.[name] ?? match));
    return env.graph(pane);
  };
  const done = (extra: Record<string, unknown> = {}) => ({
    workerDetails: [worker("a", "completed", { roleId: "art-director", label: "Art Lead", variant: "high", ...extra })]
  });
  const busyDirector = () => ({
    appliedModel: MODEL, resolvedDirectorVariant: "max",
    workerDetails: [worker("a", "running"), worker("b", "running", { roleId: "art-director" })]
  });
  const rowsOf = (card: any) => card.children as any[];
  const rowWith = (card: any, key: string) => rowsOf(card).findIndex((row) => keysOf(row).includes(key));
  // Badges are about 18pt tall, single text lines about 14pt.
  const heightOf = (card: any) => rowsOf(card).reduce((sum, row) => sum + (findAll(row, (n) => n.kind === "badge").length ? 18 : 14), 0)
    + card.props.gap * (rowsOf(card).length - 1) + card.props.pad * 2;

  const expectSplit = (card: any, id: string) => {
    const key = "team-graph-node-" + id;
    const status = rowWith(card, key + "-status");
    const model = rowWith(card, "team-graph-model-" + id);
    const effort = rowWith(card, "team-graph-variant-" + id);
    expect(status).toBeGreaterThanOrEqual(0);
    expect(model).toBeGreaterThan(status);
    expect(effort).toBe(model);
    expect(byKey(card, key + "-model-box").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(keysOf(byKey(card, key + "-model-box"))).toContain("team-graph-model-" + id);
    expect(byKey(card, "team-graph-variant-" + id).props.shrink).toBe(false);
    for (const row of rowsOf(card)) expect(row.props).toMatchObject({ w: "full", minW: 0 });
    expect(card.props).toMatchObject({ minW: 0, clip: true });
    expect(heightOf(card)).toBeLessThanOrEqual(card.props.h);
  };

  it.each(SIZES)("keeps a completed worker's effort beside the model at %ipt", (width, pane) => {
    const card = byKey(open(pane, done()), "team-graph-node-art-director");
    expect(card.props.w).toBe(width);
    expectSplit(card, "art-director");
    expect(byKey(card, "team-graph-node-art-director-status").props.text).toBe("Tamamlandı");
    expect(byKey(card, "team-graph-variant-art-director").props.text).toBe("high");
  });

  it.each(SIZES)("keeps a busy Director's status, model, effort and active count at %ipt", (width, pane) => {
    const card = byKey(open(pane, busyDirector()), "team-graph-node-director");
    expect(card.props.w).toBe(width);
    expectSplit(card, "director");
    expect(byKey(card, "team-graph-variant-director").props.text).toBe("max");
    expect(byKey(card, "team-graph-active-summary").props.text).toBe("2 aktif");
    expect(byKey(card, "team-graph-active-summary-box").props).toMatchObject({ shrink: true, minW: 0, clip: true });
  });

  it.each(SIZES)("drops the redundant status icon only below 168pt (%ipt)", (width, pane) => {
    const status = byKey(open(pane, done()), "team-graph-node-art-director-status");
    expect(Boolean(status.props.icon)).toBe(width >= 168);
  });

  it.each(SIZES)("moves effort off the status row without a model at %ipt", (_width, pane) => {
    const card = byKey(open(pane, done({ model: "" })), "team-graph-node-art-director");
    const status = rowWith(card, "team-graph-node-art-director-status");
    expect(rowWith(card, "team-graph-variant-art-director")).toBeGreaterThan(status);
    expect(byKey(card, "team-graph-variant-art-director").props.shrink).toBe(false);
    expect(heightOf(card)).toBeLessThanOrEqual(card.props.h);
  });

  it.each([[640, 53.2], [960, 58.8]])("fits a zoomed-out custom role with 2 concurrent runs (%ipt pane, %fpt card)", (pane, height) => {
    const run = (id: string) => worker(id, "running", { roleId: "sound-designer", label: "Sound Lead", variant: "high" });
    const card = byKey(open(pane, { workerDetails: [run("a"), run("b")] }, 0.7), "team-graph-node-custom-0");
    expect(card.props.h).toBeCloseTo(height);
    expect(byKey(card, "team-graph-running-custom-0")).toMatchObject({ kind: "text", props: { text: "2×", shrink: false, help: "2 aktif" } });
    expect(byKey(card, "team-graph-node-custom-0-role")).toMatchObject({ kind: "text", props: { text: "sound-designer", truncate: true } });
    expect(byKey(card, "team-graph-node-custom-0-role-box").props).toMatchObject({ shrink: true, minW: 0, clip: true });
    expect(findAll(card, (node) => node.kind === "badge")).toEqual([]);
    expect(heightOf(card)).toBeLessThanOrEqual(card.props.h);
  });

  it.each([[640, 0.7], [640, 0.85], [960, 0.7], [960, 0.8]])("fits every row in a zoomed-out card (%ipt pane, %f)", (pane, scale) => {
    for (const [state, id] of [[done(), "art-director"], [busyDirector(), "director"]] as const) {
      const card = byKey(open(pane, state, scale), "team-graph-node-" + id);
      for (const key of ["team-graph-node-" + id + "-status", "team-graph-model-" + id, "team-graph-variant-" + id]) {
        expect(byKey(card, key)).toBeTruthy();
      }
      expect(byKey(card, "team-graph-variant-" + id).props.shrink).toBe(false);
      expect(heightOf(card)).toBeLessThanOrEqual(card.props.h);
    }
  });
});
