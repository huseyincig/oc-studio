import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Plugin } from "@opencode/plugin";
import plugin from "../src/index.js";
import { createPermissionHook } from "../src/delegation.js";
import { trackDelegatedWorker } from "../src/delegation-workers.js";
import { createDefaultConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";

interface Evaluation {
  sessionID: string;
  agent?: string;
  action: string;
  resources: string[];
  effect: "allow" | "ask" | "deny";
  message?: string;
}
type Hook = (event: never) => unknown;

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function makeHost(options: { failRpc?: boolean; failPermission?: boolean; directorId?: string } = {}) {
  const workspace = mkdtempSync(join(tmpdir(), "oc-studio-api-guard-"));
  cleanups.push(() => rmSync(workspace, { recursive: true, force: true }));
  const hooks = new Map<string, Hook>();
  const disposed: string[] = [];
  const storage = new Map<string, unknown>();
  const agents = new Map<string, Record<string, unknown>>();
  /** Host session records, by ID. */
  const sessions = new Map<string, string>();
  const reg = (label: string) => ({ dispose: async () => void disposed.push(label) });
  const transform = (editor: unknown) => async (apply: (value: never) => void) => {
    apply(editor as never);
    return reg("transform");
  };
  const hook = (domain: string) => async (name: string, callback: Hook) => {
    hooks.set(`${domain}:${name}`, callback);
    return { dispose: async () => void (hooks.delete(`${domain}:${name}`), disposed.push(`${domain}:${name}`)) };
  };
  const permissionHook = hook("permission");
  const ctx = {
    location: { directory: workspace },
    options: options.directorId ? { global: { directorId: options.directorId } } : {},
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => void storage.set(key, value),
      remove: async (key: string) => void storage.delete(key),
    },
    agent: {
      transform: transform({
        get: (id: string) => agents.get(id),
        update: (id: string, update: (agent: Record<string, unknown>) => void) => {
          const agent = agents.get(id) ?? { id, permissions: [] };
          update(agent);
          agents.set(id, agent);
        },
      }),
      get: async () => ({}),
      reload: async () => undefined,
    },
    skill: { transform: transform({ get: () => undefined, add: () => undefined }), reload: async () => undefined },
    tool: {
      transform: transform({ get: () => undefined, add: () => undefined }),
      reload: async () => undefined,
      hook: hook("tool"),
    },
    command: { transform: transform({ add: () => undefined }), reload: async () => undefined },
    session: {
      hook: hook("session"),
      get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID, agent: sessions.get(sessionID) }),
    },
    permission: {
      hook: async (name: string, callback: Hook) => {
        if (options.failPermission) throw new Error("permission boom");
        return permissionHook(name, callback);
      },
    },
    model: { list: async () => [] },
    rpc: {
      register: async () => {
        if (options.failRpc) throw new Error("rpc boom");
        return { ...reg("rpc"), events: { emit: async () => undefined } };
      },
    },
    event: {
      subscribe: ({ signal }: { signal: AbortSignal }) => (async function* () {
        await new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
      })(),
    },
  };
  return { ctx: ctx as unknown as Plugin.Context, hooks, disposed, sessions };
}

async function start(options: Parameters<typeof makeHost>[0] = {}) {
  const host = await makeHost(options);
  const dispose = (await plugin.setup(host.ctx)) as () => Promise<void>;
  cleanups.push(dispose);
  const evaluate = async (
    input: { sessionID?: string; agent?: string; action?: string; effect?: Evaluation["effect"] },
  ): Promise<Evaluation> => {
    const event: Evaluation = {
      sessionID: "session", action: "opencode_api", resources: ["*"], effect: "allow", ...input,
    };
    const callback = host.hooks.get("permission:evaluate");
    expect(callback, "permission evaluate hook").toBeDefined();
    await callback!(event as never);
    return event;
  };
  return { ...host, dispose, evaluate };
}

describe("opencode_api trust boundary", () => {
  it("denies every studio subagent", async () => {
    const env = await start();
    for (const agent of ["art-director", "motion-designer", "brand-guardian", "brand-strategist", "copywriter"]) {
      for (const effect of ["allow", "ask"] as const) {
        const event = await env.evaluate({ agent, effect });
        expect(event.effect, agent).toBe("deny");
        expect(event.message).toMatch(/opencode_api is restricted.*studio subagents and Creative Lab seats/);
      }
    }
  });

  it("denies the Creative Lab seat, also when only the context hook identified it", async () => {
    const env = await start();
    expect((await env.evaluate({ agent: "creative-lab-seat" })).effect).toBe("deny");
    await env.hooks.get("session:context")!({ sessionID: "seat", agent: "creative-lab-seat", tools: {}, system: [] } as never);
    expect((await env.evaluate({ sessionID: "seat" })).effect).toBe("deny");
  });

  it("denies a tracked delegated child whose event names no agent", async () => {
    const env = await start();
    const call = {
      tool: "oc_delegate", sessionID: "root", agent: "creative-director", id: "call-1",
      input: { agent: "art-director", description: "poster", prompt: "Draw it." } as Record<string, unknown>,
    };
    await env.hooks.get("tool:execute.before")!(call as never);
    await env.hooks.get("tool:execute.after")!({
      ...call, status: "completed", result: { output: { status: "running", sessionID: "child" } },
    } as never);
    expect((await env.evaluate({ sessionID: "child" })).effect).toBe("deny");
  });

  it("asks the host for the agent of an untracked session", async () => {
    const env = await start();
    env.sessions.set("restored", "motion-designer");
    env.sessions.set("main", "build");
    expect((await env.evaluate({ sessionID: "restored" })).effect).toBe("deny");
    expect((await env.evaluate({ sessionID: "main" })).effect).toBe("allow");
  });

  it("denies a tracked child whose agent cannot be resolved at all", async () => {
    const effortState = new EffortStateManager();
    trackDelegatedWorker(effortState, { sessionID: "root", callID: "call-1" }, "", "child");
    const hook = createPermissionHook({
      ctx: { session: { get: async () => { throw new Error("gone"); } } } as never,
      config: createDefaultConfig(), effortState,
    });
    const event = { sessionID: "child", action: "opencode_api", effect: "allow" as const };
    await hook(event);
    expect(event.effect).toBe("deny");
  });

  it("leaves the director, build, plan and non-studio agents unchanged", async () => {
    const env = await start();
    for (const agent of ["creative-director", "build", "plan", "my-custom-agent"]) {
      for (const effect of ["allow", "ask", "deny"] as const) {
        const event = await env.evaluate({ agent, effect });
        expect(event.effect, agent).toBe(effect);
        expect(event.message).toBeUndefined();
      }
    }
  });

  it("honours a configured director", async () => {
    const env = await start({ directorId: "copywriter" });
    expect((await env.evaluate({ agent: "copywriter" })).effect).toBe("allow");
    expect((await env.evaluate({ agent: "art-director" })).effect).toBe("deny");
  });

  it("leaves other actions unchanged for studio subagents and seats", async () => {
    const env = await start();
    for (const agent of ["art-director", "creative-lab-seat"]) {
      for (const action of ["webfetch", "shell", "read", "execute", "opencode_read", "opencode_session"]) {
        const event = await env.evaluate({ agent, action, effect: "ask" });
        expect(event.effect, `${agent} ${action}`).toBe("ask");
        expect(event.message).toBeUndefined();
      }
    }
  });

  const SESSION_ACTIONS = [
    "opencode_session_create", "opencode_session_prompt", "opencode_session_interrupt",
    "opencode_session_delete", "opencode_session_move", " OpenCode_Session_Interrupt ",
  ];

  it("denies opencode_session_* actions to studio subagents, seats and unresolved tracked children", async () => {
    const env = await start();
    const effortState = new EffortStateManager();
    trackDelegatedWorker(effortState, { sessionID: "root", callID: "call-1" }, "", "child");
    const unresolved = createPermissionHook({
      ctx: { session: { get: async () => undefined } } as never, config: createDefaultConfig(), effortState,
    });
    for (const action of SESSION_ACTIONS) {
      const named = action.trim().toLowerCase();
      for (const agent of ["art-director", "creative-lab-seat"]) {
        const event = await env.evaluate({ agent, action });
        expect(event.effect, `${agent} ${action}`).toBe("deny");
        expect(event.message).toContain(`${named} is restricted`);
      }
      const child: Evaluation = { sessionID: "child", action, resources: ["*"], effect: "allow" };
      await unresolved(child);
      expect(child.effect, action).toBe("deny");
    }
  });

  it("leaves opencode_session_* actions unchanged for other agents", async () => {
    const env = await start();
    for (const agent of ["creative-director", "build", "plan", "my-custom-agent"]) {
      for (const action of SESSION_ACTIONS) {
        const event = await env.evaluate({ agent, action, effect: "ask" });
        expect(event.effect, `${agent} ${action}`).toBe("ask");
        expect(event.message).toBeUndefined();
      }
    }
  });

  it("removes the permission hook on disposal", async () => {
    const env = await start();
    expect(env.hooks.has("permission:evaluate")).toBe(true);
    cleanups.pop();
    await env.dispose();
    expect(env.hooks.has("permission:evaluate")).toBe(false);
    expect(env.disposed).toContain("permission:evaluate");
  });

  it("rolls the permission hook back when a later registration fails", async () => {
    const host = await makeHost({ failRpc: true });
    await expect(plugin.setup(host.ctx)).rejects.toThrow("rpc boom");
    expect(host.disposed).toContain("permission:evaluate");
    expect(host.hooks.has("permission:evaluate")).toBe(false);
  });

  it("fails setup closed when a present permission domain refuses the hook", async () => {
    const host = await makeHost({ failPermission: true });
    await expect(plugin.setup(host.ctx)).rejects.toThrow("permission boom");
    expect(host.hooks.size).toBe(0);
  });
});
