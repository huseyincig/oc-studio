import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  const sandbox: Record<string, unknown> = {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  };
  runInNewContext(readFileSync(resolved, "utf8"), sandbox, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: string, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) }),
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "divider", "tabs", "loader", "box", "virtualList", "canvas"]) {
    ui[kind] = node(kind);
  }
  return ui;
}

function loader() {
  const overrides = { "@opencode/ui": makeUi(), "@opencode/plugin": { defineWindow: (factory: any) => factory } };
  const cache = new Map<string, unknown>();
  return (entry: string) => loadGui(entry, overrides, cache);
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) root.forEach((entry) => findAll(entry, predicate, out));
  else if (root && typeof root === "object") {
    if (predicate(root)) out.push(root);
    findAll(root.children, predicate, out);
  }
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props?.key === key)[0];

const GATE = {
  heavy: { active: 0, queued: 0, limit: 2 },
  krita: { active: 0, queued: 0, limit: 1 },
  static: { active: 0, limit: 3 },
};
const PENDING = {
  heavy: { active: 0, queued: 0 },
  krita: { active: 0, queued: 0, limit: 1 },
  static: { active: 0 },
};

describe("normalizeResourceGate", () => {
  const { normalizeResourceGate } = loader()("shell/studio-state.js");

  it.each([
    ["missing", undefined],
    ["null", null],
    ["a string", "busy"],
    ["a number", 3],
    ["an empty object", {}],
    ["a missing pool", { heavy: GATE.heavy, krita: GATE.krita }],
    ["a non-object pool", { ...GATE, krita: 1 }],
    ["a non-numeric active", { ...GATE, heavy: { active: "1", queued: 0 } }],
    ["a NaN active", { ...GATE, static: { active: Number.NaN } }],
    ["a missing queued", { ...GATE, heavy: { active: 1 } }],
  ])("returns null for %s", (_name, raw) => {
    expect(normalizeResourceGate(raw)).toBeNull();
  });

  it("clamps negative and fractional counts to non-negative integers", () => {
    expect(normalizeResourceGate({
      heavy: { active: -2, queued: -1, limit: -4 },
      krita: { active: 1.9, queued: 2.5, limit: 1 },
      static: { active: -0.5, limit: 3.7 },
    })).toEqual({
      heavy: { active: 0, queued: 0, limit: 0 },
      krita: { active: 1, queued: 2, limit: 1 },
      static: { active: 0, limit: 3 },
    });
  });

  it("keeps a pending limit as null", () => {
    expect(normalizeResourceGate(PENDING)).toEqual({
      heavy: { active: 0, queued: 0, limit: null },
      krita: { active: 0, queued: 0, limit: 1 },
      static: { active: 0, limit: null },
    });
  });
});

describe("Resource Gate grid", () => {
  const load = loader();
  const grid = load("modules/team-resource-grid.js");
  const team = load("modules/team-module.js");
  const { normalizeResourceGate } = load("shell/studio-state.js");

  const makeHost = (raw?: unknown) => ({
    state: {
      sessionId: "s1", activeProject: "all", roles: [], workerDetails: [], activeWorkers: [], activity: [],
      ...(raw === undefined ? {} : { resourceGate: normalizeResourceGate(raw) }),
    } as Record<string, unknown>,
    t: (key: string) => key,
    fire: () => undefined,
  });
  const renderTeam = (raw: unknown, width: number) =>
    team.renderTeam({}, makeHost(raw), "s1", { width, contentWidth: width, height: 600, isCompact: true });
  const value = (tree: any, id: string) => byKey(tree, `team-gate-${id}-value`).props.text;

  it.each([undefined, null])("renders nothing when the gate is %s", (raw) => {
    expect(grid.render(makeHost(raw))).toBeNull();
    const tree = team.renderTeam({}, makeHost(raw), "s1", { width: 320, height: 600 });
    expect(findAll(tree, (node) => String(node.props?.key).startsWith("team-gate"))).toEqual([]);
  });

  it.each([320, 440])("renders four shrinkable tiles in a %ipx sidebar", (width) => {
    const tree = renderTeam(GATE, width);
    const card = byKey(tree, "team-gate-card");
    for (const id of ["heavy", "krita", "static", "queue"]) {
      const tile = byKey(card, `team-gate-${id}`);
      expect(tile.props).toMatchObject({ w: "full", minW: 0, clip: true, border: "border-weak" });
      expect(byKey(tile, `team-gate-${id}-value-row`).props).toMatchObject({ w: "full", minW: 0, clip: true });
    }
    expect(card.props).toMatchObject({ w: "full", minW: 0, clip: true });
    for (const key of ["team-gate-row-jobs", "team-gate-row-queue"]) {
      expect(byKey(card, key).props).toMatchObject({ cols: 2, w: "full", minW: 0, clip: true });
    }
    const boxes = findAll(card, (node) => node.kind === "col" || node.kind === "row" || node.kind === "box");
    expect(boxes.filter((node) => node.props.minW !== 0)).toEqual([]);
    expect([value(card, "heavy"), value(card, "krita"), value(card, "static"), value(card, "queue")])
      .toEqual(["0 / 2", "0 / 1", "0 / 3", "0"]);
    expect(byKey(card, "team-gate-queue").props.help).toBe("Queue: Idle");
    expect(findAll(card, (node) => node.kind === "icon")).toEqual([]);
  });

  it.each([320, 440])("shows a dash for pending limits at %ipx", (width) => {
    const tree = renderTeam(PENDING, width);
    expect(value(tree, "heavy")).toBe("0 / –");
    expect(value(tree, "static")).toBe("0 / –");
    expect(value(tree, "krita")).toBe("0 / 1");
  });

  it.each([320, 440])("warns about queued and over-limit jobs at %ipx", (width) => {
    const tree = renderTeam({
      heavy: { active: 3, queued: 2, limit: 2 },
      krita: { active: 1, queued: 1, limit: 1 },
      static: { active: 4, limit: 3 },
    }, width);
    expect(value(tree, "queue")).toBe("3 waiting");
    for (const id of ["heavy", "static", "queue"]) {
      expect(byKey(tree, `team-gate-${id}-warning`)?.props.name).toBe("warning");
      expect(byKey(tree, `team-gate-${id}`).props.border).toBe("accent");
    }
    expect(byKey(tree, "team-gate-krita-warning")).toBeUndefined();
    expect(byKey(tree, "team-gate-krita").props.border).toBe("accent");
  });
});

describe("resourceGate.updated event", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes state without scanning assets", async () => {
    const listeners: Array<(event: unknown) => void> = [];
    const signal = () => ({ Version: () => 0, Fire: () => undefined, Connect: () => ({ Disconnect: () => undefined }) });
    const calls: string[] = [];
    let gate: unknown = GATE;
    const services: Record<string, unknown> = {
      Server: {
        Connected: signal(),
        IsLive: () => true,
        OnEvent: (prefix: string) => prefix !== "rpc.oc-studio." ? signal() : {
          Connect: (listener: (event: unknown) => void) => {
            listeners.push(listener);
            return { Disconnect: () => undefined };
          },
        },
        RpcAsync: async (_id: string, method: string) => {
          calls.push(method);
          return { ok: true, json: method === "getState" ? { effortMode: "auto", resourceGate: gate } : { assets: [] } };
        },
      },
      Sessions: { Routed: () => ({ id: "s1", directory: "/ws", serverId: "" }), RoutedChanged: signal(), Get: () => null },
      I18n: { T: (key: string) => key, Changed: signal() },
      System: { Now: () => 1000 },
      Workspace: { FileChanged: signal(), ReadFileAsync: async () => ({ text: "" }), PickFileAsync: async () => [] },
    };
    const panel: any = {};
    let host: any;
    const ctx = {
      BindHotState: () => undefined,
      AddPanel: (spec: any) => {
        if (spec.id === "studio") Object.assign(panel, spec);
        return { Refresh: () => undefined };
      },
      AddComposerPill: () => ({ Refresh: () => undefined }),
      AddSlot: () => ({ Refresh: () => undefined }),
      AddCommand: () => undefined,
      AddSettingsPage: () => undefined,
      AddMcpTool: () => undefined,
      Disposing: signal(),
      CreateSignal: signal,
      CreateEditor: () => ({ Text: () => "", SetText: () => undefined, Version: () => 0 }),
      GetService: (name: string) => services[name] || {},
    };
    // Fake timers first: each loaded module captures setTimeout when it is evaluated.
    vi.useFakeTimers();
    const load = loader();
    const studioHost = load("studio-host.js");
    const createHost = studioHost.createHost;
    studioHost.createHost = (...args: unknown[]) => (host = createHost(...args));
    load("init.js")(ctx);
    panel.onFocus({ sessionId: "s1", directory: "/ws" });
    await vi.advanceTimersByTimeAsync(500);
    const emit = async (name: string) => {
      calls.length = 0;
      for (const listener of listeners) listener({ type: `rpc.oc-studio.${name}`, data: { sessionID: "" } });
      await vi.advanceTimersByTimeAsync(500);
    };

    gate = { ...GATE, heavy: { active: 2, queued: 1, limit: 2 } };
    await emit("resourceGate.updated");
    expect(calls).toContain("getState");
    expect(calls).not.toContain("listAssets");
    expect(host.state.resourceGate.heavy).toEqual({ active: 2, queued: 1, limit: 2 });

    // Control: the same harness does scan assets for a state change.
    await emit("state.updated");
    expect(calls).toContain("listAssets");
  });

  it("clears resourceGate in createInitialState and resetSessionFields so stale counters never leak", () => {
    const load = loader();
    const { createInitialState } = load("rpc-helpers.js");
    const { resetSessionFields } = load("shell/studio-session-reset.js");
    const grid = load("modules/team-resource-grid.js");
    const state = createInitialState();
    expect(state.resourceGate).toBeNull();
    state.resourceGate = { ...GATE };
    resetSessionFields(state);
    expect(state.resourceGate).toBeNull();
    expect(grid.render({ state, t: (key: string) => key, fire: () => undefined })).toBeNull();
  });
});
