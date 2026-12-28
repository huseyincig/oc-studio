import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertSeatTool, filterSeatTools } from "../src/creative-lab-seat.js";
import { createBeforeExecuteHook, createContextHook } from "../src/delegation.js";
import { isChildTracked, releaseDelegatedWorker, trackDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createFileWriteLease, writeTargetsOf } from "../src/file-write-lease.js";
import type { FileWriteLease } from "../src/file-write-lease.js";
import { classifyShellCommand } from "../src/resource-gate-classify.js";
import { MAX_QUEUED_JOBS, createResourceGate } from "../src/resource-gate.js";
import type { ResourceGate } from "../src/resource-gate.js";
import {
  consumeSteeredAfterCall, executePendingSteer, prepareReuseGate, registerPendingSteer,
} from "../src/session-reuse-gate.js";

const MINUTE = 60_000;
const disposables: Array<{ dispose(): void }> = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  for (const item of disposables.splice(0)) item.dispose();
  vi.useRealTimers();
});

const advance = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

type Call = Record<string, unknown> & { tool: string; sessionID: string; id: string; input: unknown };

function harness(subject: ResourceGate | FileWriteLease) {
  disposables.push(subject);
  const before = subject.wrapBefore(async () => undefined);
  const after = subject.wrapAfter(async () => undefined);
  const admitted: string[] = [];
  const refused: string[] = [];
  return {
    admitted,
    refused,
    start: async (call: Call): Promise<void> => {
      void before({ ...call }).then(() => admitted.push(call.id), () => refused.push(call.id));
      await advance();
    },
    finish: async (call: Call, extra: Record<string, unknown> = {}): Promise<void> => {
      await after({ status: "completed", result: {}, ...call, ...extra } as never);
      await advance();
    },
    emit: async (type: string, data: Record<string, unknown>): Promise<void> => {
      subject.handleEvent({ type, data, created: Date.now() });
      await advance();
    },
  };
}

function gateSetup(maxStatic = 1) {
  const gate = createResourceGate({
    hardware: { limits: async () => ({ maxHeavyConcurrentJobs: 1, maxParallelStaticJobs: maxStatic }) },
  });
  return { gate, ...harness(gate) };
}

function leaseSetup() {
  const lease = createFileWriteLease({ workspaceDir: resolve("/work/studio"), graceMs: 100 });
  return { lease, ...harness(lease) };
}

const HEAVY = "ffmpeg -i in.mp4 out.mp4";
const shell = (id: string, sessionID = "s1", command = HEAVY): Call => ({ tool: "shell", sessionID, id, input: { command } });
const krita = (id: string, sessionID = "s1"): Call => ({ tool: "oc-krita_doc_open", sessionID, id, input: {} });
const write = (id: string, sessionID: string, path = "out.mp4"): Call => ({ tool: "write", sessionID, id, input: { path } });
const art = (id: string, extra: Record<string, unknown> = {}): Call => ({
  tool: "subagent", sessionID: "root", id, input: { agent: "art-director", prompt: id, ...extra },
});
const background = (shellID: string) => ({ result: { metadata: { status: "running", shellID } } });
const backgroundChild = (sessionID: string) => ({ result: { metadata: { status: "running", sessionID } } });
const job = (status: string) => ({ info: { kind: "shell", sessionID: "s1", shellID: "sh1", command: HEAVY, status } });

describe("H2 lease renewal", () => {
  it("keeps a background heavy lease while job updates arrive, and expires a silent one", async () => {
    const env = gateSetup();
    await env.start(shell("a"));
    await env.emit("experimental.job.updated", job("running"));
    await env.finish(shell("a"), background("sh1"));
    await advance(110 * MINUTE);
    await env.emit("experimental.job.updated", job("running"));
    await advance(60 * MINUTE);
    expect(env.gate.snapshot().heavy.active).toBe(1);
    await advance(61 * MINUTE);
    expect(env.gate.snapshot().heavy.active).toBe(0);
  });

  it("keeps the Krita bridge while its tool reports progress, and expires a silent call", async () => {
    const env = gateSetup();
    await env.start(krita("k1"));
    await advance(9 * MINUTE);
    await env.emit("session.tool.progress", { sessionID: "s1", id: "k1" });
    await advance(9 * MINUTE);
    expect(env.gate.snapshot().krita.active).toBe(1);
    await advance(2 * MINUTE);
    expect(env.gate.snapshot().krita.active).toBe(0);
  });

  it("keeps a file write lease while its tool reports progress, and expires a silent one", async () => {
    const env = leaseSetup();
    await env.start(write("w1", "s1"));
    await advance(100_000);
    await env.emit("session.tool.progress", { sessionID: "s1", id: "w1" });
    await advance(100_000);
    expect(env.lease.snapshot()).toHaveLength(1);
    await advance(21_000);
    expect(env.lease.snapshot()).toHaveLength(0);
  });

  it("holds a backgrounded shell's write target until its job ends", async () => {
    const env = leaseSetup();
    await env.start(shell("a"));
    await env.emit("experimental.job.updated", job("running"));
    await env.finish(shell("a"), background("sh1"));
    await env.emit("session.tool.success", { sessionID: "s1", id: "a" });
    await env.emit("session.execution.succeeded", { sessionID: "s1" });
    await advance(100_000);
    await env.emit("experimental.job.updated", job("running"));
    await advance(100_000);
    expect(env.lease.snapshot()).toHaveLength(1);
    await env.emit("experimental.job.updated", job("completed"));
    expect(env.lease.snapshot()).toHaveLength(0);
  });

  it("does not keep a lease for a shell that already exited", async () => {
    const env = leaseSetup();
    await env.start(shell("a"));
    await env.emit("shell.exited", { id: "sh1" });
    await env.finish(shell("a"), background("sh1"));
    expect(env.lease.snapshot()).toHaveLength(0);
  });
});

describe("M1 child tracked through worker details", () => {
  it("sees a foreground child bound only on the detail", () => {
    const state = new EffortStateManager();
    const key = trackDelegatedWorker(state, { sessionID: "root", id: "c1", input: {} }, "art-director")!;
    state.upsertWorkerDetail("root", {
      id: key, roleId: "art-director", label: "art-director", status: "running",
      childSessionID: "ses_detail", startedAt: new Date().toISOString(),
    });
    expect(isChildTracked(state, "ses_detail")).toBe(true);
  });
});

describe("M2 reuse with incomplete host roots", () => {
  it("starts fresh for a child another conversation launched", async () => {
    const state = new EffortStateManager();
    trackDelegatedWorker(state, { sessionID: "other-root", id: "c1", input: {} }, "art-director", "ses_other");
    const decide = await prepareReuseGate({
      ctx: { session: { get: async () => undefined } },
      effortState: state,
      childID: "ses_other",
      requestedAgent: "art-director",
      callerSessionID: "root",
      getChildReuseState: () => ({ active: false, interrupted: false, deleted: false }),
    });
    expect(decide()).toMatchObject({ action: "fresh", reason: "root-mismatch" });
  });
});

const config = {
  global: { directorId: "creative-director" },
  roles: { "creative-director": {}, "art-director": {}, copywriter: {} },
} as never;

describe("delegation hook", () => {
  it("M3 primes hardware limits before the reuse gate reads the child", async () => {
    const order: string[] = [];
    const before = createBeforeExecuteHook({
      ctx: { session: { get: async ({ sessionID }) => (order.push(`get:${sessionID}`), undefined) } },
      config,
      effortState: new EffortStateManager(),
      hardware: {
        limits: async () => (order.push("limits"), {} as never),
        workerLine: () => undefined,
      },
    });
    await before({
      tool: "oc_delegate", sessionID: "root", agent: "creative-director", id: "c1",
      input: { agent: "art-director", description: "d", prompt: "p", sessionID: "ses_reuse" },
    });
    expect(order.indexOf("limits")).toBeLessThan(order.indexOf("get:ses_reuse"));
  });

  it("M7 refuses nested delegation from a studio subagent whose event omits the agent", async () => {
    createContextHook(config)({ agent: "art-director", sessionID: "ses_nested", tools: {} });
    const before = createBeforeExecuteHook({ ctx: {}, config, effortState: new EffortStateManager() });
    for (const tool of ["oc_delegate", "subagent"]) {
      await expect(before({
        tool, sessionID: "ses_nested", id: "c1",
        input: { agent: "copywriter", description: "d", prompt: "p" },
      })).rejects.toThrow(/restricted to the configured director/);
    }
  });
});

describe("delegation from a caller the event does not name", () => {
  const call = (tool: string): Call & { input: Record<string, unknown> } => ({
    tool, sessionID: "ses_unknown", id: "c1", input: { agent: "copywriter", description: "d", prompt: "p" },
  });
  const hook = (get?: (input: { sessionID: string }) => unknown) =>
    createBeforeExecuteHook({ ctx: get ? { session: { get } } : {}, config, effortState: new EffortStateManager() });

  it.each([
    ["a studio subagent", async () => ({ id: "ses_unknown", agent: "art-director" })],
    ["a custom agent", async () => ({ data: { id: "ses_unknown", agent: "build" } })],
    ["a session without an agent", async () => ({ id: "ses_unknown" })],
    ["another session's record", async () => ({ id: "ses_other", agent: "creative-director" })],
    ["a missing session", async () => undefined],
    ["a failing lookup", async () => Promise.reject(new Error("offline"))],
    ["no session API", undefined],
  ])("refuses oc_delegate for %s", async (_name, get) => {
    const event = call("oc_delegate");
    await expect(hook(get)(event)).rejects.toThrow(/restricted to the configured director/);
    expect(event.tool).toBe("oc_delegate");
  });

  it("allows oc_delegate once the host names the director", async () => {
    const event = call("oc_delegate");
    await hook(async () => ({ id: "ses_unknown", agent: "creative-director" }))(event);
    expect(event.tool).toBe("subagent");
  });

  it("passes a native subagent call through for a positively non-studio agent only", async () => {
    const event = call("subagent");
    event.input.sessionID = "ses_child";
    const get = vi.fn(async () => ({ id: "ses_unknown", agent: "build" }));
    await hook(get)(event);
    expect(get).toHaveBeenCalledTimes(1);
    await expect(hook(async () => ({ id: "ses_unknown", agent: "art-director" }))(call("subagent")))
      .rejects.toThrow(/restricted to the configured director/);
  });
});

describe("static slots across reconnect and overload", () => {
  const child = async () => {
    const env = gateSetup();
    await env.start(art("a"));
    await env.finish(art("a"), backgroundChild("ses_a"));
    return env;
  };

  it("keeps a live background child's slot past the reconnect grace", async () => {
    const env = await child();
    env.gate.onReconnect();
    await advance(2 * MINUTE);
    await env.start(art("b"));
    expect(env.admitted).toEqual(["a"]);
  });

  it("releases and renews a child's slot on request", async () => {
    const env = await child();
    await advance(110 * MINUTE);
    env.gate.renewStaticChild("ses_a");
    await advance(110 * MINUTE);
    await env.start(art("b"));
    expect(env.admitted).toEqual(["a"]);
    env.gate.releaseStaticChild("ses_a");
    await advance();
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("refuses a launch when the static queue is full, and untracks its worker", async () => {
    const state = new EffortStateManager();
    const gate = createResourceGate({
      hardware: { limits: async () => ({ maxHeavyConcurrentJobs: 1, maxParallelStaticJobs: 1 }) },
    });
    disposables.push(gate);
    const before = gate.wrapBefore(async (event) => {
      trackDelegatedWorker(state, event, "art-director");
    });
    // The first takes the only slot; the rest fill the queue.
    for (let n = 0; n <= MAX_QUEUED_JOBS; n += 1) {
      void before(art(`c${n}`) as never).catch(() => undefined);
      await advance();
    }
    await expect(before(art("over") as never)).rejects.toThrow(/retry/);
    expect(state.getActiveWorkers("root")).toHaveLength(MAX_QUEUED_JOBS + 1);
  });
});

describe("shell write lease hardening", () => {
  const targets = (command: string) => writeTargetsOf({ tool: "shell", input: { command } });

  it("holds a shell render past the file TTL without any job update", async () => {
    const env = leaseSetup();
    await env.start(shell("a"));
    await advance(60 * MINUTE);
    expect(env.lease.snapshot()).toHaveLength(1);
    await env.finish(shell("a"), background("sh1"));
    await advance(30 * MINUTE);
    expect(env.lease.snapshot()).toHaveLength(1);
    await env.emit("shell.exited", { id: "sh1" });
    expect(env.lease.snapshot()).toHaveLength(0);
  });

  it.each([
    ["cat a > out.mp4", ["out.mp4"]],
    ["cat a >>out.log", ["out.log"]],
    ["cd x && gen 2>err.log >out.txt", ["x/err.log", "x/out.txt"]],
    ["sort < in.txt > /dev/null 2>&1", []],
    ["echo a > \"$OUT\"", []],
    ["ffmpeg -i a.mp4 ~/out.mp4", []],
    ["echo a > ~/out.txt", []],
    ["cp ~/a.png out/", ["out/a.png"]],
    ["(cd tmp && ls); ffmpeg -i a.mp4 out.mp4", []],
    ["x=$(cd tmp && pwd); cp a b", []],
    ["(cd tmp); cp a /abs/b", ["/abs/b"]],
    ["(ls) && cp a b", ["b"]],
    ["cd projects && ffmpeg -i \"a (1).mp4\" out.mp4", ["projects/out.mp4"]],
  ])("reads %j", (command, expected) => {
    expect(targets(command)).toEqual(expected);
  });
});

describe("M4 shared call ID", () => {
  it("tells same-description calls apart by their prompt", () => {
    const state = new EffortStateManager();
    const call = (prompt: string) => ({
      sessionID: "root", id: "shared", input: { agent: "copywriter", description: "Copy", prompt },
    });
    const first = trackDelegatedWorker(state, call("Write the hook"), "copywriter");
    const second = trackDelegatedWorker(state, call("Write the caption"), "copywriter");
    // The runtime appends its MCP warning after the worker was tracked.
    const ran = call("Write the caption\n\n[oc-studio] Warning: MCP server not connected: oc-gimp.");
    expect(releaseDelegatedWorker(state, ran)).toBe(second);
    expect(releaseDelegatedWorker(state, call("Write the hook"))).toBe(first);
    expect(state.getActiveWorkers("root")).toEqual([]);
  });
});

describe("M5 shell write targets", () => {
  const targets = (command: string, extra: Record<string, unknown> = {}) =>
    writeTargetsOf({ tool: "shell", input: { command, ...extra } });

  it.each([
    ["ffmpeg -y -i a.mov out/b.mp4", ["out/b.mp4"]],
    ["ffmpeg -i a.mov b.mp4 -y 2>&1", ["b.mp4"]],
    ["timeout 600 ffmpeg -i a.mov b.mp4 > log.txt", ["log.txt", "b.mp4"]],
    ["cp a.png out/b.png", ["out/b.png"]],
    ["mv -f a.png b.png && ffmpeg -i b.png c.jpg", ["b.png", "c.jpg"]],
    ["cp a.png c.png out/", ["out/a.png", "out/c.png"]],
    ["cp -t out a.png", ["out/a.png"]],
    ["cd projects && ffmpeg -i a b.mp4", ["projects/b.mp4"]],
  ])("reads %j", (command, expected) => {
    expect(targets(command)).toEqual(expected);
  });

  it("resolves relative targets under the shell working directory", () => {
    expect(targets("cp a b", { workdir: "projects/x" })).toEqual(["projects/x/b"]);
  });

  it.each([
    "ffmpeg -i a.mp4 -f null -",
    "ffmpeg -i a.mp4 -f null /dev/null",
    "ffmpeg -i a.mp4 NUL",
    "ffmpeg -i a.mp4",
    "ffmpeg -version",
    "cp a",
    "cp a \"$OUT\"",
    "echo cp a b",
    "cd $DIR && cp a b",
    "ls -la",
  ])("ignores %j", (command) => {
    expect(targets(command)).toEqual([]);
  });

  it("refuses an MCP write onto a running render's output", async () => {
    const env = leaseSetup();
    await env.start(shell("a"));
    await env.start({ tool: "oc-gimp_doc_export", sessionID: "s2", id: "b", input: { outputPath: "out.mp4" } });
    await advance(101);
    expect(env.refused).toEqual(["b"]);
  });
});

describe("M6 static job limit", () => {
  it("queues art-director launches beyond the limit until one finishes", async () => {
    const env = gateSetup();
    await env.start(art("a"));
    await env.start(art("b"));
    expect(env.admitted).toEqual(["a"]);
    await env.finish(art("a"));
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("holds the slot for a background child until that child ends", async () => {
    const env = gateSetup();
    await env.start(art("a"));
    await env.finish(art("a"), backgroundChild("ses_a"));
    await env.emit("session.tool.success", { sessionID: "root", id: "a" });
    await env.emit("session.execution.succeeded", { sessionID: "root" });
    env.gate.reconcileIdle("root", []);
    await env.start(art("b"));
    expect(env.admitted).toEqual(["a"]);
    await env.emit("session.execution.succeeded", { sessionID: "ses_a" });
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("releases at once when the background child ended first", async () => {
    const env = gateSetup();
    await env.start(art("a"));
    await env.emit("session.execution.succeeded", { sessionID: "ses_a" });
    await env.finish(art("a"), backgroundChild("ses_a"));
    await env.start(art("b"));
    expect(env.admitted).toEqual(["a", "b"]);
  });

  it("never blocks forever, and refuses waiters on interrupt and disposal", async () => {
    const env = gateSetup();
    await env.start(art("a"));
    await env.start(art("b"));
    await advance(15 * MINUTE);
    expect(env.admitted).toEqual(["a", "b"]);
    await env.start(art("c"));
    await env.emit("session.execution.interrupted", { sessionID: "root" });
    expect(env.admitted).toEqual(["a", "b"]);
    expect(env.refused).toEqual(["c"]);
    await env.start(art("d"));
    await env.start(art("e"));
    env.gate.dispose();
    await advance();
    expect(env.admitted).toEqual(["a", "b", "d"]);
    expect(env.refused).toEqual(["c", "e"]);
  });

  it("does not limit other roles", async () => {
    const env = gateSetup();
    await env.start(art("a"));
    await env.start(art("b", { agent: "copywriter" }));
    expect(env.admitted).toEqual(["a", "b"]);
  });
});

describe("L1 pending steers", () => {
  const entry = (sessionID: string) => ({
    childID: "ses_k", agent: "copywriter", text: "t", note: "n", sessionID,
  });
  const after = (state: object, sessionID: string) =>
    consumeSteeredAfterCall(state, { tool: "oc_delegate", sessionID, id: "c", input: { sessionID: "ses_k" } });

  it("sweeps a stale steer whose call never ran", async () => {
    const state = {};
    registerPendingSteer(state, { id: "c" }, entry("old"));
    await advance(31 * MINUTE);
    registerPendingSteer(state, { id: "c" }, entry("new"));
    expect(await executePendingSteer(state, {}, { sessionID: "ses_k" }, { sessionID: "old", id: "c" })).toBeUndefined();
    expect(after(state, "old")).toBe(false);
    expect(after(state, "new")).toBe(true);
  });

  it("drops the after-call mark together with a steer trimmed at the cap", () => {
    const state = {};
    for (let n = 0; n <= 128; n += 1) registerPendingSteer(state, { id: "c" }, entry(`s${n}`));
    expect(after(state, "s0")).toBe(false);
    expect(after(state, "s1")).toBe(true);
  });
});

describe("L2 hyperframes value flags", () => {
  it.each([
    "hyperframes --log-level silent render",
    "npx hyperframes --cwd projects/x render",
    "hyperframes --log-level=silent render",
  ])("treats %j as heavy", (command) => {
    expect(classifyShellCommand(command)).toBe(true);
  });
});

describe("L4 seat registry", () => {
  const seat = (sessionID: string) => filterSeatTools({ agent: "creative-lab-seat", sessionID, tools: {} });
  const writing = (sessionID: string) => () =>
    assertSeatTool({ tool: "write", sessionID, input: {} }, new EffortStateManager());

  it("forgets a deleted session", async () => {
    seat("seat-deleted");
    expect(writing("seat-deleted")).toThrow(/read-only/);
    await gateSetup().emit("session.deleted", { sessionID: "seat-deleted" });
    expect(writing("seat-deleted")).not.toThrow();
  });

  it("keeps a recently looked up session when the registry is full", () => {
    seat("seat-old");
    for (let n = 0; n < 499; n += 1) seat(`filler-${n}`);
    expect(writing("seat-old")).toThrow(/read-only/);
    seat("one-more");
    expect(writing("seat-old")).toThrow(/read-only/);
  });
});
