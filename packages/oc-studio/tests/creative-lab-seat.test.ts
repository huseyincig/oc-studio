import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { getCouncils } from "../src/creative-lab-council.js";
import { registerStudioAgents } from "../src/creative-lab-seat.js";
import { createBeforeExecuteHook, createContextHook, OC_DELEGATE_INPUT_SCHEMA } from "../src/delegation.js";
import type { BeforeExecuteEventLike, DelegationContextLike } from "../src/delegation.js";
import { attachDelegatedChild, releaseDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import type { AgentEditorLike, AgentInfoLike } from "../src/roles.js";

const SEAT = "creative-lab-seat";
const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const variants = ["low", "medium", "high", "xhigh"].map((id) => ({ id }));
const CATALOG = [
  { providerID: "a", id: "x", variants },
  { providerID: "b", id: "y", variants },
  { providerID: "c", id: "z", variants },
  { providerID: "s", id: "session", variants },
];
const POOL = ["a/x", "b/y", "c/z#low"];

function makeHook(options: { pool?: string[]; mode?: string; ctx?: DelegationContextLike } = {}) {
  const effortState = new EffortStateManager();
  if (options.mode) effortState.setEffortSync("s1", options.mode as never);
  const hook = createBeforeExecuteHook({
    ctx: options.ctx ?? {
      agent: { get: async () => ({ data: {} }) },
      session: { get: async () => ({ model: { providerID: "s", id: "session", variant: "xhigh" } }) },
    },
    config: createDefaultConfig(),
    effortState,
    getModelCatalog: async () => CATALOG,
    getCouncilModels: () => options.pool ?? POOL,
  });
  return { hook, effortState };
}

let calls = 0;
function seatEvent(input: Record<string, unknown> = {}): BeforeExecuteEventLike {
  calls += 1;
  return {
    tool: "oc_delegate",
    sessionID: "s1",
    agent: "creative-director",
    id: `call-${calls}`,
    input: {
      agent: SEAT,
      description: "Seat",
      prompt: "Brief.",
      seatRound: "ideation",
      seatModel: "a/x",
      ...input,
    },
  };
}

const inputOf = (event: BeforeExecuteEventLike) => event.input as Record<string, string>;

class AgentEditor implements AgentEditorLike {
  readonly agents = new Map<string, AgentInfoLike>();
  get(id: string) {
    return this.agents.get(id);
  }
  update(id: string, update: (agent: AgentInfoLike) => void) {
    const agent = this.agents.get(id) ?? { id, permissions: [], system: "host" };
    update(agent);
    this.agents.set(id, agent);
  }
}

describe("seat variants by model", () => {
  const catalog = [{ providerID: "go", id: "hy4", variants: [{ id: "none" }, { id: "high" }] }];

  async function modelFor(input: Record<string, unknown>) {
    const config = createDefaultConfig();
    config.global.creativeLab = { variantsByModel: { "go/hy4": { balanced: "high" } } };
    config.roles.copywriter = {
      model: "go/hy4",
      variantsByEffort: { balanced: "none" },
      fallback: { model: "go/other" },
    };
    const hook = createBeforeExecuteHook({
      ctx: {},
      config,
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [...catalog, { providerID: "go", id: "other", variants: [] }],
      getCouncilModels: () => ["go/hy4", "go/other"],
    });
    const event = seatEvent(input);
    await hook(event);
    return inputOf(event).model;
  }

  it("gives a seat its council variant while the role keeps its own", async () => {
    expect(await modelFor({ seatModel: "go/hy4" })).toBe("go/hy4#high");
    const config = { agent: "copywriter", seatRound: undefined, seatModel: undefined };
    expect(await modelFor(config)).toBe("go/hy4#none");
  });
});

describe("seat agent registration", () => {
  const register = (editor: AgentEditor, owned: Set<string>) =>
    registerStudioAgents(editor, createDefaultConfig(), {}, packageRoot, owned);

  it("adds a hidden subagent with instructions and no model, permission or system change", () => {
    const editor = new AgentEditor();
    register(editor, new Set());
    const seat = editor.agents.get(SEAT)!;
    expect(seat).toMatchObject({ mode: "subagent", hidden: true, permissions: [], system: "host" });
    expect(seat.instructions).toMatchObject({ selected: expect.any(String), unselected: expect.any(String) });
    expect(seat.model).toBeUndefined();
    expect(createDefaultConfig().roles).not.toHaveProperty(SEAT);
  });

  it("is idempotent on replay and lets a pre-existing user agent win", () => {
    const editor = new AgentEditor();
    const owned = new Set<string>();
    register(editor, owned);
    const first = structuredClone(editor.agents.get(SEAT));
    register(editor, owned);
    expect(editor.agents.get(SEAT)).toEqual(first);

    const custom = new AgentEditor();
    custom.agents.set(SEAT, { id: SEAT, description: "mine" });
    register(custom, new Set());
    expect(custom.agents.get(SEAT)).toEqual({ id: SEAT, description: "mine" });
  });
});

describe("seat tool allowlist", () => {
  const forbidden = ["subagent", "oc_delegate", "shell", "edit", "write", "execute", "webfetch", "gimp_open", "grep"];
  const allowed = ["read", "glob", "list", "skill"];

  it("removes every other tool from the seat context", () => {
    const event = { agent: SEAT, tools: Object.fromEntries([...allowed, ...forbidden].map((name) => [name, {}])) };
    createContextHook(createDefaultConfig())(event);
    expect(Object.keys(event.tools)).toEqual(allowed);
  });

  it.each(forbidden)("blocks %s at execution", async (tool) => {
    const { hook, effortState } = makeHook();
    const event = { tool, sessionID: "child", agent: SEAT, input: { agent: "build" } };
    await expect(hook(event)).rejects.toThrow(/read-only/);
    expect(event.tool).toBe(tool);
    expect(effortState.getActiveWorkers("child")).toEqual([]);
  });

  it.each(allowed)("allows %s", async (tool) => {
    const { hook, effortState } = makeHook();
    let sessionID = "child";
    if (tool === "skill") {
      const launch = seatEvent();
      await hook(launch);
      sessionID = "allowlist-skill-child";
      attachDelegatedChild(effortState, launch, sessionID);
    }
    const input = tool === "skill" ? { id: "oc-creative-ideation" } : {};
    await expect(hook({ tool, sessionID, agent: SEAT, input })).resolves.toBeUndefined();
  });
});

describe("seat round skill", () => {
  const load = (hook: ReturnType<typeof makeHook>["hook"], sessionID: string, id: string) =>
    hook({ tool: "skill", sessionID, agent: SEAT, input: { id } });

  it.each([
    ["ideation", "critique"],
    ["critique", "ideation"],
  ])("lets a tracked %s seat load only its own skill, not the %s one", async (round, other) => {
    const { hook, effortState } = makeHook();
    const launch = seatEvent({ seatRound: round });
    await hook(launch);
    const child = `round-background-${round}`;
    attachDelegatedChild(effortState, launch, child);
    const required = new RegExp(`only its round skill: oc-creative-${round}\\.$`);
    await expect(load(hook, child, `oc-creative-${round}`)).resolves.toBeUndefined();
    await expect(load(hook, child, `oc-creative-${other}`)).rejects.toThrow(required);
    // The round stays known after the worker is released.
    releaseDelegatedWorker(effortState, launch);
    await expect(load(hook, child, `oc-creative-${other}`)).rejects.toThrow(required);
  });

  it.each([
    ["ideation", "critique"],
    ["critique", "ideation"],
  ])("holds a not yet bound %s seat to its own skill, not the %s one", async (round, other) => {
    const { hook } = makeHook();
    await hook(seatEvent({ seatRound: round }));
    const child = `round-unbound-${round}`;
    await expect(load(hook, child, `oc-creative-${round}`)).resolves.toBeUndefined();
    await expect(load(hook, child, `oc-creative-${other}`)).rejects.toThrow(
      new RegExp(`only its round skill: oc-creative-${round}\\.$`),
    );
  });

  it.each(["OC-Creative-Ideation", "oc-studio:oc-creative-ideation"])(
    "holds a seat to the exact round skill id, not %s",
    async (id) => {
      const { hook } = makeHook();
      await hook(seatEvent());
      await expect(load(hook, "round-exact", id)).rejects.toThrow(/only its round skill/);
    },
  );

  it("does not guess or remember a round while unbound seats differ", async () => {
    const { hook, effortState } = makeHook();
    const ideation = seatEvent();
    await hook(ideation);
    await hook(seatEvent({ seatRound: "critique" }));
    await expect(load(hook, "round-mixed", "oc-creative-ideation")).rejects.toThrow(/round is not yet identified/);
    await expect(load(hook, "round-mixed", "oc-creative-critique")).rejects.toThrow(/round is not yet identified/);
    releaseDelegatedWorker(effortState, ideation);
    await expect(load(hook, "round-mixed", "oc-creative-critique")).resolves.toBeUndefined();
    await expect(load(hook, "round-mixed", "oc-creative-ideation")).rejects.toThrow(/oc-creative-critique/);
  });

  it.each(["oc-creative-ideation", "oc-creative-critique"])("refuses %s to an untracked seat", async (id) => {
    await expect(load(makeHook().hook, "round-untracked", id)).rejects.toThrow(/round is not yet identified/);
  });

  it("reads the round of a foreground seat bound only on its worker detail", async () => {
    const { hook, effortState } = makeHook();
    await hook(seatEvent({ seatRound: "critique" }));
    const detail = effortState.getWorkerDetails("s1")[0]!;
    effortState.upsertWorkerDetail("s1", { ...detail, childSessionID: "round-foreground" });
    await expect(load(hook, "round-foreground", "oc-creative-ideation")).rejects.toThrow(/oc-creative-critique/);
  });
});

describe("seat guard without event.agent", () => {
  const blocked = ["shell", "subagent", "oc_delegate", "gimp_open"];
  const unnamed = (tool: string, sessionID: string, agent?: string) => ({
    tool,
    sessionID,
    ...(agent === undefined ? {} : { agent }),
    input: {},
  });
  const expectBlocked = async (hook: ReturnType<typeof makeHook>["hook"], sessionID: string) => {
    for (const tool of blocked) {
      for (const agent of [undefined, "", "  "]) {
        await expect(hook(unnamed(tool, sessionID, agent))).rejects.toThrow(/read-only/);
      }
    }
    await expect(hook(unnamed("read", sessionID))).resolves.toBeUndefined();
  };

  it("fails closed for a background seat bound to its tracked call", async () => {
    const { hook, effortState } = makeHook();
    const launch = seatEvent();
    await hook(launch);
    attachDelegatedChild(effortState, launch, "child-background");
    await expectBlocked(hook, "child-background");
  });

  it("fails closed for a foreground seat bound only on its worker detail", async () => {
    const { hook, effortState } = makeHook();
    await hook(seatEvent());
    const detail = effortState.getWorkerDetails("s1")[0]!;
    effortState.upsertWorkerDetail("s1", { ...detail, childSessionID: "child-foreground" });
    await expectBlocked(hook, "child-foreground");
  });

  it("fails closed for a session the context hook saw as a seat", async () => {
    createContextHook(createDefaultConfig())({ agent: SEAT, sessionID: "child-context", tools: {} });
    await expectBlocked(makeHook().hook, "child-context");
  });

  it("leaves untracked sessions and named agents alone", async () => {
    const { hook, effortState } = makeHook();
    const launch = seatEvent();
    await hook(launch);
    attachDelegatedChild(effortState, launch, "child-seat");
    await expect(hook(unnamed("shell", "child-other"))).resolves.toBeUndefined();
    await expect(hook(unnamed("shell", "s1"))).resolves.toBeUndefined();
    await expect(hook(unnamed("shell", "child-seat", "copywriter"))).resolves.toBeUndefined();
  });
});

describe("seat blindness", () => {
  const call = (tool: string, input: Record<string, unknown>, agent = SEAT) =>
    makeHook().hook({ tool, sessionID: "child", agent, input });

  it.each([
    ["read", { path: "projects/p/concepts.md" }],
    ["read", { filePath: "projects\\p\\Concepts.MD" }],
    ["glob", { pattern: "projects/p/concepts.md" }],
    ["glob", { pattern: "**/{brief.md,concepts.md}" }],
    ["list", { directory: "projects/p/concepts.md" }],
    ["read", { path: "projects/p/concepts-2026-03-01.md" }],
    ["read", { path: "projects/p/Concepts-v1.MD" }],
    ["glob", { pattern: "projects/p/concepts-*.md" }],
    ["glob", { pattern: "projects/*/concepts*" }],
    ["glob", { pattern: "**/*concepts*.md" }],
    ["glob", { pattern: "**/concept?.md" }],
    ["glob", { pattern: "projects/p/concep*.md" }],
    ["glob", { pattern: "projects/p/?oncepts.md" }],
    ["glob", { pattern: "**/*oncepts.md" }],
    ["glob", { pattern: "**/[c]oncepts.md" }],
    ["glob", { pattern: "**/{c}oncepts.md" }],
    ["glob", { pattern: "projects/p/concepts.{md,txt}" }],
    ["glob", { pattern: "**/con{cept,tact}s.md" }],
    ["glob", { pattern: "**/concepts-2027*" }],
    // Second-precision archive names.
    ["glob", { pattern: "projects/p/*1-??????.md" }],
    ["glob", { pattern: "**/*-000000-2.md" }],
  ])("rejects %s of the chair record (%o)", async (tool, input) => {
    await expect(call(tool, input)).rejects.toThrow(/blind/);
  });

  it.each([
    { pattern: "Seat", path: "projects/p" },
    { pattern: "Seat", include: "*.md" },
    { pattern: "Seat" },
  ])("denies grep, which could read the chair record through its directory (%o)", async (input) => {
    await expect(call("grep", input)).rejects.toThrow(/read-only/);
  });

  it.each(["**/*.md", "projects/p/*", "brand/*.{png,svg}", "**/brief*.md", "**/{old-concepts,brief}.md"])(
    "allows the unrelated glob %s",
    async (pattern) => {
      await expect(call("glob", { pattern })).resolves.toBeUndefined();
    },
  );

  it("allows other files, and the chair record for other agents", async () => {
    await expect(call("read", { path: "brand/profile.md" })).resolves.toBeUndefined();
    await expect(call("glob", { pattern: "projects/p/old-concepts.md" })).resolves.toBeUndefined();
    await expect(call("read", { path: "projects/p/concepts.md" }, "copywriter")).resolves.toBeUndefined();
  });
});

describe("seat blindness to storyboards", () => {
  const STORYBOARD = "projects/2026-12-28-demo/storyboard.md";

  async function trackedSeat(seatRound: string, child: string) {
    const { hook, effortState } = makeHook();
    const launch = seatEvent({ seatRound });
    await hook(launch);
    attachDelegatedChild(effortState, launch, child);
    const call = (tool: string, input: Record<string, unknown>) => hook({ tool, sessionID: child, agent: SEAT, input });
    return { call, release: () => releaseDelegatedWorker(effortState, launch) };
  }

  it.each([
    ["read", { path: STORYBOARD }],
    ["read", { filePath: "projects\\p\\StoryBoard.MD" }],
    ["read", { path: "projects/p/storyboard-2026-03-01.md" }],
    ["glob", { pattern: "projects/*/storyboard*" }],
    ["glob", { pattern: "**/{brief,storyboard}.md" }],
    ["glob", { pattern: "**/story*.md" }],
    ["list", { directory: STORYBOARD }],
  ])("rejects an ideation seat's %s of a storyboard (%o)", async (tool, input) => {
    const seat = await trackedSeat("ideation", "storyboard-ideation");
    await expect(seat.call(tool, input)).rejects.toThrow(/blind/);
    // The round stays known after the worker is released.
    seat.release();
    await expect(seat.call(tool, input)).rejects.toThrow(/blind/);
  });

  it("lets a critique seat read the storyboard it reviews", async () => {
    const seat = await trackedSeat("critique", "storyboard-critique");
    await expect(seat.call("read", { path: STORYBOARD })).resolves.toBeUndefined();
    await expect(seat.call("glob", { pattern: "projects/*/storyboard*" })).resolves.toBeUndefined();
    seat.release();
    await expect(seat.call("read", { path: STORYBOARD })).resolves.toBeUndefined();
    await expect(seat.call("read", { path: "projects/2026-12-28-demo/concepts.md" })).rejects.toThrow(/blind/);
  });

  it("rejects the storyboard while the seat round is not identified", async () => {
    const { hook } = makeHook();
    const event = { tool: "read", sessionID: "storyboard-unknown", agent: SEAT, input: { path: STORYBOARD } };
    await expect(hook(event)).rejects.toThrow(/blind/);
  });

  it("leaves the storyboard readable for other agents", async () => {
    const { hook } = makeHook();
    const event = { tool: "read", sessionID: "child", agent: "copywriter", input: { path: STORYBOARD } };
    await expect(hook(event)).resolves.toBeUndefined();
  });
});

describe("oc_delegate documentation examples", () => {
  const allowed = Object.keys(OC_DELEGATE_INPUT_SCHEMA.properties);
  const examplesIn = (text: string): string[][] => {
    const braces = [...text.matchAll(/oc_delegate[^{}\n]{0,12}\{([^{}]*)\}/g)].map((match) =>
      match[1]!
        .replace(/"[^"]*"/g, '""')
        .split(/[,\n]/)
        .flatMap((part) => /^\s*(\w+)\s*(?::|$)/.exec(part)?.[1] ?? []),
    );
    const prose = [...text.matchAll(/oc_delegate`\s*\(([^)]*)\)/g)].map((match) =>
      [...match[1]!.matchAll(/`(\w+)(?::[^`]*)?`/g)].map((key) => key[1]!),
    );
    return [...braces, ...prose];
  };

  it.each([
    ["skills/oc-creative-lab/SKILL.md", 1],
    ["skills/oc-creative-lab/references/council-templates.md", 2],
    ["prompts/creative-director.md", 3],
  ])("matches the input schema in %s", (file, count) => {
    const examples = examplesIn(readFileSync(join(packageRoot, file), "utf8"));
    expect(examples).toHaveLength(count);
    for (const keys of examples) {
      expect(keys).toContain("agent");
      expect(keys).not.toContain("role");
      expect(keys.filter((key) => !allowed.includes(key))).toEqual([]);
    }
  });
});

describe("seat oc_delegate validation", () => {
  const rejects = async (event: BeforeExecuteEventLike, message: RegExp, options = {}) => {
    const { hook, effortState } = makeHook(options);
    const tool = event.tool;
    await expect(hook(event)).rejects.toThrow(message);
    expect(event.tool).toBe(tool);
    expect(effortState.getActiveWorkers("s1")).toEqual([]);
  };

  it.each(["seatModel", "seatRound", "seatLens", "seatLabel"])("rejects %s on a production agent", async (field) => {
    const event = seatEvent({ agent: "copywriter", seatModel: undefined, seatRound: undefined, [field]: "ideation" });
    await rejects(event, /seat/i);
  });

  it.each([undefined, "debate"])("requires a valid seatRound (%s)", async (seatRound) => {
    await rejects(seatEvent({ seatRound }), /seatRound/);
  });

  it("requires a fresh child session", async () => {
    await rejects(seatEvent({ sessionID: "ses-old" }), /fresh/);
  });

  it("requires a model and two usable models for ideation", async () => {
    await rejects(seatEvent({ seatModel: undefined }), /single-model ideation/);
    await rejects(seatEvent(), /single-model ideation/, { pool: ["a/x", "a/unknown"] });
  });

  it.each(["ideation", "critique"])("lists valid models for an unlisted %s model", async (seatRound) => {
    await rejects(seatEvent({ seatRound, seatModel: "s/session" }), /a\/x; b\/y; c\/z/);
    await rejects(seatEvent({ seatRound, seatModel: "other/x" }), /a\/x; b\/y; c\/z/);
  });

  it("rejects a direct native subagent call to the seat", async () => {
    const event = { tool: "subagent", sessionID: "s1", agent: "creative-director", input: { agent: SEAT } };
    await rejects(event, /oc_delegate/);
  });

  it.each(["build", "plan", "my-agent", "copywriter", "creative-director", undefined])(
    "rejects a direct seat launch by %s in any spelling",
    async (agent) => {
      for (const target of [SEAT, "CREATIVE-LAB-SEAT", " Creative-Lab-Seat "]) {
        const event = { tool: "subagent", sessionID: "s1", ...(agent ? { agent } : {}), input: { agent: target } };
        await rejects(event, /through oc_delegate/);
      }
    },
  );

  it("leaves other native subagent launches by non-studio agents alone", async () => {
    const { hook, effortState } = makeHook();
    const event = { tool: "subagent", sessionID: "s1", agent: "build", input: { agent: "general" } };
    await expect(hook(event)).resolves.toBeUndefined();
    expect(event.input).toEqual({ agent: "general" });
    expect(effortState.getActiveWorkers("s1")).toEqual([]);
  });

  it("requires the exact seat id through oc_delegate", async () => {
    await rejects(seatEvent({ agent: "CREATIVE-LAB-SEAT" }), /exact agent id/);
  });
});

describe("seat oc_delegate rewrite", () => {
  it("emits only native fields with the pool model and a compact anonymous header", async () => {
    const { hook, effortState } = makeHook();
    const event = seatEvent({ seatModel: "B/Y#xhigh", seatLens: "contrarian\nview", seatLabel: "Seat B" });
    await hook(event);
    expect(event.tool).toBe("subagent");
    expect(Object.keys(inputOf(event)).sort()).toEqual(["agent", "description", "model", "prompt"]);
    expect(inputOf(event)).toMatchObject({ agent: SEAT, model: "b/y#medium" });
    expect(inputOf(event).prompt).toContain("oc-creative-ideation");
    expect(inputOf(event).prompt).toContain("Lens: contrarian view");
    expect(inputOf(event).prompt.endsWith("Brief.")).toBe(true);
    expect(inputOf(event).prompt).not.toMatch(/b\/y|Seat B/i);
    expect(effortState.getWorkerDetails("s1")).toEqual([
      expect.objectContaining({
        roleId: SEAT, label: "Seat B", seatLabel: "Seat B", seatRound: "ideation",
        seatLens: "contrarian view", model: "b/y", variant: "medium", effort: "balanced",
      }),
    ]);
  });

  it("keeps a pinned pool variant unless the session effort is locked", async () => {
    const pinned = seatEvent({ seatModel: "c/z#xhigh", effort: "deep" });
    await makeHook().hook(pinned);
    expect(inputOf(pinned).model).toBe("c/z#low");

    const locked = seatEvent({ seatModel: "c/z" });
    await makeHook({ mode: "deep" }).hook(locked);
    expect(inputOf(locked).model).toBe("c/z#xhigh");
  });

  it("uses the session model for a critique without seatModel", async () => {
    const { hook, effortState } = makeHook({ pool: [] });
    const event = seatEvent({ seatRound: "critique", seatModel: undefined });
    await hook(event);
    expect(inputOf(event).model).toBe("s/session#medium");
    expect(inputOf(event).prompt).toContain("oc-creative-critique");
    expect(effortState.getWorkerDetails("s1")[0]?.label).toBe(SEAT);
  });

  it("never switches provider for an inherited critique model", async () => {
    const event = seatEvent({ seatRound: "critique", seatModel: undefined });
    await makeHook({
      ctx: { session: { get: async () => ({ model: { providerID: "mine", id: "x" } }) } },
    }).hook(event);
    expect(inputOf(event).model).toBe("mine/x");
  });
});

describe("council ids on tracked seats", () => {
  it("stamps parallel oc_delegate seats with one council id", async () => {
    const { hook, effortState } = makeHook();
    const prompt = "Read projects/alpha/brief.md.";
    await Promise.all(["a/x", "b/y"].map((seatModel) => hook(seatEvent({ seatModel, prompt }))));
    const ids = effortState.getWorkerDetails("s1").map((detail) => detail.councilId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toEqual(expect.any(String));
    expect(ids[1]).toBe(ids[0]);
    expect(getCouncils(effortState, "s1")[0]?.projectId).toBe("alpha");
  });

  it("keeps at most 24 extra seats in the worker history", () => {
    const state = new EffortStateManager();
    for (let index = 0; index < 40; index += 1) {
      const startedAt = new Date(index * 60_000).toISOString();
      state.upsertWorkerDetail("s1", { id: `seat-${index}`, councilId: "c1", startedAt });
    }
    for (let index = 0; index < 30; index += 1) state.upsertWorkerDetail("s1", { id: `plain-${index}` });
    expect(state.getWorkerHistory("s1")).toHaveLength(54);
  });
});

describe("one ideation seat per model", () => {
  it("lets exactly one of two parallel calls with the same bare model through", async () => {
    const { hook, effortState } = makeHook();
    const events = [seatEvent(), seatEvent({ seatModel: "a/x#high" })];
    const results = await Promise.allSettled(events.map((event) => hook(event)));
    expect(results.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(effortState.getActiveWorkers("s1")).toHaveLength(1);
  });

  it("allows other models, critiques, and the same model after release", async () => {
    const { hook, effortState } = makeHook();
    const first = seatEvent();
    await hook(first);
    await hook(seatEvent({ seatModel: "b/y" }));
    await hook(seatEvent({ seatRound: "critique" }));
    await expect(hook(seatEvent())).rejects.toThrow(/already running/);
    releaseDelegatedWorker(effortState, first);
    await expect(hook(seatEvent())).resolves.toBeUndefined();
  });
});
