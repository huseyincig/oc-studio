import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name + ".json"), "utf8"));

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
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "loader", "virtualList", "canvas", "chart", "collapsible", "table", "progressBar"]) ui[kind] = node(kind);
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
  const calls = { fired: 0 };
  const strings = locale(lang);
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", refreshedAt: 1, roles: [], ...state },
    t: (key: string, params?: Record<string, unknown>) =>
      (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => String(params?.[name] ?? match)),
    fire: () => { calls.fired += 1; },
    openInspect: () => undefined, openSubagentSession: () => undefined
  };
  const render = (width = 360) => load("modules/team-module.js").renderTeam({}, host, "s1", { width, contentWidth: width });
  const apply = (data: Record<string, unknown>) =>
    load("shell/studio-state.js").applyServerState(host.state, data, 1000, host.t, {});
  return { host, load, calls, render, apply };
}

/** Model cards as display strings; the run count comes from the run badge. */
const modelRows = (tree: any): any[] => findAll(tree, (node) => /^team-models-card-\d+$/.test(String(node.props?.key)))
  .map((card) => ({
    node: card, model: textOf(card, card.props.key + "-name"), runs: /\d+/.exec(textOf(card, card.props.key + "-runs") ?? "")![0]
  }));
const pressRow = (tree: any, model: string) => modelRows(tree).find((row) => row.model === model).node.props.onPress();

const usage = { stepCount: 1, inputTokens: 1000, outputTokens: 100, cacheReadTokens: 10, lastModel: "m/root", avgTtftMs: 300, avgTps: 30 };
const worker = (id: string, model: string, extra: Record<string, unknown> = {}) =>
  ({ id, roleId: "copywriter", label: id, status: "running", model, childSessionID: "c-" + id, ...extra });
const workers = [
  worker("a", "m/a", { inputTokens: 2000, outputTokens: 200, cacheReadTokens: 500, ttftMs: 100, tps: 90 }),
  worker("b", "m/b", { inputTokens: 3000, outputTokens: 300, cacheReadTokens: 700, ttftMs: 500, tps: 60 })
];
// A reused child session reports cumulative figures and must count once.
const reused = worker("a2", "m/a", { childSessionID: "c-a", inputTokens: 2000, outputTokens: 200, cacheReadTokens: 500 });
const boxes = (tree: any) => ["input", "output", "cache", "ttft", "tps"].map((id) => textOf(tree, `team-usage-${id}-value`));

describe("model usage totals and per-model pick", () => {
  const env = (lang = "en", width = 360) => {
    const made = makeEnv({ teamSections: { models: true } }, lang);
    made.apply({ usage, workerDetails: [...workers, reused] });
    return { ...made, tree: () => made.render(width) };
  };

  it("shows all models' totals and averages by default", () => {
    const { tree } = env();
    expect(boxes(tree())).toEqual(["6k", "600", "1.2k", "300 ms", "60 tok/s"]);
    expect(textOf(tree(), "team-usage-model")).toBe("All models (3)");
    expect(textOf(env("tr").tree(), "team-usage-model")).toBe("Tüm modeller (3)");
  });

  it("narrows to the pressed model card and toggles back", () => {
    const { tree, host, calls } = env();
    byKey(tree(), "team-models-card-0").props.onPress();
    expect(host.state.selectedTelemetryModel).toBe("m/a|");
    expect(boxes(tree())).toEqual(["2k", "200", "500", "100 ms", "90 tok/s"]);
    expect(textOf(tree(), "team-usage-model")).toBe("a");
    expect(byKey(tree(), "team-models-card-0").props).toMatchObject({ fill: "surface-selected", border: "accent" });
    byKey(tree(), "team-models-card-0").props.onPress();
    expect(host.state.selectedTelemetryModel).toBe("");
    expect(calls.fired).toBe(2);
    byKey(tree(), "team-models-card-1").props.onPress();
    byKey(tree(), "team-usage-model-clear").props.onPress();
    expect(host.state.selectedTelemetryModel).toBe("");
  });

  it("uses row selection on the wide table", () => {
    const { tree, host } = env("en", 800);
    pressRow(tree(), "b");
    expect(host.state.selectedTelemetryModel).toBe("m/b|");
    expect(modelRows(tree()).find((row) => row.model === "b").node.props.fill).toBe("surface-selected");
    pressRow(tree(), "b");
    expect(host.state.selectedTelemetryModel).toBe("");
  });

  it("ignores a pick that is no longer listed and resets it with session and project", () => {
    const { tree, host, load } = env();
    host.state.selectedTelemetryModel = "gone|";
    expect(textOf(tree(), "team-usage-model")).toBe("All models (3)");
    const ui = load("shell/team-ui-state.js");
    for (const reset of [ui.resetProjectTeamUiState, ui.resetTeamUiState]) {
      host.state.selectedTelemetryModel = "m/a|";
      reset(host.state);
      expect(host.state.selectedTelemetryModel).toBe("");
    }
  });

  it("falls back to the session cache figure when no row reports one", () => {
    const made = makeEnv();
    made.apply({ usage: { stepCount: 0, cacheReadTokens: 40 }, workerDetails: [worker("a", "m/a", { inputTokens: 5 })] });
    expect(textOf(made.render(), "team-usage-cache-value")).toBe("40");
  });
});

describe("per-model telemetry sources", () => {
  const toggled = (env: ReturnType<typeof makeEnv>, model: string, id: string, all: string) => {
    pressRow(env.render(), model);
    expect(env.host.state.selectedTelemetryModel).toBe(id);
    pressRow(env.render(), model);
    expect(env.host.state.selectedTelemetryModel).toBe("");
    expect(textOf(env.render(), "team-usage-model")).toBe(all);
  };

  it("lists a measured Director before any worker exists", () => {
    const env = makeEnv({ teamSections: { models: true } });
    env.apply({ usage });
    const aggregate = env.load("modules/team-model-telemetry.js").aggregate;
    expect(aggregate(env.host.state).map((row: any) => row.id)).toEqual(["session|m/root"]);
    const tree = env.render();
    expect(textOf(tree, "team-models-title")).toBe("Per-model telemetry");
    expect(textOf(tree, "team-usage-model")).toBe("All models (1)");
    expect(boxes(tree)).toEqual(["1k", "100", "10", "300 ms", "30 tok/s"]);
    toggled(env, "root · This session", "session|m/root", "All models (1)");

    env.apply({ usage: { stepCount: 1, lastModel: "m/root" } });
    expect(aggregate(env.host.state)).toHaveLength(0);
    expect(byKey(env.render(), "team-models")).toBeUndefined();
  });

  it("lists measured Creative Lab seats without counting them as workers", () => {
    const env = makeEnv({ teamSections: { models: true } });
    const seat = (id: string, model: string) =>
      worker(id, model, { roleId: "creative-lab-seat", status: "completed", inputTokens: 700, outputTokens: 70 });
    env.apply({
      workerDetails: [workers[0], seat("live", "m/live")],
      councilSeats: [seat("live", "m/live"), seat("restored", "m/restored")]
    });
    const tree = env.render();
    expect(modelRows(tree).map((row: any) => [row.model, row.runs])).toEqual([["a", "1"], ["live", "1"], ["restored", "1"]]);
    expect(textOf(tree, "team-donut-total")).toBe("1");
    pressRow(tree, "restored");
    expect(textOf(env.render(), "team-usage-input-value")).toBe("700");
    pressRow(env.render(), "restored");
    toggled(env, "restored", "m/restored|", "All models (3)");
    expect(textOf(env.render(), "team-donut-total")).toBe("1");
  });
});

describe("Inspector", () => {
  const skills = ["oc-brand", "", 7, ...Array.from({ length: 30 }, (_, i) => "skill-" + i)];

  it("keeps bounded loaded skills and lists them as badges", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "a" } });
    const row = worker("a", "m/a", { loadedSkills: skills, cacheReadTokens: 12 });
    env.apply({ workerDetails: [row], workerHistory: [{ ...row, id: "h" }] });
    for (const list of [env.host.state.workerDetails, env.host.state.workerHistory]) {
      expect(list[0].cacheReadTokens).toBe(12);
      expect(list[0].loadedSkills).toHaveLength(24);
      expect(list[0].loadedSkills.slice(0, 2)).toEqual(["oc-brand", "skill-0"]);
    }
    const tree = env.render();
    expect(textOf(tree, "team-inspector-skills-label")).toBe("Loaded skills");
    expect(byKey(tree, "team-inspector-skills-list").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(byKey(tree, "team-inspector-skill-0").props).toMatchObject({ text: "oc-brand", variant: "subtle" });
    expect(byKey(tree, "team-inspector-inspect")).toBeUndefined();
  });

  it("omits the skills block when none were loaded", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "a" } });
    env.apply({ workerDetails: [worker("a", "m/a")] });
    expect(byKey(env.render(), "team-inspector-skills")).toBeUndefined();
  });

  it("sits right under Active workers on stacked panes", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "a" } });
    env.apply({ workerDetails: [worker("a", "m/a")] });
    const keys = byKey(env.render(440), "team-overview").children.filter(Boolean).map((node: any) => node.props.key);
    expect(keys.indexOf("team-inspector")).toBe(keys.indexOf("team-workers-col") + 1);
  });

  it("closes when the view changes, not when it is re-selected", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "a" } });
    const change = (value: string) => byKey(env.render(), "team-view-row").children[0].props.onChange({ value });
    change("overview");
    expect(env.host.state.teamSelection).not.toBeNull();
    change("queue");
    expect(env.host.state).toMatchObject({ teamView: "queue", teamSelection: null });
  });
});

describe("view switcher breakpoints", () => {
  it("shows icons below 460px, text below 640px and both from 640px", () => {
    const env = makeEnv();
    const props = (width: number) => env.load("modules/team-cards.js").viewSwitcher(env.host, env.host.state, { width }).props;
    expect(props(459)).toMatchObject({ w: "full", showLabels: false });
    for (const width of [460, 639]) {
      expect(props(width)).toMatchObject({ w: "full", showLabels: true });
      expect(props(width).items.every((item: any) => !item.icon)).toBe(true);
    }
    expect(props(640).w).toBeUndefined();
    expect(props(640).items.every((item: any) => item.icon)).toBe(true);
    expect(props(640).items.find((item: any) => item.id === "lab").icon).toBe("flask");
  });

  it("translates the Motion Designer role", () => {
    expect(locale("tr")["role.motionDesigner"]).toBe("Hareket Tasarımcısı");
    expect(Object.keys(locale("tr")).sort()).toEqual(Object.keys(locale("en")).sort());
  });
});

describe("view transitions", () => {
  it("clears the Inspector selection when +N more opens the queue", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w0" } });
    env.apply({ workerDetails: Array.from({ length: 8 }, (_, i) => worker("w" + i, "m/a", { status: "running" })) });
    byKey(env.render(), "team-active-more").props.onPress();
    expect(env.host.state).toMatchObject({ teamView: "queue", teamSelection: null });
  });
});

describe("runs, donut total and All models stay consistent", () => {
  // An idle root keeps its token row but is not counted as work by the donut.
  const check = (env: ReturnType<typeof makeEnv>, idleRootRuns = 0) => {
    const tree = env.render(800);
    const table = modelRows(tree);
    expect(textOf(tree, "team-donut-total")).toBe(String(table.reduce((sum: number, row: any) => sum + Number(row.runs), 0) - idleRootRuns));
    return { tree, table };
  };
  const measuredWorker = worker("a", "m/a", { inputTokens: 100, outputTokens: 10 });

  it("counts a busy root that has no usage yet", () => {
    const env = makeEnv({ teamSections: { models: true }, rootBusy: true });
    env.apply({ workerDetails: [measuredWorker] });
    const { table } = check(env);
    expect(table.map((row: any) => row.model)).toEqual(["Unknown model · This session", "a"]);
  });

  it("groups a worker without a model under the localized unknown entry", () => {
    const env = makeEnv({ teamSections: { models: true } }, "tr");
    env.apply({ workerDetails: [measuredWorker, worker("n", "", { inputTokens: 5 })] });
    const { tree, table } = check(env);
    expect(table.map((row: any) => row.model)).toContain("Bilinmeyen model");
    pressRow(tree, "Bilinmeyen model");
    expect(textOf(env.render(800), "team-usage-input-value")).toBe("5");
    pressRow(env.render(800), "Bilinmeyen model");
    expect(env.host.state.selectedTelemetryModel).toBe("");
  });

  it("includes root tokens reported without a model", () => {
    const env = makeEnv({ teamSections: { models: true } });
    env.apply({ usage: { stepCount: 1, inputTokens: 900, outputTokens: 90 }, workerDetails: [measuredWorker] });
    const { tree } = check(env, 1);
    expect(textOf(tree, "team-usage-input-value")).toBe("1k");
    expect(textOf(tree, "team-usage-output-value")).toBe("100");
  });
});

describe("loaded skill sanitizing", () => {
  const raw = ["\u202eoc-\u0007brand\u200b", " oc-brand ", "x".repeat(120), "\u0000\ufeff", ...Array.from({ length: 40 }, (_, i) => "s" + i)];

  it("strips control characters, dedupes and bounds names from both sources", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "a" } });
    env.apply({ workerDetails: [worker("a", "m/a", { loadedSkills: raw })] });
    const data = env.load("modules/team-data.js");
    for (const list of [env.host.state.workerDetails[0].loadedSkills, data.mergeWorkers({ workerDetails: [worker("b", "m/a", { loadedSkills: raw })] })[0].loadedSkills]) {
      expect(list).toHaveLength(24);
      expect(list.slice(0, 2)).toEqual(["oc-brand", "x".repeat(80)]);
    }
    expect(byKey(env.render(), "team-inspector-skill-0").props.help).toBe("oc-brand");
    expect(byKey(env.render(), "team-inspector-skill-24")).toBeUndefined();
  });

  it("never reads the raw row from the inspector", () => {
    const env = makeEnv();
    const tree = env.load("modules/team-inspector.js").renderInspector(env.host,
      { id: "a", label: "a", loadedSkills: [], raw: { loadedSkills: ["\u202eevil"] } }, { sessionId: "s1" });
    expect(byKey(tree, "team-inspector-skills")).toBeUndefined();
  });
});

describe("status strip", () => {
  const strip = (data: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const env = makeEnv();
    env.apply(data);
    Object.assign(env.host.state, extra);
    let provide: (target: any) => any[] = () => [];
    env.load("modules/team-module.js").registerTeamModule({
      registerTab: () => undefined, registerStatusProvider: (def: any) => { provide = def.provide; }
    }, env.host);
    return provide(env.host).map((item) => item.id);
  };

  it("stays empty while healthy, including with active workers", () => {
    expect(strip({})).toEqual([]);
    expect(strip({
      workerDetails: [worker("a", "m/a")],
      toolHealth: { configLoaded: 1, mcpServers: [{ name: "oc-gimp", status: "connected" }, { name: "oc-krita", status: "disabled" }] }
    })).toEqual([]);
  });

  it("drops an interruption once a newer run replaced it", () => {
    const at = (minute: number) => `2026-12-27T10:0${minute}:00Z`;
    const lost = worker("old", "m/a", { status: "interrupted", health: "interrupted", startedAt: at(1), taskSummary: "Write hero" });
    const next = (extra: Record<string, unknown>) => worker("new", "m/a", { status: "completed", startedAt: at(2), childSessionID: "c-new", ...extra });
    const sameSession = next({ childSessionID: "c-old" });
    const sameTask = next({ taskSummary: "Write hero" });
    for (const replacement of [sameSession, sameTask, { ...sameTask, status: "running" }]) {
      expect(strip({ workerDetails: [], workerHistory: [replacement, lost] })).toEqual([]);
    }
    for (const unrelated of [next({ taskSummary: "Other" }), { ...sameTask, startedAt: at(0) }, { ...sameTask, status: "failed" }]) {
      expect(strip({ workerHistory: [unrelated, lost] })).toEqual(["team-attention"]);
    }
  });

  it("reports stale data, stuck workers and failing servers", () => {
    expect(strip({}, { stale: true })).toEqual(["team-stale"]);
    for (const health of ["stalled", "loop_detected", "interrupted"]) {
      expect(strip({ workerDetails: [worker("a", "m/a", { health })] })).toEqual(["team-attention"]);
    }
    expect(strip({ toolHealth: { configLoaded: 1, mcpServers: [{ name: "oc-gimp", status: "failed" }] } })).toEqual(["team-mcp-warning"]);
  });
});
