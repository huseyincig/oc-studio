import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../src/index.js";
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

    const spawn = { command: "env", env: { OPENAI_API_KEY: "x", PATH: "/bin" } as Record<string, string | undefined> };
    env.shellHooks.get("create.before")!(spawn);
    expect(spawn.env).toEqual({ OPENAI_API_KEY: undefined, PATH: "/bin" });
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
});
