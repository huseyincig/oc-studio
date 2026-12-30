import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Plugin } from "@opencode/plugin";
import { createCleanupEngine } from "../src/cleanup/cleanup-engine.js";
import { createProvenanceStore } from "../src/cleanup/cleanup-provenance.js";
import { createStudioRuntime } from "../src/studio-runtime-wiring.js";
import { createScratchTracker } from "../src/cleanup/cleanup-scratch.js";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import { watchSessionLifecycle } from "../src/lifecycle.js";
import {
  DELEGATE_TOOL_NAME,
  createAfterExecuteHook,
  createBeforeExecuteHook,
  createContextHook,
  registerDelegationTool,
} from "../src/delegation.js";
import type {
  BeforeExecuteEventLike,
  DelegatedToolLike,
  DelegationContextLike,
  ToolEditorLike,
} from "../src/delegation.js";
import {
  OC_EFFORT_COMMAND_DESCRIPTION,
  OC_EFFORT_COMMAND_NAME,
  parseEffortCommandArg,
  registerCommands,
} from "../src/commands.js";
import { OC_CLIENT_INIT_TOOL_NAME } from "../src/client-workspace-tool.js";
import type { CommandContextLike, CommandDefinitionLike, CommandEditorLike } from "../src/commands.js";
import type { ModelInfoLike } from "../src/variants.js";
import plugin from "../src/index.js";

const FULL_VARIANTS = ["low", "medium", "high", "xhigh"];
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-studio-delegation-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function modelWith(variants: string[]): ModelInfoLike {
  return {
    providerID: "openai",
    id: "gpt-test",
    modelID: "gpt-test",
    variants: variants.map((id) => ({ id })),
  };
}

function makeConfig(): OcStudioConfig {
  const config = createDefaultConfig();
  config.roles.copywriter!.model = "openai/gpt-test";
  return config;
}

class MockToolEditor implements ToolEditorLike {
  readonly tools = new Map<string, DelegatedToolLike>();
  add(tool: DelegatedToolLike): void {
    this.tools.set(tool.name, tool);
  }
  get(id: string): DelegatedToolLike | undefined {
    return this.tools.get(id);
  }
}

function makeCtx(overrides: { sessionResult?: unknown } = {}): DelegationContextLike {
  return {
    agent: { get: async () => ({ data: { model: { providerID: "openai", id: "gpt-test" } } }) },
    session: { get: async () => overrides.sessionResult ?? { model: { providerID: "openai", id: "gpt-test" } } },
  };
}

function makeHook(options: { mode?: string; catalog?: ModelInfoLike[]; config?: OcStudioConfig; ctx?: DelegationContextLike } = {}) {
  const effortState = new EffortStateManager();
  effortState.setEffortSync("s1", (options.mode ?? "auto") as never);
  const hook = createBeforeExecuteHook({
    ctx: options.ctx ?? makeCtx(),
    config: options.config ?? makeConfig(),
    effortState,
    getModelCatalog: async () => options.catalog ?? [modelWith(FULL_VARIANTS)],
  });
  return { hook, effortState };
}

function delegateEvent(input: Record<string, unknown>): BeforeExecuteEventLike {
  const base = { agent: "copywriter", description: "Write copy", prompt: "Write hero copy." };
  return { tool: "oc_delegate", sessionID: "s1", agent: "creative-director", input: { ...base, ...input } };
}

describe("registerDelegationTool", () => {
  it("adds oc_delegate outside Code Mode with a pure JSON Schema input", () => {
    const editor = new MockToolEditor();
    expect(registerDelegationTool(editor, makeConfig())).toBe(true);
    expect(registerDelegationTool(editor, makeConfig())).toBe(false);
    const tool = editor.tools.get(DELEGATE_TOOL_NAME)!;
    expect(tool.options).toEqual({ codemode: false });
    const schema = tool.input as {
      type: string;
      required: string[];
      properties: Record<string, { enum?: string[] }>;
    };
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["agent", "description", "prompt"]);
    expect(Object.keys(schema.properties).sort()).toEqual(["agent", "description", "effort", "prompt", "seatLabel", "seatLens", "seatModel", "seatRound", "sessionID", "skills"]);
    expect(schema.properties.effort?.enum).toEqual(["low", "balanced", "deep"]);
  });

  it("fails with a clear diagnostic when execute.before did not rewrite the call", async () => {
    const editor = new MockToolEditor();
    registerDelegationTool(editor, makeConfig());
    const tool = editor.tools.get(DELEGATE_TOOL_NAME)!;
    await expect(
      tool.execute({ agent: "copywriter", description: "d", prompt: "p" }),
    ).rejects.toThrow(/not rewritten.*execute\.before/);
  });
});

describe("calls that share one call ID", () => {
  it("keeps both workers and never hands one child to the other", async () => {
    const effortState = new EffortStateManager();
    const options = { ctx: makeCtx(), config: makeConfig(), effortState, getModelCatalog: async () => [modelWith(FULL_VARIANTS)] };
    const before = createBeforeExecuteHook(options);
    const after = createAfterExecuteHook(options);
    const call = async (description: string) => {
      const event = { ...delegateEvent({ description }), callID: "dup" };
      await before(event);
      return event;
    };
    const first = await call("first");
    const second = await call("second");
    expect(new Set(effortState.getActiveWorkers("s1")).size).toBe(2);
    const launched = (event: BeforeExecuteEventLike, sessionID: string) =>
      after({ ...event, status: "completed", result: { status: "running", sessionID } });
    await launched(second, "child-2");
    await launched(first, "child-1");
    const byTask = () => Object.fromEntries(
      effortState.getWorkerDetails("s1").map((item) => [item.taskSummary, item.childSessionID]));
    expect(byTask()).toEqual({ first: "child-1", second: "child-2" });
    // A third child may not take over a bound worker.
    await launched(first, "child-3");
    expect(byTask()).toEqual({ first: "child-1", second: "child-2" });
  });

  it("releases nothing when the shared ID cannot be told apart", async () => {
    const effortState = new EffortStateManager();
    const options = { ctx: makeCtx(), config: makeConfig(), effortState, getModelCatalog: async () => [] };
    const before = createBeforeExecuteHook(options);
    const after = createAfterExecuteHook(options);
    const events = [delegateEvent({}), delegateEvent({})].map((event) => ({ ...event, callID: "dup" }));
    for (const event of events) await before(event);
    await after({ ...events[1]!, status: "completed", result: {} });
    expect(effortState.getActiveWorkers("s1")).toHaveLength(2);
  });
});

describe("oc_delegate rewrite in execute.before", () => {
  it("rewrites low, balanced, and deep to catalog-verified subagent variants", async () => {
    const cases: Array<[string, string]> = [["low", "openai/gpt-test#low"], ["balanced", "openai/gpt-test#medium"], ["deep", "openai/gpt-test#xhigh"]];
    for (const [effort, expected] of cases) {
      const { hook, effortState } = makeHook();
      const event = delegateEvent({ effort });
      await hook(event);
      expect(event.tool).toBe("subagent");
      expect(event.input).toEqual({
        agent: "copywriter",
        description: "Write copy",
        prompt: "[Task skills] Call the skill tool first for: oc-advertising-copywriting.\n\nWrite hero copy.",
        model: expected,
      });
      expect(effortState.getActiveWorkers("s1")).toEqual([
        expect.stringMatching(/^copywriter:/),
      ]);
    }
  });

  it("prefers a locked session effort over the director-requested effort", async () => {
    const { hook } = makeHook({ mode: "low" });
    const event = delegateEvent({ effort: "deep" });
    await hook(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#low");
  });

  it("falls back to the target role default, then to balanced for unknown roles", async () => {
    const first = makeHook();
    const motion = delegateEvent({ agent: "motion-designer" });
    await first.hook(motion);
    expect((motion.input as { model?: string }).model).toBe("openai/gpt-test#medium");

    const second = makeHook();
    const unknown = delegateEvent({ agent: "mystery-role" });
    await second.hook(unknown);
    expect((unknown.input as { model?: string }).model).toBe("openai/gpt-test#medium");
  });

  it("prefers the configured role model over the agent and session models", async () => {
    const config = makeConfig();
    config.roles.copywriter!.model = "anthropic/claude-test";
    const catalog: ModelInfoLike[] = [
      {
        providerID: "anthropic",
        id: "claude-test",
        modelID: "claude-test",
        variants: [{ id: "low" }, { id: "medium" }, { id: "high" }],
      },
      modelWith(FULL_VARIANTS),
    ];
    const { hook } = makeHook({ config, catalog });
    const event = delegateEvent({ effort: "balanced" });
    await hook(event);
    expect((event.input as { model?: string }).model).toBe("anthropic/claude-test#medium");
  });

  it("resolves the agent model when the role has no configured model", async () => {
    const config = makeConfig();
    config.roles.copywriter!.model = null;
    // Bare-id doubles are tolerated alongside the documented object input.
    const ctx: DelegationContextLike = {
      agent: {
        get: async (input: unknown) =>
          typeof input === "string" ? { model: "openai/gpt-test" } : undefined,
      },
      session: { get: async () => ({}) },
    };
    const { hook } = makeHook({ config, ctx });
    const event = delegateEvent({ effort: "deep" });
    await hook(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#xhigh");
  });

  it("falls back to the bare model reference when the catalog lists no variants", async () => {
    const { hook } = makeHook({ catalog: [modelWith([])] });
    const event = delegateEvent({ effort: "deep" });
    await hook(event);
    expect(event.tool).toBe("subagent");
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test");
  });

  it("passes an explicit child sessionID through and tracks a unique worker key", async () => {
    const { hook, effortState } = makeHook();
    const event = delegateEvent({ effort: "low", sessionID: "child-9" });
    await hook(event);
    expect(event.input).toMatchObject({ sessionID: "child-9", model: "openai/gpt-test#low" });
    const workers = effortState.getActiveWorkers("s1");
    expect(workers).toEqual([expect.stringMatching(/^copywriter:/)]);
    expect(workers).not.toEqual(["child-9"]);
  });

  it("injects the locked variant into direct subagent calls that omit model", async () => {
    const { hook } = makeHook({ mode: "balanced" });
    const event: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "Write copy", prompt: "Write hero copy." },
    };
    await hook(event);
    expect((event.input as { model?: string }).model).toBe("openai/gpt-test#medium");
  });

  it("leaves explicit subagent models and auto sessions untouched", async () => {
    const locked = makeHook({ mode: "low" });
    const explicit: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "d", prompt: "p", model: "openai/gpt-test#high" },
    };
    await locked.hook(explicit);
    expect((explicit.input as { model?: string }).model).toBe("openai/gpt-test#high");

    const auto = makeHook({ mode: "auto" });
    const plain: BeforeExecuteEventLike = {
      tool: "subagent",
      sessionID: "s1",
      agent: "creative-director",
      input: { agent: "copywriter", description: "d", prompt: "p" },
    };
    await auto.hook(plain);
    expect(plain.input).not.toHaveProperty("model");
  });
});

describe("createContextHook visibility", () => {
  it("hides oc_delegate from non-director agents only", () => {
    const hook = createContextHook(makeConfig());
    const director = {
      agent: "creative-director",
      tools: { oc_delegate: { description: "d" }, shell: { description: "s" } },
    };
    hook(director);
    expect(Object.keys(director.tools).sort()).toEqual(["oc_delegate", "shell"]);

    const worker = {
      agent: "copywriter",
      tools: { oc_delegate: { description: "d" }, shell: { description: "s" } },
    };
    hook(worker);
    expect(Object.keys(worker.tools)).toEqual(["shell"]);
  });

  it("is a clean no-op when the event has no mutable tool list", () => {
    const hook = createContextHook(makeConfig());
    expect(() => hook({ agent: "copywriter" } as never)).not.toThrow();
  });
});

class MockCommandEditor implements CommandEditorLike {
  readonly defs = new Map<string, CommandDefinitionLike>();
  add(definition: CommandDefinitionLike): void {
    this.defs.set(definition.name, definition);
  }
}

function makeCommands() {
  const editor = new MockCommandEditor();
  const effortState = new EffortStateManager();
  const stateChanges: string[] = [];
  const switchCalls: Array<{ sessionID: string; model: unknown }> = [];
  const turns: Array<{ sessionID: string; text: string; description?: string; resume?: boolean }> = [];
  const ctx: CommandContextLike = {
    session: {
      synthetic: async (input: { sessionID: string; text: string }) => {
        turns.push(input);
      },
      get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }),
      switchModel: async (input) => {
        switchCalls.push(input);
      },
    },
  };
  const names = registerCommands(editor, {
    ctx,
    config: makeConfig(),
    effortState,
    getModelCatalog: async () => [modelWith(FULL_VARIANTS)],
    onStateChange: (sessionID) => {
      stateChanges.push(sessionID);
    },
  });
  return { editor, effortState, stateChanges, switchCalls, turns, names };
}

describe("/oc-effort slash command", () => {
  const run = (setup: ReturnType<typeof makeCommands>, text?: string) =>
    setup.editor.defs.get("oc-effort")!.execute({ sessionID: "s1", ...(text === undefined ? {} : { prompt: { text } }) });

  it("registers a single /oc-effort command with a bracket-free description", () => {
    const { editor, names } = makeCommands();
    expect(names).toEqual(["oc-effort"]);
    expect([...editor.defs.keys()]).toEqual(["oc-effort"]);
    expect(OC_EFFORT_COMMAND_NAME).toBe("oc-effort");
    expect(OC_EFFORT_COMMAND_DESCRIPTION).toContain("Example: /oc-effort low");
    expect(OC_EFFORT_COMMAND_DESCRIPTION).not.toMatch(/[<>\[\]]/);
  });

  it("parses the first token case-insensitively", () => {
    expect(parseEffortCommandArg("  DEEP please ")).toBe("deep");
    expect(parseEffortCommandArg("Balanced")).toBe("balanced");
    expect(parseEffortCommandArg("\nauto")).toBe("auto");
    for (const text of [undefined, "", "   ", "turbo", "low,deep"]) expect(parseEffortCommandArg(text)).toBeUndefined();
  });

  it("pins the mode, switches to the verified variant, and spends no extra turn", async () => {
    const cases: Array<[string, string, string]> = [["low", "low", "low"], ["balanced", "balanced", "medium"], ["  DeEp  ", "deep", "xhigh"]];
    for (const [text, mode, variant] of cases) {
      const setup = makeCommands();
      await run(setup, text);
      expect(setup.effortState.getEffortSync("s1")).toBe(mode);
      expect(setup.switchCalls).toEqual([{ sessionID: "s1", model: { id: "gpt-test", providerID: "openai", variant } }]);
      expect(setup.stateChanges).toEqual(["s1"]);
      expect(setup.turns).toEqual([]);
    }
  });

  it("restores auto and switches to the resolved default variant", async () => {
    const setup = makeCommands();
    setup.effortState.setEffortSync("s1", "deep");
    await run(setup, "auto");
    expect(setup.effortState.getEffortSync("s1")).toBe("auto");
    expect(setup.switchCalls).toEqual([{ sessionID: "s1", model: { id: "gpt-test", providerID: "openai", variant: "medium" } }]);
    expect(setup.stateChanges).toEqual(["s1"]);
  });

  it("answers an empty or unknown argument with status and examples, changing nothing", async () => {
    for (const text of [undefined, "", "   ", "turbo"]) {
      const setup = makeCommands();
      setup.effortState.setEffortSync("s1", "deep");
      await run(setup, text);
      expect(setup.effortState.getEffortSync("s1")).toBe("deep");
      expect(setup.switchCalls).toEqual([]);
      expect(setup.stateChanges).toEqual([]);
      expect(setup.turns).toHaveLength(1);
      expect(setup.turns[0]).toMatchObject({ sessionID: "s1", description: "oc-effort", resume: true });
      expect(setup.turns[0]!.text).toContain("Current effort: deep");
      for (const mode of ["low", "balanced", "deep", "auto"]) expect(setup.turns[0]!.text).toContain(`/oc-effort ${mode}`);
      expect(setup.turns[0]!.text).not.toMatch(/[<>\[\]]/);
    }
  });

  it("falls back to prompt() and never throws when the host cannot report", async () => {
    const prompted: string[] = [];
    const failing = async (): Promise<never> => { throw new Error("host boom"); };
    const sessions: Array<Partial<CommandContextLike["session"]>> = [
      { prompt: async (input: { text: string }) => { prompted.push(input.text); } },
      { synthetic: failing },
      { synthetic: failing, prompt: failing },
      {},
    ];
    for (const extra of sessions) {
      const editor = new MockCommandEditor();
      registerCommands(editor, {
        ctx: { session: { get: async () => ({}), switchModel: async () => undefined, ...extra } },
        effortState: { getEffort: failing },
      });
      await expect(editor.defs.get("oc-effort")!.execute({ sessionID: "s1" })).resolves.toBeUndefined();
    }
    expect(prompted).toHaveLength(1);
    expect(prompted[0]).toContain("/oc-effort low");
  });
});

describe("oc_client_init trust boundary", () => {
  const visible = (agent: string): boolean => {
    const event = { agent, tools: { oc_client_init: {}, oc_doctor_apply: {}, read: {} } };
    createContextHook(makeConfig())(event);
    return "oc_client_init" in event.tools;
  };
  const call = (agent: string): Promise<void> =>
    Promise.resolve(makeHook().hook({ tool: OC_CLIENT_INIT_TOOL_NAME, sessionID: "s1", agent, input: { mode: "current" } }));

  it("stays visible and callable for the director and non-studio primary agents", async () => {
    for (const agent of ["creative-director", "build", "plan"]) {
      expect(visible(agent)).toBe(true);
      await expect(call(agent)).resolves.toBeUndefined();
    }
  });

  it("is hidden from and refused for delegated studio subagents", async () => {
    for (const agent of ["art-director", "copywriter", "motion-designer", "brand-strategist", "brand-guardian"]) {
      expect(visible(agent)).toBe(false);
      await expect(call(agent)).rejects.toThrow(/oc_client_init is not available to the studio subagent/);
    }
  });

  it("refuses a studio subagent session even when execute.before omits the agent", async () => {
    const context = createContextHook(makeConfig());
    const { hook } = makeHook();
    const anonymous = (tool: string, sessionID: string): Promise<void> =>
      Promise.resolve(hook({ tool, sessionID, input: {} } as unknown as BeforeExecuteEventLike));
    const writers = [OC_CLIENT_INIT_TOOL_NAME, "oc_doctor_apply"];

    context({ agent: "art-director", sessionID: "seen-child", tools: {} });
    for (const tool of writers) {
      await expect(anonymous(tool, "seen-child")).rejects.toThrow(/not available to the studio subagent "art-director"/);
      await expect(anonymous(tool, "unseen-session")).resolves.toBeUndefined();
    }

    // The session's latest agent wins, so a switch to a primary agent lifts the refusal.
    context({ agent: "build", sessionID: "seen-child", tools: {} });
    for (const tool of writers) await expect(anonymous(tool, "seen-child")).resolves.toBeUndefined();
  });

  it("resolves an unnamed, unseen studio child from the host before refusing the writers", async () => {
    const hookFor = (agent: string) => makeHook({ ctx: makeCtx({ sessionResult: { id: "host-child", agent } }) }).hook;
    for (const tool of [OC_CLIENT_INIT_TOOL_NAME, "oc_doctor_apply"]) {
      const event = { tool, sessionID: "host-child", input: {} } as unknown as BeforeExecuteEventLike;
      await expect(Promise.resolve(hookFor("art-director")(event)))
        .rejects.toThrow(/not available to the studio subagent "art-director"/);
      await expect(Promise.resolve(hookFor("build")(event))).resolves.toBeUndefined();
    }
  });

  it("bounds the remembered studio subagent sessions", async () => {
    const context = createContextHook(makeConfig());
    for (let index = 0; index <= 512; index += 1) context({ agent: "copywriter", sessionID: `bounded-${index}`, tools: {} });
    const { hook } = makeHook();
    const call = (sessionID: string): Promise<void> =>
      Promise.resolve(hook({ tool: OC_CLIENT_INIT_TOOL_NAME, sessionID, input: {} } as unknown as BeforeExecuteEventLike));
    await expect(call("bounded-0")).resolves.toBeUndefined();
    await expect(call("bounded-512")).rejects.toThrow(/studio subagent/);
  });

  it("is hidden from and refused for the Creative Lab seat", async () => {
    expect(visible("creative-lab-seat")).toBe(false);
    await expect(call("creative-lab-seat")).rejects.toThrow(/read-only.*oc_client_init/);
  });
});

describe("oc_cleanup trust boundary", () => {
  const visible = (agent: string | undefined): boolean => {
    const event = { ...(agent === undefined ? {} : { agent }), tools: { oc_cleanup: {}, read: {} } };
    createContextHook(makeConfig())(event as never);
    return "oc_cleanup" in event.tools;
  };
  const call = (agent: string | undefined, extra: Record<string, unknown> = {}, ctx?: DelegationContextLike) =>
    Promise.resolve(makeHook(ctx ? { ctx } : {}).hook({
      tool: "oc_cleanup", sessionID: "cleanup-caller", ...(agent === undefined ? {} : { agent }), input: {}, ...extra,
    } as unknown as BeforeExecuteEventLike));
  const refused = [
    "build", "plan", "art-director", "copywriter", "motion-designer", "brand-strategist", "brand-guardian",
    "creative-lab-seat", "", undefined,
  ];

  it("stays visible and callable for the director only", async () => {
    expect(visible("creative-director")).toBe(true);
    await expect(call("creative-director")).resolves.toBeUndefined();
    for (const agent of refused) {
      expect(visible(agent), String(agent)).toBe(false);
      await expect(call(agent), String(agent)).rejects.toThrow(/oc_cleanup/);
    }
  });

  it("resolves an unnamed caller from the host and refuses Code Mode", async () => {
    const named = (agent: string) => makeCtx({ sessionResult: { id: "cleanup-caller", agent } });
    await expect(call(undefined, {}, named("creative-director"))).resolves.toBeUndefined();
    await expect(call(undefined, {}, named("build"))).rejects.toThrow(/director/);
    await expect(call("creative-director", { codemode: true })).rejects.toThrow(/director/);
  });
});

describe("scratch folders for delegated work", () => {
  it("adds one to an assignment naming an existing project and follows the call", async () => {
    const workspace = makeTempDir();
    mkdirSync(join(workspace, "projects/p1"), { recursive: true });
    const data = new Map<string, unknown>();
    const store = createProvenanceStore({
      get: async (key) => data.get(key),
      set: async (key, value) => void data.set(key, value),
      remove: async (key) => void data.delete(key),
    });
    const ctx: DelegationContextLike = {
      ...makeCtx(),
      session: { get: async () => ({ location: { directory: workspace }, model: { providerID: "openai", id: "gpt-test" } }) },
    };
    const scratch = createScratchTracker({ store, ctx: ctx as never });
    const options = {
      ctx, config: makeConfig(), effortState: new EffortStateManager(), scratch,
      getModelCatalog: async () => [modelWith(FULL_VARIANTS)],
    };
    const event = { ...delegateEvent({ prompt: "Retouch projects/p1/sources/a.png" }), id: "call-1" } as BeforeExecuteEventLike;
    await createBeforeExecuteHook(options)(event);
    const prompt = String((event.input as { prompt: string }).prompt);
    const [, callId] = /projects\/p1\/\.oc-work\/(call-[a-f0-9]+)\//.exec(prompt)!;
    expect(existsSync(join(workspace, "projects/p1/.oc-work", callId!))).toBe(true);
    const state = async () => {
      const read = await store.read(join(realpathSync(workspace), "projects/p1"));
      return read.status === "ok" ? read.record.roots.map((root) => root.state) : read.status;
    };
    expect(await state()).toEqual(["active"]);
    await createAfterExecuteHook(options)({ ...event, status: "completed", result: { content: "done" } } as never);
    expect(await state()).toEqual(["terminal"]);
  });
});

describe("scratch folders of launches that never finish", () => {
  async function setup() {
    const workspace = realpathSync(makeTempDir());
    const project = join(workspace, "projects/p1");
    mkdirSync(project, { recursive: true });
    const data = new Map<string, unknown>();
    const storage = {
      get: async (key: string) => data.get(key),
      set: async (key: string, value: unknown) => void data.set(key, value),
      remove: async (key: string) => void data.delete(key),
    };
    const store = createProvenanceStore(storage);
    const ctx: DelegationContextLike = {
      ...makeCtx(),
      session: { get: async () => ({ location: { directory: workspace }, model: { providerID: "openai", id: "gpt-test" } }) },
    };
    const scratch = createScratchTracker({ store, ctx: ctx as never });
    const effortState = new EffortStateManager();
    const before = createBeforeExecuteHook({
      ctx, config: makeConfig(), effortState, scratch, getModelCatalog: async () => [modelWith(FULL_VARIANTS)],
    });
    const event = {
      ...delegateEvent({ prompt: "Retouch projects/p1/sources/a.png" }), id: "call-1",
    } as BeforeExecuteEventLike;
    const roots = async () => {
      const read = await store.read(project);
      return read.status === "ok" ? read.record.roots : [];
    };
    return { workspace, project, storage, store, ctx, scratch, effortState, before, event, roots };
  }

  it("rolls the folder back when admission refuses the launch after it was recorded", async () => {
    const env = await setup();
    const runtime = createStudioRuntime({
      ctx: env.ctx, getConfig: makeConfig, effortState: env.effortState, storage: env.storage,
      workspaceDir: env.workspace, cooldowns: {}, hardware: {}, getModelCatalog: async () => [],
      signal: new AbortController().signal, emitWorker: async () => undefined,
      getStaticActive: () => 0, onGateChange: () => undefined,
      onLaunchRefused: (event: BeforeExecuteEventLike) => void env.scratch.abandonRefused(event.input),
    } as unknown as Parameters<typeof createStudioRuntime>[0]);
    let recorded = 0;
    const refused = runtime.wrapBefore(async (event) => {
      await env.before(event);
      recorded = (await env.roots()).length;
      throw new Error("admission refused");
    });
    await expect(refused(env.event)).rejects.toThrow("admission refused");
    expect(recorded).toBe(1);
    await vi.waitFor(async () => expect(await env.roots()).toEqual([]));
    expect(existsSync(join(env.project, ".oc-work"))).toBe(false);
    expect(existsSync(env.project)).toBe(true);
    await runtime.dispose();
  });

  it("reconciles an unbound root left by a restart before execute.after", async () => {
    const env = await setup();
    await env.before(env.event);
    expect((await env.roots()).map((root) => root.state)).toEqual(["active"]);
    const restarted = createScratchTracker({ store: env.store, ctx: env.ctx as never });
    const engine = createCleanupEngine({
      store: env.store, getActivity: () => undefined, settleStale: (root) => restarted.settleStale(root),
    });
    expect((await engine.plan(env.workspace, "p1")).readOnly).toEqual([]);
    expect((await env.roots()).map((root) => root.state)).toEqual(["orphaned"]);
  });
});

interface HostMock {
  ctx: Plugin.Context;
  agents: Map<string, Record<string, unknown>>;
  skills: Map<string, Record<string, unknown>>;
  tools: Map<string, unknown>;
  commands: Map<string, unknown>;
  hooks: Array<{ domain: string; name: string; callback: unknown }>;
  disposed: string[];
  emitted: Array<[string, unknown]>;
  rpcHandlers: Record<string, unknown> | undefined;
  rpcId: string | undefined;
}


function makeHostMock(options: { failRpc?: boolean } = {}): HostMock {
  const workspaceDir = makeTempDir();
  const agents = new Map<string, Record<string, unknown>>();
  const skills = new Map<string, Record<string, unknown>>();
  const tools = new Map<string, unknown>();
  const commands = new Map<string, unknown>();
  const hooks: HostMock["hooks"] = [];
  const disposed: string[] = [];
  const emitted: HostMock["emitted"] = [];
  const mock: HostMock = { ctx: undefined as never, agents, skills, tools, commands, hooks, disposed, emitted, rpcHandlers: undefined, rpcId: undefined };
  const reg = (label: string) => ({ dispose: async () => { disposed.push(label); } });
  const agentEditor = {
    get: (id: string) => agents.get(id),
    update: (id: string, update: (agent: Record<string, unknown>) => void) => {
      const agent = agents.get(id) ?? { id, name: id, mode: "primary", hidden: false, permissions: [] };
      update(agent);
      agents.set(id, agent);
    },
  };
  const skillEditor = {
    get: (id: string) => skills.get(id),
    add: (skill: Record<string, unknown>) => skills.set(String(skill.id), skill),
  };
  const toolEditor = {
    get: (id: string) => tools.get(id),
    add: (tool: { name: string }) => tools.set(tool.name, tool),
  };
  const storage = new Map<string, unknown>();
  const ctx = {
    location: { directory: workspaceDir },
    options: {},
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => { storage.set(key, value); },
      remove: async (key: string) => { storage.delete(key); },
      scan: async () => ({ entries: [] }),
    },
    agent: {
      transform: async (cb: (editor: unknown) => void) => { cb(agentEditor); return reg("agent.transform"); },
      get: async (input: { agentID: string }) => ({ data: agents.get(input.agentID) }),
      reload: async () => undefined,
    },
    skill: {
      transform: async (cb: (editor: unknown) => void) => { cb(skillEditor); return reg("skill.transform"); },
      reload: async () => undefined,
    },
    tool: {
      transform: async (cb: (editor: unknown) => void) => { cb(toolEditor); return reg("tool.transform"); },
      reload: async () => undefined,
      hook: async (name: string, cb: unknown) => {
        hooks.push({ domain: "tool", name, callback: cb });
        return reg(`tool.hook:${name}`);
      },
    },
    command: {
      transform: async (cb: (editor: unknown) => void) => {
        cb({ add: (def: { name: string }) => commands.set(def.name, def) });
        return reg("command.transform");
      },
      reload: async () => undefined,
    },
    session: {
      hook: async (name: string, cb: unknown) => {
        hooks.push({ domain: "session", name, callback: cb });
        return reg(`session.hook:${name}`);
      },
      get: async () => ({ model: { providerID: "openai", id: "gpt-test" } }),
      switchModel: async () => undefined,
    },
    model: { list: async () => [modelWith(FULL_VARIANTS)] },
    rpc: {
      register: async (def: { id: string }, handlers: Record<string, unknown>) => {
        if (options.failRpc) throw new Error("rpc boom");
        mock.rpcId = def.id;
        mock.rpcHandlers = handlers;
        return {
          ...reg("rpc.register"),
          events: {
            emit: async (name: string, data: unknown) => {
              emitted.push([name, data]);
            },
          },
        };
      },
    },
    event: {
      subscribe: (subscribeOptions?: { signal?: AbortSignal }) => ({
        [Symbol.asyncIterator]: async function* () {
          await new Promise<void>((resolve) => {
            subscribeOptions?.signal?.addEventListener("abort", () => resolve(), {
              once: true,
            });
          });
        },
      }),
    },
  };
  mock.ctx = ctx as unknown as Plugin.Context;
  return mock;
}

describe("background subagent lifecycle", () => {
  async function launch(effortState: EffortStateManager): Promise<void> {
    effortState.setEffortSync("s1", "deep");
    const hook = createBeforeExecuteHook({
      ctx: makeCtx(),
      config: makeConfig(),
      effortState,
      getModelCatalog: async () => [modelWith(FULL_VARIANTS)],
    });
    await hook({ ...delegateEvent({}), id: "call-1" } as BeforeExecuteEventLike);
  }

  const afterRunning = {
    tool: "subagent",
    sessionID: "s1",
    id: "call-1",
    status: "completed",
    input: { agent: "copywriter" },
    result: { output: { status: "running", sessionID: "child-1" } },
  };

  async function run(effortState: EffortStateManager, ...events: Array<[string, string]>): Promise<void> {
    const ctx = {
      event: {
        subscribe: () =>
          (async function* () {
            for (const [type, sessionID] of events) yield { type, data: { sessionID } };
          })(),
      },
    } as unknown as Plugin.Context;
    await watchSessionLifecycle(ctx, {
      signal: new AbortController().signal,
      effortState,
      emitState: async () => undefined,
    });
  }

  it("keeps a running child until it ends, even after the parent turn finishes", async () => {
    const effortState = new EffortStateManager();
    await launch(effortState);
    await createAfterExecuteHook({ effortState })(afterRunning as never);
    expect(effortState.getWorkerDetails("s1")[0]?.childSessionID).toBe("child-1");

    await run(effortState, ["session.execution.succeeded", "s1"]);
    expect(effortState.getActiveWorkers("s1")).toHaveLength(1);

    await run(effortState, ["session.execution.failed", "child-1"]);
    expect(effortState.getActiveWorkers("s1")).toHaveLength(0);
    expect(effortState.getWorkerHistory("s1")[0]?.status).toBe("failed");
  });

  it("releases a child that ended before execute.after returned", async () => {
    const effortState = new EffortStateManager();
    await launch(effortState);
    await run(effortState, ["session.execution.succeeded", "child-1"]);
    await createAfterExecuteHook({ effortState })(afterRunning as never);
    expect(effortState.getActiveWorkers("s1")).toHaveLength(0);
  });

  it("forwards workspace-wide mcp.status.changed events without a sessionID", async () => {
    const effortState = new EffortStateManager();
    let subscribedTypes: readonly string[] | undefined;
    let mcpChanges = 0;
    const ctx = {
      event: {
        subscribe: (opts: { types?: readonly string[] }) => {
          subscribedTypes = opts.types;
          return (async function* () {
            yield { type: "mcp.status.changed", data: { name: "browse", status: { status: "connected" } } };
          })();
        },
      },
    } as unknown as Plugin.Context;
    await watchSessionLifecycle(ctx, {
      signal: new AbortController().signal,
      effortState,
      emitState: async () => undefined,
      onMcpStatusChanged: () => { mcpChanges += 1; },
    });
    expect(subscribedTypes).toContain("mcp.status.changed");
    expect(mcpChanges).toBe(1);
  });
});

describe("plugin setup and dispose lifecycle", () => {
  it("registers roles, skills, commands, hooks, and RPC, then disposes in reverse order", async () => {
    const host = makeHostMock();
    const cleanup = await plugin.setup(host.ctx);
    expect(plugin.id).toBe("oc-studio");
    expect([...host.agents.keys()].sort()).toEqual(["art-director", "brand-guardian", "brand-strategist", "copywriter", "creative-director", "creative-lab-seat", "motion-designer"]);
    expect(host.skills.size).toBe(30);
    expect([...host.commands.keys()]).toEqual([
      "oc-effort",
      "oc-doctor",
      "oc-init",
      "oc-client",
    ]);
    expect(host.tools.has("oc_delegate")).toBe(true);
    expect(host.tools.has("oc_doctor")).toBe(true);
    expect(host.tools.has("oc_doctor_apply")).toBe(true);
    expect(host.tools.has("oc_client_init")).toBe(true);
    expect(host.tools.has("oc_cleanup")).toBe(true);
    expect(host.hooks.map((entry) => `${entry.domain}:${entry.name}`)).toEqual([
      "session:context",
      "session:prompt",
      "tool:execute.before",
      "tool:execute.after",
      "session:retry",
      "session:experimental.model.resolve",
      "session:experimental.idle",
    ]);
    expect(host.rpcId).toBe("oc-studio");
    expect(Object.keys(host.rpcHandlers ?? {}).sort()).toEqual([
      "getState",
      "launchToolSurface",
      "listAssets",
      "listModels",
      "listToolSurfaces",
      "readToolContext",
      "requestPreview",
      "setEffort",
      "setRoleModel",
      "stopToolSurface",
      "updatePlugin",
    ]);

    if (typeof cleanup !== "function") throw new Error("setup must return a cleanup function");
    await cleanup();
    expect(host.disposed).toEqual(["rpc.register", "session.hook:experimental.idle", "session.hook:experimental.model.resolve", "session.hook:retry", "tool.hook:execute.after", "tool.hook:execute.before", "session.hook:prompt", "session.hook:context", "command.transform", "tool.transform", "skill.transform", "agent.transform"]);
  });

  it("rolls back partial registrations in reverse order when setup fails", async () => {
    const host = makeHostMock({ failRpc: true });
    await expect(plugin.setup(host.ctx)).rejects.toThrow("rpc boom");
    expect(host.disposed).toEqual(["session.hook:experimental.idle", "session.hook:experimental.model.resolve", "session.hook:retry", "tool.hook:execute.after", "tool.hook:execute.before", "session.hook:prompt", "session.hook:context", "command.transform", "tool.transform", "skill.transform", "agent.transform"]);
  });
});
