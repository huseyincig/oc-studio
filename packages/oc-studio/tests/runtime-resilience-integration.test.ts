import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { continuityStorageKey } from "../src/campaign-continuity.js";
import plugin from "../src/index.js";
import { OcStudioRpc } from "../src/rpc.js";
import type { ModelInfoLike } from "../src/variants.js";
import { makeHostMock } from "./host-mock.js";

type Callback = (event: any) => unknown;
type State = Record<string, any>;

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const model = (providerID: string, id: string): ModelInfoLike => ({
  providerID,
  id,
  variants: ["low", "medium", "high"].map((variant) => ({ id: variant })),
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

/** The host mock with a live event stream, captured hooks and root/child sessions. */
function createHost(roles: Record<string, unknown> = {}) {
  const host = makeHostMock(tempDirs);
  mkdirSync(join(host.workspaceDir, ".opencode"));
  writeFileSync(join(host.workspaceDir, ".opencode", "oc-studio.json"), JSON.stringify({ roles }));
  const sessionHooks = new Map<string, Callback>();
  const shellHooks = new Map<string, Callback>();
  const sessions = new Map<string, Record<string, unknown>>([["root", { id: "root" }]]);
  const entries = new Map<string, unknown>();
  let queue: unknown[] = [];
  let wake = () => {};
  let end = false;
  const ctx = host.ctx as any;
  ctx.model.list = async () => [model("go", "primary"), model("other", "backup")];
  Object.assign(ctx.session, {
    hook: async (name: string, callback: Callback) => {
      sessionHooks.set(name, callback);
      return { dispose: async () => undefined };
    },
    get: async ({ sessionID }: { sessionID: string }) => {
      const session = sessions.get(sessionID);
      if (!session) throw Object.assign(new Error("missing"), { _tag: "Session.NotFoundError" });
      return session;
    },
    instructions: {
      entry: {
        put: async ({ sessionID, key, value }: State) => void entries.set(`${sessionID}:${key}`, value),
        remove: async ({ sessionID, key }: State) => void entries.delete(`${sessionID}:${key}`),
      },
    },
  });
  ctx.shell = {
    hook: async (name: string, callback: Callback) => {
      shellHooks.set(name, callback);
      return { dispose: async () => undefined };
    },
  };
  ctx.event.subscribe = ({ signal }: { signal: AbortSignal }) => {
    end = false;
    signal.addEventListener("abort", () => wake(), { once: true });
    return (async function* () {
      while (!signal.aborted) {
        if (queue.length > 0) yield queue.shift();
        else if (end) return;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    })();
  };
  const emit = async (type: string, data: Record<string, unknown>, created?: number) => {
    queue.push({ type, data, ...(created === undefined ? {} : { created }) });
    wake();
    await settle();
  };
  const setup = async () => {
    const cleanup = (await plugin.setup(host.ctx)) as () => Promise<void>;
    cleanups.push(cleanup);
    await settle();
    return cleanup;
  };
  const state = async (sessionID = "root"): Promise<State> => host.rpcHandlers!.getState!({ sessionID });
  const before = async (callID: string, agent: string, extra: State = {}) => {
    const event = {
      tool: "oc_delegate",
      sessionID: "root",
      agent: "creative-director",
      callID,
      input: { agent, description: callID, prompt: "p", ...extra } as State,
    };
    await host.toolHookCallbacks.get("execute.before")!(event);
    return event;
  };
  const background = async (event: State, childID: string) => {
    sessions.set(childID, { id: childID, parentID: "root", time: { busy: 2 } });
    await host.toolHookCallbacks.get("execute.after")!({
      ...event,
      status: "completed",
      result: { status: "running", sessionID: childID },
    });
  };
  const drop = async () => {
    end = true;
    wake();
    await settle();
  };
  return {
    host, ctx, sessions, entries, sessionHooks, shellHooks, emit, setup, state, before, background, drop,
    clearQueue: () => (queue = []),
  };
}

const startChild = async (env: ReturnType<typeof createHost>, childID: string, agent: string) => {
  await env.emit("session.created", { sessionID: childID, parentID: "root", agent });
  await env.emit("session.execution.started", { sessionID: childID });
};

describe("runtime resilience wiring", () => {
  it("fails the Director over to another provider and restores the primary", async () => {
    const env = createHost({
      "creative-director": { model: "go/primary", fallback: { model: "other/backup" } },
    });
    // Spied before setup: the cooldown store keeps the clock it was built with.
    const realNow = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    await env.setup();
    const event = {
      sessionID: "root",
      agent: "creative-director",
      model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" },
      attempt: 1,
      decision: { retry: false } as State,
    };
    await env.sessionHooks.get("retry")!(event);
    expect(event.decision).toEqual({ retry: true, delay: 0 });
    expect(env.host.switchCalls).toHaveLength(1);
    const failed = await env.state();
    expect(failed.fallback).toMatchObject({ active: true, reason: "rate-limit" });
    expect(failed.fallback.activeModel).toContain("other/backup");
    expect(failed.continuity.fallbackState.active).toBe(true);

    offset = 60 * 60_000;
    const current = (env.host.switchCalls[0] as State).model;
    await env.sessionHooks.get("experimental.model.resolve")!({
      sessionID: "root",
      agent: "creative-director",
      kind: "primary",
      model: current,
    });
    expect(env.host.switchCalls).toHaveLength(2);
    const restored = await env.state();
    expect(restored.fallback).toBeUndefined();
    expect(restored.continuity.fallbackState.active).toBe(false);
  });

  it("keeps automation sessions away from workers and the resource gate", async () => {
    const env = createHost();
    await env.setup();
    await env.emit("session.created", { sessionID: "ses_aut_1", parentID: "root", agent: "copywriter" });
    await env.emit("session.step.started", { sessionID: "ses_aut_1", assistantMessageID: "m" });
    await env.emit("session.execution.failed", { sessionID: "ses_aut_1", error: { status: 401 } });
    await env.host.toolHookCallbacks.get("execute.before")!({
      tool: "shell",
      sessionID: "ses_aut_1",
      callID: "a",
      input: { command: "rembg i a b" },
    });
    const state = await env.state();
    expect(state.workerDetails).toEqual([]);
    expect(state.resourceGate.heavy.active).toBe(0);
    expect((await env.state("ses_aut_1")).usage).toBeUndefined();
  });

  it("binds parallel same-role workers by call ID", async () => {
    const env = createHost();
    await env.setup();
    await env.before("c1", "copywriter");
    await env.before("c2", "copywriter");
    for (const [callID, childID] of [["c2", "ses_second"], ["c1", "ses_first"]]) {
      await env.emit("session.tool.progress", { sessionID: "root", id: callID, metadata: { sessionID: childID } });
    }
    const details = (await env.state()).workerDetails as State[];
    expect(details).toHaveLength(2);
    expect(Object.fromEntries(details.map((item) => [item.taskSummary, item.childSessionID]))).toEqual({
      c1: "ses_first",
      c2: "ses_second",
    });
  });

  it("steers follow-ups into a running child instead of starting duplicate workers", async () => {
    const env = createHost();
    await env.setup();
    await env.background(await env.before("c1", "motion-designer"), "ses_child_1");
    await startChild(env, "ses_child_1", "motion-designer");
    const tool = env.host.tools.get("oc_delegate") as {
      execute(input: unknown, context: unknown): Promise<State>;
    };
    for (const callID of ["c2", "c3"]) {
      const event = await env.before(callID, "motion-designer", {
        sessionID: "ses_child_1",
        prompt: `revise ${callID}`,
      });
      expect(event.tool).toBe("oc_delegate");
      expect(event.input.sessionID).toBe("ses_child_1");
      const context = { sessionID: "root", id: callID, signal: new AbortController().signal };
      const result = await tool.execute(event.input, context);
      expect(result).not.toHaveProperty("output");
      expect(result.metadata).toMatchObject({ steered: true, sessionID: "ses_child_1" });
      await env.host.toolHookCallbacks.get("execute.after")!({ ...event, status: "completed", result });
    }
    await settle();
    expect(env.host.promptCalls).toEqual(
      ["c2", "c3"].map((callID) => ({
        sessionID: "ses_child_1",
        delivery: "steer",
        text: `revise ${callID}`,
      })),
    );
    const state = await env.state();
    expect(state.workerDetails).toMatchObject([
      { childSessionID: "ses_child_1", roleId: "motion-designer", status: "running" },
    ]);
    expect((state.activity as State[]).filter((item) => item.status === "steered")).toHaveLength(2);
    expect(violations(stateSchema, state)).toEqual([]);

    await env.emit("session.execution.succeeded", { sessionID: "ses_child_1" });
    expect((await env.state()).workerDetails).toEqual([]);
  });

  it("verifies the files of a finished background worker once", async () => {
    const env = createHost();
    await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    writeFileSync(join(env.host.workspaceDir, "assets", "copy.md"), "text", "utf8");
    await env.emit("session.text.started", { sessionID: "ses_child" });
    await env.emit("session.text.delta", { sessionID: "ses_child", delta: "Produced files:\n- assets/copy.md\n- assets/gone.md\n" });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });
    const state = await env.state();
    const exported = (state.activity as State[]).filter((item) => item.kind === "export");
    expect(exported.map((item) => item.path)).toEqual(["assets/copy.md"]);
    expect((state.activity as State[]).some((item) => item.kind === "qa" && item.label.includes("assets/gone.md"))).toBe(true);
    expect(state.continuity.verifiedCount).toBe(1);
  });

  it("re-adopts a running child after a reload and reconciles on reconnect", async () => {
    const env = createHost();
    const first = await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await env.emit("session.tool.progress", { sessionID: "root", id: "c1", metadata: { sessionID: "ses_child" } });
    cleanups.splice(0);
    await first();
    expect([...env.entries.keys()]).toContain("root:oc-studio-campaign");

    env.clearQueue();
    await env.setup();
    const adopted = await env.state();
    expect(adopted.workerDetails).toMatchObject([{ childSessionID: "ses_child", status: "running" }]);
    expect(adopted.continuity.reconciledAt).toBeDefined();

    env.sessions.delete("ses_child");
    await env.drop();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await env.emit("session.text.started", { sessionID: "root" });
    expect((await env.state()).continuity.interruptedCount).toBe(1);
  });

  it("never nudges a child that finished while the stream was down", async () => {
    const env = createHost();
    const ticks: Array<() => void> = [];
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((callback: () => void, ms?: number) => {
      ticks.push(callback);
      return realSetInterval(callback, ms);
    }) as typeof setInterval);
    const realNow = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    const interrupt = vi.fn(async () => undefined);
    env.ctx.session.interrupt = interrupt;
    await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await env.emit("session.tool.progress", { sessionID: "root", id: "c1", metadata: { sessionID: "ses_child" } });

    await env.drop();
    env.sessions.set("ses_child", { id: "ses_child", parentID: "root", outcome: "succeeded" });
    await new Promise((resolve) => setTimeout(resolve, 600));
    await env.emit("session.text.started", { sessionID: "root" });
    const state = await env.state();
    expect((state.workerDetails as State[]).filter((item) => item.status === "running")).toEqual([]);

    for (let round = 0; round < 3; round += 1) {
      offset += 60 * 60_000;
      for (const tick of ticks) tick();
      await settle();
    }
    expect(env.host.promptCalls).toEqual([]);
    expect(env.host.syntheticCalls).toEqual([]);
    expect(interrupt).not.toHaveBeenCalled();
  });

  it("restores the Director's primary after a reload", async () => {
    const env = createHost({
      "creative-director": { model: "go/primary", fallback: { model: "other/backup" } },
    });
    const realNow = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    const first = await env.setup();
    await env.sessionHooks.get("retry")!({
      sessionID: "root", agent: "creative-director", model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
    });
    const current = (env.host.switchCalls[0] as State).model;
    cleanups.splice(0);
    await first();
    env.clearQueue();
    await env.setup();
    const resolve = () => env.sessionHooks.get("experimental.model.resolve")!({
      sessionID: "root", agent: "creative-director", kind: "primary", model: current,
    });
    await resolve();
    expect(env.host.switchCalls).toHaveLength(1);
    offset = 60 * 60_000;
    await resolve();
    expect(env.host.switchCalls).toHaveLength(2);
    expect((env.host.switchCalls[1] as State).model).toMatchObject({ providerID: "go", id: "primary" });
  });

  it.each(["session.execution.succeeded", "session.execution.failed", "session.deleted"])(
    "does not restore a child's fallback after %s and a reload",
    async (terminal) => {
      const env = createHost({ copywriter: { model: "go/primary", fallback: { model: "other/backup" } } });
      const first = await env.setup();
      await env.background(await env.before("c1", "copywriter"), "ses_child");
      await startChild(env, "ses_child", "copywriter");
      await env.sessionHooks.get("retry")!({
        sessionID: "ses_child", agent: "copywriter", model: { providerID: "go", id: "primary" },
        error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
      });
      await settle();
      expect((await env.state()).continuity.fallbackState.active).toBe(true);
      await env.emit(terminal, { sessionID: "ses_child" });
      expect((await env.state()).continuity.fallbackState.active).toBe(false);
      cleanups.splice(0);
      await first();
      env.clearQueue();
      await env.setup();
      const state = await env.state();
      expect(state.fallback?.fallbacks).toBeUndefined();
      expect(state.continuity.fallbackState.active).toBe(false);
    },
  );

  it("restores the fallback of a child that is still running after a reload", async () => {
    const env = createHost({ copywriter: { model: "go/primary", fallback: { model: "other/backup" } } });
    const first = await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await env.sessionHooks.get("retry")!({
      sessionID: "ses_child", agent: "copywriter", model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
    });
    await settle();
    cleanups.splice(0);
    await first();
    env.clearQueue();
    await env.setup();
    expect((await env.state()).fallback.fallbacks).toMatchObject([{ sessionID: "ses_child" }]);
  });

  it("keeps the fallback of a reused child across a reload", async () => {
    const env = createHost({ copywriter: { model: "go/primary", fallback: { model: "other/backup" } } });
    const first = await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await env.sessionHooks.get("retry")!({
      sessionID: "ses_child", agent: "copywriter", model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
    });
    await settle();
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });
    await env.background(await env.before("c2", "copywriter", { sessionID: "ses_child" }), "ses_child");
    await settle();
    expect((await env.state()).continuity.fallbackState.active).toBe(true);
    cleanups.splice(0);
    await first();
    env.clearQueue();
    await env.setup();
    expect((await env.state()).fallback.fallbacks).toMatchObject([{ sessionID: "ses_child" }]);
  });

  it("announces a taken and released file write to the GUI", async () => {
    const env = createHost();
    await env.setup();
    const announced = () => env.host.emitted.filter(([name]) => name === "resourceGate.updated").length;
    const call = { tool: "write", sessionID: "root", callID: "w", input: { path: "assets/a.md" } };
    const start = announced();
    await env.host.toolHookCallbacks.get("execute.before")!(call);
    await settle();
    expect(announced()).toBe(start + 1);
    await env.host.toolHookCallbacks.get("execute.after")!({ ...call, status: "completed" });
    await settle();
    expect(announced()).toBe(start + 2);
  });

  it("clears the Director alert on retry and stale interruptions on success", async () => {
    const env = createHost();
    await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await env.emit("session.tool.progress", { sessionID: "root", id: "c1", metadata: { sessionID: "ses_child" } });
    await env.emit("session.execution.interrupted", { sessionID: "ses_child" });
    await env.emit("session.execution.failed", { sessionID: "root", error: { status: 401 } });
    expect((await env.state()).continuity.directorFailure).toBeDefined();

    await env.emit("session.execution.started", { sessionID: "root" });
    const retrying = await env.state();
    expect(retrying.continuity).not.toHaveProperty("directorFailure");
    expect(retrying.continuity.interruptedCount).toBe(1);

    await env.emit("session.execution.succeeded", { sessionID: "root" });
    const done = await env.state();
    expect(done.continuity?.interruptedCount ?? 0).toBe(0);
    expect(done.continuity).not.toHaveProperty("interruptedWorkers");
  });

  it("frees the Krita slot when the file lease refuses a call, and hides host paths", async () => {
    const env = createHost();
    await env.setup();
    const before = env.host.toolHookCallbacks.get("execute.before")!;
    await before({ tool: "write", sessionID: "root", callID: "w", input: { path: "a.png" } });
    await expect(before({
      tool: "oc-krita_doc_export", sessionID: "other", callID: "k", codemode: true,
      input: { docId: "1", outputPath: "a.png" },
    })).rejects.toThrow(/File write conflict/);
    expect((await env.state()).resourceGate.krita.active).toBe(0);

    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await env.emit("session.text.started", { sessionID: "ses_child" });
    await env.emit("session.text.delta", { sessionID: "ses_child", delta: "Produced files:\n- /home/someone/private/gone.md\n" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });
    const shown = JSON.stringify([(await env.state()).activity, warn.mock.calls]);
    expect(shown).toContain("gone.md");
    expect(shown).not.toContain("/home/someone");
  }, 15_000);

  it("reports step usage for the session and its worker", async () => {
    const env = createHost();
    await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    const tokens = { input: 100, output: 50, reasoning: 0, cache: { read: 10, write: 5 } };
    for (const sessionID of ["root", "ses_child"]) {
      const base = { sessionID, assistantMessageID: `m-${sessionID}` };
      const at = Date.now();
      await env.emit("session.step.started", { ...base, model: { providerID: "go", id: "primary" }, started: at }, at);
      await env.emit("session.step.first-token", base, at + 200);
      await env.emit("session.step.streamed", base, at + 1_200);
      await env.emit("session.step.ended", { ...base, cost: 0.5, tokens }, at + 1_300);
    }
    await env.emit("session.usage.updated", { sessionID: "root", cost: 0.75, tokens });
    expect((await env.state()).usage).toMatchObject({
      inputTokens: 100, outputTokens: 50, costUsd: 0.75, lastTtftMs: 200, lastTps: 50,
    });
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });
    const worker = ((await env.state()).workerHistory as State[])[0];
    expect(worker).toMatchObject({ inputTokens: 100, outputTokens: 50, costUsd: 0.5, ttftMs: 200, tps: 50 });
  });

  it("observes idle without prompting and scrubs shell secrets without blocking", async () => {
    const env = createHost();
    await env.setup();
    await env.host.toolHookCallbacks.get("execute.before")!({
      tool: "shell", sessionID: "root", callID: "s", input: { command: "rembg i a b" },
    });
    await env.host.toolHookCallbacks.get("execute.after")!({
      tool: "shell", sessionID: "root", callID: "s", input: { command: "rembg i a b" },
      status: "completed", result: { output: { status: "running", shellID: "sh_1" } },
    });
    expect((await env.state()).resourceGate.heavy.active).toBe(1);
    await env.sessionHooks.get("experimental.idle")!({ sessionID: "root", background: [] });
    expect((await env.state()).resourceGate.heavy.active).toBe(0);
    expect(env.host.promptCalls).toEqual([]);
    expect(env.host.syntheticCalls).toEqual([]);

    const spawn = { command: "env", env: { OPENAI_API_KEY: "x", PATH: "/bin", DO_NOT_TRACK: undefined } as Record<string, string | undefined> };
    env.shellHooks.get("create.before")!(spawn);
    expect(spawn.env).toEqual({ OPENAI_API_KEY: undefined, PATH: "/bin", HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1" });
    expect(spawn.command).toBe("env");
  });

  it("warns about a disconnected required MCP server without blocking", async () => {
    const env = createHost();
    env.ctx.mcp.list = async () => ({ data: [{ name: "oc-gimp", status: { status: "failed" } }] });
    await env.setup();
    await env.emit("mcp.status.changed", { server: "oc-gimp" });
    expect((await env.before("c1", "art-director")).input.prompt).toContain("MCP server not connected: oc-gimp.");
    expect((await env.before("c2", "copywriter")).input.prompt).not.toContain("MCP server");
  });

  it("warns a reused specialist session about a disconnected MCP server", async () => {
    const env = createHost();
    env.ctx.mcp.list = async () => ({ data: [{ name: "oc-gimp", status: { status: "failed" } }] });
    await env.setup();
    await env.background(await env.before("c1", "art-director"), "ses_child");
    await startChild(env, "ses_child", "art-director");
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });
    await env.emit("mcp.status.changed", { server: "oc-gimp" });

    const reused = await env.before("c2", "art-director", { sessionID: "ses_child" });
    expect(reused.tool).toBe("subagent");
    expect(reused.input.sessionID).toBe("ses_child");
    expect(reused.input.prompt).toContain("MCP server not connected: oc-gimp.");
  });

  const failedGimp = async () => ({ data: [{ name: "oc-gimp", status: { status: "failed" } }] });
  const MCP_WARNING = "MCP server not connected: oc-gimp.";

  it("warns when steering an active child while a required MCP server is disconnected", async () => {
    const env = createHost();
    env.ctx.mcp.list = failedGimp;
    await env.setup();
    await env.background(await env.before("c1", "art-director"), "ses_child");
    await startChild(env, "ses_child", "art-director");
    const tool = env.host.tools.get("oc_delegate") as {
      execute(input: unknown, context: unknown): Promise<State>;
    };

    const event = await env.before("c2", "art-director", { sessionID: "ses_child", prompt: "revise" });
    expect(event.tool).toBe("oc_delegate");
    const result = await tool.execute(event.input, { sessionID: "root", id: "c2" });

    expect(result.content).toContain(MCP_WARNING);
    expect(env.host.promptCalls).toEqual([
      { sessionID: "ses_child", delivery: "steer", text: `revise\n\n[oc-studio] Warning: ${MCP_WARNING}` },
    ]);
  });

  it("warns about a server that had already failed before the plugin subscribed", async () => {
    const env = createHost();
    env.ctx.mcp.list = failedGimp;
    await env.setup();
    await env.background(await env.before("c1", "art-director"), "ses_child");
    await startChild(env, "ses_child", "art-director");
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });

    expect((await env.before("c2", "art-director", { sessionID: "ses_child" })).input.prompt).toContain(MCP_WARNING);
    expect((await env.before("c3", "art-director")).input.prompt).toContain(MCP_WARNING);
  });

  it("refreshes MCP status that changed while the event stream was down", async () => {
    const env = createHost();
    let status = "connected";
    env.ctx.mcp.list = async () => ({ data: [{ name: "oc-gimp", status: { status } }] });
    await env.setup();
    expect((await env.before("c1", "art-director")).input.prompt).not.toContain(MCP_WARNING);

    await env.drop();
    status = "failed";
    await new Promise((resolve) => setTimeout(resolve, 600));
    await env.emit("session.text.started", { sessionID: "root" });
    expect((await env.before("c2", "art-director")).input.prompt).toContain(MCP_WARNING);
  });

  it("ignores an MCP status read that a newer one has overtaken", async () => {
    const env = createHost();
    let release!: (value: unknown) => void;
    const stale = new Promise((resolve) => { release = resolve; });
    let reads = 0;
    env.ctx.mcp.list = async () => (++reads === 1 ? stale : failedGimp()) as never;
    await env.setup();
    await env.emit("mcp.status.changed", { server: "oc-gimp" });
    release({ data: [{ name: "oc-gimp", status: { status: "connected" } }] });
    await settle();
    expect((await env.before("c1", "art-director")).input.prompt).toContain(MCP_WARNING);
  });

  describe("same-provider fallback for a session that starts during the cooldown", () => {
    const setupTwo = async () => {
      const env = createHost({
        copywriter: { model: "go/primary", fallback: { model: "go/backup" } },
        "art-director": { model: "go/other" },
      });
      env.ctx.model.list = async () => [model("go", "primary"), model("go", "backup"), model("go", "other")];
      await env.setup();
      await env.background(await env.before("c1", "copywriter"), "ses_a");
      await startChild(env, "ses_a", "copywriter");
      const resolveRequest = async (sessionID: string, extra: State = {}) => {
        const event = {
          sessionID, agent: "copywriter", kind: "primary", model: { providerID: "go", id: "primary" } as State, ...extra,
        };
        await env.sessionHooks.get("experimental.model.resolve")!(event);
        await settle();
        return event;
      };
      const trip = async () => {
        await env.sessionHooks.get("retry")!({
          sessionID: "ses_a", agent: "copywriter", model: { providerID: "go", id: "primary" },
          error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
        });
        await settle();
      };
      const startB = async (bound: boolean) => {
        const event = await env.before("c2", "copywriter");
        env.sessions.set("ses_b", { id: "ses_b", parentID: "root", time: { busy: 2 } });
        if (bound) await env.background(event, "ses_b");
        await startChild(env, "ses_b", "copywriter");
      };
      const fallbacksOf = async (sessionID: string) =>
        ((await env.state(sessionID)).fallback?.fallbacks ?? []) as State[];
      const activity = async () =>
        ((await env.state()).activity as State[]).filter((item) => item.kind === "fallback");
      const stored = async (rootSessionID: string) => {
        const { storage } = env.ctx as unknown as { storage: { get: (key: string) => Promise<any> } };
        return storage.get(continuityStorageKey(rootSessionID));
      };
      return { env, resolveRequest, trip, startB, fallbacksOf, activity, stored };
    };

    it.each([["bound", true], ["not yet bound", false]])("records it once for a %s child", async (_name, bound) => {
      const t = await setupTwo();
      await t.trip();
      await t.startB(bound);
      expect((await t.resolveRequest("ses_b")).model).toMatchObject({ id: "backup" });
      await t.resolveRequest("ses_b");

      expect((await t.env.state("ses_b")).fallback).toMatchObject({ active: true, reason: "rate-limit" });
      expect((await t.fallbacksOf("root")).map((item) => item.sessionID).sort()).toEqual(["ses_a", "ses_b"]);
      expect(await t.activity()).toHaveLength(2);
      expect((await t.stored("root")).fallbacks.map((item: State) => item.sessionID).sort()).toEqual(["ses_a", "ses_b"]);
      expect(await t.stored("ses_b")).toBeUndefined();
    });

    it("reports nothing for a swap made without a cooldown", async () => {
      const t = await setupTwo();
      t.env.ctx.model.list = async () => [model("go", "backup")];
      await t.env.emit("model.updated", {});
      await t.startB(true);
      await t.resolveRequest("ses_b");
      expect((await t.env.state("ses_b")).fallback).toBeUndefined();
      expect(await t.activity()).toEqual([]);
    });

    it.each([
      ["model", { model: { providerID: "go", id: "other" } }],
      ["agent", { agent: "art-director", model: { providerID: "go", id: "other" } }],
    ])("clears the entry once the session's %s changes, and reports it again on return", async (_name, change) => {
      const t = await setupTwo();
      await t.trip();
      await t.startB(true);
      await t.resolveRequest("ses_b");
      await t.resolveRequest("ses_b", { kind: "title", model: { providerID: "go", id: "other" } });
      const sessions = async () => (await t.fallbacksOf("root")).map((item) => item.sessionID).sort();
      expect(await sessions()).toEqual(["ses_a", "ses_b"]);

      await t.resolveRequest("ses_b", change);
      expect(await sessions()).toEqual(["ses_a"]);
      const saved = ((await t.stored("root")).fallbacks as State[]).filter((item) => item.sessionID === "ses_b");
      expect(saved.filter((item) => item.active)).toEqual([]);

      await t.resolveRequest("ses_b");
      expect(await sessions()).toEqual(["ses_a", "ses_b"]);
    });
  });

  it("reports a same-provider fallback until the primary has cooled down", async () => {
    const env = createHost({ copywriter: { model: "go/primary", fallback: { model: "go/backup" } } });
    env.ctx.model.list = async () => [model("go", "primary"), model("go", "backup")];
    const realNow = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    const first = await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    for (const attempt of [1, 2]) {
      await env.sessionHooks.get("retry")!({
        sessionID: "ses_child", agent: "copywriter", model: { providerID: "go", id: "primary" },
        error: { status: 429, message: "Too Many Requests" }, attempt, decision: { retry: false },
      });
    }
    await settle();
    const expected = [{ sessionID: "ses_child", primaryModel: "go/primary", activeModel: expect.stringContaining("go/backup") }];
    const state = await env.state();
    expect(state.fallback).toMatchObject({ active: true, reason: "rate-limit", fallbacks: expected });
    expect(state.continuity.fallbackState.active).toBe(true);
    expect((state.activity as State[]).filter((item) => item.kind === "fallback")).toHaveLength(1);
    expect(violations(stateSchema, state)).toEqual([]);

    cleanups.splice(0);
    await first();
    env.clearQueue();
    await env.setup();
    expect((await env.state()).fallback).toMatchObject({ active: true, fallbacks: expected });

    offset = 60 * 60_000;
    await env.sessionHooks.get("experimental.model.resolve")!({
      sessionID: "ses_child", agent: "copywriter", kind: "primary", model: { providerID: "go", id: "primary" },
    });
    await env.state();
    await settle();
    const restored = await env.state();
    expect(restored.fallback).toBeUndefined();
    expect(restored.continuity.fallbackState.active).toBe(false);
    expect(env.host.switchCalls).toEqual([]);
  });

  it("drops a finished child's same-provider fallback without opening a record under the child", async () => {
    const env = createHost({ copywriter: { model: "go/primary", fallback: { model: "go/backup" } } });
    env.ctx.model.list = async () => [model("go", "primary"), model("go", "backup")];
    const realNow = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await env.sessionHooks.get("retry")!({
      sessionID: "ses_child", agent: "copywriter", model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
    });
    await env.emit("session.execution.succeeded", { sessionID: "ses_child" });
    await settle();
    offset = 60 * 60_000;
    await env.state();
    await settle();
    const { storage } = env.ctx as unknown as { storage: { get: (key: string) => Promise<unknown> } };
    expect(await storage.get(continuityStorageKey("root"))).toBeDefined();
    expect(await storage.get(continuityStorageKey("ses_child"))).toBeUndefined();
  });
});

describe("recovery and continuity maturity", () => {
  const captureTicks = () => {
    const ticks: Array<() => void> = [];
    const realSetInterval = globalThis.setInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((callback: () => void, ms?: number) => {
      ticks.push(callback);
      return realSetInterval(callback, ms);
    }) as typeof setInterval);
    return ticks;
  };
  const shiftClock = () => {
    const clock = { offset: 0 };
    const realNow = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + clock.offset);
    return clock;
  };

  it("supervises a re-adopted worker that stays silent after a reload (H3)", async () => {
    const env = createHost();
    const ticks = captureTicks();
    const clock = shiftClock();
    const first = await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await env.emit("session.tool.progress", { sessionID: "root", id: "c1", metadata: { sessionID: "ses_child" } });
    cleanups.splice(0);
    await first();
    env.clearQueue();
    await env.setup();
    clock.offset = 60 * 60_000;
    for (const tick of ticks) tick();
    await settle();
    expect(env.host.promptCalls).toMatchObject([{ sessionID: "ses_child" }]);
    expect((await env.state()).workerDetails).toHaveLength(1);
  });

  it("records a first-turn Director failure and keeps it across a reload (P4)", async () => {
    const env = createHost();
    const first = await env.setup();
    await env.emit("session.execution.failed", { sessionID: "root", error: { status: 401 } });
    expect((await env.state()).continuity?.directorFailure).toBeDefined();
    cleanups.splice(0);
    await first();
    env.clearQueue();
    await env.setup();
    expect((await env.state()).continuity.directorFailure).toBeDefined();
  });

  it("does not record an unknown child's failure as a Director failure (P4)", async () => {
    const env = createHost();
    await env.setup();
    env.sessions.set("ses_other", { id: "ses_other", parentID: "root" });
    await env.emit("session.execution.failed", { sessionID: "ses_other", error: { status: 401 } });
    expect((await env.state()).continuity?.directorFailure).toBeUndefined();
  });

  it("walks each parent chain once per getState poll (P6)", async () => {
    const env = createHost();
    await env.setup();
    await env.background(await env.before("c1", "copywriter"), "ses_child");
    await startChild(env, "ses_child", "copywriter");
    await settle();
    const get = vi.spyOn(env.ctx.session, "get");
    expect((await env.state()).continuity).toBeDefined();
    // One lookup for the root, plus one for the Director's session model.
    expect(get.mock.calls.length).toBeLessThanOrEqual(1);
    get.mockClear();
    await env.state("ses_child");
    expect(get.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("reports a switch as inactive once the primary's cooldown expired (Low-10)", async () => {
    const env = createHost({ "creative-director": { model: "go/primary", fallback: { model: "other/backup" } } });
    const clock = shiftClock();
    await env.setup();
    await env.sessionHooks.get("retry")!({
      sessionID: "root", agent: "creative-director", model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
    });
    expect((await env.state()).fallback.active).toBe(true);
    clock.offset = 60 * 60_000;
    const state = await env.state();
    expect(state.fallback.active).toBe(false);
    expect(violations(stateSchema, state)).toEqual([]);
  });

  it("notes produced files that brand-guardian has not checked yet (advisory)", async () => {
    const env = createHost();
    await env.setup();
    for (const [callID, childID, agent] of [["c1", "ses_copy", "copywriter"], ["c2", "ses_qa", "brand-guardian"]]) {
      await env.background(await env.before(callID!, agent!), childID!);
      await startChild(env, childID!, agent!);
      writeFileSync(join(env.host.workspaceDir, "assets", `${agent}.md`), "text", "utf8");
      await env.emit("session.text.delta", { sessionID: childID!, delta: `Produced files:\n- assets/${agent}.md\n` });
      await env.emit("session.execution.succeeded", { sessionID: childID! });
    }
    const notes = ((await env.state()).activity as State[]).filter((item) => item.status === "pending");
    expect(notes).toMatchObject([{ kind: "qa", roleId: "copywriter" }]);
    expect(env.host.promptCalls).toEqual([]);
    expect(env.host.syntheticCalls).toEqual([]);
  });
});

/** Violations of the closed output schema; the host mock does not validate it. */
function violations(schema: any, value: any, path = "$"): string[] {
  if (schema.enum && !schema.enum.includes(value)) return [`${path}: ${value}`];
  if (schema.type === "array") {
    if (!Array.isArray(value) || value.length > (schema.maxItems ?? Infinity)) return [path];
    return value.flatMap((item, index) => violations(schema.items, item, `${path}[${index}]`));
  }
  if (schema.type !== "object") return schema.type && typeof value !== schema.type ? [path] : [];
  const missing = (schema.required ?? []).filter((key: string) => value[key] === undefined);
  return [
    ...missing.map((key: string) => `${path}.${key} missing`),
    ...Object.entries(value).flatMap(([key, item]) => {
      if (item === undefined) return [];
      const property = schema.properties?.[key];
      if (property) return violations(property, item, `${path}.${key}`);
      return schema.additionalProperties === false ? [`${path}.${key} unknown`] : [];
    }),
  ];
}
const stateSchema = (OcStudioRpc.methods.getState as any).output;

/** A background child the host has bound to its parent call. */
const boundChild = async (env: ReturnType<typeof createHost>, callID: string, childID: string) => {
  await env.background(await env.before(callID, "copywriter"), childID);
  await startChild(env, childID, "copywriter");
  await env.emit("session.tool.progress", { sessionID: "root", id: callID, metadata: { sessionID: childID } });
};

describe("real-data telemetry surfaces", () => {
  it("lists campaign detail and clears alerts that were since resolved", async () => {
    const env = createHost();
    await env.setup();
    await boundChild(env, "c1", "ses_first");
    await env.emit("session.execution.interrupted", { sessionID: "ses_first" });
    await env.emit("session.execution.failed", { sessionID: "root", error: { status: 401 } });
    const failed = await env.state();
    expect(failed.continuity.interruptedWorkers).toMatchObject([{ childSessionID: "ses_first", agent: "copywriter" }]);
    expect(failed.continuity.directorFailure).toBeDefined();
    expect(violations(stateSchema, failed)).toEqual([]);

    await env.emit("session.execution.succeeded", { sessionID: "root" });
    await boundChild(env, "c2", "ses_second");
    writeFileSync(join(env.host.workspaceDir, "assets", "copy.md"), "text", "utf8");
    await env.emit("session.text.delta", { sessionID: "ses_second", delta: "Produced files:\n- assets/copy.md\n" });
    await env.emit("session.execution.succeeded", { sessionID: "ses_second" });
    const solved = await env.state();
    expect(solved.continuity).not.toHaveProperty("directorFailure");
    expect(solved.continuity).not.toHaveProperty("interruptedWorkers");
    expect(solved.continuity.interruptedCount).toBe(0);
    expect(solved.continuity.verifiedDeliverables).toMatchObject([{ path: "assets/copy.md", agent: "copywriter" }]);
    expect(violations(stateSchema, solved)).toEqual([]);
  });

  it("never lists a host path among a worker's produced files", async () => {
    const env = createHost();
    await env.setup();
    await boundChild(env, "c1", "ses_child");
    await env.emit("session.step.ended", { sessionID: "ses_child", files: ["/home/someone/private/draft.md"] });
    await env.emit("session.execution.interrupted", { sessionID: "ses_child" });
    const [worker] = (await env.state()).continuity.interruptedWorkers;
    expect(worker.producedFiles).toEqual(["draft.md"]);
  });

  it("reports fallbacks, cooldowns and the switch as activity", async () => {
    const env = createHost({
      "creative-director": { model: "go/primary", fallback: { model: "other/backup" } },
    });
    await env.setup();
    await env.sessionHooks.get("retry")!({
      sessionID: "root", agent: "creative-director", model: { providerID: "go", id: "primary" },
      error: { status: 429, message: "Too Many Requests" }, attempt: 1, decision: { retry: false },
    });
    const state = await env.state();
    expect(state.fallback.coolingModels).toMatchObject([{ model: "go/primary", trippedAtMs: expect.any(Number) }]);
    expect(state.fallback.fallbacks).toEqual([{
      sessionID: "root", agent: "creative-director", primaryModel: "go/primary",
      activeModel: expect.stringContaining("other/backup"), reason: "rate-limit",
      switchedAt: expect.any(Number), untilMs: expect.any(Number),
    }]);
    const rows = (state.activity as State[]).filter((item) => item.kind === "fallback");
    expect(rows).toMatchObject([{ status: "fallback", roleId: "creative-director", timestamp: expect.any(String) }]);
    expect(rows[0]!.label).toMatch(/^creative-director: go\/primary -> other\/backup/);
    expect(violations(stateSchema, state)).toEqual([]);
  });

  it("drops an expired retry wait and lists active writes only while held", async () => {
    const env = createHost();
    const realNow = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    await env.setup();
    expect((await env.state()).resourceGate).not.toHaveProperty("activeWrites");
    await boundChild(env, "c1", "ses_child");
    await env.emit("session.retry.scheduled", { sessionID: "ses_child", at: Date.now() + 60_000 });
    await env.host.toolHookCallbacks.get("execute.before")!({
      tool: "write", sessionID: "root", callID: "w", input: { path: "assets/a.md" },
    });
    const waiting = await env.state();
    expect(waiting.workerDetails[0].retryUntil).toBeGreaterThan(Date.now());
    expect(waiting.resourceGate.activeWrites).toEqual([{ path: "assets/a.md", sessionID: "root", waitingCount: 0 }]);
    expect(violations(stateSchema, waiting)).toEqual([]);

    offset = 120_000;
    const expired = await env.state();
    expect(expired.workerDetails[0]).not.toHaveProperty("retryUntil");
    expect(expired.workerHistory[0]).not.toHaveProperty("retryUntil");
  });
});
