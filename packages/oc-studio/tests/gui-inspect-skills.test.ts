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
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props?.key === key)[0];
const texts = (root: any): string[] => findAll(root, (node) => ["text", "badge", "button"].includes(node.kind)).map((node) => String(node.props.text ?? ""));

function makeEnv(state: Record<string, any> = {}, session: Record<string, any> = {}, locale = "en") {
  const ui = makeUi();
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(resolved)) return cache.get(resolved);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(resolved, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => (id === "@opencode/ui" ? ui : load(id, dirname(resolved)))
    }, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };
  const root: Record<string, any> = { id: "s1", busy: false, ...session };
  const sessions = { Get: (id: string) => (id === "s1" ? root : null), Routed: () => root, Open: () => [root] };
  let opened = "";
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", roles: [], directorId: "creative-director", ...state },
    t: (key: string, args?: Record<string, any>) =>
      String(locales[locale]![key] ?? key).replace(/\{\{(\w+)\}\}/g, (_: string, name: string) => String(args?.[name] ?? "")),
    fire: () => undefined,
    svc: (name: string) => (name === "Sessions" ? sessions : null)
  };
  host.openInspect = (target: any) => { opened = load("modules/instance-tabs.js").openInspectInstance(host, target); };
  const render = (width = 360) => load("modules/team-module.js").renderTeam({}, host, "s1", { width, contentWidth: width, isCompact: width < 380 });
  const spec = () => load("modules/instance-tabs.js").buildInspectPanelSpec(host, null, {});
  /** Presses the Inspect button of the first active row and renders the opened tab. */
  const inspect = (width = 360) => {
    byKey(render(width), "worker-inspect-0").props.onPress();
    return spec().render({}, { instance: opened, sessionId: "s1", width });
  };
  /** Presses the card body of the first active row and returns the inline inspector. */
  const select = (width = 360) => {
    byKey(render(width), "team-active-run-0").props.onPress();
    return byKey(render(width), "team-inspector");
  };
  return { host, root, load, render, spec, inspect, select };
}

/** A real studio host whose getState succeeds, so post-refresh pruning runs. */
function bootHost(session: Record<string, any>) {
  const { load } = makeEnv();
  const root: Record<string, any> = { id: "s1", directory: "/ws", ...session };
  const signal = () => ({ Version: () => 0, Fire: () => undefined, Connect: () => ({ Disconnect: () => undefined }) });
  const editor = () => ({ Text: () => "", SetText: () => undefined, Version: () => 0 });
  const services: Record<string, any> = {
    Server: { RpcAsync: async () => ({ ok: true, json: { output: { ok: true, workspaceRoot: "/ws", assets: [], workerDetails: [], rootLoadedSkills: ["oc-creative-direction"] } } }) },
    I18n: { T: (key: string) => key },
    System: { Now: () => 1000 },
    Toast: { Info: () => undefined, Error: () => undefined },
    Sessions: { Get: (id: string) => (id === "s1" ? root : null), Routed: () => root, Open: () => [root] }
  };
  const host = load("shell/studio-host.js").createHost({ CreateSignal: signal, CreateEditor: editor, GetService: (name: string) => services[name] || {} });
  host.ensureSession("s1", "/ws");
  return { host, root, load };
}

describe("primary agent selection across getState refreshes", () => {
  it("keeps the inline inspector open while busy and after the turn ends", async () => {
    const env = bootHost({ busy: true, agent: "build" });
    const selected = () => env.load("modules/team-inspector.js").selectedWorker(env.host, "s1");
    env.host.state.teamSelection = { kind: "worker", id: "s1" };
    await env.host.refresh("s1", "/ws");
    expect(env.host.state.refreshedAt).toBeGreaterThan(0);
    expect(env.host.state.stale).toBe(false);
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "s1" });
    expect(selected().status).toBe("running");

    env.root.busy = false;
    await env.host.refresh("s1", "/ws");
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "s1" });
    expect(selected().status).toBe("idle");
  });

  it("still prunes a vanished worker", async () => {
    const env = bootHost({ busy: true });
    env.host.state.teamSelection = { kind: "worker", id: "gone" };
    await env.host.refresh("s1", "/ws");
    expect(env.host.state.teamSelection).toBeNull();
  });
});

const UNRELATED = { kind: "preview", path: "deliverables/unrelated.png" };

describe("unrelated previews", () => {
  it("are not credited to a vanished worker", () => {
    const env = makeEnv({ workerDetails: [delegated()], activity: [UNRELATED] });
    env.inspect();
    env.host.state.workerDetails = [];
    const tree = env.spec().render({}, { instance: "worker:w1", sessionId: "s1" });
    expect(byKey(tree, "team-inspector-files")).toBeUndefined();
  });

  it("never match an empty worker id", () => {
    const { load } = makeEnv();
    const rows = load("modules/team-inspector-artifacts.js").activityFor({ activity: [UNRELATED] }, { id: "" });
    expect(rows).toHaveLength(0);
  });
});

describe("primary agent turn ending with the Inspect tab open", () => {
  const session = { busy: true, agent: "build", providerId: "go", modelId: "omega", variant: "high", title: "Plan the launch" };

  for (const [name, workerDetails] of [["no worker row", []], ["a finished root-owned row", [{ id: "s1", status: "completed", model: "go/old" }]]] as const) {
    it(`keeps skills, model, variant and task and turns idle with ${name}`, () => {
      const env = makeEnv({ rootLoadedSkills: ["oc-creative-direction"], workerDetails, activity: [UNRELATED] }, { ...session });
      expect(byKey(env.inspect(), "inspect-worker-status").props.text).toBe("running");
      env.root.busy = false;
      const tree = env.spec().render({}, { instance: "worker:s1", sessionId: "s1" });
      expect(byKey(tree, "inspect-worker-status").props.text).toBe("idle");
      const all = texts(tree);
      for (const expected of ["Loaded skills", "oc-creative-direction", "go/omega", "high", "Plan the launch"]) expect(all).toContain(expected);
      expect(byKey(tree, "team-inspector-files")).toBeUndefined();
      expect(all).not.toContain("Open Subagent");
      expect(byKey(env.render(), "team-active-run-0")).toBeUndefined();
      expect(byKey(env.render(), "team-donut-total").props.text).toBe("0");
    });
  }

  it("merges root skills into a listed root-owned row", () => {
    const env = makeEnv(
      { rootLoadedSkills: ["oc-creative-direction"], workerDetails: [{ id: "s1", status: "running", loadedSkills: ["oc-inkscape-core"] }] },
      { busy: true }
    );
    for (const tree of [env.select(), env.inspect()]) {
      for (const expected of ["oc-inkscape-core", "oc-creative-direction"]) expect(texts(tree)).toContain(expected);
    }
  });
});

const SKILLS = ["oc-art-direction-design", "oc-inkscape-core"];
const delegated = (extra: Record<string, any> = {}) => ({
  id: "w1", label: "Art Bot", roleId: "art-director", status: "running", model: "go/omega", variant: "high", effort: "deep",
  telemetryPhase: "tool", toolCount: 3, lastTool: "oc-inkscape_export", outputTokens: 1200, loadedSkills: SKILLS, ...extra
});

describe("Inspect tab of a delegated worker", () => {
  for (const [locale, heading] of [["en", "Loaded skills"], ["tr", "Yüklenen beceriler"]] as const) {
    it(`lists loaded skills and live details (${locale})`, () => {
      const tree = makeEnv({ workerDetails: [delegated()] }, {}, locale).inspect();
      expect(byKey(tree, "inspect-worker-scroll")).toBeTruthy();
      const all = texts(tree);
      for (const expected of [heading, ...SKILLS, "go/omega", "high", "deep", "oc-inkscape_export", "3", "1.2k"]) expect(all).toContain(expected);
      expect(byKey(tree, "team-inspector-phase")).toBeTruthy();
    });
  }

  it("follows the live row after the tab opened", () => {
    const env = makeEnv({ workerDetails: [delegated({ loadedSkills: [] })] });
    expect(texts(env.inspect())).not.toContain("Loaded skills");
    env.host.state.workerDetails = [delegated()];
    const tree = env.spec().render({}, { instance: "worker:w1", sessionId: "s1" });
    expect(texts(tree)).toContain("oc-inkscape-core");
  });

  it("falls back to the stored entry once the worker is gone", () => {
    const env = makeEnv({ workerDetails: [delegated()] });
    env.inspect();
    env.host.state.workerDetails = [];
    const tree = env.spec().render({}, { instance: "worker:w1", sessionId: "s1" });
    expect(byKey(tree, "inspect-worker-title").props.text).toBe("Art Bot");
    expect(texts(tree)).not.toContain("Loaded skills");
  });

  it("renders the same skills inline and in the tab at 320px", () => {
    const env = makeEnv({ workerDetails: [delegated({ loadedSkills: ["x".repeat(80)] })] });
    for (const tree of [env.select(320), env.inspect(320)]) {
      expect(byKey(tree, "team-inspector-skills").props).toMatchObject({ w: "full", minW: 0, clip: true });
      expect(byKey(tree, "team-inspector-skills-list").props).toMatchObject({ wrap: true, minW: 0 });
      expect(byKey(tree, "team-inspector-skill-0").props.text.length).toBeLessThanOrEqual(32);
    }
  });
});

describe("inspecting the busy primary agent", () => {
  for (const agent of ["creative-director", "build", "plan", "my-agent"]) {
    it(`shows ${agent} skills inline and in the tab without Open Subagent`, () => {
      const env = makeEnv(
        { rootLoadedSkills: ["oc-creative-direction"] },
        { busy: true, agent, providerId: "go", modelId: "omega", variant: "high", title: "Plan the launch" }
      );
      for (const tree of [env.select(), env.inspect()]) {
        const all = texts(tree);
        for (const expected of ["Loaded skills", "oc-creative-direction", "go/omega", "high", "Plan the launch"]) expect(all).toContain(expected);
        expect(all).not.toContain("Open Subagent");
      }
    });
  }

  it("prefers the live root over its finished root-owned row", () => {
    const env = makeEnv(
      { rootLoadedSkills: ["oc-creative-direction"], workerDetails: [{ id: "s1", roleId: "creative-director", status: "completed" }] },
      { busy: true }
    );
    for (const tree of [env.select(), env.inspect()]) expect(texts(tree)).toContain("oc-creative-direction");
  });
});

describe("rootLoadedSkills state", () => {
  it("starts empty, is sanitized and capped, and clears on session switch", () => {
    const { load } = makeEnv();
    const state = load("shell/rpc-helpers.js").createInitialState();
    expect([...state.rootLoadedSkills]).toEqual([]);
    const names = ["oc-\u202ecreative\u0007-direction", 7, "", ...Array.from({ length: 40 }, (_, i) => `skill-${i}`)];
    load("shell/studio-state.js").applyServerState(state, { rootLoadedSkills: names }, 1, (key: string) => key);
    expect(state.rootLoadedSkills).toHaveLength(24);
    expect(state.rootLoadedSkills[0]).toBe("oc-creative-direction");
    load("shell/studio-session-reset.js").resetSessionFields(state, {});
    expect([...state.rootLoadedSkills]).toEqual([]);
  });
});
