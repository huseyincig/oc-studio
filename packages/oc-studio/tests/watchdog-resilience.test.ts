import { afterEach, describe, expect, it } from "vitest";
import { trackDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { classifyFailure, formatFailureGuidance } from "../src/failure-classifier.js";
import { EmissionGuard, STEER_IMMUNE_MS } from "../src/watchdog/emission-guard.js";
import type { SteerRequest } from "../src/watchdog/emission-guard.js";
import { MAX_USAGE_SESSIONS, UsageTelemetry } from "../src/watchdog/usage-telemetry.js";
import { DEFAULT_WATCHDOG_CONFIG } from "../src/watchdog-config.js";
import type { WatchdogConfig } from "../src/watchdog-config.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";
import type { WorkerCompletionInfo, WorkerWatchdogOptions } from "../src/worker-watchdog.js";

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function createHarness(
  config: Partial<WatchdogConfig> = {},
  options: Partial<WorkerWatchdogOptions> = {},
) {
  const clock = { now: 1_000_000 };
  const prompts: Array<{ sessionID: string; text: string }> = [];
  const interrupts: string[] = [];
  const puts: Array<{ sessionID: string; value: any }> = [];
  const removes: string[] = [];
  const effortState = new EffortStateManager();
  const watchdog = new WorkerWatchdog({
    ctx: {
      session: {
        get: async () => ({}),
        prompt: async (input) => {
          prompts.push(input);
        },
        interrupt: async (input) => {
          interrupts.push(input.sessionID);
        },
        instructions: {
          entry: {
            put: async (input) => {
              puts.push(input);
            },
            remove: async (input) => {
              removes.push(input.sessionID);
            },
          },
        },
      },
    },
    config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000, ...config },
    effortState,
    now: () => clock.now,
    ...options,
  });
  cleanups.push(() => watchdog.dispose());
  const emit = (type: string, data: Record<string, unknown>, created?: number) =>
    watchdog.handleEvent({ type, data, ...(created === undefined ? {} : { created }) });
  const start = async (child: string, extra: Record<string, unknown> = {}) => {
    await emit("session.created", { sessionID: child, parentID: "ses_root", agent: "copywriter", ...extra });
    await emit("session.execution.started", { sessionID: child });
  };
  const check = async (advanceMs = 0) => {
    clock.now += advanceMs;
    watchdog.check();
    for (let round = 0; round < 6; round += 1) await Promise.resolve();
  };
  const detail = (id: string) => effortState.getWorkerDetails("ses_root").find((entry) => entry.id === id);
  const ids = () => effortState.getWorkerDetails("ses_root").map((entry) => entry.id).sort();
  return { clock, prompts, interrupts, puts, removes, effortState, watchdog, emit, start, check, detail, ids };
}

type Harness = ReturnType<typeof createHarness>;

function trackPair(harness: Harness, descriptions: [string, string]): void {
  descriptions.forEach((description, index) => {
    trackDelegatedWorker(
      harness.effortState,
      { sessionID: "ses_root", callID: `call-${index}`, input: { description } },
      "copywriter",
    );
  });
}

const progress = (harness: Harness, callID: string, child: string) =>
  harness.emit("session.tool.progress", {
    sessionID: "ses_root",
    id: callID,
    metadata: { sessionID: child, status: "running" },
  });

describe("K3: exact parallel child binding", () => {
  it("binds by parent tool.progress, in any order, without cross-contamination", async () => {
    const bound: string[][] = [];
    const harness = createHarness({}, { onChildBoundByCall: (...args) => bound.push(args) });
    trackPair(harness, ["Draft hooks", "Draft hooks"]);
    await harness.start("ses_a", { title: "Draft hooks" });
    await harness.start("ses_b", { title: "Draft hooks" });
    expect(harness.ids()).toEqual([
      "copywriter:call-0",
      "copywriter:call-1",
      "copywriter:ses_a",
      "copywriter:ses_b",
    ]);
    await harness.emit("session.text.delta", { sessionID: "ses_a", delta: "from A" });
    await harness.emit("session.text.delta", { sessionID: "ses_b", delta: "from worker B" });
    expect(harness.detail("copywriter:call-0")?.childSessionID).toBeUndefined();

    // B's call is the second one: order of creation must not decide.
    await progress(harness, "call-1", "ses_b");
    await progress(harness, "call-0", "ses_a");
    await progress(harness, "call-0", "ses_a");
    expect(harness.ids()).toEqual(["copywriter:call-0", "copywriter:call-1"]);
    expect(harness.detail("copywriter:call-0")).toMatchObject({ childSessionID: "ses_a", outputChars: 6 });
    expect(harness.detail("copywriter:call-1")).toMatchObject({ childSessionID: "ses_b", outputChars: 13 });
    expect(bound).toEqual([
      ["ses_root", "call-1", "ses_b"],
      ["ses_root", "call-0", "ses_a"],
    ]);
  });

  it("binds by a unique session title when the call is not yet known", async () => {
    const harness = createHarness();
    trackPair(harness, ["Write captions", "Write script"]);
    await harness.start("ses_b", { title: "Write script" });
    await harness.start("ses_a", { title: "Write captions" });
    expect(harness.ids()).toEqual(["copywriter:call-0", "copywriter:call-1"]);
    expect(harness.detail("copywriter:call-0")?.childSessionID).toBe("ses_a");
    expect(harness.detail("copywriter:call-1")?.childSessionID).toBe("ses_b");
  });

  it("lets the host binding correct an earlier weaker match", async () => {
    const harness = createHarness();
    trackDelegatedWorker(harness.effortState, { sessionID: "ses_root", callID: "call-0" }, "copywriter");
    await harness.start("ses_b");
    expect(harness.detail("copywriter:call-0")?.childSessionID).toBe("ses_b");
    await progress(harness, "call-0", "ses_a");
    await harness.start("ses_a");
    expect(harness.detail("copywriter:call-0")?.childSessionID).toBe("ses_a");
    await harness.emit("session.text.delta", { sessionID: "ses_b", delta: "late" });
    expect(harness.detail("copywriter:call-0")?.childSessionID).toBe("ses_a");
    expect(harness.detail("copywriter:ses_b")?.outputChars).toBe(4);
  });

  it("does not treat a call ID shared by two children as exact", async () => {
    const harness = createHarness();
    trackPair(harness, ["same", "same"]);
    await harness.start("ses_a");
    await harness.start("ses_b");
    await progress(harness, "call-0", "ses_a");
    await progress(harness, "call-0", "ses_b");
    await harness.emit("session.text.delta", { sessionID: "ses_b", delta: "B" });
    expect(harness.detail("copywriter:call-0")?.childSessionID).not.toBe("ses_b");
  });
});

describe("K9: provider retry grace", () => {
  it("defers the silent stall until the retry is due, then restarts the quiet window", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    await harness.emit("session.retry.scheduled", { sessionID: "ses_a", attempt: 1, at: harness.clock.now + 200_000 });
    await harness.check(199_000);
    await harness.check(2_000);
    expect(harness.prompts).toHaveLength(0);
    await harness.check(DEFAULT_WATCHDOG_CONFIG.silentWarnMs);
    expect(harness.prompts).toHaveLength(1);
  });

  it("caps the grace at five minutes and ends it on real progress", async () => {
    const capped = createHarness();
    await capped.start("ses_a");
    await capped.emit("session.retry.scheduled", { sessionID: "ses_a", at: capped.clock.now + 3_600_000 });
    await capped.check(300_000 + DEFAULT_WATCHDOG_CONFIG.silentWarnMs);
    expect(capped.prompts).toHaveLength(1);

    const resumed = createHarness();
    await resumed.start("ses_a");
    await resumed.emit("session.retry.scheduled", { sessionID: "ses_a", at: resumed.clock.now + 300_000 });
    await resumed.emit("session.text.delta", { sessionID: "ses_a", delta: "back" });
    await resumed.check(DEFAULT_WATCHDOG_CONFIG.silentWarnMs);
    expect(resumed.prompts).toHaveLength(1);
  });
});

describe("Y3: EmissionGuard", () => {
  const request = (over: Partial<SteerRequest>): SteerRequest => ({
    kind: "repetition",
    key: "render the final frame",
    now: 0,
    budget: 4,
    active: true,
    phase: "thinking",
    ...over,
  });

  it("never steers an idle or finished worker", () => {
    const guard = new EmissionGuard();
    expect(guard.allow(request({ active: false }))).toBe(false);
    expect(guard.allow(request({ phase: "idle" }))).toBe(false);
  });

  it("drops paraphrases of an alert already sent in the turn", () => {
    const guard = new EmissionGuard();
    expect(guard.allow(request({}))).toBe(true);
    expect(guard.allow(request({ key: "  Render the FINAL frame, again!", now: 60_000 }))).toBe(false);
    expect(guard.allow(request({ key: "read", now: 60_000 }))).toBe(true);
    guard.resetTurn();
    expect(guard.allow(request({ now: 61_000 }))).toBe(true);
  });

  it("holds same or lower severity in the immune window and passes higher", () => {
    const guard = new EmissionGuard();
    expect(guard.allow(request({ kind: "silent", key: "one" }))).toBe(true);
    expect(guard.allow(request({ kind: "silent", key: "two", now: 1 }))).toBe(false);
    expect(guard.allow(request({ key: "three", now: 2 }))).toBe(true);
    expect(guard.allow(request({ kind: "tool_loop", key: "four", now: 3 }))).toBe(false);
    expect(guard.allow(request({ kind: "silent", key: "five", now: 2 + STEER_IMMUNE_MS }))).toBe(true);
    guard.noteInterrupt(100_000);
    guard.resetTurn();
    expect(guard.allow(request({ now: 100_001 }))).toBe(false);
    expect(guard.allow(request({ now: 100_000 + STEER_IMMUNE_MS }))).toBe(true);
  });

  it("enforces the per-turn budget", () => {
    const guard = new EmissionGuard();
    const sent = ["a", "b", "c", "d"].map((key, index) =>
      guard.allow(request({ key, budget: 3, now: index * 20_000 })),
    );
    expect(sent).toEqual([true, true, true, false]);
  });
});

async function callTool(harness: Harness, id: string, input: unknown, tool = "read"): Promise<void> {
  await harness.emit("session.tool.called", { sessionID: "ses_a", id, tool, input });
  await harness.emit("session.tool.success", { sessionID: "ses_a", id });
}

describe("G2: input loop and dead stream", () => {
  it("steers once on equivalent inputs and never escalates from that alone", async () => {
    const harness = createHarness({ maxIdenticalToolInputCalls: 3 });
    await harness.start("ses_a");
    await callTool(harness, "1", { path: "a.md" });
    await callTool(harness, "2", { path: " a.md" });
    expect(harness.prompts).toHaveLength(0);
    await callTool(harness, "3", '"unrelated"', "list");
    await callTool(harness, "4", { path: "a.md" });
    await callTool(harness, "5", { path: "a.md " });
    await callTool(harness, "6", { path: "a.md" });
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain("same input");
    expect(harness.interrupts).toEqual([]);
    expect(harness.detail("copywriter:ses_a")?.health).toBe("healthy");
  });

  it("leaves ordinary deep reasoning alone and reminds only past the high threshold", async () => {
    const harness = createHarness({ deadStreamMinReasoningChars: 10_000, maxRepeatedClauses: 20 });
    await harness.start("ses_a");
    let step = 0;
    const think = async (rounds: number) => {
      for (let round = 0; round < rounds; round += 1) {
        step += 1;
        const tag = `${step.toString(36)}q${(step * 7919).toString(36)}`;
        await harness.emit("session.reasoning.delta", {
          sessionID: "ses_a",
          delta: `Idea ${tag} weighs ${tag} against ${tag}. `.repeat(1) + "\n",
        });
        await harness.check(1_000);
      }
    };
    await think(20);
    expect(harness.prompts).toHaveLength(0);
    await think(500);
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain("no output yet");
    expect(harness.interrupts).toEqual([]);
    expect(harness.detail("copywriter:ses_a")?.health).toBe("healthy");
  });
});

describe("reminders and the nudge budget", () => {
  it("still nudges a silent stall after a dead-stream reminder used the only steer", async () => {
    const harness = createHarness({ maxSteersPerTurn: 1, deadStreamMinReasoningChars: 10_000 });
    await harness.start("ses_a");
    const delta = Array.from({ length: 900 }, (_, i) => `idea${i.toString(36)}x${(i * 7919).toString(36)}`).join(" ");
    await harness.emit("session.reasoning.delta", { sessionID: "ses_a", delta });
    await harness.check(1_000);
    expect(harness.prompts).toHaveLength(1);
    expect(harness.prompts[0]!.text).toContain("no output yet");
    await harness.check(DEFAULT_WATCHDOG_CONFIG.silentWarnMs);
    expect(harness.prompts).toHaveLength(2);
  });
});

describe("background quota failure", () => {
  const fail = async (error: Record<string, unknown>) => {
    const cooled: unknown[] = [];
    const harness = createHarness({}, {
      getRoleHasFallback: () => true,
      onPrimaryFailure: (info) => cooled.push(info),
    });
    await harness.start("ses_a");
    await harness.emit("session.execution.failed", { sessionID: "ses_a", error });
    return { cooled, puts: harness.puts };
  };

  it("cools the primary and offers one fallback delegation", async () => {
    const { cooled, puts } = await fail({ type: "provider.quota", message: "quota exceeded" });
    expect(cooled).toEqual([expect.objectContaining({ failureClass: "quota" })]);
    expect(JSON.stringify(puts.at(-1)!.value)).toContain("use its configured fallback");
    const classified = classifyFailure({ type: "provider.quota" });
    expect(formatFailureGuidance(classified, { hasFallback: true })).toContain("configured fallback");
    expect(formatFailureGuidance(classified)).toContain("Do NOT retry");
  });

  it.each([
    { status: 402, message: "payment required" },
    { type: "provider.auth", status: 401 },
    { message: "Your account has been disabled" },
  ])("never offers a fallback for %j", async (error) => {
    const { cooled, puts } = await fail(error);
    expect(cooled).toEqual([]);
    expect(JSON.stringify(puts.map((put) => put.value))).not.toContain("configured fallback");
    expect(formatFailureGuidance(classifyFailure(error), { hasFallback: true })).toContain("Do NOT retry");
  });
});

describe("Y6 and K8-prep: produced files and recovery persistence", () => {
  const produce = async (harness: Harness) => {
    await callTool(harness, "w", { filePath: "projects/x/brief.md" }, "write");
    await callTool(harness, "r", { path: "library/source.png" }, "read");
    await callTool(harness, "e", { path: "in.svg", outputPath: "projects/x/out.png" }, "oc-inkscape_export");
    await harness.emit("session.tool.called", { sessionID: "ses_a", id: "f", tool: "write", input: { path: "no.md" } });
    await harness.emit("session.tool.failed", { sessionID: "ses_a", id: "f", error: "denied" });
    await harness.emit("session.step.ended", {
      sessionID: "ses_a",
      files: ["projects/x/brief.md", "projects/x/cut.mp4", "../escape.md", "bad\nname.md"],
    });
  };
  const files = ["projects/x/brief.md", "projects/x/out.png", "projects/x/cut.mp4"];
  const interrupt = async (harness: Harness) => {
    await harness.check(DEFAULT_WATCHDOG_CONFIG.silentWarnMs);
    await harness.check(DEFAULT_WATCHDOG_CONFIG.graceAfterNudgeMs);
  };

  it("names successful outputs in the recovery note", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    await produce(harness);
    await interrupt(harness);
    const note = harness.puts.at(-1)!.value;
    expect(note.producedFiles).toEqual(files);
    expect(note.instruction).toContain("instead of regenerating");
  });

  it("reports the outputs and final text of a completed worker", async () => {
    const done: WorkerCompletionInfo[] = [];
    const harness = createHarness({}, { onWorkerCompleted: (info) => done.push(info) });
    await harness.start("ses_a");
    await produce(harness);
    await harness.emit("session.text.ended", { sessionID: "ses_a", text: "Delivered." });
    await harness.emit("session.execution.succeeded", { sessionID: "ses_a" });
    expect(done).toEqual([
      expect.objectContaining({
        rootSessionID: "ses_root",
        childSessionID: "ses_a",
        agent: "copywriter",
        finalText: "Delivered.",
        producedFiles: files,
      }),
    ]);
  });

  it("keeps notes across a configured reload and retracts them afterwards", async () => {
    const first = createHarness({}, { preserveRecoveryEntries: true });
    await first.start("ses_a");
    await interrupt(first);
    const stamps = JSON.parse(JSON.stringify(first.watchdog.snapshotRecovery()));
    first.watchdog.dispose();
    expect(first.removes).toEqual([]);

    const next = createHarness();
    next.watchdog.hydrateRecovery(stamps);
    await next.emit("session.deleted", { sessionID: "ses_root" });
    expect(next.removes).toEqual(["ses_root"]);

    const retried = createHarness();
    retried.watchdog.hydrateRecovery(stamps);
    await retried.start("ses_b");
    await interrupt(retried);
    expect(retried.puts.at(-1)!.value.instruction).toContain("Do NOT start another delegation");
  });

  it("removes notes on dispose by default and ignores malformed stamps", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    await interrupt(harness);
    harness.watchdog.hydrateRecovery({ roots: [null, { rootSessionID: 4 }, { rootSessionID: "r", interrupted: [1] }] });
    harness.watchdog.dispose();
    expect(harness.removes).toEqual(["ses_root"]);
  });
});

describe("O1: usage telemetry", () => {
  const model = { providerID: "acme", id: "m1" };
  const tokens = { input: 100, output: 40, reasoning: 10, cache: { read: 5, write: 2 } };

  async function step(harness: Harness, sessionID: string, messageID: string, at: number): Promise<void> {
    const base = { sessionID, assistantMessageID: messageID };
    await harness.emit("session.step.started", { ...base, model, started: at }, at);
    await harness.emit("session.step.first-token", base, at + 200);
    await harness.emit("session.step.streamed", base, at + 1_200);
    await harness.emit("session.step.ended", { ...base, cost: 0.5, tokens }, at + 1_300);
  }

  it("measures TTFT, TPS and tokens for roots and workers", async () => {
    const harness = createHarness();
    await harness.emit("session.created", { sessionID: "ses_root" });
    await harness.start("ses_a");
    await step(harness, "ses_root", "m0", 5_000);
    await step(harness, "ses_a", "m1", 10_000);
    await step(harness, "ses_a", "m2", 20_000);
    expect(harness.watchdog.getSessionUsage("ses_root")).toMatchObject({ stepCount: 1, inputTokens: 100 });
    expect(harness.watchdog.getWorkerUsage("ses_a")).toMatchObject({
      inputTokens: 200,
      outputTokens: 80,
      reasoningTokens: 20,
      cacheReadTokens: 10,
      cacheWriteTokens: 4,
      costUsd: 1,
      stepCount: 2,
      lastTtftMs: 200,
      avgTtftMs: 200,
      lastTps: 50,
      avgTps: 50,
      lastModel: "acme/m1",
    });

    await harness.emit("session.usage.updated", { sessionID: "ses_a", cost: 3, tokens });
    expect(harness.watchdog.getWorkerUsage("ses_a")).toMatchObject({ inputTokens: 100, costUsd: 3, stepCount: 2 });
    await harness.emit("session.deleted", { sessionID: "ses_a" });
    expect(harness.watchdog.getWorkerUsage("ses_a")).toBeUndefined();
  });

  it("counts a replayed step once, skips too-short streams and stays bounded", () => {
    const usage = new UsageTelemetry();
    const base = { assistantMessageID: "m" };
    for (let replay = 0; replay < 2; replay += 1) {
      usage.ingest("session.step.started", "s", { ...base, model, started: 100 }, 100);
      usage.ingest("session.step.first-token", "s", base, 150);
      usage.ingest("session.step.streamed", "s", base, 160);
      usage.ingest("session.step.ended", "s", { ...base, tokens }, 170);
    }
    expect(usage.get("s")).toMatchObject({ stepCount: 1, outputTokens: 40, lastTtftMs: 50 });
    expect(usage.get("s")?.lastTps).toBeUndefined();
    for (let index = 0; index < MAX_USAGE_SESSIONS; index += 1) {
      usage.ingest("session.usage.updated", `other-${index}`, {}, 1);
    }
    expect(usage.get("s")).toBeUndefined();
  });
});

describe("real retry, compaction and cache telemetry", () => {
  const activity = (harness: Harness, kind: string) =>
    harness.effortState.getActivity("ses_root").filter((entry) => entry.kind === kind).reverse();

  it("exposes a pending retry wait and clears it on progress", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    const due = harness.clock.now + 200_000;
    await harness.emit("session.retry.scheduled", { sessionID: "ses_a", at: due });
    expect(harness.detail("copywriter:ses_a")?.retryUntil).toBe(due);
    await harness.emit("session.text.delta", { sessionID: "ses_a", delta: "back" });
    expect(harness.detail("copywriter:ses_a")).not.toHaveProperty("retryUntil");
  });

  it("omits an expired retry wait and drops it from the finished row", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    await harness.emit("session.retry.scheduled", { sessionID: "ses_a", at: harness.clock.now + 10_000 });
    harness.clock.now += 20_000;
    await harness.emit("session.step.ended", { sessionID: "ses_a" });
    expect(harness.detail("copywriter:ses_a")).not.toHaveProperty("retryUntil");

    await harness.emit("session.retry.scheduled", { sessionID: "ses_a", at: harness.clock.now + 200_000 });
    await harness.emit("session.execution.failed", { sessionID: "ses_a", error: { status: 500 } });
    expect(harness.effortState.getWorkerHistory("ses_root")[0]).not.toHaveProperty("retryUntil");
  });

  it("records timestamped retry and compaction activity", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    const at = new Date(harness.clock.now).toISOString();
    await harness.emit("session.retry.scheduled", { sessionID: "ses_a", at: harness.clock.now + 3_600_000 });
    await harness.emit("session.compaction.started", { sessionID: "ses_a" });
    await harness.emit("session.compaction.ended", { sessionID: "ses_a" });
    await harness.emit("session.compaction.failed", { sessionID: "ses_a" });
    expect(activity(harness, "retry")).toEqual([
      expect.objectContaining({
        label: "copywriter: provider retry in 300s", status: "waiting",
        roleId: "copywriter", workerId: "copywriter:ses_a", timestamp: at,
      }),
    ]);
    expect(activity(harness, "compaction").map((entry) => entry.status)).toEqual(["running", "completed", "failed"]);
    expect(activity(harness, "compaction")[0]).toMatchObject({ roleId: "copywriter", workerId: "copywriter:ses_a" });
  });

  it("keeps the variant on the last model and copies cache writes to the worker", async () => {
    const harness = createHarness();
    await harness.start("ses_a");
    const base = { sessionID: "ses_a", assistantMessageID: "m" };
    await harness.emit("session.step.started", { ...base, model: { providerID: "go", id: "m1", variant: "high" } });
    await harness.emit("session.step.ended", { ...base, tokens: { input: 1, output: 1, cache: { read: 2, write: 7 } } });
    expect(harness.watchdog.getSessionUsage("ses_a")?.lastModel).toBe("go/m1#high");
    expect(harness.detail("copywriter:ses_a")?.cacheWriteTokens).toBe(7);
  });
});
