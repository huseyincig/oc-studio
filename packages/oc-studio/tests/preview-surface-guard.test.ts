import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Plugin } from "@opencode/plugin";
import { afterEach, describe, expect, it } from "vitest";
import plugin from "../src/index.js";
import { createPreviewSurfaceGuard } from "../src/preview-surface-guard.js";

type Guard = ReturnType<typeof createPreviewSurfaceGuard>;
type Part = { type: "text"; text: string };

const workspaces: string[] = [];
afterEach(() => {
  for (const dir of workspaces.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const search = (output: unknown, code = 'return await search("oc_studio_preview")') => ({
  tool: "execute", sessionID: "root", status: "completed" as const, input: { code }, result: { output },
});

function hints(guard: Guard, tools: Record<string, object> = {}): number {
  const system: Part[] = [];
  guard.shapeContext({ tools, system });
  guard.shapeContext({ tools, system });
  return system.filter((part) => part.text.startsWith("[Studio preview]")).length;
}

describe("preview surface guard", () => {
  it.each([
    "1", "true", true, 3, "Opened preview", undefined, "File not found: a.png",
    "Searched oc_studio_preview and opened the file",
  ])("treats a search script returning %j as inconclusive", (output) => {
    const guard = createPreviewSurfaceGuard();
    guard.recordAfter(search(output, 'const hits = await search("oc_studio_preview"); return hits.length'));
    expect(hints(guard)).toBe(0);
  });

  it("keeps the preview available when the same script called it", () => {
    const guard = createPreviewSurfaceGuard();
    const code = 'await search("oc_studio_preview"); await tools.oc_studio_preview({ path: "a.png" }); return []';
    const call = { ...search([], code), id: "x1" };
    guard.recordBefore(call);
    guard.recordBefore({ tool: "oc_studio_preview", sessionID: "root" });
    guard.recordAfter(call);
    expect(hints(guard)).toBe(0);
    guard.recordAfter(search("Opened preview", code));
    expect(hints(guard)).toBe(0);
  });

  it.each([
    "", "  ", [], "[]", "0", 0, "no tools", "Not found.", "no matches", { items: [] }, { tools: [] },
    '{"results":[{"name":"read"}]}', "0 matches", { query: "oc_studio_preview", matches: [] }, [{ name: "read" }],
  ])(
    "marks the preview unavailable after a search returning %j",
    (output) => {
      const guard = createPreviewSurfaceGuard();
      guard.recordAfter(search(output));
      expect(hints(guard)).toBe(1);
    },
  );

  it.each([
    [{ name: "oc_studio_preview" }],
    { items: [{ path: "tools.oc_studio_preview", signature: "tools.oc_studio_preview(input)" }] },
    '[{"id":"oc_studio_preview"}]',
    ["oc_studio_preview"],
  ])("stays available when the search returns %j", (output) => {
    const guard = createPreviewSurfaceGuard();
    guard.recordAfter(search([]));
    guard.recordAfter(search(output));
    expect(hints(guard)).toBe(0);
  });

  it.each(['search("studio preview")', 'search({ query: "preview media" })'])("recognizes %s", (code) => {
    const guard = createPreviewSurfaceGuard();
    guard.recordAfter(search([], code));
    expect(hints(guard)).toBe(1);
  });

  it.each(['search("image resize")', 'return "oc_studio_preview"'])("ignores %s", (code) => {
    const guard = createPreviewSurfaceGuard();
    guard.recordAfter(search([], code));
    guard.recordAfter({ ...search([]), status: "error" });
    expect(hints(guard)).toBe(0);
  });

  it("follows direct preview calls", () => {
    const guard = createPreviewSurfaceGuard();
    const call = { tool: "oc_studio_preview", sessionID: "root", status: "error" as const };
    guard.recordAfter({ ...call, error: { message: "File not found: a.png" } });
    expect(hints(guard)).toBe(0);
    guard.recordAfter({ ...call, error: { message: "Unknown tool: oc_studio_preview" } });
    expect(hints(guard)).toBe(1);
    guard.recordBefore({ tool: "oc_studio_preview", sessionID: "root" });
    expect(hints(guard)).toBe(0);
    guard.recordAfter(search([]));
    guard.recordAfter({ ...call, status: "completed" });
    expect(hints(guard)).toBe(0);
  });

  it("clears on a visible tool and on expiry", () => {
    const clock = { now: 0 };
    const guard = createPreviewSurfaceGuard({ now: () => clock.now, ttlMs: 1_000 });
    guard.recordAfter(search([]));
    expect(hints(guard, { oc_studio_preview: {} })).toBe(0);
    expect(hints(guard)).toBe(0);
    guard.recordAfter(search([]));
    clock.now = 999;
    expect(hints(guard)).toBe(1);
    clock.now = 1_000;
    expect(hints(guard)).toBe(0);
  });
});

describe("plugin wiring", () => {
  type Hook = (event: Record<string, unknown>) => Promise<void> | void;

  async function host(websearchDefault?: string | false) {
    const workspace = mkdtempSync(join(tmpdir(), "oc-preview-"));
    workspaces.push(workspace);
    const hooks = new Map<string, Hook>();
    const agents = new Map<string, Record<string, unknown>>();
    const storage = new Map<string, unknown>();
    const queue: Array<{ type: string; data: unknown }> = [];
    let wake: (() => void) | undefined;
    let handlers: Record<string, (input: unknown) => Promise<unknown>> = {};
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
      // The editor has no `set`: writing the user's provider choice would throw.
      websearch: { transform: transform({ default: { get: () => websearchDefault } }) },
      session: { hook: hook("session"), get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }) },
      model: { list: async () => [] },
      rpc: {
        register: async (_contract: unknown, registered: typeof handlers) => {
          handlers = registered;
          return { ...registration, events: { emit: async () => undefined } };
        },
      },
      event: {
        subscribe: ({ signal }: { signal: AbortSignal }) => (async function* () {
          signal.addEventListener("abort", () => wake?.(), { once: true });
          while (!signal.aborted) {
            const event = queue.shift();
            if (event) yield event;
            else await new Promise<void>((done) => void (wake = done));
          }
        })(),
      },
    };
    const dispose = (await plugin.setup(ctx as unknown as Plugin.Context)) as () => Promise<void>;
    const context = async (sessionID: string, agent: string, tools: Record<string, object> = { websearch: {} }) => {
      const event = { sessionID, agent, tools, system: [] as Part[] };
      await hooks.get("session:context")!(event);
      return { tools: Object.keys(event.tools), text: event.system.map((part) => part.text).join("\n") };
    };
    return {
      context,
      after: async (event: Record<string, unknown>) => void (await hooks.get("tool:execute.after")!(event)),
      before: async (tool: string) =>
        void (await hooks.get("tool:execute.before")!({ tool, sessionID: "root", agent: "build", input: {} })),
      gui: () => handlers.getState!({ sessionID: "root" }),
      mcpChanged: () => {
        queue.push({ type: "mcp.status.changed", data: {} });
        wake?.();
      },
      dispose,
    };
  }

  it("shares one search miss with later root and child sessions until the GUI or MCPs return", async () => {
    const env = await host("exa");
    await env.after(search([]));
    for (const [sessionID, agent] of [["next-root", "creative-director"], ["child", "art-director"]] as const) {
      expect((await env.context(sessionID, agent)).text.match(/\[Studio preview\]/g)).toHaveLength(1);
    }
    env.mcpChanged();
    await expect.poll(async () => (await env.context("child", "art-director")).text).not.toContain("[Studio preview]");
    await env.after(search([]));
    await env.gui();
    expect((await env.context("child", "art-director")).text).not.toContain("[Studio preview]");
    await env.dispose();
  });

  it.each([undefined, false] as const)("withholds websearch before the first call when the default is %s", async (value) => {
    const env = await host(value);
    const shaped = await env.context("root", "brand-strategist");
    expect(shaped.tools).not.toContain("websearch");
    expect(shaped.text).toContain("[Research access]");
    await expect(env.before("websearch")).rejects.toThrow(/no configured provider/);
    await env.dispose();
  });

  it.each(["rpc", "tool"])("leaves websearch alone once a GUI is seen through %s", async (kind) => {
    const env = await host();
    if (kind === "rpc") await env.gui();
    else await env.context("root", "creative-director", { oc_studio_preview: {} });
    const shaped = await env.context("root", "brand-strategist");
    expect(shaped.tools).toContain("websearch");
    expect(shaped.text).not.toContain("[Research access]");
    await expect(env.before("websearch")).resolves.toBeUndefined();
    await env.dispose();
  });

  it.each(["opencode", "exa"])("leaves websearch alone with the %s provider", async (provider) => {
    const env = await host(provider);
    expect((await env.context("root", "brand-strategist")).tools).toContain("websearch");
    await expect(env.before("websearch")).resolves.toBeUndefined();
    await env.dispose();
  });
});
