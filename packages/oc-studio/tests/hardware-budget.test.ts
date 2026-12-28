import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { createBeforeExecuteHook, createContextHook } from "../src/delegation.js";
import type { BeforeExecuteEventLike, ContextHookEventLike } from "../src/delegation.js";
import { activeWorkerCount, trackDelegatedWorker } from "../src/delegation-workers.js";
import { OC_DOCTOR_OUTPUT_SCHEMA } from "../src/doctor/doctor-tools.js";
import { buildHardwareReport, formatHardwareSummary } from "../src/doctor/hardware-profile.js";
import type { HardwareFacts } from "../src/doctor/hardware-profile.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createHardwareBudget } from "../src/hardware-budget.js";
import { normalizeHardwareConfig } from "../src/hardware-config.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const facts = (threads: number, totalMemMiB: number): HardwareFacts => ({
  platform: "linux",
  cpuModel: "CPU",
  threads,
  totalMemMiB,
  gpus: [{ name: "GPU", vendor: "nvidia", vramMiB: 16_000 }],
  encoders: [],
  warnings: [],
});
const limitsOf = (value: HardwareFacts, config = {}) => buildHardwareReport(value, config).recommendations;

describe("hardware limits", () => {
  it.each([
    ["big workstation", facts(16, 23_040), {}, 3, 6, 4],
    ["below the thread threshold", facts(15, 64_000), {}, 3, 3, 3],
    ["below the memory threshold", facts(32, 23_039), { profile: "workstation" as const }, 3, 4, 3],
    ["forced on a weak machine", facts(4, 8_000), { profile: "workstation" as const }, 3, 1, 3],
    ["standard", facts(16, 32_000), { profile: "standard" as const }, 2, 2, 3],
    ["standard with few threads", facts(6, 32_000), { profile: "standard" as const }, 2, 1, 3],
    ["compact", facts(16, 32_000), { profile: "compact" as const }, 1, 1, 2],
  ])("uses the %s row", (_name, value, config, heavy, hyperframes, statics) => {
    expect(limitsOf(value, config)).toMatchObject({
      maxHeavyConcurrentJobs: heavy,
      hyperframesConcurrency: hyperframes,
      maxParallelStaticJobs: statics,
    });
  });

  it("lets user overrides win and reports static jobs", () => {
    const report = buildHardwareReport(facts(16, 32_000), {
      maxHeavyConcurrentJobs: 7, hyperframesConcurrency: 8, maxParallelStaticJobs: 1,
    });
    expect(report.recommendations).toMatchObject({
      maxHeavyConcurrentJobs: 7, hyperframesConcurrency: 8, maxParallelStaticJobs: 1,
    });
    expect(formatHardwareSummary(report)).toContain("static jobs 1");
  });

  it("validates maxParallelStaticJobs like the other limits", () => {
    expect(normalizeHardwareConfig({ maxParallelStaticJobs: 5 }).maxParallelStaticJobs).toBe(5);
    expect(normalizeHardwareConfig({ maxParallelStaticJobs: 99 }, {}, []).maxParallelStaticJobs).toBe(8);
  });

  it("declares the field as optional in the doctor output schema", () => {
    const schema = OC_DOCTOR_OUTPUT_SCHEMA.properties.hardware.properties.recommendations;
    expect(schema.properties).toHaveProperty("maxParallelStaticJobs", { type: "number" });
    expect(schema.required).not.toContain("maxParallelStaticJobs");
  });
});

function budgetFor(config: OcStudioConfig = createDefaultConfig(), signal?: AbortSignal) {
  let probes = 0;
  const calls: string[] = [];
  const fx = makeRepoFixture({
    system: () => {
      probes += 1;
      return { cpuModel: "CPU", threads: 16, totalMemBytes: 32 * 1024 ** 3 };
    },
    readDir: () => [],
    exec: async (file, args) => {
      calls.push([file, ...args].join(" "));
      return { file, args, ok: false, status: 1, stdout: "", stderr: "", timedOut: false, truncated: false, aborted: false };
    },
  });
  const budget = createHardwareBudget({
    deps: fx.deps, getConfig: () => config, ...(signal ? { signal } : {}),
  });
  return { budget, config, calls, probes: () => probes };
}

describe("hardware budget", () => {
  it("probes once for parallel callers, without test encodes, and follows live config", async () => {
    const { budget, config, calls, probes } = budgetFor();
    const [first] = await Promise.all([budget.limits(), budget.limits()]);
    expect(probes()).toBe(1);
    expect(first).toEqual({
      tier: "compact", maxHeavyConcurrentJobs: 1, hyperframesConcurrency: 1, maxParallelStaticJobs: 2,
    });
    expect(calls.join("\n")).not.toContain("ffmpeg");
    config.global.hardware = { profile: "workstation" };
    expect(await budget.limits()).toMatchObject({ tier: "workstation", hyperframesConcurrency: 6 });
    expect(probes()).toBe(1);
  });

  it("never caches an aborted probe", async () => {
    const controller = new AbortController();
    controller.abort();
    const { budget, probes } = budgetFor(createDefaultConfig(), controller.signal);
    await budget.limits();
    await budget.limits();
    expect(probes()).toBe(2);
    expect(budget.workerLine("art-director", 0)).toBeUndefined();
  });

  it("words one line per visual role and nothing for others", async () => {
    const config = createDefaultConfig();
    config.global.hardware = { maxHeavyConcurrentJobs: 3, hyperframesConcurrency: 6, maxParallelStaticJobs: 4 };
    const { budget } = budgetFor(config);
    expect(budget.workerLine("art-director", 0)).toBeUndefined();
    await budget.limits();
    expect(budget.workerLine("motion-designer", 1))
      .toBe("[Hardware] Use at most 2 HyperFrames workers for this job (1 motion job active).");
    expect(budget.workerLine("motion-designer", 3))
      .toBe("[Hardware] Use at most 2 HyperFrames workers for this job (3 motion jobs active).");
    expect(budget.workerLine("motion-designer", 4)).toBe(
      "[Hardware] Use 1 HyperFrames worker; 4 motion jobs exceed the advised 3, so prefer queuing heavy renders.",
    );
    expect(budget.workerLine("art-director", 0))
      .toBe("[Hardware] Run at most 4 independent static jobs in parallel, machine-wide.");
    expect(budget.workerLine("copywriter", 0)).toBeUndefined();
  });

  it.each([
    ["compact", { profile: "compact" as const }],
    ["standard", { profile: "standard" as const }],
    ["workstation", { profile: "workstation" as const }],
    ["big workstation defaults", {}],
    ["uneven overrides", { maxHeavyConcurrentJobs: 4, hyperframesConcurrency: 7 }],
    ["one worker each", { maxHeavyConcurrentJobs: 8, hyperframesConcurrency: 8 }],
  ])("never shares more than the total between allowed motion jobs: %s", async (_name, hardware) => {
    const config = createDefaultConfig();
    config.global.hardware = hardware;
    const fx = makeRepoFixture({
      system: () => ({ cpuModel: "CPU", threads: 16, totalMemBytes: 32 * 1024 ** 3 }),
      readDir: () => [],
    });
    const budget = createHardwareBudget({ deps: fx.deps, getConfig: () => config });
    const { maxHeavyConcurrentJobs: heavy, hyperframesConcurrency: total } = await budget.limits();
    expect(total).toBeGreaterThanOrEqual(heavy);
    const caps = Array.from({ length: heavy }, (_, index) =>
      Number(/at most (\d+)/.exec(budget.workerLine("motion-designer", index + 1)!)![1]));
    expect(new Set(caps).size).toBe(1);
    expect(caps.reduce((sum, cap) => sum + cap, 0)).toBeLessThanOrEqual(total);
    expect(budget.workerLine("motion-designer", heavy + 1)).toMatch(/^\[Hardware\] Use 1 HyperFrames worker; .*queuing/);
  });

  it("adds one stable director hint after the wrapped hook ran synchronously", async () => {
    const { budget } = budgetFor();
    const hook = budget.withDirectorHint(createContextHook(createDefaultConfig()));
    const event = { agent: "creative-director", tools: {}, system: [] as Array<{ type: "text"; text: string }> };
    await hook(event);
    await hook(event);
    expect(event.system).toEqual([{
      type: "text",
      text: "[Hardware budget] tier=compact; machine-wide limits: 1 heavy jobs, 1 HyperFrames workers total, 2 static jobs.",
    }]);

    const tools = { oc_delegate: {} };
    const worker: ContextHookEventLike = { agent: "copywriter", tools, system: [] };
    const pending = hook(worker);
    expect(tools).toEqual({});
    await pending;
    expect(worker.system).toEqual([]);
  });

  it("swallows probe errors in the director hint", async () => {
    const fx = makeRepoFixture({ system: () => { throw new Error("boom"); } });
    const budget = createHardwareBudget({ deps: fx.deps, getConfig: () => createDefaultConfig() });
    const event = { agent: "creative-director", tools: {}, system: [] };
    await expect(Promise.resolve(budget.withDirectorHint(() => {})(event))).resolves.toBeUndefined();
    expect(event.system).toEqual([]);
  });
});

describe("delegation hardware line", () => {
  function host() {
    const config = createDefaultConfig();
    config.global.hardware = { maxHeavyConcurrentJobs: 3, hyperframesConcurrency: 6, maxParallelStaticJobs: 4 };
    const effortState = new EffortStateManager();
    const hook = createBeforeExecuteHook({
      ctx: {}, config, effortState, getModelCatalog: async () => [], hardware: budgetFor(config).budget,
    });
    let calls = 0;
    const event = (agent: string, extra: Record<string, unknown> = {}): BeforeExecuteEventLike => ({
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "creative-director",
      id: `call-${++calls}`,
      input: { agent, description: "d", prompt: "Do it.", ...extra },
    });
    const promptOf = (value: BeforeExecuteEventLike) => (value.input as { prompt: string }).prompt;
    return { hook, effortState, event, promptOf };
  }

  it("counts parallel motion jobs and keeps [Task skills] first", async () => {
    const { hook, event, promptOf } = host();
    const events = [0, 1, 2].map(() => event("motion-designer", { skills: ["oc-a"] }));
    await Promise.all(events.map((entry) => hook(entry)));
    expect(events.map(promptOf).map((prompt) => /at most (\d)/.exec(prompt)![1])).toEqual(["2", "2", "2"]);
    expect(promptOf(events[0]!)).toBe(
      "[Task skills] Call the skill tool first for: oc-motion-video-production, oc-a.\n\n" +
        "[Hardware] Use at most 2 HyperFrames workers for this job (1 motion job active).\n\nDo it.",
    );
  });

  it("adds the static line for art-director only and never on a revision turn", async () => {
    const { hook, event, promptOf } = host();
    const art = event("art-director");
    await hook(art);
    const core = (name: string) => `[Task skills] Call the skill tool first for: ${name}.\n\n`;
    expect(promptOf(art)).toBe(
      `${core("oc-art-direction-design")}[Hardware] Run at most 4 independent static jobs in parallel, machine-wide.\n\nDo it.`,
    );
    const copy = event("copywriter");
    await hook(copy);
    expect(promptOf(copy)).toBe(`${core("oc-advertising-copywriting")}Do it.`);
    const revision = event("art-director", { sessionID: "child-1" });
    await hook(revision);
    expect(promptOf(revision)).toBe("Do it.");
  });

  it("counts active workers across sessions, once per child", () => {
    const effortState = new EffortStateManager();
    const track = (sessionID: string, id: string, agent: string, child?: string) =>
      trackDelegatedWorker(effortState, { sessionID, id }, agent, child);
    track("s1", "a", "motion-designer", "child-1");
    track("s2", "b", "motion-designer", "child-1");
    track("s2", "c", "motion-designer");
    track("s2", "d", "art-director");
    expect(activeWorkerCount(effortState, "motion-designer")).toBe(2);
    expect(activeWorkerCount(effortState, "art-director")).toBe(1);
    expect(activeWorkerCount(new EffortStateManager(), "art-director")).toBe(0);
  });
});
