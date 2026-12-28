import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createAfterExecuteHook, createBeforeExecuteHook, registerDelegationTool } from "../src/delegation.js";
import { trackDelegatedWorker } from "../src/delegation-workers.js";
import type { BeforeExecuteEventLike, DelegationContextLike } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import { assessSessionReuse } from "../src/session-reuse-fitness.js";
import type { ChildReuseState, ReuseFacts } from "../src/session-reuse-fitness.js";
import { prepareReuseGate } from "../src/session-reuse-gate.js";

afterEach(() => {
  vi.useRealTimers();
});

const BASE: ReuseFacts = { childID: "child-1", requestedAgent: "copywriter" };

type Records = Record<string, Record<string, unknown>>;

const HEALTHY: Records = {
  s1: { id: "s1" },
  "child-1": { id: "child-1", parentID: "s1", agent: "copywriter" },
};

function ctxOf(records: Records): DelegationContextLike {
  return { session: { get: async ({ sessionID }) => records[sessionID] } };
}

function makeHook(
  records: Records = HEALTHY,
  state?: Partial<ChildReuseState>,
  prompt?: (input: unknown) => Promise<unknown>,
) {
  const effortState = new EffortStateManager();
  const ctx = ctxOf(records);
  if (prompt) ctx.session!.prompt = prompt;
  const hook = createBeforeExecuteHook({
    ctx,
    config: createDefaultConfig(),
    effortState,
    ...(state
      ? { getChildReuseState: () => ({ interrupted: false, deleted: false, active: false, ...state }) }
      : {}),
  });
  return { hook, effortState, ctx };
}

function call(tool: string, callID: string, extra: Record<string, unknown> = {}): BeforeExecuteEventLike {
  return {
    tool,
    sessionID: "s1",
    agent: "creative-director",
    callID,
    input: {
      agent: "copywriter",
      description: "Revise",
      prompt: "Tighten the hook.",
      sessionID: "child-1",
      ...extra,
    },
  };
}

const inputOf = (event: BeforeExecuteEventLike) => event.input as Record<string, string>;

describe("assessSessionReuse", () => {
  it("applies the block precedence", () => {
    const facts: ReuseFacts = {
      ...BASE,
      deleted: true,
      interrupted: true,
      active: true,
      childAgent: "art-director",
      childRootID: "other",
      callerRootID: "s1",
    };
    expect(assessSessionReuse({ ...BASE, active: true })).toMatchObject({
      action: "block",
      reason: "unverified-identity",
    });
    const order = [
      ["child-deleted", { deleted: false }],
      ["child-interrupted", { interrupted: false }],
      ["agent-mismatch", { childAgent: "copywriter" }],
      ["root-mismatch", { childRootID: "s1" }],
    ] as const;
    for (const [reason, fix] of order) {
      expect(assessSessionReuse(facts)).toMatchObject({ action: "fresh", reason });
      Object.assign(facts, fix);
    }
    expect(assessSessionReuse(facts)).toEqual({
      action: "steer",
      childID: "child-1",
      note: "Steered active copywriter (child-1)",
    });
    facts.active = false;
    expect(assessSessionReuse(facts)).toEqual({ action: "reuse" });
  });

  it("rotates an active child of another agent or conversation instead of steering it", () => {
    expect(assessSessionReuse({ ...BASE, active: true, childAgent: "art-director" })).toMatchObject({
      action: "fresh",
      reason: "agent-mismatch",
    });
    expect(
      assessSessionReuse({ ...BASE, active: true, childRootID: "other", callerRootID: "s1" }),
    ).toMatchObject({ action: "fresh", reason: "root-mismatch" });
  });

  it("sanitizes and bounds agent and child IDs in the activity note", () => {
    const decision = assessSessionReuse({
      childID: "child\nspoof\t" + "x".repeat(120),
      requestedAgent: "copywriter\r\ninjected",
      deleted: true,
    });
    expect(decision.action).toBe("fresh");
    if (decision.action === "fresh") {
      expect(decision.note).not.toMatch(/[\r\n\t]/);
      expect(decision.note.length).toBeLessThan(200);
    }
  });

  it("fails open on unknown values and the generic agent name", () => {
    expect(assessSessionReuse(BASE)).toEqual({ action: "reuse" });
    expect(assessSessionReuse({ ...BASE, childAgent: "subagent" }).action).toBe("reuse");
    expect(
      assessSessionReuse({ ...BASE, requestedAgent: "subagent", childAgent: "copywriter" }).action,
    ).toBe("reuse");
    expect(assessSessionReuse({ ...BASE, childRootID: "other" }).action).toBe("reuse");
  });

  it("describes a rotation for the feed and for the new child", () => {
    const decision = assessSessionReuse({ ...BASE, interrupted: true });
    if (decision.action !== "fresh") throw new Error("expected fresh");
    expect(decision.note).toMatch(/^Fresh session for copywriter: .+ \(child-1\)$/);
    expect(decision.promptNote).toMatch(
      /^\[OC-Studio\] The previous child session could not be reused \(.+\)\. Treat this as a new assignment and inspect existing outputs before editing\.$/,
    );
  });
});

describe("prepareReuseGate", () => {
  const gate = async (records: Records) =>
    (
      await prepareReuseGate({
        ctx: ctxOf(records),
        effortState: new EffortStateManager(),
        childID: "child-1",
        requestedAgent: "copywriter",
        callerSessionID: "s1",
      })
    )();

  it("accepts a nested descendant and a wrapped record", async () => {
    const decision = await gate({
      "child-1": { data: { id: "child-1", parentID: "mid", agent: "copywriter" } },
      mid: { id: "mid", parentID: "s1" },
    } as Records);
    expect(decision).toEqual({ action: "reuse" });
  });

  it("detects agent and root mismatches from definitive records", async () => {
    expect(
      await gate({ "child-1": { id: "child-1", parentID: "s1", agent: "art-director" } }),
    ).toMatchObject({ reason: "agent-mismatch" });
    expect(
      await gate({
        "child-1": { id: "child-1", parentID: "other", agent: "copywriter" },
        other: { id: "other" },
        s1: { id: "s1" },
      }),
    ).toMatchObject({ reason: "root-mismatch" });
  });

  it("ignores records for another id and inconclusive ancestors", async () => {
    expect(await gate({ "child-1": { id: "nope", agent: "art-director" } })).toEqual({
      action: "reuse",
    });
    expect(
      await gate({ "child-1": { id: "child-1", parentID: "gone", agent: "copywriter" } }),
    ).toEqual({ action: "reuse" });
  });

  it("fails open after one shared deadline and clears its timer", async () => {
    vi.useFakeTimers();
    const pending = prepareReuseGate({
      ctx: { session: { get: () => new Promise(() => undefined) } },
      effortState: new EffortStateManager(),
      childID: "child-1",
      requestedAgent: "copywriter",
      callerSessionID: "s1",
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await pending)()).toEqual({ action: "reuse" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("delegation session reuse", () => {
  for (const tool of ["oc_delegate", "subagent"]) {
    it(`keeps a fit ${tool} child session`, async () => {
      const { hook } = makeHook();
      const event = call(tool, "c1");
      await hook(event);
      expect(inputOf(event).sessionID).toBe("child-1");
      expect(inputOf(event).prompt).toBe("Tighten the hook.");
    });

    it(`rotates an unfit ${tool} child session`, async () => {
      const { hook, effortState } = makeHook(HEALTHY, { interrupted: true });
      const event = call(tool, "c1");
      await hook(event);
      expect(inputOf(event)).not.toHaveProperty("sessionID");
      expect(inputOf(event).prompt).toMatch(
        /^\[Task skills\] Call the skill tool first for: oc-advertising-copywriting\.\n\n\[OC-Studio\] .*\n\nTighten the hook\.$/,
      );
      expect(effortState.getWorkerDetails("s1")[0]?.childSessionID).toBeUndefined();
      expect(
        effortState.getActivity("s1").find((entry) => entry.status === "rotated"),
      ).toMatchObject({ kind: "delegation", roleId: "copywriter" });
    });
  }

  it("reuses the child once and steers it for the second of two parallel calls", async () => {
    const { hook, effortState } = makeHook(HEALTHY, undefined, async () => undefined);
    const events = [call("oc_delegate", "c1"), call("oc_delegate", "c2")];
    await Promise.all(events.map((event) => hook(event)));
    expect(events.map((event) => event.tool).sort()).toEqual(["oc_delegate", "subagent"]);
    expect(events.map((event) => inputOf(event).sessionID)).toEqual(["child-1", "child-1"]);
    expect(effortState.getWorkerDetails("s1")).toHaveLength(1);
  });
});

describe("steering an active child", () => {
  type Execute = (input: unknown, context?: unknown) => Promise<Record<string, unknown>>;

  function makeSteering(
    prompt?: (input: unknown) => Promise<unknown>,
    records: Records = HEALTHY,
    state: Partial<ChildReuseState> = { active: true },
  ) {
    const onSteered = vi.fn();
    const made = makeHook(records, state, prompt);
    let execute: Execute | undefined;
    registerDelegationTool(
      { add: (tool) => void (execute = tool.execute as unknown as Execute) },
      createDefaultConfig(),
      { ctx: made.ctx, effortState: made.effortState, onSteered },
    );
    const steered = () =>
      made.effortState.getActivity("s1").filter((entry) => entry.status === "steered");
    return { ...made, execute: execute!, onSteered, steered };
  }

  const contextOf = (event: BeforeExecuteEventLike, signal = new AbortController().signal) => ({
    sessionID: event.sessionID,
    id: event.callID,
    signal,
  });

  it("delivers the prompt and task skills into the active child", async () => {
    const prompt = vi.fn(async () => undefined);
    const { hook, execute, onSteered, steered, effortState } = makeSteering(prompt);
    const event = call("oc_delegate", "c1", { skills: ["oc-brand"] });
    await hook(event);
    expect(event.tool).toBe("oc_delegate");
    const result = await execute(event.input, contextOf(event));
    expect(prompt).toHaveBeenCalledWith(
      {
        sessionID: "child-1",
        delivery: "steer",
        text: "[Task skills] Call the skill tool first for: oc-brand.\n\nTighten the hook.",
      },
      { signal: expect.any(AbortSignal) },
    );
    expect(result).not.toHaveProperty("output");
    expect(result.metadata).toEqual({
      title: "Steered copywriter",
      steered: true,
      sessionID: "child-1",
      agent: "copywriter",
    });
    expect(result.content).toContain("No duplicate worker was started");
    expect(steered()).toMatchObject([{ kind: "delegation", roleId: "copywriter" }]);
    expect(onSteered).toHaveBeenCalledWith("s1");
    expect(effortState.getWorkerDetails("s1")).toEqual([]);
    await expect(execute(event.input, contextOf(event))).rejects.toThrow(/not rewritten/);
  });

  it("matches the pending steer without a call ID", async () => {
    const prompt = vi.fn(async () => undefined);
    const { hook, execute } = makeSteering(prompt);
    const event = call("oc_delegate", "c1");
    delete event.callID;
    await hook(event);
    await execute(event.input, { sessionID: "s1" });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it("rewrites a direct subagent call into a schema-valid oc_delegate steer", async () => {
    const prompt = vi.fn(async () => undefined);
    const { hook, execute, effortState } = makeSteering(prompt);
    const event = call("subagent", "c1", { model: "go/primary", background: true });
    await hook(event);
    expect(event.tool).toBe("oc_delegate");
    expect(event.input).toEqual({
      agent: "copywriter",
      description: "Revise",
      prompt: "Tighten the hook.",
      sessionID: "child-1",
    });
    await execute(event.input, contextOf(event));
    expect(prompt).toHaveBeenCalledWith(
      { sessionID: "child-1", delivery: "steer", text: "Tighten the hook." },
      { signal: expect.any(AbortSignal) },
    );
    expect(effortState.getWorkerDetails("s1")).toEqual([]);
  });

  for (const tool of ["oc_delegate", "subagent"]) {
    it(`refuses a ${tool} duplicate when the host cannot steer`, async () => {
      const { hook, effortState } = makeSteering();
      const event = call(tool, "c1");
      await expect(hook(event)).rejects.toThrow(/child-1.*still active and cannot be steered/);
      expect(event.tool).toBe(tool);
      expect(inputOf(event).sessionID).toBe("child-1");
      expect(effortState.getWorkerDetails("s1")).toEqual([]);
    });
  }

  it("reports a rejected steer without recording success", async () => {
    const { hook, execute, onSteered, steered } = makeSteering(async () => {
      throw new Error("host refused");
    });
    const event = call("oc_delegate", "c1");
    await hook(event);
    await expect(execute(event.input, contextOf(event))).rejects.toThrow(
      /Failed to steer active copywriter \(child-1\): host refused/,
    );
    expect(steered()).toEqual([]);
    expect(onSteered).not.toHaveBeenCalled();
  });

  const trackWorker = (effortState: EffortStateManager, agent = "copywriter") =>
    trackDelegatedWorker(effortState, { sessionID: "s1", callID: "w", input: {} }, agent, "child-1");

  it("delivers two steers sharing one key in order and keeps the running worker", async () => {
    const prompt = vi.fn(async (_input: unknown) => undefined);
    const { hook, execute, effortState } = makeSteering(prompt);
    trackWorker(effortState);
    const events = ["first", "second"].map((text) => call("oc_delegate", "same", { prompt: text }));
    for (const event of events) await hook(event);
    const results = [];
    for (const event of events) results.push(await execute(event.input, contextOf(event)));
    expect(prompt.mock.calls.map(([input]) => (input as { text: string }).text)).toEqual(["first", "second"]);
    const after = createAfterExecuteHook({ effortState });
    for (const [index, event] of events.entries()) {
      await after({ ...event, status: "completed", result: results[index] });
    }
    expect(effortState.getWorkerDetails("s1")).toHaveLength(1);
  });

  it("never releases the worker for a steer reported as subagent or marked in its result", async () => {
    const { hook, effortState } = makeSteering(async () => undefined);
    trackWorker(effortState);
    const after = createAfterExecuteHook({ effortState });
    const event = call("subagent", "c1");
    await hook(event);
    await after({ ...event, tool: "subagent", status: "completed", result: {} });
    expect(effortState.getWorkerDetails("s1")).toHaveLength(1);
    await after({ ...event, tool: "subagent", status: "completed", result: { metadata: { steered: true } } });
    expect(effortState.getWorkerDetails("s1")).toHaveLength(1);
  });

  const refuses = async (
    made: ReturnType<typeof makeSteering>,
    message: RegExp,
    extra: Record<string, unknown> = {},
  ) => {
    for (const tool of ["oc_delegate", "subagent"]) {
      const event = call(tool, `r-${tool}`, extra);
      await expect(made.hook(event)).rejects.toThrow(message);
      expect(event.tool).toBe(tool);
      expect(inputOf(event).sessionID).toBe("child-1");
    }
  };

  it("never steers a Creative Lab seat, whichever side names it", async () => {
    const prompt = vi.fn(async () => undefined);
    const seatRecords = { ...HEALTHY, "child-1": { id: "child-1", parentID: "s1", agent: "creative-lab-seat" } };
    await refuses(makeSteering(prompt, seatRecords), /Creative Lab seat/, { agent: "subagent" });
    const tracked = makeSteering(prompt);
    trackWorker(tracked.effortState, "creative-lab-seat");
    await refuses(tracked, /Creative Lab seat/);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("blocks an active child it cannot identify, without starting a duplicate", async () => {
    vi.useFakeTimers();
    const made = makeSteering(async () => undefined);
    // Only the child lookup hangs; model resolution also reads the caller session.
    made.ctx.session!.get = ({ sessionID }) =>
      sessionID === "child-1" ? new Promise(() => undefined) : HEALTHY[sessionID];
    const event = call("oc_delegate", "c1");
    const refused = expect(made.hook(event)).rejects.toThrow(/could not be verified/);
    await vi.advanceTimersByTimeAsync(2_000);
    await refused;
    expect(event.tool).toBe("oc_delegate");
    expect(made.effortState.getWorkerDetails("s1")).toEqual([]);
  });

  it("blocks when the host omits the parent and nothing was tracked", async () => {
    const records = { ...HEALTHY, "child-1": { id: "child-1", agent: "copywriter" } };
    await refuses(makeSteering(async () => undefined, records), /could not be verified/);
  });

  it("identifies a running worker from the local tracker when the host lookup fails", async () => {
    const { hook, ctx, effortState } = makeSteering(async () => undefined);
    ctx.session!.get = async () => {
      throw new Error("lookup blip");
    };
    trackWorker(effortState);
    const event = call("oc_delegate", "c1");
    await hook(event);
    expect(event.tool).toBe("oc_delegate");
    expect(effortState.getWorkerDetails("s1")).toHaveLength(1);
  });

  for (const ended of [{ active: false }, { interrupted: true }, { deleted: true }]) {
    it(`does not steer a child that became ${JSON.stringify(ended)} before delivery`, async () => {
      const prompt = vi.fn(async () => undefined);
      const state: Partial<ChildReuseState> = { active: true };
      const { hook, execute, steered, effortState } = makeSteering(prompt, HEALTHY, state);
      trackWorker(effortState);
      const event = call("oc_delegate", "c1");
      await hook(event);
      Object.assign(state, ended);
      await expect(execute(event.input, contextOf(event))).rejects.toThrow(/no longer active/);
      expect(prompt).not.toHaveBeenCalled();
      expect(steered()).toEqual([]);
    });
  }

  it("still steers a tracked child the supervisor never observed", async () => {
    const prompt = vi.fn(async () => undefined);
    const { hook, execute, effortState } = makeSteering(prompt, HEALTHY, { active: false });
    trackWorker(effortState);
    const event = call("oc_delegate", "c1");
    await hook(event);
    await execute(event.input, contextOf(event));
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  for (const tool of ["oc_delegate", "subagent"]) {
    it(`rejects a blank ${tool} steer`, async () => {
      const { hook } = makeSteering(async () => undefined);
      const event = call(tool, "c1", { prompt: "  \n ", skills: ["oc-brand"] });
      await expect(hook(event)).rejects.toThrow(/Cannot steer active copywriter \(child-1\) with an empty prompt/);
      expect(event.tool).toBe(tool);
    });
  }

  it("forwards the abort signal and rethrows an abort unchanged", async () => {
    const aborted = new DOMException("stopped", "AbortError");
    const prompt = vi.fn(async () => {
      throw aborted;
    });
    const { hook, execute } = makeSteering(prompt);
    const event = call("oc_delegate", "c1");
    await hook(event);
    const { signal } = new AbortController();
    await expect(execute(event.input, contextOf(event, signal))).rejects.toBe(aborted);
    expect(prompt).toHaveBeenCalledWith(expect.anything(), { signal });
  });

  it("does not steer an aborted call", async () => {
    const prompt = vi.fn(async () => undefined);
    const { hook, execute } = makeSteering(prompt);
    const event = call("oc_delegate", "c1");
    await hook(event);
    const controller = new AbortController();
    controller.abort();
    await expect(execute(event.input, contextOf(event, controller.signal))).rejects.toThrow(/abort/i);
    expect(prompt).not.toHaveBeenCalled();
  });
});
