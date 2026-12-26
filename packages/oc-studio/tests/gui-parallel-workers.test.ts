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
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props?.key === key)[0];
const textsOf = (root: any, pattern: RegExp): string[] =>
  findAll(root, (node) => pattern.test(String(node.props?.key))).map((node) => node.props.text);

function makeEnv(state: Record<string, any>) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", roles: [{ id: "art-director", label: "Art Director" }], ...state },
    t: (key: string) => key,
    fire: () => undefined,
    openInspect: () => undefined,
    openSubagentSession: () => undefined
  };
  const layout = { width: 640, contentWidth: 640, height: 700 };
  return {
    host,
    load,
    team: () => load("modules/team-module.js").renderTeam({}, host, "s1", layout),
    graph: () => load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", layout),
    timeline: () => load("modules/team-trajectory.js").renderTrajectory(host, "s1", layout)
  };
}

const art = (n: number, extra: Record<string, any> = {}) => ({
  id: "w-art-" + n, label: "Art Director", roleId: "art-director", status: "running",
  taskSummary: `C${n} carousel`, startedAt: `2026-12-26T09:0${n}:00Z`, ...extra
});
const seat = (name: string) => ({
  id: "w-seat-" + name, label: "Seat " + name, roleId: "creative-lab-seat", status: "running",
  seatLabel: "Seat " + name, seatRound: "ideation", taskSummary: "Pitch a route", startedAt: "2026-12-26T09:05:00Z"
});
const EXPECTED = [1, 2, 3].map((n) => `Art Director · C${n} carousel`);

describe("parallel same-role workers", () => {
  it("counts three running art-directors on one graph node", () => {
    const env = makeEnv({ workerDetails: [1, 2, 3].map((n) => art(n)) });
    const graph = env.load("modules/team-graph-model.js").buildRunGraph(env.host, env.host.state, "s1");
    expect(graph.nodes.find((node: any) => node.key === "art-director")).toMatchObject({ runningCount: 3, attemptCount: 3 });
    expect(graph.activeCount).toBe(3);
  });

  it.each([["normal", 1], ["dense", 0.5]])("shows the 3× active badge in the %s graph view", (view, scale) => {
    const env = makeEnv({ workerDetails: [1, 2, 3].map((n) => art(n)), teamGraphCamera: { scale, x: 0, y: 0 } });
    const tree = env.graph();
    expect(byKey(tree, "team-graph-running-art-director").props).toMatchObject({ text: "3×", variant: "accent", label: "3 active" });
    // The attempts badge would repeat the same number.
    expect(byKey(tree, "team-graph-attempts-art-director")).toBeUndefined();
    expect(Boolean(byKey(tree, "team-graph-node-art-director-worker"))).toBe(view === "normal");
  });

  it("shows no active badge for a single running worker among finished attempts", () => {
    const env = makeEnv({ workerDetails: [art(1), art(2, { status: "completed" })] });
    const tree = env.graph();
    expect(byKey(tree, "team-graph-running-art-director")).toBeUndefined();
    expect(byKey(tree, "team-graph-attempts-art-director").props.text).toBe("2×");
  });

  it.each(["Art Director", "art-director"])("tells the rows apart on Overview when the worker label is %j", (label) => {
    const env = makeEnv({ workerDetails: [...[1, 2, 3].map((n) => art(n, { label })), seat("A")] });
    expect(textsOf(env.team(), /^worker-label-\d+$/)).toEqual([...EXPECTED, "Seat A"]);
  });

  it("tells the spans and rendered rows apart on Timeline without renaming Lab seats", () => {
    const env = makeEnv({
      workerDetails: [...[1, 2, 3].map((n) => art(n)), seat("A"), seat("B")],
      refreshedAt: Date.parse("2026-12-26T09:10:00Z")
    });
    const spans = env.load("modules/team-trajectory.js").collectSpans(env.host.state, env.host, "s1");
    const art3 = spans.filter((span: any) => span.roleId === "art-director");
    expect(Array.from(art3, (span: any) => span.displayLabel)).toEqual(EXPECTED);
    expect(Array.from(art3, (span: any) => span.label)).toEqual(Array(3).fill("Art Director"));
    expect(textsOf(env.timeline(), /^team-trajectory-label-text-/)).toEqual([...EXPECTED, "Seat A", "Seat B"]);
  });
});
