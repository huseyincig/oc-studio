import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name + ".json"), "utf8"));

function loadGui(path: string, ui: unknown, cache: Map<string, unknown>): any {
  if (cache.has(path)) return cache.get(path);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(path, "utf8"), {
    module: mod, exports: mod.exports,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(resolve(dirname(path), id), ui, cache))
  }, { filename: path });
  cache.set(path, mod.exports);
  return mod.exports;
}

// No tabs/scroll/grid on purpose: calling an unexpected primitive fails the test.
function makeUi(): any {
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...props, text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...props, name }, children: [] })
  };
  for (const kind of ["badge", "row", "col", "box", "button"]) {
    ui[kind] = (props: any, children?: any) => ({ kind, props, children: children || [] });
  }
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];

const LONG = "2026-12-25-very-long-client-campaign-name-final";
const PLAIN = "2026-12-26-beta";
const IDS = ["all", "__brand__", LONG, PLAIN];
const NARROW = { width: 340, isCompact: true };
const WIDE = { width: 520, isCompact: false };

function setup(overrides: Record<string, unknown> = {}, translations: Record<string, string> = {}) {
  const scope = loadGui(join(guiDir, "shell", "project-scope.js"), makeUi(), new Map());
  const calls = { fired: 0, switched: [] as unknown[][], opened: [] as unknown[] };
  const state: any = {
    sessionId: "s1", activeProject: LONG,
    projects: [{ id: LONG, hasBrief: true, assetCount: 7 }, { id: PLAIN, hasBrief: false, assetCount: 0 }],
    ...overrides
  };
  const host: any = {
    state,
    t: (key: string) => translations[key] ?? key,
    fire: () => { calls.fired += 1; },
    setActiveProject: async (...args: unknown[]) => { calls.switched.push(args); },
    requestOpen: async (request: unknown) => { calls.opened.push(request); }
  };
  const render = (layout: unknown) => scope.renderProjectBar(host, state, "s1", "/ws", layout);
  return { host, state, calls, render };
}

const bodies = (tree: any) => ["studio-project-strip", "studio-project-list", "studio-project-grid"].filter((key) => byKey(tree, key));
const badgeTexts = (tree: any) => findAll(tree, (n) => n.kind === "badge" && n.props.key !== "studio-project-active-badge").map((n) => n.props.text);

describe("Project Scope selector", () => {
  it("renders nothing without projects in the All scope", () => {
    expect(setup({ activeProject: "all", projects: [] }).render(NARROW)).toBeNull();
  });

  it("defaults to a single-row horizontal strip on narrow panels", () => {
    const tree = setup().render(NARROW);
    expect(bodies(tree)).toEqual(["studio-project-strip"]);
    const strip = byKey(tree, "studio-project-strip");
    expect(strip.props).toMatchObject({ scrollX: true, dragAxis: "x", w: "full", minW: 0, clip: true });
    expect(strip.props.wrap).toBeUndefined();
    expect(strip.children.map((n: any) => n.props.key)).toEqual(IDS.map((id) => "studio-project-item-" + id));
    expect(strip.children.map((n: any) => n.props.selected)).toEqual([false, false, true, false]);
    for (const pill of strip.children) expect(pill.props).toMatchObject({ role: "button", focusable: true, cursor: "pointer", shrink: false });
    expect(byKey(tree, "studio-project-item-" + LONG).props).toMatchObject({ fill: "accent-subtle", border: "accent", label: LONG, help: LONG });
    expect(byKey(tree, "studio-project-item-label-" + LONG).props.text).toBe("2026-12-25-ver…gn-name-final");
    expect(badgeTexts(tree)).toEqual(["7", "0"]);
  });

  it("lists full names in a height-capped column when expanded on narrow panels", () => {
    const tree = setup({ projectScopeExpanded: true }).render(NARROW);
    expect(bodies(tree)).toEqual(["studio-project-list"]);
    const list = byKey(tree, "studio-project-list");
    expect(list.props).toMatchObject({ scrollY: true, maxH: 220, w: "full", minW: 0, clip: true });
    expect(list.children).toHaveLength(IDS.length);
    for (const row of list.children) expect(row.props).toMatchObject({ role: "button", focusable: true, w: "full", minW: 0, clip: true, shrink: false });
    expect(byKey(tree, "studio-project-row-label-" + LONG + "-box").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(byKey(tree, "studio-project-row-label-" + LONG).props).toMatchObject({ text: LONG, truncate: true, help: LONG });
    expect(badgeTexts(tree)).toEqual(["7", "0"]);
  });

  it("defaults to a 2-column card grid on wide panels with real metadata only", () => {
    const tree = setup().render(WIDE);
    expect(bodies(tree)).toEqual(["studio-project-grid"]);
    const grid = byKey(tree, "studio-project-grid");
    expect(grid.props).toMatchObject({ cols: 2, gap: 6, w: "full", minW: 0, clip: true, scrollY: true, maxH: 240 });
    expect(grid.children).toHaveLength(IDS.length);
    for (const tile of grid.children) expect(tile.props).toMatchObject({ role: "button", focusable: true, w: "full", minW: 0, clip: true, radius: 8, pad: 8 });
    expect(byKey(tree, "studio-project-tile-label-" + LONG).props).toMatchObject({ text: LONG, truncate: true });
    expect(byKey(tree, "studio-project-tile-brief-" + LONG)).toBeTruthy();
    expect(byKey(tree, "studio-project-tile-brief-" + PLAIN)).toBeUndefined();
    expect(byKey(tree, "studio-project-tile-count-all")).toBeUndefined();
    expect(badgeTexts(tree)).toEqual(["7", "0"]);
  });

  it.each([[459, false, "studio-project-strip"], [460, false, "studio-project-grid"], [520, true, "studio-project-strip"]])(
    "picks the default mode at width %i (compact %s)", (width, isCompact, key) => {
      expect(bodies(setup().render({ width, isCompact }))).toEqual([key]);
    });

  it.each([["narrow", NARROW, "studio-project-list"], ["wide", WIDE, "studio-project-grid"]])(
    "toggles between the strip and the expanded %s view without writing state during render", (_name, layout, expanded) => {
      const env = setup();
      let tree = env.render(layout);
      expect(env.state.projectScopeExpanded).toBeUndefined();
      expect(env.calls.fired).toBe(0);
      for (let press = 1; press <= 2; press += 1) {
        const wasExpanded = !byKey(tree, "studio-project-strip");
        const toggle = byKey(tree, "studio-project-scope-toggle").props;
        expect(toggle).toMatchObject({ size: "small", variant: "ghost", shrink: false, icon: wasExpanded ? "chevron-down" : "chevron-right", text: wasExpanded ? "Collapse" : "Expand" });
        toggle.onPress();
        expect(env.state.projectScopeExpanded).toBe(!wasExpanded);
        expect(env.calls.fired).toBe(press);
        tree = env.render(layout);
        expect(bodies(tree)).toEqual([wasExpanded ? "studio-project-strip" : expanded]);
      }
    });

  it.each([
    ["strip", NARROW, false, "studio-project-item-"],
    ["list", NARROW, true, "studio-project-row-"],
    ["grid", WIDE, true, "studio-project-tile-"]
  ])("switches projects from the %s through host.setActiveProject", (_name, layout, projectScopeExpanded, prefix) => {
    const env = setup({ projectScopeExpanded });
    const tree = env.render(layout);
    byKey(tree, prefix + LONG).props.onPress();
    byKey(tree, prefix + PLAIN).props.onPress();
    expect(env.calls.switched).toEqual([[PLAIN, "s1", "/ws"]]);
  });

  it("pins the active project after the fixed scopes in the strip only", () => {
    const projects = ["alpha", "beta", "gamma"].map((id) => ({ id }));
    const ids = ["all", "__brand__", "alpha", "beta", "gamma"];
    const order = (tree: any, key: string) => byKey(tree, key).children.map((n: any) => n.props.label);
    const labels = (list: string[]) => list.map((id) => (id === "all" ? "All" : id === "__brand__" ? "Brand & Shared" : id));
    const env = setup({ activeProject: "gamma", projects });
    expect(order(env.render(NARROW), "studio-project-strip")).toEqual(labels(["all", "__brand__", "gamma", "alpha", "beta"]));
    const grid = env.render(WIDE);
    expect(order(grid, "studio-project-grid")).toEqual(labels(ids));
    env.state.projectScopeExpanded = true;
    const list = env.render(NARROW);
    expect(order(list, "studio-project-list")).toEqual(labels(ids));
    for (const [tree, key] of [[grid, "studio-project-grid"], [list, "studio-project-list"]] as const) {
      expect(byKey(tree, key).children.map((n: any) => n.props.selected)).toEqual([false, false, false, false, true]);
    }
    env.state.projectScopeExpanded = false;
    for (const activeProject of ["all", "__brand__"]) {
      env.state.activeProject = activeProject;
      expect(order(env.render(NARROW), "studio-project-strip")).toEqual(labels(ids));
    }
  });

  it("falls back to local state when the host cannot switch projects", () => {
    const env = setup();
    delete env.host.setActiveProject;
    byKey(env.render(NARROW), "studio-project-item-__brand__").props.onPress();
    expect(env.state.activeProject).toBe("__brand__");
    expect(env.calls.fired).toBe(1);
  });

  it("offers the brief only for an active project that has one", async () => {
    const env = setup();
    await byKey(env.render(NARROW), "studio-project-open-brief").props.onPress();
    expect(env.calls.opened).toEqual([{ sessionId: "s1", path: "projects/" + LONG + "/brief.md", mode: "studio" }]);
    env.state.activeProject = PLAIN;
    expect(byKey(env.render(NARROW), "studio-project-open-brief")).toBeUndefined();
  });

  it("keeps EN and TR locale keys identical and translates the toggle", () => {
    const en = locale("en");
    const tr = locale("tr");
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const [translations, expand, collapse] of [[en, "Expand", "Collapse"], [tr, "Genişlet", "Daralt"]] as const) {
      expect(byKey(setup({}, translations).render(NARROW), "studio-project-scope-toggle").props.text).toBe(expand);
      expect(byKey(setup({}, translations).render(WIDE), "studio-project-scope-toggle").props.text).toBe(collapse);
    }
  });
});
