import { afterEach, describe, expect, it, vi } from "vitest";
import { adoptBackgroundWorker } from "../src/delegation-workers-model.js";
import { EffortStateManager } from "../src/effort-state.js";
import type { StorageLike } from "../src/effort-state.js";
import { SESSION_LIFECYCLE_EVENT_TYPES, watchSessionLifecycle } from "../src/lifecycle.js";
import { UsageTelemetry } from "../src/watchdog/usage-telemetry.js";
import { DEFAULT_WATCHDOG_CONFIG } from "../src/watchdog-config.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function createHarness(session: Record<string, unknown> = {}) {
  const clock = { now: 1_000_000 };
  const prompts: unknown[] = [];
  const puts: Array<{ sessionID: string; key: string; value: any }> = [];
  const interrupts: string[] = [];
  const entry: Record<string, unknown> = {
    put: async (input: (typeof puts)[number]) => void puts.push(input),
    remove: async () => undefined,
  };
  const effortState = new EffortStateManager();
  const completed: unknown[] = [];
  const watchdog = new WorkerWatchdog({
    onWorkerCompleted: (info) => void completed.push(info),
    ctx: {
      session: {
        get: async () => ({}),
        prompt: async (input) => void prompts.push(input),
        interrupt: async (input) => void interrupts.push(input.sessionID),
        instructions: { entry },
        ...session,
      },
    },
    config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000, progressReportIntervalMs: 0 },
    effortState,
    now: () => clock.now,
  });
  cleanups.push(() => watchdog.dispose());
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const emit = async (type: string, data: Record<string, unknown>) => {
    await watchdog.handleEvent({ type, data: { sessionID: "ses_a", ...data } });
    await settle();
  };
  const start = async (extra: Record<string, unknown> = {}) => {
    await emit("session.created", { parentID: "ses_root", agent: "copywriter", ...extra });
    await emit("session.execution.started", {});
  };
  const check = async (advanceMs = 0) => {
    clock.now += advanceMs;
    watchdog.check();
    await settle();
  };
  return { clock, completed, interrupts, prompts, puts, entry, effortState, watchdog, emit, start, check };
}

const { silentWarnMs, activeToolMultiplier } = DEFAULT_WATCHDOG_CONFIG;

describe("H1: transient root resolution failures", () => {
  it.each(["a child event", "a tick"])("retries on %s instead of settling on the intermediate parent", async (trigger) => {
    let failures = 1;
    const h = createHarness({
      get: async ({ sessionID }: { sessionID: string }) => {
        if (sessionID === "ses_mid" && failures-- > 0) throw new Error("busy");
        return sessionID === "ses_mid" ? { parentID: "ses_root" } : {};
      },
    });
    await h.start({ parentID: "ses_mid" });
    expect(h.effortState.getWorkerDetails("ses_root")).toEqual([]);
    h.clock.now += 6_000;
    if (trigger === "a tick") await h.check();
    else await h.emit("session.text.delta", { delta: "x" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(h.effortState.getWorkerDetails("ses_root")).toMatchObject([{ childSessionID: "ses_a" }]);
  });
});

describe("H4: active work across a reconnect is unconfirmed, not dropped", () => {
  const WORK: Array<[string, Record<string, unknown>]> = [
    ["session.tool.called", { id: "c1", tool: "render", input: {}, assistantMessageID: "m1" }],
    ["session.shell.started", { shellID: "sh_1" }],
    ["session.compaction.started", {}],
  ];
  const unconfirmedGraceMs = Math.max(activeToolMultiplier * silentWarnMs, 600_000);

  async function reconnected(type: string, data: Record<string, unknown>) {
    const h = createHarness();
    await h.start();
    await h.emit(type, data);
    h.watchdog.suspend();
    h.watchdog.resume();
    return h;
  }

  /** Lets a stall run through the nudge and the grace that follows it. */
  async function stall(h: ReturnType<typeof createHarness>) {
    await h.check(silentWarnMs);
    await h.check(DEFAULT_WATCHDOG_CONFIG.graceAfterNudgeMs);
  }

  it("leaves a silently running render alone and keeps its output path", async () => {
    const h = await reconnected("session.tool.called", {
      id: "c1", tool: "render", input: { output_path: "out/final.mp4" },
    });
    await stall(h);
    expect([h.prompts, h.interrupts]).toEqual([[], []]);
    await h.emit("session.tool.success", { id: "c1" });
    await h.emit("session.execution.succeeded", {});
    expect(h.completed).toEqual([expect.objectContaining({ producedFiles: ["out/final.mp4"] })]);
  });

  it.each(WORK)("drops a lost %s once the next step starts", async (type, data) => {
    for (const signal of ["session.step.started", "session.reasoning.delta"]) {
      const h = await reconnected(type, data);
      await h.emit(signal, { delta: "next", assistantMessageID: "m2" });
      await stall(h);
      expect(h.interrupts).toEqual(["ses_a"]);
    }
  });

  it("keeps a running tool when the delta belongs to its own step", async () => {
    const h = await reconnected(...WORK[0]!);
    await h.emit("session.text.delta", { delta: "still streaming", assistantMessageID: "m1" });
    await stall(h);
    expect(h.interrupts).toEqual([]);
  });

  it.each(WORK)("drops a silent %s after the bounded grace", async (type, data) => {
    const h = await reconnected(type, data);
    await h.check(unconfirmedGraceMs - 1);
    expect(h.interrupts).toEqual([]);
    await h.check(1);
    await h.check(DEFAULT_WATCHDOG_CONFIG.graceAfterNudgeMs);
    expect(h.interrupts).toEqual(["ses_a"]);
  });

  it("confirms a tool again on progress, so the grace no longer applies", async () => {
    const h = await reconnected(...WORK[0]!);
    await h.emit("session.tool.progress", { id: "c1", metadata: { percent: 50 } });
    await h.check(unconfirmedGraceMs);
    await h.check(DEFAULT_WATCHDOG_CONFIG.graceAfterNudgeMs);
    expect(h.interrupts).toEqual([]);
  });
});

describe("P2: frozen tool.progress heartbeats", () => {
  const run = async (metadata: (round: number) => unknown) => {
    const h = createHarness();
    await h.start();
    await h.emit("session.tool.called", { id: "c1", tool: "render", input: {} });
    const step = silentWarnMs / 2;
    for (let round = 0; round <= activeToolMultiplier * 2 + 2; round += 1) {
      h.clock.now += step;
      await h.emit("session.tool.progress", { id: "c1", metadata: metadata(round) });
      await h.check();
    }
    return h.prompts.length;
  };

  it("lets identical heartbeats count as a stall", async () => {
    expect(await run(() => ({ percent: 10 }))).toBeGreaterThan(0);
  });

  it("treats changing metadata as progress", async () => {
    expect(await run((round) => ({ percent: round }))).toBe(0);
  });
});

describe("P3: recovery guidance survives a missing entry.put", () => {
  it("writes it on a later tick once put is available", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const h = createHarness();
    const put = h.entry.put;
    delete h.entry.put;
    await h.start();
    await h.emit("session.execution.failed", { error: { status: 401 } });
    expect(h.puts).toEqual([]);
    h.entry.put = put;
    await h.check();
    expect(h.puts).toMatchObject([{ sessionID: "ses_root", value: { childSessionID: "ses_a" } }]);
    await h.check();
    expect(h.puts).toHaveLength(1);
    vi.restoreAllMocks();
  });
});

describe("Low-11/12: failed step usage and late agent names", () => {
  it("sums tokens and cost of a failed step once", () => {
    expect(SESSION_LIFECYCLE_EVENT_TYPES).toContain("session.step.failed");
    const usage = new UsageTelemetry();
    const base = { assistantMessageID: "m" };
    usage.ingest("session.step.started", "s", { ...base, started: 1 }, 1);
    const failed = { ...base, cost: 0.5, tokens: { input: 10, output: 2 } };
    usage.ingest("session.step.failed", "s", failed, 2);
    usage.ingest("session.step.failed", "s", failed, 3);
    usage.ingest("session.step.failed", "other", base, 3);
    expect(usage.get("s")).toMatchObject({ inputTokens: 10, outputTokens: 2, costUsd: 0.5, stepCount: 1 });
    expect(usage.get("other")?.stepCount ?? 0).toBe(0);
  });

  it("takes the agent from step.started when the session did not name one", async () => {
    const h = createHarness();
    await h.start({ agent: undefined });
    await h.emit("session.step.started", { agent: "art-director" });
    expect(h.effortState.getWorkerDetails("ses_root")).toMatchObject([{ roleId: "art-director" }]);
  });
});

async function runLifecycle(
  events: Array<{ type: string; data: Record<string, unknown> }>,
  options: Partial<Parameters<typeof watchSessionLifecycle>[1]>,
): Promise<void> {
  const controller = new AbortController();
  const ctx = {
    event: {
      subscribe: () => (async function* () {
        yield* events;
      })(),
    },
  } as unknown as Parameters<typeof watchSessionLifecycle>[0];
  await watchSessionLifecycle(ctx, {
    signal: controller.signal,
    effortState: new EffortStateManager(),
    emitState: async () => undefined,
    ...options,
  });
}

describe("L3: slow state emission", () => {
  it("does not hold back the next lifecycle event", async () => {
    const ended: string[] = [];
    const done = runLifecycle(
      ["a", "b"].map((sessionID) => ({ type: "session.execution.succeeded", data: { sessionID } })),
      { emitState: () => new Promise<void>(() => {}), onTerminalSession: (sessionID) => void ended.push(sessionID) },
    );
    await Promise.race([done, new Promise((resolve) => setTimeout(resolve, 100))]);
    expect(ended).toEqual(["a", "b"]);
  });
});

function mapStorage(): StorageLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key) => structuredClone(data.get(key)),
    set: async (key, value) => void data.set(key, structuredClone(value)),
    remove: async (key) => void data.delete(key),
  };
}

describe("P7/M8: bounded and persisted session state", () => {
  it("evicts the least recently used session beyond 200", () => {
    const state = new EffortStateManager();
    for (let index = 0; index < 201; index += 1) {
      state.setEffortSync(`s${index}`, "deep");
      state.addRecentPreview(`s${index}`, "a.png");
    }
    expect(state.getActivity("s0")).toEqual([]);
    expect(state.getRecentPreviews("s0")).toEqual([]);
    expect(state.getExplicitEffortSync("s0")).toBeUndefined();
    expect(state.getActivity("s200").length).toBeGreaterThan(0);
  });

  it("restores history and activity after a reload, closing rows that were still open", async () => {
    const storage = mapStorage();
    const first = new EffortStateManager(storage);
    first.upsertWorkerDetail("root", { id: "done", roleId: "copywriter" });
    first.removeWorkerDetail("root", "done", { status: "completed" });
    first.upsertWorkerDetail("root", { id: "open", roleId: "copywriter" });
    first.recordActivity("root", { kind: "export", label: "Produced a.md", path: "a.md" });
    await first.flushActivity();

    const second = new EffortStateManager(storage);
    second.recordActivity("root", { kind: "tool", label: "after reload" });
    await second.hydrateActivity("root");
    expect(second.getActivity("root").map((entry) => entry.label)).toEqual(["after reload", "Produced a.md"]);
    expect(second.getWorkerHistory("root").map((row) => [row.id, row.status])).toEqual([
      ["open", "cancelled"],
      ["done", "completed"],
    ]);
    await second.flushActivity();
    const third = new EffortStateManager(storage);
    await third.hydrateActivity("root");
    expect(third.getActivity("root")).toHaveLength(2);

    await third.clearSession("root");
    expect([...storage.data.keys()]).toEqual([]);
    expect((third as unknown as { generations: Map<string, number> }).generations.has("root")).toBe(false);
  });

  it.each(["absent", "read-only", "unreadable"])("never throws when storage is %s", async (kind) => {
    const fail = async () => {
      throw new Error("no");
    };
    const storage = kind === "absent"
      ? undefined
      : { ...mapStorage(), set: fail, remove: fail, ...(kind === "unreadable" ? { get: fail } : {}) };
    const state = new EffortStateManager(storage);
    state.recordActivity("root", { kind: "tool", label: "x" });
    await state.hydrateActivity("root");
    await state.flushActivity();
    await state.clearSession("root");
  });

  it("removes the stored records of an evicted session", async () => {
    const storage = mapStorage();
    const state = new EffortStateManager(storage);
    state.recordActivity("s0", { kind: "tool", label: "x" });
    await state.flushActivity();
    for (let index = 1; index <= 200; index += 1) state.recordActivity(`s${index}`, { kind: "tool", label: "x" });
    await state.flushActivity();
    expect(storage.data.has("oc-studio:activity:v1:s0")).toBe(false);
    expect(storage.data.size).toBe(200);
  });

  it("caps oversized stored strings and arrays", async () => {
    const storage = mapStorage();
    const huge = `a\u0000\u202e${"x".repeat(5_000)}`;
    storage.data.set("oc-studio:activity:v1:root", {
      history: Array.from({ length: 500 }, (_, index) => ({
        id: `w${index}`, status: "completed", label: huge, taskSummary: huge, resultExcerpt: `l1\n\tl2\u0007${huge}`,
      })),
      activity: Array.from({ length: 500 }, (_, index) => ({ id: `a${index}`, kind: "tool", label: huge, path: huge })),
    });
    const state = new EffortStateManager(storage);
    await state.hydrateActivity("root");
    const [row] = state.getWorkerHistory("root");
    const [entry] = state.getActivity("root");
    expect(state.getWorkerHistory("root")).toHaveLength(30);
    expect(state.getActivity("root")).toHaveLength(100);
    for (const value of [row!.label, row!.taskSummary, entry!.label, entry!.path]) {
      expect(value).toHaveLength(200);
      expect(value).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    }
    expect(row!.resultExcerpt).toHaveLength(2_000);
    expect(row!.resultExcerpt!.startsWith("l1\n\tl2 a x")).toBe(true);
  });

  it("drops a child's cached mode and previews when its execution ends", async () => {
    const effortState = new EffortStateManager();
    effortState.addWorker("root", "copywriter:child");
    adoptBackgroundWorker(effortState, "root", {
      workerKey: "copywriter:child", agent: "copywriter", childSessionID: "child", startedAt: new Date().toISOString(),
    });
    effortState.setEffortSync("child", "deep");
    effortState.addRecentPreview("child", "a.png");
    await runLifecycle([{ type: "session.execution.succeeded", data: { sessionID: "child" } }], { effortState });
    expect(effortState.getExplicitEffortSync("child")).toBeUndefined();
    expect(effortState.getRecentPreviews("child")).toEqual([]);
  });
});
