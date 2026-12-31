import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import { OcStudioRpc } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { DEFAULT_WATCHDOG_CONFIG } from "../src/watchdog-config.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";

const ROOT = "ses_root";
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

function createHarness(get: (input: { sessionID: string }) => Promise<unknown> = async () => ({})) {
  const emitted: string[] = [];
  const watchdog = new WorkerWatchdog({
    ctx: { session: { get } },
    config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000 },
    effortState: new EffortStateManager(),
    emitState: (sessionID) => void emitted.push(sessionID),
  });
  cleanups.push(() => watchdog.dispose());
  const emit = (type: string, data: Record<string, unknown> = {}, sessionID = ROOT) =>
    watchdog.handleEvent({ type, data: { sessionID, ...data } });
  const createRoot = (sessionID = ROOT) => emit("session.created", { agent: "creative-director" }, sessionID);
  const activate = (id: string, sessionID = ROOT) => emit("session.skill.activated", { id }, sessionID);
  /** The host names the tool on `input.started` only; `called` carries the input. */
  const callSkill = async (call: string, input: Record<string, unknown>, sessionID = ROOT) => {
    await emit("session.tool.input.started", { id: call, name: "skill" }, sessionID);
    await emit("session.tool.called", { id: call, input }, sessionID);
  };
  const skills = (sessionID = ROOT) => watchdog.getSessionLoadedSkills(sessionID);
  return { watchdog, emitted, emit, createRoot, activate, callSkill, skills };
}

describe("root session loaded skills", () => {
  it("records activations once each and emits state only for a new one", async () => {
    const h = createHarness();
    await h.createRoot();
    await h.activate("oc-copywriting");
    await h.emit("session.skill.activated", { name: "  oc-\u0007voice\n " });
    await h.activate("oc-copywriting");
    expect(h.skills()).toEqual(["oc-copywriting", "oc-voice"]);
    expect(h.emitted).toEqual([ROOT, ROOT]);
    h.skills().push("mutated");
    expect(h.skills()).toHaveLength(2);
  });

  it("caps the list and stops emitting once full", async () => {
    const h = createHarness();
    await h.createRoot();
    for (let index = 0; index < 40; index += 1) await h.activate(`s${index}`);
    expect(h.skills()).toHaveLength(24);
    expect(h.emitted).toHaveLength(24);
  });

  it("records a skill call only after it succeeds", async () => {
    const h = createHarness();
    await h.createRoot();
    await h.callSkill("c1", { id: "oc-hooks" });
    await h.callSkill("c2", { id: "oc-missing" });
    expect(h.skills()).toEqual([]);
    await h.emit("session.tool.failed", { id: "c2" });
    await h.emit("session.tool.success", { id: "c2" });
    await h.emit("session.tool.success", { id: "c1" });
    expect(h.skills()).toEqual(["oc-hooks"]);
    expect(h.emitted).toEqual([ROOT]);
  });

  it("accepts a tool name on the call itself and ignores other tools", async () => {
    const h = createHarness();
    await h.createRoot();
    await h.emit("session.tool.called", { id: "c1", tool: "Skill", input: { name: "oc-voice" } });
    await h.emit("session.tool.success", { id: "c1" });
    await h.emit("session.tool.input.started", { id: "c2", name: "read" });
    await h.emit("session.tool.called", { id: "c2", input: { id: "not-a-skill" } });
    await h.emit("session.tool.success", { id: "c2" });
    expect(h.skills()).toEqual(["oc-voice"]);
  });

  it("bounds pending calls per root, dropping the oldest", async () => {
    const h = createHarness();
    await h.createRoot();
    for (let index = 0; index < 65; index += 1) await h.callSkill(`c${index}`, { id: `s${index}` });
    await h.emit("session.tool.success", { id: "c0" });
    await h.emit("session.tool.success", { id: "c64" });
    expect(h.skills()).toEqual(["s64"]);
  });

  it("keeps at most 128 root sessions, evicting the first", async () => {
    const h = createHarness();
    for (let index = 0; index < 129; index += 1) {
      await h.createRoot(`ses_${index}`);
      await h.activate("oc-hooks", `ses_${index}`);
    }
    expect(h.skills("ses_0")).toEqual([]);
    expect(h.skills("ses_1")).toEqual(["oc-hooks"]);
    expect(h.skills("ses_128")).toEqual(["oc-hooks"]);
  });

  it("evicts the least recently updated root, not the first inserted", async () => {
    const h = createHarness();
    const load = async (sessionID: string, skill = "oc-hooks") => {
      await h.createRoot(sessionID);
      await h.activate(skill, sessionID);
    };
    for (let index = 0; index < 128; index += 1) await load(`ses_${index}`);
    await h.activate("oc-voice", "ses_0");
    await load("ses_128");
    expect(h.skills("ses_0")).toEqual(["oc-hooks", "oc-voice"]);
    expect(h.skills("ses_1")).toEqual([]);
  });

  it("drops streaming deltas before skill events when the lookup queue is full", async () => {
    let answer = () => {};
    const lookup = new Promise<unknown>((resolve) => { answer = () => resolve({}); });
    const h = createHarness(() => lookup);
    await h.activate("oc-early");
    await h.callSkill("c1", { id: "oc-called" });
    for (let index = 0; index < 40; index += 1) await h.emit("session.text.delta", { delta: "x" });
    await h.emit("session.tool.success", { id: "c1" });
    expect(h.skills()).toEqual([]);
    answer();
    await settle();
    expect(h.skills()).toEqual(["oc-early", "oc-called"]);
  });

  it("captures events that arrive before the session is known to be a root", async () => {
    const h = createHarness();
    await h.activate("oc-early");
    await h.callSkill("c1", { id: "oc-called" });
    await h.emit("session.tool.success", { id: "c1" });
    await settle();
    expect(h.skills()).toEqual(["oc-early", "oc-called"]);
    expect(h.emitted).toEqual([ROOT, ROOT]);
  });

  it.each([
    ["answers", async () => ({})],
    ["fails", async () => { throw new Error("offline"); }],
  ])("keeps queued events in order when session.created arrives before the lookup %s", async (_label, answer) => {
    const h = createHarness(answer);
    await h.callSkill("c1", { id: "oc-early" });
    await h.createRoot();
    await h.emit("session.tool.success", { id: "c1" });
    await settle();
    expect(h.skills()).toEqual(["oc-early"]);
  });

  it("never mixes child and root skills", async () => {
    const h = createHarness(async ({ sessionID }) => (sessionID === ROOT ? {} : { parentID: ROOT }));
    await h.createRoot();
    await h.emit("session.created", { parentID: ROOT, agent: "copywriter" }, "ses_child");
    await h.activate("oc-root");
    await h.activate("oc-child", "ses_child");
    await h.callSkill("c1", { id: "oc-child-call" }, "ses_child");
    await h.emit("session.tool.success", { id: "c1" }, "ses_child");
    await h.activate("oc-late-child", "ses_unannounced");
    await settle();
    await h.emit("session.execution.succeeded", {}, "ses_child");
    await h.activate("oc-between-turns", "ses_child");
    expect(h.skills()).toEqual(["oc-root"]);
    expect(h.skills("ses_child")).toEqual([]);
    expect(h.skills("ses_unannounced")).toEqual([]);
    expect(h.watchdog.getChildReuseState("ses_child").loadedSkills).toEqual([
      "oc-child", "oc-child-call", "oc-between-turns",
    ]);
  });

  it("forgets a deleted root", async () => {
    const h = createHarness();
    await h.createRoot();
    await h.activate("oc-hooks");
    await h.callSkill("c1", { id: "oc-pending" });
    await h.emit("session.deleted");
    await h.emit("session.tool.success", { id: "c1" });
    await h.activate("oc-after");
    expect(h.skills()).toEqual([]);
  });
});

describe("getState rootLoadedSkills", () => {
  function handlers(getSessionLoadedSkills: (sessionID: string) => string[] | undefined) {
    const config = createDefaultConfig();
    const path = "/global/oc-studio.json";
    return createServerHandlers({
      ctx: { session: { get: async () => ({}) } } as never,
      config,
      loaded: {
        config, warnings: [], configPaths: { global: path, loaded: [path] }, globalPath: path, loadedPaths: [path],
      },
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [],
      workspaceDir: "/nonexistent-oc-studio-workspace",
      emitState: async () => undefined,
      emitPreview: async () => undefined,
      getSessionLoadedSkills,
    });
  }

  it("includes normalized skills of the requested root", async () => {
    const state = await handlers((id) => (id === ROOT ? [" oc-hooks ", "oc-hooks", ""] : []))
      .getState({ sessionID: ROOT });
    expect(state.rootLoadedSkills).toEqual(["oc-hooks"]);
  });

  it.each([[[] as string[]], [undefined]])("omits the field for %j", async (value) => {
    const state = await handlers(() => value).getState({ sessionID: ROOT });
    expect(state).not.toHaveProperty("rootLoadedSkills");
  });

  it("is declared, bounded, on the closed output schema", () => {
    const output = OcStudioRpc.methods.getState.output as unknown as { properties: Record<string, unknown> };
    expect(output.properties.rootLoadedSkills).toEqual({
      type: "array", maxItems: 24, items: { type: "string", maxLength: 80 },
    });
  });
});
