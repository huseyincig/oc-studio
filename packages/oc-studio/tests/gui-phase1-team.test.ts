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
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "tabs", "loader", "virtualList", "canvas", "chart", "progressBar"]) ui[kind] = node(kind);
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
const textOf = (root: any, key: string): any => byKey(root, key)?.props.text;
const childKeys = (node: any): string[] => node.children.filter(Boolean).map((child: any) => child.props.key);
const keysOf = (root: any): string[] => findAll(root, (node) => Boolean(node.props?.key)).map((node) => node.props.key);

function makeEnv(state: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const calls = { fired: 0, opened: [] as any[], sessions: [] as string[] };
  const strings = locale("en");
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", refreshedAt: 1, roles: [], ...state },
    t: (key: string, params?: Record<string, unknown>) =>
      (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => String(params?.[name] ?? match)),
    fire: () => { calls.fired += 1; },
    requestOpen: (target: any) => { calls.opened.push({ ...target }); },
    openSubagentSession: (id: string) => { calls.sessions.push(id); }
  };
  const layout = (width: number) => ({ width, contentWidth: width });
  const render = (width = 360) => load("modules/team-module.js").renderTeam({}, host, "s1", layout(width));
  const trajectory = (width: number) => load("modules/team-trajectory.js").renderTrajectory(host, "s1", layout(width));
  const apply = (data: Record<string, unknown>) =>
    load("shell/studio-state.js").applyServerState(host.state, data, 1000, host.t, {});
  return { host, load, calls, render, trajectory, apply };
}

const at = (minute: number) => new Date(Date.UTC(2026, 11, 26, 9, minute)).toISOString();
const usage = { stepCount: 2, inputTokens: 100, outputTokens: 10, lastModel: "go/root" };
const worker = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, roleId: "copywriter", label: id, status: "completed", ...extra });
const gate = { heavy: { active: 1, queued: 0, limit: 3 }, krita: { active: 0, queued: 0, limit: 1 }, static: { active: 0, limit: 4 } };
const measuredRows = [
  worker("a", { model: "go/muse-ember-1.1", variant: "high", inputTokens: 25500, outputTokens: 3900, ttftMs: 913, tps: 244 }),
  worker("b", { model: "go/deepseek-v4.1-flash", variant: "high", inputTokens: 6200, outputTokens: 9700, ttftMs: 1200, tps: 122 })
];

describe("two-column Overview", () => {
  const full = () => {
    const env = makeEnv();
    env.apply({
      usage, resourceGate: gate,
      continuity: { verifiedCount: 2, interruptedCount: 0 },
      creativeLabDecision: { projectId: "p", path: "c.md", title: "C", updatedAt: "", excerpt: "Pick B", hasRecommendation: true },
      workerDetails: [worker("run", { status: "running" }), worker("done", { resultExcerpt: "Done", inputTokens: 5 })]
    });
    return env;
  };

  it("splits work and resources from 900pt of usable width", () => {
    const tree = full().render(960);
    const overview = byKey(tree, "team-overview");
    expect(overview.kind).toBe("row");
    expect(childKeys(overview)).toEqual(["team-overview-main", "team-overview-side"]);
    for (const column of overview.children) expect(column.props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(childKeys(byKey(tree, "team-overview-main"))).toEqual(["team-status-card", "team-workers-col", "team-result-card", "team-results-card"]);
    expect(childKeys(byKey(tree, "team-overview-side"))).toEqual(["team-usage-card", "team-gate-card", "team-continuity-card", "team-setup"]);
    expect(byKey(tree, "team-models-head").props.role).toBe("button");
    expect(byKey(tree, "team-models-list")).toBeTruthy();
  });

  it("stacks in reading order when narrow and keeps per-model telemetry closed", () => {
    const tree = full().render(440);
    const overview = byKey(tree, "team-overview");
    expect(overview.kind).toBe("col");
    expect(childKeys(overview)).toEqual(["team-status-card", "team-workers-col", "team-result-card", "team-results-card", "team-usage-card", "team-gate-card", "team-continuity-card", "team-setup"]);
    expect(byKey(tree, "team-models-list")).toBeUndefined();
  });

  it("gives the Inspector the only right surface", () => {
    const env = full();
    env.host.state.teamSelection = { kind: "worker", id: "run" };
    const tree = env.render(960);
    expect(byKey(tree, "team-inspector-side")).toBeTruthy();
    expect(byKey(tree, "team-overview-side")).toBeUndefined();
  });
});

describe("active and latest rows", () => {
  it("shows the reported model, variant and elapsed time", () => {
    const env = makeEnv({ refreshedAt: Date.parse(at(3)) });
    env.host.state.workerDetails = [worker("a", { status: "running", model: "go/deepseek", variant: "high", startedAt: at(1), lastTool: "render" })];
    const tree = env.render(360);
    expect(textOf(tree, "worker-model-0")).toBe("deepseek · high");
    expect(byKey(tree, "worker-model-0").props.help).toBe("go/deepseek · high");
    expect(textOf(tree, "worker-duration-0")).toBe("2m");
    expect(textOf(tree, "worker-live-0")).toContain("render");
  });

  const delivered = () => {
    const env = makeEnv();
    env.apply({
      workerDetails: [worker("a", { resultExcerpt: "**Saved** `cover.png` <!-- note -->", endedAt: at(2) })],
      activity: [{ id: "f", workerId: "a", path: "out/cover.png", text: "wrote", timestamp: at(1) }]
    });
    const proof = (qa: unknown, receipt = false) => {
      env.host.state.assets = qa ? [{ path: "out/cover.png", qa }] : [];
      env.host.state.continuity = receipt ? { verifiedDeliverables: [{ path: "out/cover.png" }] } : null;
      return env.render(360);
    };
    return { env, proof };
  };

  it("strips Markdown from excerpts and shows no status when nothing is proven", () => {
    const { proof } = delivered();
    const plain = proof(null);
    expect(textOf(plain, "team-result-excerpt-0")).toBe("Saved cover.png");
    expect(textOf(plain, "team-result-type-0")).toBe("PNG");
    expect(textOf(plain, "team-result-file-0")).toBe("cover.png");
    expect(byKey(plain, "team-result-proof-0")).toBeUndefined();
    expect(byKey(proof({ hashStatus: "unverified", verdict: "pass", files: [] }), "team-result-proof-0")).toBeUndefined();
  });

  it.each([
    ["verified pass", { hashStatus: "verified", verdict: "pass" }, "QA Pass", "success"],
    ["verified fail", { hashStatus: "verified", verdict: "fail" }, "QA Failed", "danger"],
    ["verified incomplete", { hashStatus: "verified", verdict: "incomplete" }, "QA Incomplete", "warning"],
    ["stale", { hashStatus: "stale", verdict: "pass" }, "Stale", "warning"],
    ["hash only", { hashStatus: "verified" }, "Integrity ✓", "subtle"]
  ])("keeps the %s proof distinct in latest results", (_name, qa, text, variant) => {
    const badge = byKey(delivered().proof({ files: [], ...qa }, true), "team-result-proof-0");
    expect(badge.props).toMatchObject({ text, variant });
  });

  it("claims Delivered only with a continuity receipt", () => {
    expect(byKey(delivered().proof(null, true), "team-result-proof-0").props).toMatchObject({ text: "Delivered", variant: "subtle" });
  });

  it("reads a verdict from a report that lists the file", () => {
    const { env } = delivered();
    env.host.state.assets = [{ path: "qa-report.json", qa: { hashStatus: "verified", reportPath: "qa-report.json", files: [{ path: "out/cover.png", hashStatus: "match", verdict: "fail" }] } }];
    expect(textOf(env.render(360), "team-result-proof-0")).toBe("QA Failed");
  });

  it("shows no file or proof without a reported path", () => {
    const env = makeEnv();
    env.apply({ workerDetails: [worker("a", { resultExcerpt: "Text only" })] });
    const tree = env.render(360);
    expect(byKey(tree, "team-result-proof-0")).toBeUndefined();
    expect(byKey(tree, "team-result-type-0")).toBeUndefined();
  });

  it("jumps to the finished queue lane from View all", () => {
    const env = makeEnv();
    env.apply({ workerDetails: [worker("a", { resultExcerpt: "x" })] });
    byKey(env.render(360), "team-results-all").props.onPress();
    expect(env.host.state).toMatchObject({ teamView: "queue", teamQueueLane: "done", teamSelection: null });
  });
});

describe("model cards and scatter", () => {
  const open = (width: number, rows: unknown[] = measuredRows, extra: Record<string, unknown> = {}) => {
    const env = makeEnv({ teamSections: { models: true }, ...extra });
    env.apply({ workerDetails: rows });
    return { env, tree: env.render(width) };
  };

  it("labels four figures, the run count and a proportional output rate", () => {
    const { tree } = open(600);
    const card = byKey(tree, "team-models-card-0");
    expect(textOf(card, "team-models-card-0-runs")).toBe("1 run");
    expect(textOf(card, "team-models-card-0-subtitle")).toBe("go · high");
    expect(["input", "output", "ttft", "tps"].map((id) => textOf(card, "team-models-card-0-" + id + "-value")))
      .toEqual(["6.2k", "9.7k", "1.2 s", "122 tok/s"]);
    expect(byKey(card, "team-models-card-0-kpis").props.cols).toBe(4);
    expect(byKey(card, "team-models-card-0-bar").props.value).toBe(50);
    expect(textOf(card, "team-models-card-0-share")).toBe("Output rate: 50% of the fastest");
    card.props.onPress();
  });

  it("uses two columns when narrow, token share without speeds and no bar without figures", () => {
    const rows = [
      worker("a", { model: "go/a", inputTokens: 300 }),
      worker("b", { model: "go/b", inputTokens: 100 }),
      worker("c", { model: "go/c" })
    ];
    const { tree } = open(360, rows);
    expect(byKey(tree, "team-models-card-0-kpis").props.cols).toBe(2);
    expect(textOf(tree, "team-models-card-0-share")).toBe("Token share: 75%");
    expect(textOf(tree, "team-models-card-0-tps-value")).toBe("—");
    expect(byKey(tree, "team-models-card-2-bar")).toBeUndefined();
  });

  it("draws numeric axis ticks and non-overlapping short point names", () => {
    const { tree } = open(600, measuredRows, { teamModelView: "chart" });
    const xs = findAll(tree, (node) => /^team-models-xtick-\d+$/.test(String(node.props?.key))).map((node) => node.props.text);
    const ys = findAll(tree, (node) => /^team-models-ytick-\d+$/.test(String(node.props?.key))).map((node) => node.props.text);
    expect(xs).toEqual(["0", "70", "140", "210", "280"]);
    expect(ys).toEqual(["0", "350 ms", "700 ms", "1.1 s", "1.4 s"]);
    expect(textOf(tree, "team-models-point-0")).toBe("Deepseek");
    expect(textOf(tree, "team-models-point-1")).toBe("Ember");
    expect(textOf(tree, "team-models-frontier")).toContain("Not a quality ranking");
    const plot = byKey(tree, "team-models-plot").props;
    const boxes = [0, 1].map((i) => byKey(tree, "team-models-point-" + i + "-box").props);
    for (const box of boxes) {
      expect(box.pin.left).toBeGreaterThanOrEqual(0);
      expect(box.pin.left + box.w).toBeLessThanOrEqual(plot.w);
    }
  });
});

describe("per-model priority", () => {
  const run = (id: string, status: string) => worker(id, { status, model: "go/" + id, inputTokens: 100 });
  const rows = [
    run("done1", "completed"), run("fail1", "failed"), run("live1", "running"),
    run("done2", "completed"), run("live2", "running"), run("fail2", "interrupted"),
    run("mixed", "failed"), worker("mixed2", { status: "running", model: "go/mixed", inputTokens: 1 })
  ];
  const expected = ["live1", "live2", "mixed", "fail1", "fail2", "done1", "done2"];

  it("orders running, then failed, then finished models, by name within each", () => {
    const env = makeEnv();
    const out = env.load("modules/team-model-telemetry.js").aggregate(env.host.state, { id: "", busy: false, used: false }, rows);
    expect(Array.from(out, (row: any) => row.model)).toEqual(expected.map((id) => "go/" + id));
  });

  it("renders the model cards in the same order", () => {
    const env = makeEnv({ teamSections: { models: true } });
    env.apply({ workerDetails: rows });
    const tree = env.render(600);
    expect(expected.map((_id, index) => textOf(tree, "team-models-card-" + index + "-name"))).toEqual(expected);
  });
});

describe("per-model grouping and variants", () => {
  const run = (model: string, variant: string, status = "completed") =>
    worker([model, variant, status].join("-"), { model, variant, status, inputTokens: 100 });
  const labels = (out: any) => Array.from(out, (row: any) => [row.model, row.variant, row.session ? "session" : ""].filter(Boolean).join(" "));
  const sorted = (rows: unknown[], root = { id: "", busy: false, used: false }, state: Record<string, unknown> = {}) => {
    const env = makeEnv(state);
    return labels(env.load("modules/team-model-telemetry.js").aggregate(env.host.state, root, rows));
  };

  it("keeps every active model, the busy Director included, above failed and finished ones", () => {
    const rows = [run("go/alpha", ""), run("go/beta", "", "failed"), run("go/zulu", "", "running"), run("go/gamma", ""), run("go/delta", "", "running")];
    expect(sorted(rows, { id: "root", busy: true, used: true }, { usage: { ...usage, lastModel: "go/omega" } }))
      .toEqual(["go/delta", "go/omega session", "go/zulu", "go/beta", "go/alpha", "go/gamma"]);
  });

  it.each(["completed", "running"])("groups variants of one model in effort order among %s rows", (status) => {
    const variants = ["max", "turbo", "high", "", "xhigh", "Eco", "medium", "low", "balanced"];
    const rows = variants.flatMap((variant, index) => [run("go/muse", variant, status), run("go/other-" + index, "high", status)]);
    const out = sorted(rows);
    expect(out.slice(0, variants.length)).toEqual(
      ["go/muse", "go/muse low", "go/muse medium", "go/muse balanced", "go/muse high", "go/muse xhigh", "go/muse max", "go/muse Eco", "go/muse turbo"]);
    expect(out.slice(variants.length)).toEqual(variants.map((_variant, index) => "go/other-" + index + " high"));
  });

  it.each(["default", "none"])("ranks the %s variant below low", (variant) => {
    expect(sorted([run("go/muse", "low"), run("go/muse", variant)])).toEqual(["go/muse " + variant, "go/muse low"]);
  });

  it("compares names without the provider or case, keeping one provider's variants together", () => {
    const rows = [run("b/Muse", "high"), run("z/apex", ""), run("a/muse", "medium"), run("b/Muse", "low")];
    expect(sorted(rows)).toEqual(["z/apex", "a/muse medium", "b/Muse low", "b/Muse high"]);
  });

  it("puts a worker row before the session row of the same model and variant", () => {
    expect(sorted([run("go/muse", "high")], { id: "root", busy: false, used: true }, { usage: { ...usage, lastModel: "go/muse#high" } }))
      .toEqual(["go/muse high", "go/muse high session"]);
  });

  it.each([["en", "This session"], ["tr", "Bu oturum"]])("splits the #variant suffix of the session model (%s)", (lang, session) => {
    const env = makeEnv({ teamSections: { models: true } });
    const strings = locale(lang);
    env.host.t = (key: string, params?: Record<string, unknown>) =>
      (strings[key] ?? key).replace(/\{\{(\w+)\}\}/g, (match, name) => String(params?.[name] ?? match));
    env.apply({ usage: { ...usage, lastModel: "opencode-go/muse-ember-1.1#high" } });
    const [row] = env.load("modules/team-model-telemetry.js").aggregate(env.host.state);
    expect(row).toMatchObject({ id: "session|opencode-go/muse-ember-1.1#high", model: "opencode-go/muse-ember-1.1", variant: "high" });
    const tree = env.render(360);
    expect(textOf(tree, "team-models-card-0-name")).toBe("muse-ember-1.1 · high · " + session);
    expect(textOf(tree, "team-models-card-0-subtitle")).toMatch(/^opencode-go · high · /);
  });

  it("merges a worker's #variant suffix with the same reported variant and prefers the reported one", () => {
    expect(sorted([run("go/muse#high", ""), run("go/muse", "high")])).toEqual(["go/muse high"]);
    expect(sorted([run("go/muse#high", "low")])).toEqual(["go/muse low"]);
  });
});

describe("recovery and fallback", () => {
  it("reads the primary, current model and cooldown as key/value rows", () => {
    const env = makeEnv();
    env.apply({ fallback: { active: true, primaryModel: "a/one", activeModel: "b/two", untilMs: Date.now() + 600_000 } });
    const wide = env.render(600);
    expect(textOf(wide, "team-fallback-primary-label")).toBe("Primary");
    expect(textOf(wide, "team-fallback-primary-value")).toBe("a/one");
    expect(textOf(wide, "team-fallback-active-value")).toBe("b/two");
    expect(textOf(wide, "team-fallback-cooldown-value")).toMatch(/^\d\d:\d\d:\d\d$/);
    expect(byKey(wide, "team-fallback-primary").kind).toBe("row");
    expect(byKey(env.render(360), "team-fallback-primary").kind).toBe("col");
  });

  it("boxes interrupted and finished workers with real actions only", () => {
    const env = makeEnv({ teamSections: { continuity: true } });
    env.apply({
      continuity: {
        interruptedCount: 1,
        interruptedWorkers: [{ childSessionID: "c1", agent: "copywriter", reason: "restart", producedFiles: ["o/b.md"] }],
        completedWorkers: [{ childSessionID: "gone", agent: "art-director", reason: "done", producedFiles: [] }]
      },
      workerDetails: [worker("w1", { status: "interrupted", childSessionID: "c1" })]
    });
    const tree = env.render(360);
    expect(textOf(tree, "team-continuity-stopped-count")).toBe("1");
    expect(textOf(tree, "team-continuity-finished-count")).toBe("1");
    byKey(tree, "team-continuity-stopped-0-session").props.onPress();
    byKey(tree, "team-continuity-stopped-0-inspect").props.onPress();
    expect(env.calls.sessions).toEqual(["c1"]);
    expect(env.host.state.teamSelection).toEqual({ kind: "worker", id: "w1" });
    expect(byKey(tree, "team-continuity-finished-0-session")).toBeTruthy();
    expect(byKey(tree, "team-continuity-finished-0-inspect")).toBeUndefined();
    expect(byKey(tree, "team-continuity-stopped-0-file-0")).toBeTruthy();
  });
});

describe("Team setup", () => {
  const roles = [{ id: "copywriter", model: "go/deepseek-v4.1-flash", defaultEffort: "high" }, { id: "art-director" }];
  const setup = (extra: Record<string, unknown> = {}) => {
    const env = makeEnv(extra);
    env.apply({
      roles, toolHealth: { mcpServers: [{ name: "oc-gimp", status: "connected" }, { name: "oc-krita", status: "failed" }] },
      brandSummary: { brandName: "Acme", hasKit: true, hasVoice: true, hasProfile: false }
    });
    return env;
  };

  it("summarizes real counts on the collapsed header", () => {
    expect(textOf(setup().render(360), "team-setup-badge")).toBe("2 roles · 2 MCP");
    expect(byKey(makeEnv().render(360), "team-setup-badge")).toBeUndefined();
  });

  it("shows the connection ratio, brand file buttons and role model with effort", () => {
    const env = setup({ teamSections: { setup: true, roles: true } });
    const tree = env.render(360);
    expect(textOf(tree, "team-tool-health-mcp")).toBe("1/2 connected");
    byKey(tree, "team-brand-open-kit").props.onPress();
    byKey(tree, "team-brand-open-voice").props.onPress();
    expect(byKey(tree, "team-brand-open-profile")).toBeUndefined();
    expect(env.calls.opened.map((target) => target.path)).toEqual(["brand/brand-kit.json", "brand/brand-voice.md"]);
    expect(textOf(tree, "role-model-0")).toBe("go/deepseek-v4.1-flash");
    expect(byKey(tree, "role-model-0").props.help).toBe("go/deepseek-v4.1-flash");
    expect(textOf(tree, "role-effort-0")).toBe("high");
    expect(textOf(tree, "role-model-1")).toBe("Session default");
    expect(byKey(tree, "role-effort-1")).toBeUndefined();
  });
});

describe("narrow timeline selection", () => {
  const env = () => {
    const made = makeEnv({ refreshedAt: Date.parse(at(30)), teamSelection: { kind: "worker", id: "a" } });
    made.host.state.workerDetails = [worker("a", { startedAt: at(0), endedAt: at(2), model: "go/m1", variant: "high", childSessionId: "c1" })];
    return made;
  };

  it("replaces the Inspector with a compact summary below 760pt", () => {
    const made = env();
    const tree = made.trajectory(360);
    expect(byKey(tree, "team-inspector")).toBeUndefined();
    const card = byKey(tree, "team-trajectory-summary");
    expect(textOf(card, "team-trajectory-summary-duration-value")).toBe("2m");
    expect(textOf(card, "team-trajectory-summary-model-value")).toBe("m1 · high");
    expect(textOf(card, "team-trajectory-summary-start-value")).toMatch(/^\d\d:\d\d:\d\d$/);
    byKey(card, "team-trajectory-summary-session").props.onPress();
    expect(made.calls.sessions).toEqual(["c1"]);
    byKey(card, "team-trajectory-summary-clear").props.onPress();
    expect(made.host.state.teamSelection).toBeNull();
  });

  it("opens the full Inspector from the summary and keeps it on wider panes", () => {
    const made = env();
    byKey(made.trajectory(360), "team-trajectory-summary-inspect").props.onPress();
    expect(byKey(made.trajectory(360), "team-inspector")).toBeTruthy();
    expect(byKey(env().trajectory(800), "team-inspector")).toBeTruthy();
    expect(byKey(env().trajectory(800), "team-trajectory-summary")).toBeUndefined();
  });

  it("keeps idle labels inside a narrow track", () => {
    const made = makeEnv();
    made.host.state.workerDetails = [worker("a", { startedAt: at(0), endedAt: at(59) }), worker("b", { startedAt: at(70), endedAt: at(70) })];
    for (const width of [200, 360]) {
      const tree = made.trajectory(width);
      const canvas = byKey(tree, "team-trajectory-canvas").props;
      for (const key of keysOf(tree).filter((key) => /^team-trajectory-break-\d+$/.test(key))) {
        const box = byKey(tree, key).props;
        expect(box.pin.left).toBeGreaterThanOrEqual(0);
        expect(box.pin.left + box.w).toBeLessThanOrEqual(canvas.w - 1);
      }
    }
  });
});
