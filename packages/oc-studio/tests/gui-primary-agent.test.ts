import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const locales: Record<string, Record<string, string>> = {
  en: JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8")),
  tr: JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"))
};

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
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "loader", "virtualList", "canvas", "chart", "collapsible"]) ui[kind] = node(kind);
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
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props && node.props.key === key)[0];
const text = (root: any, key: string): any => byKey(root, key)?.props.text;
const rows = (root: any): any[] => findAll(root, (node) => /^team-active-run-\d+$/.test(String(node.props?.key)));

const USAGE = { stepCount: 2, inputTokens: 1200, outputTokens: 300, lastModel: "go/omega" };

function makeEnv(session: Record<string, any> = {}, state: Record<string, any> = {}, locale = "en") {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const root: Record<string, any> = { id: "s1", busy: false, ...session };
  const sessions = { Get: (id: string) => (id === "s1" ? root : null), Routed: () => root, Open: () => [root] };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", roles: [], directorId: "creative-director", ...state },
    t: (key: string, args?: Record<string, any>) =>
      String(locales[locale]![key] ?? key).replace(/\{\{(\w+)\}\}/g, (_: string, name: string) => String(args?.[name] ?? "")),
    fire: () => undefined,
    svc: (name: string) => (name === "Sessions" ? sessions : null)
  };
  const render = () => load("modules/team-module.js").renderTeam({}, host, "s1", { width: 360, contentWidth: 360 });
  const badge = () => {
    let tab: any;
    load("modules/team-module.js").registerTeamModule({ registerTab: (def: any) => { tab = def; } }, host);
    return tab.badge(host);
  };
  const graphRoot = () => load("modules/team-graph-model.js").buildRunGraph(host, host.state, "s1").nodes[0];
  return { host, root, load, render, badge, graphRoot };
}

const worker = (id: string, status: string, extra: Record<string, any> = {}) => ({ id, label: id, roleId: "copywriter", status, ...extra });

describe("root session state", () => {
  it("captures the native session fields of the primary agent", () => {
    const env = makeEnv({
      busy: true, agent: " build ", providerId: "go", modelId: "omega", variant: "high", title: "Fix export", created: 1_000, updated: 2_000
    });
    expect({ ...env.load("modules/team-data.js").rootStateOf(env.host, "s1") }).toEqual({
      id: "s1", busy: true, used: true, agent: "build", model: "go/omega", variant: "high",
      title: "Fix export", startedAt: ""
    });
  });

  it("does not lend the Director's model or variant to another agent", () => {
    const env = makeEnv({ busy: true, agent: "build" }, { appliedModel: "go/director", resolvedDirectorVariant: "high" });
    expect(env.load("modules/team-data.js").rootStateOf(env.host, "s1")).toMatchObject({ model: "", variant: "" });
    const tree = env.render();
    expect(byKey(tree, "worker-model-0")).toBeUndefined();
    expect(env.graphRoot()).toMatchObject({ model: "", variant: "" });
  });

  it("falls back to the director and the applied model", () => {
    const env = makeEnv({ created: 0 }, { appliedModel: "go/applied", resolvedDirectorVariant: "low", usage: USAGE });
    expect({ ...env.load("modules/team-data.js").rootStateOf(env.host, "s1") }).toEqual({
      id: "s1", busy: false, used: true, agent: "creative-director", model: "go/applied", variant: "low", title: "", startedAt: ""
    });
  });
});

describe("primary agent in the Overview", () => {
  it("leaves a sleeping Director out of the workers while keeping its token usage", () => {
    const env = makeEnv({ busy: false, agent: "creative-director" }, { usage: USAGE, refreshedAt: 1 });
    const tree = env.render();
    expect(rows(tree)).toEqual([]);
    expect(text(tree, "team-workers-count")).toBe("0 active");
    expect(text(tree, "team-donut-total")).toBe("0");
    expect(byKey(tree, "team-donut-count-running")?.props.text ?? "0").toBe("0");
    expect(byKey(tree, "team-usage-card")).toBeTruthy();
    const models = env.load("modules/team-model-telemetry.js").aggregate(env.host.state, env.load("modules/team-data.js").rootStateOf(env.host, "s1"), []);
    expect(models.map((row: any) => [row.model, row.input, row.output, row.running])).toEqual([["go/omega", 1200, 300, 0]]);
    expect(env.badge()).toBe("");
  });

  it("shows a busy Director as one active worker and drops it once idle", () => {
    const env = makeEnv({ busy: true, agent: "creative-director", title: "Plan the launch" });
    let tree = env.render();
    expect(text(tree, "team-workers-count")).toBe("1 active");
    expect(text(tree, "worker-label-0")).toBe("Creative Director");
    expect(text(tree, "team-donut-count-running")).toBe("1");
    expect(text(tree, "team-donut-total")).toBe("1");
    expect(env.badge()).toBe("1");

    env.root.busy = false;
    tree = env.render();
    expect(text(tree, "team-workers-count")).toBe("0 active");
    expect(rows(tree)).toEqual([]);
    expect(text(tree, "team-donut-total")).toBe("0");
    expect(env.badge()).toBe("");
  });

  it("uses the Turkish Director title", () => {
    expect(text(makeEnv({ busy: true }, {}, "tr").render(), "worker-label-0")).toBe("Kreatif Direktör");
  });

  for (const [agent, label] of [["build", "Build"], ["plan", "Plan"], ["my-agent", "my-agent"]] as const) {
    it(`lists a busy ${agent} primary agent with its model and drops it once idle`, () => {
      const env = makeEnv({ busy: true, agent, providerId: "go", modelId: "omega", variant: "high", title: "Fix export" });
      let tree = env.render();
      expect(text(tree, "team-workers-count")).toBe("1 active");
      expect(text(tree, "worker-label-0")).toBe(label);
      expect(text(tree, "worker-model-0")).toBe("omega · high");
      expect(text(tree, "worker-task-0")).toBe("Fix export");
      expect(text(tree, "team-donut-count-running")).toBe("1");

      env.root.busy = false;
      tree = env.render();
      expect(rows(tree)).toEqual([]);
      expect(text(tree, "team-donut-total")).toBe("0");
    });
  }

  it("offers Inspect but no subagent action on the root row", () => {
    const tree = makeEnv({ busy: true, agent: "build" }).render();
    expect(rows(tree)).toHaveLength(1);
    expect(rows(tree)[0].props.role).toBe("button");
    expect(text(tree, "worker-inspect-0")).toBe("Inspect");
    expect(byKey(tree, "worker-subagent-0")).toBeUndefined();
    expect(byKey(tree, "worker-telemetry-0")).toBeUndefined();
  });

  it("prepends the root row to delegated workers and matches the running count", () => {
    const env = makeEnv({ busy: true, agent: "build" }, { workerDetails: [worker("a", "running"), worker("b", "completed")] });
    const tree = env.render();
    expect(rows(tree).map((node) => node.props.label)).toEqual(["Build", "a"]);
    expect(text(tree, "team-workers-count")).toBe("2 active");
    expect(text(tree, "team-donut-count-running")).toBe("2");
    expect(text(tree, "team-donut-count-completed")).toBe("1");
    expect(text(tree, "team-donut-total")).toBe("3");
    expect(env.badge()).toBe("2");
  });

  it("does not duplicate a root session already listed as a worker", () => {
    const env = makeEnv({ busy: true }, { workerDetails: [worker("s1", "running")] });
    const tree = env.render();
    expect(rows(tree)).toHaveLength(1);
    expect(text(tree, "team-donut-total")).toBe("1");
    expect(env.badge()).toBe("1");
  });

  it("badges only active workers, not finished rows", () => {
    const env = makeEnv({}, { workerDetails: [worker("a", "completed"), worker("b", "completed")] });
    expect(env.badge()).toBe("");
  });
});

describe("root-owned worker rows", () => {
  const own = (status: string) => worker("s1", status, { roleId: "creative-director" });

  it("adds the live root row beside a finished root-owned row", () => {
    const env = makeEnv({ busy: true }, { workerDetails: [own("completed")] });
    const tree = env.render();
    expect(rows(tree).map((node) => node.props.label)).toEqual(["Creative Director"]);
    expect(text(tree, "team-donut-count-running")).toBe("1");
    expect(text(tree, "team-donut-count-completed")).toBe("1");
    expect(env.badge()).toBe("1");
  });

  for (const status of ["running", "completed"]) {
    it(`leaves a ${status} root-owned row out of every work count while idle`, () => {
      const env = makeEnv({ busy: false }, { workerDetails: [own(status)] });
      const tree = env.render();
      expect(rows(tree)).toEqual([]);
      expect(text(tree, "team-donut-total")).toBe("0");
      expect(env.badge()).toBe("");
      const graph = env.load("modules/team-graph-model.js").buildRunGraph(env.host, env.host.state, "s1");
      expect(graph.activeCount).toBe(0);
      expect(graph.nodes[0]).toMatchObject({ runningCount: 0, attemptCount: 0 });
    });
  }
});

describe("primary agent names", () => {
  const label = (agent: string, state: Record<string, any> = {}, locale = "en") =>
    text(makeEnv({ busy: true, agent }, state, locale).render(), "worker-label-0");

  it("ignores inherited object properties", () => {
    for (const agent of ["constructor", "toString", "__proto__"]) expect(label(agent)).toBe(agent);
  });

  it("uses the reported role label for a custom agent", () => {
    const roles = [{ id: "seo", label: "SEO Lead" }];
    expect(label("seo", { roles })).toBe("SEO Lead");
    expect(makeEnv({ agent: "seo" }, { roles }).graphRoot().label).toBe("SEO Lead");
  });

  it("names a renamed director as the director in both views", () => {
    expect(label("lead", { directorId: "lead" })).toBe("Creative Director");
    expect(label("lead", { directorId: "lead" }, "tr")).toBe("Kreatif Direktör");
    const state = { directorId: "lead", roles: [{ id: "lead", label: "Campaign Lead" }] };
    expect(label("lead", state)).toBe("Campaign Lead");
    expect(makeEnv({ agent: "lead" }, state).graphRoot().label).toBe("Campaign Lead");
  });
});

describe("Active workers overflow", () => {
  it("keeps every attention worker visible ahead of the busy root", () => {
    const stalled = ["a", "b", "c", "d"].map((id) => worker(id, "running", { health: "stalled" }));
    const tree = makeEnv({ busy: true, agent: "build" }, { workerDetails: stalled }).render();
    expect(rows(tree).map((node) => node.props.label)).toEqual(["a", "b", "c", "d"]);
    expect(text(tree, "team-workers-count")).toBe("5 active");
    expect(byKey(tree, "team-active-more")).toBeTruthy();
  });

  it("places the root after attention rows and before running ones", () => {
    const workerDetails = [worker("r", "running"), worker("a", "running", { health: "stalled" })];
    const tree = makeEnv({ busy: true, agent: "build" }, { workerDetails }).render();
    expect(rows(tree).map((node) => node.props.label)).toEqual(["a", "Build", "r"]);
  });
});

describe("primary agent in the run graph", () => {
  it("is not running while the root sleeps, even with a running child", () => {
    const env = makeEnv({ busy: false }, { workerDetails: [worker("a", "running")] });
    expect(env.graphRoot().phase).toBe("idle");
  });

  it("shows the same live model and variant as the Overview for a busy Director", () => {
    const env = makeEnv(
      { busy: true, providerId: "go", modelId: "live", variant: "max" },
      { appliedModel: "go/applied", resolvedDirectorVariant: "low", workerDetails: [worker("s1", "completed", { roleId: "creative-director", model: "go/old", variant: "high" })] }
    );
    expect(text(env.render(), "worker-model-0")).toBe("live · max");
    expect(env.graphRoot()).toMatchObject({ model: "go/live", variant: "max" });
  });

  it("falls back to the Director run, then to the applied model", () => {
    const run = worker("d", "completed", { roleId: "creative-director", model: "go/run", variant: "high" });
    const state = { appliedModel: "go/applied", resolvedDirectorVariant: "low" };
    expect(makeEnv({}, { ...state, workerDetails: [run] }).graphRoot()).toMatchObject({ model: "go/run", variant: "high" });
    expect(makeEnv({}, state).graphRoot()).toMatchObject({ model: "go/applied", variant: "low" });
  });

  for (const [agent, label] of [["build", "Build"], ["plan", "Plan"]] as const) {
    it(`names the root node after a ${agent} session`, () => {
      const env = makeEnv({ busy: true, agent, providerId: "go", modelId: "omega" }, { appliedModel: "go/director" });
      expect(env.graphRoot()).toMatchObject({ roleId: agent, label, phase: "running", model: "go/omega" });
      env.root.busy = false;
      expect(env.graphRoot()).toMatchObject({ roleId: agent, label });
      expect(env.graphRoot().phase).not.toBe("running");
    });
  }

  it("keeps the Director label for the director agent or none", () => {
    for (const agent of ["creative-director", "", undefined]) {
      expect(makeEnv({ agent }).graphRoot()).toMatchObject({ roleId: "creative-director", label: "Director" });
    }
    expect(makeEnv({ agent: "lead" }, { directorId: "lead" }).graphRoot()).toMatchObject({ roleId: "creative-director", label: "Director" });
  });

  it("never reports a sleeping root as running from its own stale row", () => {
    const env = makeEnv({ busy: false }, { workerDetails: [worker("s1", "running", { roleId: "creative-director" })] });
    expect(env.graphRoot().phase).not.toBe("running");
  });
});
