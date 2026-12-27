import { afterEach, describe, expect, it } from "vitest";
import { EffortStateManager } from "../src/effort-state.js";
import { SESSION_LIFECYCLE_EVENT_TYPES } from "../src/lifecycle.js";
import { workerDetailSchema } from "../src/rpc-telemetry.js";
import { DEFAULT_WATCHDOG_CONFIG, resolveWatchdogConfig } from "../src/watchdog-config.js";
import type { WatchdogConfig } from "../src/watchdog-config.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";
import type { WorkerWatchdogInstructionsEntryLike } from "../src/worker-watchdog.js";

const KEY = "oc-studio-worker-progress";
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

interface ProgressValue {
  kind: string;
  note: string;
  workers: Array<{ childSessionID: string; status: string }>;
}

function createHarness(config: Partial<WatchdogConfig> = {}, entry: Partial<WorkerWatchdogInstructionsEntryLike> = {}) {
  const clock = { now: 1_000_000 };
  const prompts: unknown[] = [];
  const interrupts: unknown[] = [];
  const synthetics: unknown[] = [];
  const puts: Array<{ sessionID: string; key: string; value: ProgressValue }> = [];
  const removes: Array<{ sessionID: string; key: string }> = [];
  /** What the host would currently hold, one value per session and key. */
  const entries = new Map<string, ProgressValue>();
  const effortState = new EffortStateManager();
  const session = {
    get: async () => ({}),
    prompt: async (input: unknown) => void prompts.push(input),
    interrupt: async (input: unknown) => void interrupts.push(input),
    synthetic: async (input: unknown) => void synthetics.push(input),
    instructions: {
      entry: {
        put: async (input: { sessionID: string; key: string; value: unknown }) => {
          if (input.key !== KEY) return;
          puts.push(input as (typeof puts)[number]);
          entries.set(`${input.sessionID}/${input.key}`, input.value as ProgressValue);
        },
        remove: async (input: { sessionID: string; key: string }) => {
          if (input.key !== KEY) return;
          removes.push(input);
          entries.delete(`${input.sessionID}/${input.key}`);
        },
        ...entry,
      },
    },
  };
  const watchdog = new WorkerWatchdog({
    ctx: { session },
    // A silent window longer than the test keeps stall nudges out of the way.
    config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000, silentWarnMs: 900_000, ...config },
    effortState,
    now: () => clock.now,
  });
  cleanups.push(() => watchdog.dispose());
  const emitFor = (sessionID: string, type: string, data: Record<string, unknown> = {}) =>
    watchdog.handleEvent({ type, data: { sessionID, ...data } });
  const emit = (type: string, data: Record<string, unknown> = {}) => emitFor("ses_a", type, data);
  const start = async (sessionID = "ses_a", agent = "copywriter") => {
    await emitFor(sessionID, "session.created", { parentID: "ses_root", agent });
    await emitFor(sessionID, "session.execution.started");
  };
  /** Advances the clock, ticks, and lets the entry writes settle. */
  const check = async (advanceMs = 0) => {
    clock.now += advanceMs;
    watchdog.check();
    await new Promise((resolve) => setImmediate(resolve));
  };
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const current = () => entries.get(`ses_root/${KEY}`);
  const statuses = () => current()?.workers.map((worker) => worker.status) ?? [];
  const details = () => effortState.getWorkerDetails("ses_root");
  const history = () => effortState.getWorkerHistory("ses_root");
  return {
    prompts, interrupts, synthetics, puts, removes, entries, watchdog,
    emit, emitFor, start, check, settle, current, statuses, details, history,
  };
}

type Harness = ReturnType<typeof createHarness>;

const callSkill = (h: Harness, call: string, input: Record<string, unknown>) =>
  h.emit("session.tool.called", { id: call, tool: "skill", input });

const loadSkill = async (h: Harness, call: string, input: Record<string, unknown>) => {
  await callSkill(h, call, input);
  await h.emit("session.tool.success", { id: call, tool: "skill" });
};

describe("loaded skills", () => {
  it("subscribes to native skill activation", () => {
    expect(SESSION_LIFECYCLE_EVENT_TYPES).toContain("session.skill.activated");
  });

  it("records native activations and successful skill calls once each, in order", async () => {
    const h = createHarness();
    await h.start();
    await h.emit("session.skill.activated", { id: "oc-copywriting", name: "Copywriting" });
    await loadSkill(h, "c1", { id: "oc-hooks" });
    await loadSkill(h, "c2", { name: "oc-voice" });
    await loadSkill(h, "c3", { id: "oc-copywriting" });
    await h.emit("session.skill.activated", { name: "  oc-\u0007voice\n " });
    await h.emit("session.tool.called", { id: "c4", tool: "read", input: { id: "not-a-skill" } });
    await h.emit("session.tool.success", { id: "c4", tool: "read" });
    const expected = ["oc-copywriting", "oc-hooks", "oc-voice"];
    expect(h.details()[0]?.loadedSkills).toEqual(expected);
    expect(h.history()[0]?.loadedSkills).toEqual(expected);
  });

  it("publishes on success at once, so an early release still keeps the skill in history", async () => {
    const h = createHarness();
    await h.start();
    await loadSkill(h, "c1", { id: "oc-hooks" });
    expect(h.history()[0]?.loadedSkills).toEqual(["oc-hooks"]);
  });

  it("keeps unconfirmed and failed skill calls out of details, history and progress", async () => {
    const h = createHarness();
    await h.start();
    await h.emit("session.skill.activated", { id: "oc-kept" });
    await callSkill(h, "c1", { id: "oc-pending" });
    await callSkill(h, "c2", { id: "oc-missing" });
    await h.emit("session.tool.failed", { id: "c2", tool: "skill" });
    await h.check(180_000);
    expect(h.details()[0]?.loadedSkills).toEqual(["oc-kept"]);
    expect(h.history()[0]?.loadedSkills).toEqual(["oc-kept"]);
    expect(h.statuses()[0]).toContain("skills: oc-kept.");
    expect(JSON.stringify(h.current())).not.toMatch(/oc-pending|oc-missing/);
    await h.emit("session.tool.success", { id: "c1", tool: "skill" });
    await h.check(180_000);
    expect(h.statuses()[0]).toContain("skills: oc-kept, oc-pending.");
  });

  it("caps count and length and ignores unusable names", async () => {
    const h = createHarness({ maxIdenticalToolInputCalls: 20 });
    await h.start();
    for (const name of ["", "   ", "\u0000\u200b", "x".repeat(200)]) await h.emit("session.skill.activated", { name });
    for (let index = 0; index < 40; index += 1) await h.emit("session.skill.activated", { id: `s${index}` });
    const skills = h.details()[0]?.loadedSkills ?? [];
    expect(skills).toHaveLength(24);
    expect(skills[0]).toBe("x".repeat(80));
    expect(skills.slice(1, 3)).toEqual(["s0", "s1"]);
  });

  it("survives later turns of the same child, including loads between turns", async () => {
    const h = createHarness();
    await h.start();
    await loadSkill(h, "c1", { id: "oc-first" });
    await h.emit("session.execution.succeeded");
    expect(h.history()[0]?.loadedSkills).toEqual(["oc-first"]);
    await h.emit("session.skill.activated", { id: "oc-between" });
    await h.emit("session.execution.started");
    await loadSkill(h, "c2", { id: "oc-second" });
    expect(h.details().at(-1)?.loadedSkills).toEqual(["oc-first", "oc-between", "oc-second"]);
  });

  it("serializes loaded skills and cache reads through the closed RPC schema", () => {
    expect(workerDetailSchema.properties.loadedSkills).toEqual({
      type: "array", maxItems: 24, items: { type: "string", maxLength: 80 },
    });
    expect(workerDetailSchema.properties.cacheReadTokens).toEqual({ type: "number" });
  });
});

describe("director progress reports", () => {
  it("defaults to three minutes and clamps the range", () => {
    expect(DEFAULT_WATCHDOG_CONFIG.progressReportIntervalMs).toBe(180_000);
    expect(resolveWatchdogConfig({ progressReportIntervalMs: 0 }).progressReportIntervalMs).toBe(0);
    expect(resolveWatchdogConfig({ progressReportIntervalMs: -1 }).progressReportIntervalMs).toBe(0);
    expect(resolveWatchdogConfig({ progressReportIntervalMs: 9e9 }).progressReportIntervalMs).toBe(3_600_000);
  });

  it("replaces one root entry each interval without messaging or touching any session", async () => {
    const h = createHarness();
    await h.start();
    await loadSkill(h, "c1", { id: "oc-hooks" });
    await h.check(179_999);
    expect(h.puts).toEqual([]);
    await h.check(1);
    await h.check();
    expect(h.puts).toEqual([{
      sessionID: "ses_root",
      key: KEY,
      value: {
        kind: "worker-progress",
        note: expect.stringContaining("Status only"),
        workers: [{
          childSessionID: "ses_a",
          status: "[OC-Studio] copywriter still running · phase: thinking (last: skill) · skills: oc-hooks.",
        }],
      },
    }]);
    // Unchanged text is not rewritten, so the root prompt cache is left alone.
    for (let index = 0; index < 3; index += 1) await h.check(180_000);
    expect(h.puts).toHaveLength(1);
    await h.emit("session.tool.called", { id: "c2", tool: "read", input: {} });
    await h.check(180_000);
    expect(h.puts).toHaveLength(2);
    expect(h.entries.size).toBe(1);
    expect(h.statuses()).toEqual([expect.stringContaining("(last: read)")]);
    expect([h.prompts, h.interrupts, h.synthetics]).toEqual([[], [], []]);
  });

  it.each(["succeeded", "failed", "interrupted"])("drops a worker at once when it %s", async (outcome) => {
    const h = createHarness();
    await h.start();
    await h.start("ses_b", "art-director");
    await h.check(180_000);
    expect(h.statuses()).toHaveLength(2);
    await h.emit(`session.execution.${outcome}`);
    await h.settle();
    expect(h.current()?.workers.map((worker) => worker.childSessionID)).toEqual(["ses_b"]);
    await h.emitFor("ses_b", `session.execution.${outcome}`);
    await h.settle();
    expect(h.entries.size).toBe(0);
    expect(h.removes).toEqual([{ sessionID: "ses_root", key: KEY }]);
  });

  it("drops a deleted worker and caps the listed ones", async () => {
    const h = createHarness();
    for (let index = 0; index < 12; index += 1) await h.start(`ses_${index}`);
    await h.check(180_000);
    expect(h.statuses()).toHaveLength(8);
    for (let index = 0; index < 12; index += 1) await h.emitFor(`ses_${index}`, "session.deleted");
    await h.settle();
    expect(h.entries.size).toBe(0);
  });

  it("removes the entry when the worker finishes while its write is in flight", async () => {
    let release = () => {};
    const removed: string[] = [];
    const h = createHarness({}, {
      put: () => new Promise<void>((resolve) => { release = resolve; }),
      remove: async ({ sessionID, key }) => void (key === KEY && removed.push(sessionID)),
    });
    await h.start();
    await h.check(180_000);
    await h.emit("session.execution.succeeded");
    release();
    await h.settle();
    expect(removed).toEqual(["ses_root"]);
  });

  it("sanitizes and caps the agent and tool names", async () => {
    const h = createHarness();
    await h.start("ses_a", `copy\n\twriter\u0007\u200b\u202e${"x".repeat(200)}`);
    await h.emit("session.tool.called", { id: "c1", tool: `bad\r\ntool\u0000${"y".repeat(200)}`, input: {} });
    await h.check(180_000);
    const [status] = h.statuses();
    expect(status).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(status).toContain(`[OC-Studio] copy writer${"x".repeat(69)} still running ·`);
    expect(status).toContain(`(last: bad tool${"y".repeat(72)})`);
  });

  it("restarts the interval with a new turn", async () => {
    const h = createHarness();
    await h.start();
    await h.check(180_000);
    await h.emit("session.execution.succeeded");
    await h.check(180_000);
    await h.emit("session.execution.started");
    await h.check(179_999);
    expect(h.puts).toHaveLength(1);
    await h.check(1);
    expect(h.puts).toHaveLength(2);
  });

  it("is disabled by an interval of zero", async () => {
    const h = createHarness({ progressReportIntervalMs: 0 });
    await h.start();
    await h.check(600_000);
    expect(h.puts).toEqual([]);
  });

  it("reports a worker queued at the resource gate", async () => {
    const h = createHarness();
    await h.start();
    h.watchdog.setResourceWait("ses_a", true);
    await h.check(180_000);
    expect(h.statuses()[0]).toContain("phase: waiting for resource slot");
    expect([h.prompts, h.interrupts]).toEqual([[], []]);
  });

  it.each([false, true])("removes entries on dispose (preserveEntries: %s)", async (preserveEntries) => {
    const h = createHarness();
    await h.start();
    await h.check(180_000);
    h.watchdog.dispose({ preserveEntries });
    await h.settle();
    expect(h.entries.size).toBe(0);
  });

  it.each([
    ["no put method", { put: undefined }],
    ["a throwing put", { put: () => { throw new Error("no"); } }],
    ["a rejecting put", { put: () => Promise.reject(new Error("no")) }],
  ])("keeps ticking with %s", async (_label, entry) => {
    const h = createHarness({ silentWarnMs: 90_000 }, entry);
    await h.start();
    await h.check(180_000);
    expect(h.prompts).toHaveLength(1);
  });
});
