import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "@opencode/plugin";
import { afterEach, describe, expect, it, vi } from "vitest";
import plugin from "../src/index.js";
import { createResearchAccessGuard } from "../src/research-access-guard.js";
import type { ResearchAccessGuardOptions } from "../src/research-access-guard.js";

const UNAVAILABLE = /^oc-studio-research-surface-unavailable: websearch was cancelled or denied/;
const roots: Record<string, string> = { root: "root", childA: "root", childB: "root", other: "other" };
const guarded = () => createResearchAccessGuard({ resolveRootSessionId: (id) => (id ? roots[id] : undefined) });
const cancelled = (sessionID?: string) => ({
  tool: "websearch", ...(sessionID !== undefined ? { sessionID } : {}), status: "error", error: "Request was cancelled",
});
const tools = () => ({ websearch: {}, web_search: {}, webfetch: {}, read: {} });
const workspaces: string[] = [];
afterEach(() => {
  for (const dir of workspaces.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("tool and error classification", () => {
  const guard = createResearchAccessGuard();

  it("matches only the web search tool names", () => {
    expect(["websearch", "web_search", " WebSearch ", "WEB_SEARCH"].every((name) => guard.isWebSearchTool(name))).toBe(true);
    expect(["webfetch", "read", "websearch_x", "search", ""].some((name) => guard.isWebSearchTool(name))).toBe(false);
  });

  it.each([
    "cancelled", "Canceled by user", "permission.denied", "Permission required", "cannot answer in headless mode",
    "request for input", "The user rejected this", new Error("cancelled"), { message: "denied" },
    { _tag: "PermissionRejectedError" }, { error: { reason: "canceled" } }, new Error("failed", { cause: "rejected" }),
  ])("detects cancellation or denial in %s", (error) => {
    expect(guard.isCancellationOrDenialError(error)).toBe(true);
  });

  it.each([undefined, null, "", "HTTP 500", 42, {}, new Error("socket hang up")])("ignores %s", (error) => {
    expect(guard.isCancellationOrDenialError(error)).toBe(false);
  });

  it("terminates on a self-referencing error", () => {
    const error: Record<string, unknown> = { message: "boom" };
    error.cause = error;
    expect(guard.isCancellationOrDenialError(error)).toBe(false);
  });
});

describe("plugin wiring", () => {
  type Hook = (event: Record<string, unknown>) => Promise<void> | void;

  async function host(websearchDefault: string | false = "exa") {
    const workspace = mkdtempSync(join(tmpdir(), "oc-research-"));
    workspaces.push(workspace);
    const hooks = new Map<string, Hook>();
    const agents = new Map<string, Record<string, unknown>>();
    const storage = new Map<string, unknown>();
    const parents: Record<string, string> = { child: "root", grandchild: "child" };
    const registration = { dispose: async () => undefined };
    const transform = (editor: unknown) => async (callback: (value: unknown) => void) => {
      callback(editor);
      return registration;
    };
    const hook = (domain: string) => async (name: string, callback: Hook) => {
      hooks.set(`${domain}:${name}`, callback);
      return registration;
    };
    const ctx = {
      location: { directory: workspace },
      options: {},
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
      tool: { transform: transform({ get: () => undefined, add: () => undefined }), reload: async () => undefined, hook: hook("tool") },
      command: { transform: transform({ add: () => undefined }), reload: async () => undefined },
      websearch: { transform: transform({ default: { get: () => websearchDefault } }) },
      session: {
        hook: hook("session"),
        get: async ({ sessionID }: { sessionID: string }) =>
          ({ id: sessionID, ...(parents[sessionID] ? { parentID: parents[sessionID] } : {}) }),
      },
      model: { list: async () => [] },
      rpc: { register: async () => ({ ...registration, events: { emit: async () => undefined } }) },
      event: {
        subscribe: (options?: { signal?: AbortSignal }) => (async function* () {
          await new Promise<void>((done) => options?.signal?.addEventListener("abort", () => done(), { once: true }));
        })(),
      },
    };
    const cleanup = await plugin.setup(ctx as unknown as Plugin.Context);
    const run = async (name: string, event: Record<string, unknown>) => void (await hooks.get(name)!(event));
    const visible = async (sessionID: string) => {
      const event = { sessionID, agent: "brand-strategist", tools: tools() };
      await run("session:context", event);
      return "websearch" in event.tools;
    };
    const search = (sessionID: string) =>
      run("tool:execute.before", { tool: "websearch", sessionID, agent: "build", input: {} });
    return { workspace, agents, run, visible, search, dispose: async () => void (await (cleanup as () => Promise<void>)()) };
  }

  it("restores the unconfigured-provider guard once GUI activity expires", async () => {
    const env = await host(false);
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000);
    try {
      await env.run("session:context", { sessionID: "root", agent: "creative-director", tools: { oc_studio_preview: {} } });
      clock.mockReturnValue(1_000 + 15 * 60_000 - 1);
      expect(await env.visible("root")).toBe(true);
      await expect(env.search("root")).resolves.toBeUndefined();
      clock.mockReturnValue(1_000 + 15 * 60_000);
      expect(await env.visible("root")).toBe(false);
      await expect(env.search("root")).rejects.toThrow(/no configured provider/);
    } finally {
      clock.mockRestore();
      await env.dispose();
    }
  });

  it("hides websearch from the whole tree after a cancel, until a root prompt", async () => {
    const env = await host();
    const permissions = JSON.stringify([...env.agents.values()].map((agent) => agent.permissions));
    const files = readdirSync(env.workspace, { recursive: true });
    await expect(env.search("grandchild")).resolves.toBeUndefined();

    await env.run("tool:execute.after", {
      tool: "websearch", sessionID: "grandchild", agent: "brand-strategist", id: "c1", input: {}, status: "error",
      error: { message: "Cancelled a request for input this run cannot answer" },
    });
    for (const sessionID of ["root", "child", "grandchild"]) {
      expect(await env.visible(sessionID)).toBe(false);
      await expect(env.search(sessionID)).rejects.toThrow(UNAVAILABLE);
    }
    expect(await env.visible("elsewhere")).toBe(true);

    await env.run("session:prompt", { sessionID: "child" });
    expect(await env.visible("root")).toBe(false);
    await env.run("session:prompt", { sessionID: "root" });
    expect(await env.visible("grandchild")).toBe(true);

    expect(JSON.stringify([...env.agents.values()].map((agent) => agent.permissions))).toBe(permissions);
    expect(readdirSync(env.workspace, { recursive: true })).toEqual(files);
    await env.dispose();
  });
});

describe("research access guard", () => {
  it("leaves an interactive session untouched", () => {
    const guard = guarded();
    const context = { sessionID: "childA", tools: tools() };
    expect(guard.recordAfter({ tool: "websearch", sessionID: "childA", status: "completed", output: "permission denied" })).toBe(false);
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "childA" })).not.toThrow();
    guard.shapeContext(context);
    expect(context.tools).toEqual(tools());
    expect(guard.isBlocked("root")).toBe(false);
  });

  it("blocks the root and every child after a cancel in one child", () => {
    const guard = guarded();
    expect(guard.recordAfter(cancelled("childA"))).toBe(true);
    expect(guard.recordAfter(cancelled("childB"))).toBe(false);
    for (const sessionID of ["root", "childA", "childB"]) {
      expect(guard.isBlocked(sessionID)).toBe(true);
      expect(() => guard.checkBefore({ tool: "web_search", sessionID })).toThrow(UNAVAILABLE);
      const context = { sessionID, tools: tools() };
      guard.shapeContext(context);
      expect(Object.keys(context.tools)).toEqual(["webfetch", "read"]);
    }
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "other" })).not.toThrow();
  });

  it("records a denial without a status", () => {
    const guard = guarded();
    expect(guard.recordAfter({ tool: "websearch", sessionID: "other", error: new Error("Permission denied") })).toBe(true);
  });

  it.each([
    "Request timed out and was cancelled", "ECONNRESET: request canceled", "502 Bad Gateway, request rejected",
    { name: "Cancelled", message: "connect ECONNREFUSED" },
  ])("does not block on transient wording that also says cancelled: %j", (error) => {
    const guard = guarded();
    expect(guard.recordAfter({ tool: "websearch", sessionID: "root", status: "error", error })).toBe(false);
  });

  it.each(["Web search cancelled", "Request timed out: permission denied", "Cancelled"])("still blocks on %s", (error) => {
    const guard = guarded();
    expect(guard.recordAfter({ tool: "websearch", sessionID: "root", status: "error", error })).toBe(true);
  });

  it.each(["ETIMEDOUT", "503 Service Unavailable", undefined])("does not block on the transient failure %s", (error) => {
    const guard = guarded();
    expect(guard.recordAfter({ tool: "websearch", sessionID: "root", status: "error", error, output: error })).toBe(false);
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "root" })).not.toThrow();
  });

  it.each(["Web search cancelled", "permission denied", "Cancelled a request for input this run cannot answer"])(
    "blocks on %s from the error or the output",
    (message) => {
      for (const field of ["error", "output"] as const) {
        const guard = guarded();
        expect(guard.recordAfter({ tool: "websearch", sessionID: "root", status: "error", [field]: message })).toBe(true);
        expect(() => guard.checkBefore({ tool: "websearch", sessionID: "childA" })).toThrow(UNAVAILABLE);
      }
    },
  );

  it("does not affect unrelated tools", () => {
    const guard = guarded();
    expect(guard.recordAfter({ ...cancelled("root"), tool: "webfetch" })).toBe(false);
    expect(guard.isBlocked("root")).toBe(false);
    guard.recordAfter(cancelled("root"));
    for (const tool of ["webfetch", "read"]) {
      expect(() => guard.checkBefore({ tool, sessionID: "root" })).not.toThrow();
    }
  });

  it("restores availability on a fresh prompt, for that campaign only", () => {
    const guard = guarded();
    guard.recordAfter(cancelled("childA"));
    guard.recordAfter(cancelled("other"));
    guard.clearSession("root");
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "childB" })).not.toThrow();
    const context = { sessionID: "root", tools: tools() };
    guard.shapeContext(context);
    expect(context.tools).toEqual(tools());
    expect(guard.isBlocked("other")).toBe(true);
    expect(guard.recordAfter(cancelled("childA"))).toBe(true);
  });

  it.each([undefined, "", "   "])("never records or blocks the session id %j", (sessionID) => {
    const guard = createResearchAccessGuard({ resolveRootSessionId: () => "root" });
    expect(guard.recordAfter(cancelled(sessionID))).toBe(false);
    expect(guard.isBlocked("root")).toBe(false);
    guard.recordAfter(cancelled("childA"));
    expect(guard.isBlocked(sessionID)).toBe(false);
    expect(() => guard.checkBefore({ tool: "websearch", ...(sessionID !== undefined ? { sessionID } : {}) })).not.toThrow();
  });

  const resolvers: Array<[string, ResearchAccessGuardOptions]> = [
    ["no resolver", {}],
    ["an unknown root", { resolveRootSessionId: () => undefined }],
    ["a blank root", { resolveRootSessionId: () => " " }],
    ["a failing resolver", { resolveRootSessionId: () => { throw new Error("lookup failed"); } }],
  ];

  it.each(resolvers)("falls back to the session id with %s", (_label, options) => {
    const guard = createResearchAccessGuard(options);
    expect(guard.recordAfter(cancelled("unknown"))).toBe(true);
    expect(guard.isBlocked("unknown")).toBe(true);
    expect(guard.isBlocked("another")).toBe(false);
  });

  it("keeps at most 512 root sessions, dropping the oldest first", () => {
    const guard = createResearchAccessGuard();
    for (let index = 0; index <= 512; index += 1) guard.recordAfter(cancelled(`s${index}`));
    expect(guard.isBlocked("s0")).toBe(false);
    expect(guard.isBlocked("s1")).toBe(true);
    expect(guard.isBlocked("s512")).toBe(true);
  });

  it("only removes tools and never mutates permissions or config", () => {
    const guard = guarded();
    const frozen = Object.freeze({
      tool: "websearch", sessionID: "root", status: "error", error: Object.freeze({ message: "denied" }),
    });
    guard.recordAfter(frozen);
    const permissions = Object.freeze([Object.freeze({ action: "websearch", effect: "ask" })]);
    const event = { sessionID: "root", tools: tools(), agent: Object.freeze({ permissions }) };
    guard.shapeContext(event);
    expect(event.agent.permissions).toBe(permissions);
    expect(Object.keys(event)).toEqual(["sessionID", "tools", "agent"]);
    expect(Object.keys(event.tools)).toEqual(["webfetch", "read"]);
    expect(() => guard.shapeContext({ sessionID: "root" })).not.toThrow();
  });
});
