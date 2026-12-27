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
    const rows = [byKey(tree(), "team-models-row-0"), byKey(tree(), "team-models-row-1")];
    expect(byKey(rows[0], "team-models-row-0-model").props).toMatchObject({ text: "muse-ember-1.1", truncate: true });
    expect(byKey(rows[1], "team-models-row-1-model").props.text).toBe("muse-ember-1.1 · This session");
    expect(rows[0].props.help).toBe(MODEL);
    expect(rows[1].props.help).toBe(MODEL + " · This session");
    expect(byKey(rows[0], "team-models-row-0-model-box").props).toMatchObject({ grow: 1, minW: 0 });
    for (const column of ["runs", "input", "output", "ttft", "tps", "status"]) {
      const cell = byKey(rows[0], `team-models-row-0-${column}-box`).props;
      expect(cell.grow).toBe(0);
      expect(cell.w).toBeLessThanOrEqual(80);
    }
  });

  // In Rune a `w: "full"` text in a row cell takes the whole row and pushes its siblings off screen.
  it("keeps the model cell from pushing the numeric columns off the row", () => {
    const tree = open(900).tree();
    for (const row of ["team-models-head", "team-models-row-0"]) {
      const model = byKey(tree, row + "-model").props;
      expect(model.truncate).toBe(true);
      expect(model).not.toHaveProperty("w");
      expect(model).not.toHaveProperty("wrap");
      expect(byKey(tree, row + "-model-box").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
      for (const column of ["runs", "input", "output", "ttft", "tps", "status"]) {
        const cell = byKey(tree, `${row}-${column}-box`).props;
        expect(cell.shrink).toBe(false);
        expect(typeof cell.w).toBe("number");
        expect(byKey(tree, `${row}-${column}`).props.truncate).toBe(true);
        expect(byKey(tree, `${row}-${column}`).props).not.toHaveProperty("w");
      }
    }
  });

  it("presents rows as toggles with an accent border when picked", () => {
    const { env, tree } = open(900);
    const row = () => byKey(tree(), "team-models-row-1");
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

describe("2b. Turkish column widths and full model ids", () => {
  const FAST = "openai/gpt-5";
  const open = (extra: Record<string, unknown> = {}) => {
    const env = makeEnv({ teamSections: { models: true }, ...extra });
    env.apply({
      usage: { stepCount: 1, inputTokens: 50, outputTokens: 5, lastModel: MODEL, avgTtftMs: 900, avgTps: 40 },
      workerDetails: [worker("a", "completed", { model: FAST, inputTokens: 100, ttftMs: 100, tps: 90 })]
    });
    return env;
  };

  it("leaves room for the Turkish Runs and Status text", () => {
    const tree = open().team(900);
    for (const row of ["team-models-head", "team-models-row-0"]) {
      expect(byKey(tree, row + "-runs-box").props.w).toBe(50);
      expect(byKey(tree, row + "-status-box").props.w).toBe(80);
      expect(byKey(tree, row + "-model-box").props).toMatchObject({ grow: 1, minW: 0 });
    }
  });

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
      .toEqual(["team-usage-head", "team-usage-tokens", "team-usage-speed", "team-usage-cache"]);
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
