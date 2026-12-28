import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const KINDS = ["badge", "row", "col", "button", "box", "image", "virtualList", "segmented", "tabs", "canvas", "progressBar", "frame"];

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  for (const kind of KINDS) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, match: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, match, out)); return out; }
  if (typeof root !== "object") return out;
  if (match(root)) out.push(root);
  findAll(root.children, match, out);
  if (root.kind === "virtualList") for (let i = 0; i < root.props.count; i += 1) findAll(root.props.renderRow(i), match, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];
const matching = (root: any, pattern: RegExp): any[] => findAll(root, (n) => pattern.test(String(n.props?.key || "")));
const textOf = (root: any, key: string): any => byKey(root, key)?.props.text;

function makeEnv(state: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const file = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(file)) return cache.get(file);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(file, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => (id === "@opencode/ui" ? ui : load(id, dirname(file)))
    }, { filename: file });
    cache.set(file, mod.exports);
    return mod.exports;
  };
  const calls = { open: [] as any[], subagent: [] as string[], fired: 0 };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", projects: [], workerDetails: [], workerHistory: [], activeWorkers: [], activity: [], assets: [], labDetailId: "", labReturnId: "", creativeLabDecision: null, creativeLabMeetings: [], teamSections: {}, ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    thumbFor: () => null,
    requestOpen: async (request: any) => { calls.open.push(request); },
    openInspect: () => undefined,
    openSubagentSession: (id: string) => { calls.subagent.push(id); }
  };
  const at = (width: number) => ({ width, contentWidth: width });
  const lab = (width = 360) => load("modules/team-lab.js").renderLab(host, "s1", at(width));
  const graph = (width = 360) => load("modules/team-taskgraph.js").renderTaskGraph(host, "s1", at(width));
  const queue = (width = 360) => load("modules/team-queue.js").renderQueue(host, "s1", at(width));
  return { host, load, calls, lab, graph, queue };
}

const MARKDOWN = "<!-- hidden -->\n## Route\n\n**Bold** idea with `code`";
const seat = (id: string, extra: Record<string, unknown> = {}) => ({
  id, roleId: "creative-lab-seat", label: id, seatLabel: id, status: "completed", model: "openai/gpt-5", variant: "high",
  seatRound: "ideation", seatLens: "Audience", resultExcerpt: MARKDOWN, childSessionId: "child-" + id,
  startedAt: "2026-12-26T09:00:00Z", endedAt: "2026-12-26T09:00:12Z", ...extra
});
const decision = (id: string, extra: Record<string, unknown> = {}) => ({
  projectId: "p1", path: `projects/p1/${id}.md`, title: "Title " + id, updatedAt: "2026-12-26T10:00:00Z",
  excerpt: MARKDOWN, hasRecommendation: true, truncated: false, mediaPaths: [] as string[], ...extra
});
const meeting = (id: string, seatIds: string[], extra: Record<string, unknown> = {}) =>
  ({ id, seatIds, startedAt: "2026-12-26T09:00:00Z", updatedAt: "2026-12-26T10:00:00Z", decision: decision(id), ...extra });
const twoMeetings = () => ({
  creativeLabMeetings: [meeting("new", ["a", "b"]), meeting("old", ["c"])],
  workerDetails: [seat("a"), seat("b", { seatRound: "critique", resultExcerpt: "" }), seat("c")]
});

describe("Creative Lab cards", () => {
  it("uses four columns on very wide panes", () => {
    const { labColumns } = makeEnv().load("modules/team-lab.js");
    expect([439, 440, 780, 1039, 1040].map(labColumns)).toEqual([1, 2, 3, 3, 4]);
  });

  it("cleans Markdown, shortens the model and colors the round", () => {
    const env = makeEnv({ workerDetails: [seat("a"), seat("b", { seatRound: "critique" })], creativeLabDecision: decision("d") });
    const tree = env.lab();
    expect(textOf(tree, "team-lab-preview-a")).toBe("Route Bold idea with code");
    expect(textOf(tree, "team-lab-decision-excerpt")).toBe("Route Bold idea with code");
    const model = byKey(tree, "team-lab-seat-a-model");
    expect(model.props).toMatchObject({ text: "gpt-5 · high", help: "openai/gpt-5 · high" });
    expect(byKey(tree, "team-lab-round-a").props.variant).toBe("accent");
    expect(byKey(tree, "team-lab-round-b").props.variant).toBe("warning");
  });

  it("accents a recommendation and opens its document from the card", () => {
    const env = makeEnv({ creativeLabDecision: decision("d") });
    const tree = env.lab();
    expect(byKey(tree, "team-lab-decision").props.border).toBe("accent");
    byKey(tree, "team-lab-decision-open").props.onPress();
    expect(env.calls.open).toEqual([{ sessionId: "s1", path: "projects/p1/d.md", mode: "studio" }]);
  });

  it("offers no document button for a replaced meeting file", () => {
    const env = makeEnv({ creativeLabMeetings: [meeting("m", [], { documentReplaced: true })] });
    expect(byKey(env.lab(), "team-lab-decision-open")).toBeUndefined();
  });

  const archiveState = () => ({
    creativeLabMeetings: [meeting("new", ["a"]), meeting("old", ["c", "d"])],
    workerDetails: [seat("a"), seat("c"), seat("d")]
  });

  it("shows an older meeting's header and Chair synthesis without its seats", () => {
    for (const width of [320, 440, 1040]) {
      const env = makeEnv(archiveState());
      const tree = env.lab(width);
      expect(textOf(tree, "team-lab-previous-title")).toBe("Previous meetings");
      const frame = byKey(byKey(tree, "team-lab-previous"), "team-lab-meeting-old");
      expect(frame.props).toMatchObject({ w: "full", minW: 0, clip: true });
      expect(byKey(frame, "team-lab-meeting-head-old").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
      expect(textOf(frame, "team-lab-meeting-date-old")).toBeTruthy();
      expect(textOf(frame, "team-lab-meeting-count-old")).toBe("Participants: 2");
      expect(byKey(frame, "team-lab-compare-toggle-old")).toBeTruthy();
      const card = byKey(frame, "team-lab-decision-old");
      expect(textOf(card, "team-lab-decision-name")).toBe("Title old");
      expect(textOf(card, "team-lab-decision-excerpt")).toBe("Route Bold idea with code");
      expect(byKey(card, "team-lab-decision-open")).toBeTruthy();
      expect(byKey(frame, "team-lab-seats-old")).toBeUndefined();
      expect(byKey(frame, "team-lab-seat-c")).toBeUndefined();
      expect(byKey(tree, "team-lab-previous-open-old")).toBeUndefined();
    }
  });

  it("toggles only the seats of an older meeting from its header", () => {
    const env = makeEnv(archiveState());
    const kept = ["team-lab-meeting-head-old", "team-lab-compare-toggle-old", "team-lab-decision-old"];
    let tree = env.lab();
    const toggle = byKey(tree, "team-lab-previous-row-old");
    expect(toggle.props).toMatchObject({ role: "button", focusable: true });
    expect(byKey(toggle, "team-lab-previous-chevron-old").props.name).toBe("chevron-right");
    expect(byKey(toggle, "team-lab-compare-toggle-old")).toBeUndefined();
    toggle.props.onPress();
    expect(env.host.state.labExpandedMeetingId).toBe("old");

    tree = env.lab();
    for (const key of kept) expect(byKey(tree, key)).toBeTruthy();
    expect(byKey(tree, "team-lab-previous-chevron-old").props.name).toBe("chevron-down");
    expect(byKey(byKey(tree, "team-lab-meeting-old"), "team-lab-seat-c")).toBeTruthy();
    expect(byKey(byKey(tree, "team-lab-meeting-old"), "team-lab-seat-d")).toBeTruthy();
    byKey(tree, "team-lab-previous-row-old").props.onPress();

    tree = env.lab();
    for (const key of kept) expect(byKey(tree, key)).toBeTruthy();
    expect(byKey(tree, "team-lab-seats-old")).toBeUndefined();
    byKey(tree, "team-lab-decision-old").props.onPress();
    expect(env.host.state.labDetailId).toBe("synthesis:old");
  });

  it("notes a missing synthesis on an older meeting", () => {
    const env = makeEnv({
      creativeLabMeetings: [meeting("new", ["a"]), meeting("old", ["c"], { decision: undefined })],
      workerDetails: [seat("a"), seat("c")]
    });
    const frame = byKey(env.lab(), "team-lab-meeting-old");
    expect(textOf(frame, "team-lab-meeting-count-old")).toBe("Participants: 1");
    expect(textOf(frame, "team-lab-meeting-pending-old")).toBe("Seats completed — Chair synthesis not written yet.");
    expect(byKey(frame, "team-lab-decision-old")).toBeUndefined();
    expect(byKey(frame, "team-lab-seat-c")).toBeUndefined();
  });

  it("keeps an older meeting with a running seat expanded, without a dead toggle", () => {
    const state = twoMeetings();
    state.workerDetails[2] = seat("c", { status: "running", endedAt: "" });
    const tree = makeEnv(state).lab();
    expect(byKey(byKey(tree, "team-lab-meeting-old"), "team-lab-seat-c")).toBeTruthy();
    expect(byKey(tree, "team-lab-previous-row-old")).toBeUndefined();
  });
});

describe("Creative Lab meeting clarity", () => {
  const order = (tree: any) => matching(tree, /^team-lab-meeting-(?!head-|date-|count-|project-|pending-|empty-)[^:]+$/).map((n) => n.props.key.slice("team-lab-meeting-".length));
  const running = (id: string) => seat(id, { status: "running", endedAt: "" });

  it("keeps a running meeting out of Previous meetings despite a later update elsewhere", () => {
    const env = makeEnv({
      creativeLabMeetings: [
        meeting("done", ["a"], { startedAt: "2026-12-26T11:00:00Z", updatedAt: "2026-12-26T12:00:00Z" }),
        meeting("live", ["b"], { startedAt: "2026-12-26T08:00:00Z", updatedAt: "2026-12-26T08:30:00Z" })
      ],
      workerDetails: [seat("a"), running("b")]
    });
    const tree = env.lab();
    expect(order(tree)).toEqual(["live", "done"]);
    expect(byKey(byKey(tree, "team-lab-previous"), "team-lab-meeting-live")).toBeUndefined();
    expect(byKey(byKey(tree, "team-lab-previous"), "team-lab-meeting-done")).toBeTruthy();
  });

  it("orders finished meetings by start, then update, keeping ties", () => {
    const env = makeEnv({
      creativeLabMeetings: [
        meeting("tie1", [], { startedAt: "2026-12-26T08:00:00Z" }),
        meeting("tie2", [], { startedAt: "2026-12-26T08:00:00Z" }),
        meeting("doc", [], { startedAt: "", updatedAt: "2026-12-26T09:00:00Z" }),
        meeting("late", [], { startedAt: "2026-12-26T10:00:00Z", updatedAt: "2026-12-26T10:00:00Z" })
      ]
    });
    expect(order(env.lab())).toEqual(["late", "doc", "tie1", "tie2"]);
  });

  it("labels each meeting's project only while all projects are shown", () => {
    const state = () => ({
      projects: [{ id: "p1", title: "A very long campaign project title" }, { id: "p2" }],
      creativeLabMeetings: [meeting("new", ["a"], { projectId: "p1" }), meeting("old", ["c"], { projectId: "p2" }), meeting("free", [])],
      workerDetails: [seat("a"), seat("c")]
    });
    for (const activeProject of ["all", ""]) {
      const tree = makeEnv({ ...state(), activeProject }).lab();
      const badge = byKey(byKey(tree, "team-lab-meeting-head-new"), "team-lab-meeting-project-new");
      expect(badge.props).toMatchObject({ help: "p1", variant: "subtle", shrink: false });
      expect(badge.props.text.length).toBeLessThanOrEqual(22);
      expect(badge.props.text.startsWith("A very long")).toBe(true);
      expect(textOf(byKey(tree, "team-lab-meeting-head-old"), "team-lab-meeting-project-old")).toBe("p2");
      expect(byKey(byKey(tree, "team-lab-previous-row-old"), "team-lab-meeting-project-old")).toBeUndefined();
      expect(byKey(tree, "team-lab-meeting-project-free")).toBeUndefined();
    }
    const scoped = makeEnv({ ...state(), activeProject: "p1" }).lab();
    expect(matching(scoped, /^team-lab-meeting-project-/)).toHaveLength(0);
  });

  it("shows a meeting without seat cards as header and synthesis only", () => {
    const id = "doc:projects/p1/concepts.md";
    const env = makeEnv({ creativeLabMeetings: [meeting("new", ["a"]), meeting(id, [], { startedAt: "", updatedAt: "2026-12-26T01:00:00Z" })], workerDetails: [seat("a")] });
    const frame = byKey(env.lab(), "team-lab-meeting-" + id);
    expect(textOf(frame, "team-lab-meeting-date-" + id)).toBeTruthy();
    expect(textOf(frame, "team-lab-meeting-count-" + id)).toBe("Participants: 0");
    expect(byKey(frame, "team-lab-decision-" + id)).toBeTruthy();
    expect(byKey(frame, "team-lab-previous-row-" + id)).toBeUndefined();
    expect(byKey(frame, "team-lab-previous-chevron-" + id)).toBeUndefined();
    expect(byKey(frame, "team-lab-meeting-empty-" + id)).toBeUndefined();
    expect(byKey(frame, "team-lab-meeting-pending-" + id)).toBeUndefined();
  });

  it("shows no missing-synthesis note while seats still run", () => {
    const env = makeEnv({
      creativeLabMeetings: [meeting("new", ["a"], { decision: undefined }), meeting("old", ["c", "d"], { decision: undefined })],
      workerDetails: [running("a"), running("c"), seat("d")]
    });
    expect(matching(env.lab(), /^team-lab-meeting-pending-/)).toHaveLength(0);
  });

  it("says the synthesis is pending once seats finish, on the main and archived meetings", () => {
    const env = makeEnv({
      creativeLabMeetings: [meeting("new", ["a"], { decision: undefined }), meeting("old", ["c"], { decision: undefined })],
      workerDetails: [seat("a"), seat("c")]
    });
    const tree = env.lab();
    for (const id of ["new", "old"]) expect(textOf(tree, "team-lab-meeting-pending-" + id)).toBe("Seats completed — Chair synthesis not written yet.");
    for (const name of ["en", "tr"]) {
      expect(JSON.parse(readFileSync(join(guiDir, "locales", name + ".json"), "utf8"))["team.lab.synthesisPending"], name).toBeTruthy();
    }
  });
});

describe("Creative Lab comparison and detail", () => {
  it("compares only real seat records and the Chair decision", () => {
    const env = makeEnv(twoMeetings());
    expect(byKey(env.lab(), "team-lab-compare-toggle-old")).toBeUndefined();
    byKey(env.lab(), "team-lab-compare-toggle-new").props.onPress();
    expect(env.host.state.labDetailId).toBe("compare:new");
    const tree = env.lab(1000);
    expect(byKey(tree, "team-lab-compare-grid").props.cols).toBe(3);
    expect(byKey(env.lab(600), "team-lab-compare-grid").props.cols).toBe(2);
    expect(byKey(env.lab(400), "team-lab-compare-grid").props.cols).toBe(1);
    expect(matching(tree, /^team-lab-compare-seat-[^-]+$/)).toHaveLength(2);
    expect(textOf(tree, "team-lab-compare-excerpt-a")).toBe("Route Bold idea with code");
    expect(textOf(tree, "team-lab-compare-excerpt-b")).toBe("Not reported");
    expect(textOf(tree, "team-lab-compare-facts-a")).toBe("gpt-5 · 12s");
    expect(textOf(tree, "team-lab-compare-decision-title")).toBe("Title new");
    byKey(tree, "team-lab-compare-open-synthesis").props.onPress();
    expect(env.host.state.labDetailId).toBe("synthesis:new");
  });

  it("survives a refresh prune, returns from an idea and closes with Back", () => {
    const env = makeEnv(twoMeetings());
    byKey(env.lab(), "team-lab-compare-toggle-new").props.onPress();
    env.load("shell/team-ui-state.js").pruneTeamUiState(env.host.state, env.host.state.workerDetails);
    expect(byKey(env.lab(), "team-lab-compare-grid")).toBeTruthy();
    byKey(env.lab(), "team-lab-compare-inspect-a").props.onPress();
    expect(env.host.state.labDetailId).toBe("a");
    byKey(env.lab(), "team-lab-back").props.onPress();
    expect(byKey(env.lab(), "team-lab-compare-grid")).toBeTruthy();
    byKey(env.lab(), "team-lab-compare-back").props.onPress();
    expect(byKey(env.lab(), "team-lab-compare-grid")).toBeUndefined();
  });

  it("does not carry a comparison into another session", () => {
    const env = makeEnv(twoMeetings());
    byKey(env.lab(), "team-lab-compare-toggle-new").props.onPress();
    env.host.state.labDetailId = "";
    env.host.state.sessionId = "s2";
    expect(byKey(env.lab(), "team-lab-compare-grid")).toBeUndefined();
  });

  it("splits seat detail into two columns on wide panes", () => {
    const env = makeEnv({ workerDetails: [seat("a", { effort: "deep" })], labDetailId: "a" });
    const wide = env.lab(900);
    expect(byKey(wide, "team-lab-col").props.cols).toBe(2);
    expect(textOf(wide, "team-lab-detail-info-title")).toBe("Participant details");
    expect(textOf(wide, "team-lab-detail-variant-value")).toBe("high");
    expect(textOf(wide, "team-lab-detail-effort-value")).toBe("deep");
    expect(textOf(wide, "team-lab-detail-result")).toBe("Route\n\nBold idea with code");
    expect(byKey(wide, "team-lab-detail-session").props.variant).toBe("primary");
    expect(byKey(env.lab(700), "team-lab-col").props.cols).toBeUndefined();
  });

  it("adds media facts only for matched assets", () => {
    const env = makeEnv({
      creativeLabDecision: decision("d", { mediaPaths: ["p/a.png", "p/b.png"] }), labDetailId: "synthesis",
      assets: [{ path: "p/a.png", dimensions: { width: 1080, height: 1350 }, qa: { verdict: "pass", hashStatus: "verified" } }]
    });
    const tree = env.lab(900);
    expect(byKey(tree, "team-lab-col").props.cols).toBe(2);
    expect(textOf(tree, "team-lab-media-meta-0")).toBe("1080 × 1350");
    expect(byKey(byKey(tree, "team-lab-media-qa-0"), "asset-qa-badge").props.variant).toBe("success");
    expect(byKey(tree, "team-lab-media-meta-1")).toBeUndefined();
    expect(byKey(tree, "team-lab-media-qa-1")).toBeUndefined();
  });
});

describe("Agent graph and inspector", () => {
  const worker = { id: "w1", label: "Copy Bot", roleId: "copywriter", status: "running" };

  it("titles the graph and counts visible nodes", () => {
    const tree = makeEnv({ workerDetails: [worker] }).graph();
    expect(textOf(tree, "team-graph-title")).toBe("Agency hierarchy");
    expect(textOf(tree, "team-graph-node-count")).toBe("2 nodes");
  });

  it("shows a compact selection bar below 900 and opens details on demand", () => {
    const env = makeEnv({ workerDetails: [worker], teamSelection: { kind: "worker", id: "w1" } });
    let tree = env.graph(640);
    expect(textOf(tree, "team-graph-selected-label")).toBe("Selected specialist");
    expect(textOf(tree, "team-graph-selected-name")).toBe("Copy");
    expect(byKey(tree, "team-inspector")).toBeUndefined();
    byKey(tree, "team-graph-selected-inspect").props.onPress();
    tree = env.graph(640);
    expect(byKey(tree, "team-inspector")).toBeTruthy();
    expect(textOf(tree, "team-inspector-heading")).toBe("Specialist inspector");
    byKey(tree, "team-graph-selected-close").props.onPress();
    expect(env.host.state.teamSelection).toBeNull();
  });

  it("keeps the side Inspector from 900", () => {
    const tree = makeEnv({ workerDetails: [worker], teamSelection: { kind: "worker", id: "w1" } }).graph(900);
    expect(byKey(tree, "team-inspector-side")).toBeTruthy();
    expect(byKey(tree, "team-graph-selected")).toBeUndefined();
  });

  it("tiles reported telemetry 2×2 and dashes the unmeasured figures", () => {
    const env = makeEnv();
    const inspector = env.load("modules/team-inspector.js");
    const tree = inspector.renderInspector(env.host, { ...worker, raw: { inputTokens: 6200 }, resultExcerpt: MARKDOWN }, {});
    expect(byKey(tree, "team-inspector-telemetry").props.cols).toBe(2);
    expect(textOf(tree, "team-inspector-inputTokens-value")).toBe("6.2k");
    expect(textOf(tree, "team-inspector-tps-value")).toBe("—");
    expect(textOf(tree, "team-inspector-result-value")).toBe("Route Bold idea with code");
    expect(byKey(inspector.renderInspector(env.host, worker, {}), "team-inspector-telemetry")).toBeUndefined();
  });

  it("shows a type chip and parent folder for produced files", () => {
    const env = makeEnv({ activity: [{ id: "f", kind: "export", text: "x", path: "p/exports/scene.png", workerId: "w1", timestamp: "2026-12-26T09:00:00Z" }] });
    const tree = env.load("modules/team-inspector.js").renderInspector(env.host, worker, {});
    expect(textOf(tree, "team-inspector-file-0-type")).toBe("PNG");
    expect(textOf(tree, "team-inspector-file-0-name")).toBe("scene.png");
    expect(textOf(tree, "team-inspector-file-0-dir")).toBe("p/exports/");
  });

  it("opens Attempts by default only with several recorded runs", () => {
    const env = makeEnv();
    const section = env.load("modules/team-inspector-artifacts.js").attemptsSection;
    const runs = [{ id: "r2", status: "completed" }, { id: "r1", status: "failed" }];
    expect(matching(section(env.host, runs, 2, "r2"), /^team-inspector-attempt-\d+$/)).toHaveLength(2);
    expect(matching(section(env.host, runs.slice(0, 1), 1, "r2"), /^team-inspector-attempt-\d+$/)).toHaveLength(0);
  });
});

describe("Status queue", () => {
  const stalled = () => ({
    id: "w1", label: "Cut", roleId: "motion-designer", status: "running", health: "stalled_warning",
    taskSummary: "**Render** reel", durationMs: 4200, retryUntil: Date.now() + 30_000
  });

  it("forwards the live retry wait to the Attention card", () => {
    const env = makeEnv({ workerDetails: [stalled()], teamQueueLane: "attention" });
    const lanes = env.load("modules/team-queue.js").collectQueue(env.host.state, env.host, "s1");
    expect(lanes.attention[0].retryUntil).toBeGreaterThan(Date.now());
    expect(textOf(env.queue(), "queue-retry-0-chip")).toContain("Waiting to retry");
  });

  it("puts the task on its own line and status with duration in a footer on wide lanes", () => {
    const env = makeEnv({ workerDetails: [{ ...stalled(), health: "", retryUntil: 0 }] });
    const card = byKey(env.queue(1100), "queue-item-0");
    expect(textOf(card, "queue-summary-0")).toBe("Render reel");
    const footer = byKey(card, "queue-foot-0");
    expect(byKey(footer, "queue-status-0").props.text).toBe("running");
    expect(byKey(footer, "queue-duration-0").props.text).toBe("4.2s");
    expect(byKey(byKey(card, "queue-head-0"), "queue-duration-0")).toBeUndefined();
  });
});
