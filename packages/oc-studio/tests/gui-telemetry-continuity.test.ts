import { readFileSync, readdirSync } from "node:fs";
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
  const placed = new WeakSet<object>();
  const place = (children: any) => {
    const list = !children ? [] : Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child && typeof child === "object" && "kind" in child) {
        if (placed.has(child)) throw new Error("a node can only be placed once");
        placed.add(child);
      }
    }
    return list;
  };
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: place(children) });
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
const textOf = (root: any, key: string): string | undefined => byKey(root, key)?.props.text;
const newKeys = (root: any): any[] =>
  findAll(root, (node) => /^(team-(usage|fallback|cooling|continuity|status-stack)|worker-usage)/.test(String(node.props?.key || "")));

function makeEnv(state: Record<string, any> = {}, lang = "en") {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const calls = { fired: 0, effects: 0 };
  const effect = () => { calls.effects += 1; };
  const strings = locale(lang);
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", refreshedAt: 1, roles: [{ id: "copywriter", label: "Copywriter" }], ...state },
    t: (key: string) => strings[key] ?? key,
    fire: () => { calls.fired += 1; },
    requestOpen: effect, refresh: effect, openInspect: effect, openSubagentSession: effect
  };
  const render = (width = 360) => load("modules/team-module.js").renderTeam({}, host, "s1", { width, contentWidth: width });
  const apply = (data: Record<string, unknown>) =>
    load("shell/studio-state.js").applyServerState(host.state, data, 1000, host.t, {});
  return { host, load, calls, render, apply };
}

const usage = {
  inputTokens: 12400, outputTokens: 3100, reasoningTokens: 200, cacheReadTokens: 48000, cacheWriteTokens: 900,
  costUsd: 0.12, stepCount: 4, lastTtftMs: 420, avgTtftMs: 1400, lastTps: 63.6, avgTps: 58, lastModel: "anthropic/claude-sonnet", updatedAt: 5
};
const fallback = { active: true, primaryModel: "openai/primary", activeModel: "anthropic/backup", reason: "rate_limit", untilMs: 1_800_000_000_000 };
const continuity = {
  verifiedCount: 3, interruptedCount: 1,
  directorFailure: { failureClass: "provider", summary: "Provider returned 529", at: "2026-12-26T10:00:00Z", activeWorkerCount: 2 }
};
const workerRow = {
  id: "w1", roleId: "copywriter", label: "w1", status: "running",
  inputTokens: 2500, outputTokens: 800, reasoningTokens: 40, cacheReadTokens: 100, costUsd: 0.02, ttftMs: 1400, tps: 64
};

describe("state normalization", () => {
  it("keeps the reported usage, fallback, continuity and worker figures", () => {
    const env = makeEnv();
    env.apply({ usage, fallback, continuity, workerDetails: [workerRow], workerHistory: [workerRow] });
    const state = env.host.state;
    expect({ ...state.usage }).toEqual(usage);
    expect({ ...state.fallback }).toEqual(fallback);
    expect(state.continuity).toMatchObject(continuity);
    for (const row of [state.workerDetails[0], state.workerHistory[0]]) {
      expect(row).toMatchObject({ inputTokens: 2500, outputTokens: 800, reasoningTokens: 40, cacheReadTokens: 100, costUsd: 0.02, ttftMs: 1400, tps: 64 });
    }
  });

  it("drops invalid values without inventing metrics", () => {
    const env = makeEnv();
    env.apply({
      usage: { inputTokens: -1, outputTokens: "9", stepCount: Number.NaN, lastTps: Infinity },
      fallback: { active: "yes" },
      continuity: { verifiedCount: -2, directorFailure: {}, fallbackState: null },
      workerDetails: [{ id: "w", ttftMs: -5, tps: "fast" }]
    });
    const state = env.host.state;
    expect(state.usage).toMatchObject({ stepCount: 0 });
    for (const key of ["inputTokens", "outputTokens", "lastTps"]) expect(state.usage).not.toHaveProperty(key);
    expect(state.fallback).toBeNull();
    expect({ ...state.continuity }).toEqual({ verifiedCount: 0, interruptedCount: 0 });
    for (const key of ["ttftMs", "tps", "inputTokens"]) expect(state.workerDetails[0]).not.toHaveProperty(key);
  });

  it("clears the previous values when the server stops reporting them", () => {
    const env = makeEnv();
    env.apply({ usage, fallback, continuity });
    env.apply({});
    expect(env.host.state).toMatchObject({ usage: null, fallback: null, continuity: null });
  });
});

describe("overview telemetry", () => {
  it("shows real usage, the fallback and the Director failure", () => {
    const env = makeEnv();
    env.apply({ usage, fallback, continuity });
    const tree = env.render();
    expect(textOf(tree, "team-usage-input-value")).toBe("12.4k");
    expect(textOf(tree, "team-usage-output-value")).toBe("3.1k");
    expect(textOf(tree, "team-usage-cache-value")).toBe("48k");
    expect(textOf(tree, "team-usage-ttft-value")).toBe("1.4 s");
    expect(textOf(tree, "team-usage-tps-value")).toBe("58 tok/s");
    expect(textOf(tree, "team-usage-model")).toBe("All models (1)");
    expect(byKey(tree, "team-models")).toBeTruthy();
    expect(textOf(tree, "team-fallback-primary-label")).toBe("Primary");
    expect(textOf(tree, "team-fallback-primary-value")).toBe("openai/primary");
    expect(textOf(tree, "team-fallback-active-label")).toBe("Now");
    expect(textOf(tree, "team-fallback-active-value")).toBe("anthropic/backup");
    expect(textOf(tree, "team-fallback-reason")).toContain("rate_limit");
    expect(textOf(tree, "team-continuity-verified")).toBe("3 delivered");
    expect(textOf(tree, "team-continuity-interrupted")).toBe("1 interrupted");
    expect(textOf(tree, "team-continuity-failure-summary")).toBe("Provider returned 529");
    expect(textOf(tree, "team-continuity-workers")).toContain("2");
    expect(byKey(tree, "team-status-card")).toBeTruthy();
  });

  it("formats slow first tokens in seconds and omits unmeasured speed", () => {
    const env = makeEnv();
    env.apply({ usage: { ...usage, lastTtftMs: 1400, lastTps: undefined, avgTps: undefined } });
    const tree = env.render();
    expect(textOf(tree, "team-usage-ttft-value")).toBe("1.4 s");
    expect(byKey(tree, "team-usage-tps")).toBeUndefined();
  });

  it("lists cooling models without claiming a fallback is active", () => {
    const env = makeEnv();
    env.apply({ fallback: { active: false, coolingModels: [{ model: "openai/primary", untilMs: 1_800_000_000_000, reason: "quota" }] } });
    const tree = env.render();
    expect(textOf(tree, "team-fallback-title")).toBe("Models cooling down");
    expect(textOf(tree, "team-cooling-0-model")).toBe("openai/primary");
    expect(byKey(tree, "team-fallback-active")).toBeUndefined();
  });

  it("adds nothing while idle or healthy", () => {
    for (const data of [
      {},
      {
        usage: { ...usage, inputTokens: 0, outputTokens: 0, stepCount: 0 },
        fallback: { active: false },
        continuity: { verifiedCount: 0, interruptedCount: 0, activeProject: "p" },
        workerDetails: [{ id: "w1", status: "running", inputTokens: 0, outputTokens: 0 }]
      }
    ]) {
      const env = makeEnv();
      env.apply(data);
      expect(newKeys(env.render())).toEqual([]);
    }
  });

  it("hides figures left over from a session that was reset", () => {
    const env = makeEnv();
    env.apply({ usage, fallback, continuity });
    env.host.state.refreshedAt = 0;
    expect(newKeys(env.render())).toEqual([]);
  });

  it("renders purely, places each node once and never badges model names", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w1" } });
    env.apply({ usage, fallback, continuity, workerDetails: [workerRow] });
    const before = JSON.stringify(env.host.state);
    for (const width of [320, 440, 960]) {
      const tree = env.render(width);
      const chips = findAll(tree, (node) => node.kind === "badge" || node.kind === "button");
      expect(chips.filter((node) => /openai|anthropic|529/.test(String(node.props.text)))).toEqual([]);
      for (const key of ["team-status-stack", "team-usage-card", "team-fallback-card", "team-continuity-card"]) {
        expect(byKey(tree, key).props).toMatchObject({ w: "full", minW: 0, clip: true });
      }
    }
    expect(env.calls).toEqual({ fired: 0, effects: 0 });
    expect(JSON.stringify(env.host.state)).toBe(before);
  });

  it("renders the Turkish strings", () => {
    const env = makeEnv({}, "tr");
    env.apply({ usage, fallback, continuity });
    const tree = env.render();
    expect(textOf(tree, "team-fallback-title")).toBe("Yedek model devrede");
    expect(textOf(tree, "team-continuity-title")).toBe("Kampanya sürekliliği");
  });
});

describe("continuity placement", () => {
  const gate = { heavy: { active: 1, queued: 0, limit: 3 }, krita: { active: 0, queued: 0, limit: 1 }, static: { active: 0, limit: 4 } };
  const childKeys = (node: any): string[] => node.children.filter(Boolean).map((child: any) => child.props.key);
  const cards = (tree: any) => findAll(tree, (node) => node.props?.key === "team-continuity-card");
  const failure = continuity.directorFailure;
  const stopped = [{ childSessionID: "c1", agent: "copywriter", reason: "restart", producedFiles: [] }];

  it.each([
    ["a Director failure", { directorFailure: failure }],
    ["an interrupted count", { interruptedCount: 2 }],
    ["listed interrupted workers", { interruptedWorkers: stopped }]
  ])("leads the Overview with %s", (_name, data) => {
    const env = makeEnv();
    env.apply({ continuity: data, resourceGate: gate });
    for (const width of [360, 960]) {
      const tree = env.render(width);
      expect(childKeys(byKey(tree, "team-status-stack"))).toEqual(["team-continuity-card", "team-status-card"]);
      expect(cards(tree)).toHaveLength(1);
      if (width === 960) expect(cards(byKey(tree, "team-overview-side"))).toEqual([]);
    }
  });

  const passive = {
    verifiedCount: 3, interruptedCount: 0, reconciledAt: "2026-12-26T10:00:00Z",
    verifiedDeliverables: [{ path: "out/cover.png" }], interruptedWorkers: [],
    completedWorkers: [{ childSessionID: "c2", agent: "art-director", reason: "done", producedFiles: [] }]
  };

  it("moves passive history beside the work, between resources and setup", () => {
    const env = makeEnv();
    env.apply({ continuity: passive, resourceGate: gate });
    const before = JSON.stringify(env.host.state);

    const wide = env.render(960);
    expect(byKey(wide, "team-status-stack")).toBeUndefined();
    expect(childKeys(byKey(wide, "team-overview-main"))[0]).toBe("team-status-card");
    expect(childKeys(byKey(wide, "team-overview-side"))).toEqual(["team-gate-card", "team-continuity-card", "team-setup"]);

    const narrow = env.render(360);
    expect(byKey(narrow, "team-status-stack")).toBeUndefined();
    const stacked = childKeys(byKey(narrow, "team-overview"));
    expect(stacked[0]).toBe("team-status-card");
    expect(stacked.slice(-3)).toEqual(["team-gate-card", "team-continuity-card", "team-setup"]);

    for (const tree of [wide, narrow]) {
      expect(cards(tree)).toHaveLength(1);
      expect(cards(tree)[0].props).toMatchObject({ w: "full", minW: 0, clip: true });
    }
    expect(env.calls).toEqual({ fired: 0, effects: 0 });
    expect(JSON.stringify(env.host.state)).toBe(before);
  });

  it("keeps the fallback notice on top while passive history stays aside", () => {
    const env = makeEnv();
    env.apply({ fallback, continuity: passive });
    const tree = env.render(960);
    expect(childKeys(byKey(tree, "team-status-stack"))).toEqual(["team-fallback-card", "team-status-card"]);
    expect(childKeys(byKey(tree, "team-overview-side"))).toContain("team-continuity-card");
    expect(cards(tree)).toHaveLength(1);
  });

  it("never calls an unrefreshed session urgent", () => {
    const env = makeEnv();
    env.apply({ continuity });
    const strip = env.load("modules/team-telemetry-strip.js");
    expect(strip.isContinuityUrgent(env.host)).toBe(true);
    env.host.state.refreshedAt = 0;
    expect(strip.isContinuityUrgent(env.host)).toBe(false);
  });
});

describe("worker telemetry", () => {
  it("shows the worker's figures on its card and in the inspector", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w1" } });
    env.apply({ workerDetails: [workerRow] });
    const tree = env.render();
    expect(textOf(tree, "worker-usage-0")).toBe("2.5k in · 800 out · TTFT 1.4 s · 64 tok/s");
    const inspector = byKey(tree, "team-inspector");
    expect(textOf(inspector, "team-inspector-inputTokens-value")).toBe("2.5k");
    expect(textOf(inspector, "team-inspector-outputTokens-value")).toBe("800");
    expect(textOf(inspector, "team-inspector-ttft-value")).toBe("1.4 s");
    expect(textOf(inspector, "team-inspector-tps-value")).toBe("64 tok/s");
  });

  it("omits inspector rows for unreported figures", () => {
    const env = makeEnv({ teamSelection: { kind: "worker", id: "w1" } });
    env.apply({ workerDetails: [{ id: "w1", status: "running" }] });
    const tree = env.render();
    for (const name of ["inputTokens", "outputTokens", "ttft", "tps"]) expect(byKey(tree, "team-inspector-" + name)).toBeUndefined();
    expect(byKey(tree, "worker-usage-0")).toBeUndefined();
  });
});

describe("session reset and extension snapshots", () => {
  it("clears usage, fallback and continuity on session reset", () => {
    const env = makeEnv();
    env.apply({ usage, fallback, continuity });
    env.load("shell/studio-session-reset.js").resetSessionFields(env.host.state, {});
    expect(env.host.state.usage).toBeNull();
    expect(env.host.state.fallback).toBeNull();
    expect(env.host.state.continuity).toBeNull();
  });

  it("strips raw worker output from snapshots without touching the live state", () => {
    const env = makeEnv();
    const row = { ...workerRow, task: "brief", resultExcerpt: "Saved /home/u/a.md", stallReason: "stuck on http://localhost:3000" };
    env.apply({ workerDetails: [row], workerHistory: [row] });
    const snap = env.load("shell/studio-snapshot.js").redactSnapshot(env.host.state);
    for (const worker of [snap.workerDetails[0], snap.workerHistory[0]]) {
      for (const key of ["task", "taskSummary", "resultExcerpt", "stallReason"]) expect(worker).not.toHaveProperty(key);
      expect(worker).toMatchObject({ id: "w1", status: "running", inputTokens: 2500 });
    }
    expect(env.host.state.workerDetails[0].resultExcerpt).toBe(row.resultExcerpt);
    expect(env.host.state.workerHistory[0].stallReason).toBe(row.stallReason);
  });

  it("redacts local paths and loopback URLs in continuity and fallback text", () => {
    const env = makeEnv();
    const summary = "ENOENT '/ws/out/a.png', /home/u/secret.txt C:\\Users\\u\\b.png ~/c file:///ws/d " +
      "path=/tmp/e at http://127.0.0.1:4000/x see https://example.com/docs 1 / 2";
    env.apply({
      fallback: { ...fallback, reason: "log:/var/log/f", coolingModels: [{ model: "openai/primary", untilMs: 1, reason: "/etc/g" }] },
      continuity: {
        ...continuity, activeProject: "/home/u/projects/x", councilId: "c1", reconciledAt: "2026-12-26T10:00:00Z",
        directorFailure: { ...continuity.directorFailure, summary },
        fallbackState: { active: true, reason: "/root/h" }
      }
    });
    env.host.state.workspaceRoot = "/ws";
    const snap = env.load("shell/studio-snapshot.js").redactSnapshot(env.host.state);
    expect(snap.continuity.directorFailure.summary).toBe(
      "ENOENT 'out/a.png', [redacted] [redacted] [redacted] [redacted] path=[redacted] at [redacted] see https://example.com/docs 1 / 2"
    );
    expect(snap.continuity).toMatchObject({
      activeProject: "", verifiedCount: 3, interruptedCount: 1, councilId: "c1", reconciledAt: "2026-12-26T10:00:00Z",
      directorFailure: { failureClass: "provider", activeWorkerCount: 2 }, fallbackState: { reason: "[redacted]" }
    });
    expect(snap.fallback).toMatchObject({ reason: "log:[redacted]", coolingModels: [{ reason: "[redacted]" }] });
  });
});

describe("locales", () => {
  it("keeps English and Turkish keys identical", () => {
    expect(Object.keys(locale("tr")).sort()).toEqual(Object.keys(locale("en")).sort());
  });

  it("never uses the forbidden Turkish root", () => {
    const root = new RegExp(["ya", "rat"].join(""), "i");
    const files = (readdirSync(guiDir, { recursive: true }) as string[]).filter((name) => /\.(js|json|toml)$/.test(name));
    expect(files.filter((name) => root.test(readFileSync(join(guiDir, name), "utf8")))).toEqual([]);
  });
});
