import { afterEach, describe, expect, it } from "vitest";
import { bindChildToCall } from "../src/delegation-workers-model.js";
import { releaseDelegatedWorker, trackDelegatedWorker } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { DEFAULT_WATCHDOG_CONFIG } from "../src/watchdog-config.js";
import { activityStorageKey } from "../src/watchdog/activity-store.js";
import { WorkerActivityTracker } from "../src/worker-activity.js";
import type { ActivityEntryInput, WorkerDetailInput } from "../src/worker-activity.js";
import { WorkerWatchdog } from "../src/worker-watchdog.js";

const ROOT = "ses_root";
const CHILD = "ses_child";
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The child is seen by the watchdog before anything ties it to its call. */
async function delegateWithLateBinding(agent: string) {
  const effortState = new EffortStateManager();
  const completed: Array<{ workerKey?: string }> = [];
  const watchdog = new WorkerWatchdog({
    ctx: { session: { get: async () => ({}) } },
    config: { ...DEFAULT_WATCHDOG_CONFIG, checkIntervalMs: 120_000, silentWarnMs: 900_000 },
    effortState,
    onWorkerCompleted: (info) => void completed.push(info),
  });
  cleanups.push(() => watchdog.dispose());
  const emit = (type: string, data: Record<string, unknown> = {}) =>
    watchdog.handleEvent({ type, data: { sessionID: CHILD, ...data } });
  await emit("session.created", { parentID: ROOT, agent });
  await emit("session.execution.started");
  const call = { sessionID: ROOT, id: "call_1", input: { agent, description: "Vertical video QA" } };
  trackDelegatedWorker(effortState, call, agent);
  expect(bindChildToCall(effortState, ROOT, "call_1", CHILD)).toBe(true);
  return {
    effortState,
    completed,
    succeed: () => emit("session.execution.succeeded"),
    emit,
    release: () => releaseDelegatedWorker(effortState, call),
  };
}

const rowsOf = (effortState: EffortStateManager) =>
  effortState.getWorkerHistory(ROOT).map(({ id, status, taskSummary }) => ({ id, status, taskSummary }));
const ONE_CALL_ROW = [{ id: "brand-guardian:call_1", status: "completed", taskSummary: "Vertical video QA" }];

describe("one delegation, one history row", () => {
  it("gives the outcome to the call row when the child ends before execute.after", async () => {
    const run = await delegateWithLateBinding("brand-guardian");
    await run.succeed();
    expect(run.completed).toMatchObject([{ workerKey: "brand-guardian:call_1" }]);
    run.release();
    expect(rowsOf(run.effortState)).toEqual(ONE_CALL_ROW);
  });

  it("leaves no shadow row when execute.after runs before the child's terminal event", async () => {
    const run = await delegateWithLateBinding("brand-guardian");
    run.release();
    await run.succeed();
    expect(rowsOf(run.effortState)).toEqual(ONE_CALL_ROW);
  });

  it.each([
    ["interrupted", {}],
    ["failed", { error: { message: "boom" } }],
  ])("keeps a child that %s after its call row was released", async (status, data) => {
    const run = await delegateWithLateBinding("brand-guardian");
    run.release();
    await run.emit(`session.execution.${status}`, data);
    expect(rowsOf(run.effortState)).toEqual([{ ...ONE_CALL_ROW[0]!, status }]);
    if (status === "failed") expect(run.effortState.getWorkerHistory(ROOT)[0]!.failureClass).toBeTruthy();
  });
});

const at = (seconds: number): string => new Date(Date.UTC(2026, 11, 27, 14, 0, 0) + seconds * 1000).toISOString();

function row(id: string, from: number, to: number, extra: Partial<WorkerDetailInput> = {}): WorkerDetailInput {
  return {
    id,
    roleId: id.split(":")[0]!,
    status: "completed",
    childSessionID: CHILD,
    startedAt: at(from),
    endedAt: at(to),
    ...extra,
  };
}

async function hydrated(history: WorkerDetailInput[], activity: ActivityEntryInput[] = []) {
  const store = new Map<string, unknown>([[activityStorageKey(ROOT), { history, activity }]]);
  const effortState = new EffortStateManager({
    get: async (key) => store.get(key),
    set: async (key, value) => void store.set(key, value),
    remove: async (key) => void store.delete(key),
  });
  await effortState.hydrateActivity(ROOT);
  return effortState;
}

describe("persisted duplicate pairs", () => {
  it("heals the live pairs on reload and keeps the telemetry of the shadow", async () => {
    const effortState = await hydrated([
      row("brand-guardian:call_a", 60, 75.445, { taskSummary: "Vertical video QA" }),
      row(`brand-guardian:${CHILD}`, 60.05, 75.432, { outputTokens: 42, toolCount: 3 }),
      row("motion-designer:call_b", 10, 43.667, { taskSummary: "Render", childSessionID: "ses_motion" }),
      row("motion-designer:ses_motion", 10.03, 43.646, { childSessionID: "ses_motion" }),
    ]);
    expect(effortState.getWorkerHistory(ROOT).map((item) => item.id)).toEqual([
      "brand-guardian:call_a",
      "motion-designer:call_b",
    ]);
    expect(effortState.getWorkerHistory(ROOT)[0]).toMatchObject({ outputTokens: 42, toolCount: 3 });
  });

  it.each(["interrupted", "failed"])("lets a %s shadow outrank a generic completed row", async (status) => {
    const signal = { status, health: "stalled", stallReason: "Repeated tool loop", failureClass: "rate-limit" };
    const effortState = await hydrated([
      row("copywriter:call_a", 0, 10, { taskSummary: "Hooks", health: "healthy", resultExcerpt: "Done" }),
      row(`copywriter:${CHILD}`, 0, 10, signal),
    ]);
    const history = effortState.getWorkerHistory(ROOT);
    expect(history).toMatchObject([{ id: "copywriter:call_a", ...signal }]);
    expect(history[0]!.resultExcerpt).toBeUndefined();
  });

  it("keeps the call row's own failure and takes nothing from a completed shadow", async () => {
    const effortState = await hydrated([
      row("copywriter:call_a", 0, 10, { taskSummary: "Hooks", status: "failed", failureClass: "quota" }),
      row(`copywriter:${CHILD}`, 0, 10, { status: "interrupted", failureClass: "task", stallReason: "Silent" }),
      row("art-director:call_b", 0, 10, { taskSummary: "Cover", childSessionID: "ses_art" }),
      row("art-director:ses_art", 0, 10, { childSessionID: "ses_art", health: "stalled" }),
    ]);
    const [copy, art] = effortState.getWorkerHistory(ROOT);
    expect(copy).toMatchObject({ status: "failed", failureClass: "quota", stallReason: "Silent" });
    expect(art).toMatchObject({ status: "completed" });
    expect(art!.health).toBeUndefined();
  });

  it("drops a shadow written just after its call row ended, and an unnamed one", async () => {
    const effortState = await hydrated([
      row("copywriter:call_a", 0, 10, { taskSummary: "Hooks" }),
      row(`copywriter:${CHILD}`, 10.5, 10.6),
      row(`subagent:${CHILD}`, 1, 9),
    ]);
    expect(effortState.getWorkerHistory(ROOT).map((item) => item.id)).toEqual(["copywriter:call_a"]);
  });

  it.each([
    ["a later turn of the reused child", row(`copywriter:${CHILD}`, 60, 80)],
    ["a turn after a cancelled run without an end", row(`copywriter:${CHILD}`, 60, 80)],
    ["another role", row(`art-director:${CHILD}`, 0, 10)],
    ["a tracked row with its own task", row(`copywriter:${CHILD}`, 0, 10, { taskSummary: "Captions" })],
    ["another child", row("copywriter:ses_other", 0, 10, { childSessionID: "ses_other" })],
  ])("keeps %s", async (name, other) => {
    const rich = row("copywriter:call_a", 0, 10, { taskSummary: "Hooks" });
    if (name.includes("cancelled")) Object.assign(rich, { status: "cancelled", endedAt: undefined });
    const effortState = await hydrated([rich, other]);
    expect(effortState.getWorkerHistory(ROOT)).toHaveLength(2);
  });
});

const LABEL = "No brand-guardian QA yet for 8 file(s) from motion-designer";
const advisory = (extra: Partial<ActivityEntryInput> = {}): ActivityEntryInput => ({
  kind: "qa", roleId: "motion-designer", status: "pending", label: LABEL, ...extra,
});
const delegated = (roleId: string): ActivityEntryInput => ({
  kind: "delegation", roleId, status: "running", label: `Delegated to ${roleId}`,
});
const advisoriesAfter = (...entries: ActivityEntryInput[]): number => {
  const tracker = new WorkerActivityTracker();
  for (const entry of entries) tracker.record(ROOT, entry);
  return tracker.getActivity(ROOT).filter((entry) => entry.kind === "qa").length;
};

describe("pending QA advisories", () => {
  it("records one advisory for a run reported twice", () => {
    expect(advisoriesAfter(advisory(), advisory())).toBe(1);
    expect(advisoriesAfter(advisory({ workerId: "motion-designer:call_a" }), advisory())).toBe(1);
  });

  it("keeps advisories of distinct runs", () => {
    expect(advisoriesAfter(advisory(), delegated("brand-guardian"), advisory())).toBe(2);
    expect(advisoriesAfter(advisory(), delegated("motion-designer"), advisory())).toBe(2);
    expect(advisoriesAfter(
      advisory({ workerId: "motion-designer:call_a" }), advisory({ workerId: "motion-designer:call_b" }),
    )).toBe(2);
    expect(advisoriesAfter(advisory(), advisory({ label: LABEL.replace("8", "2") }))).toBe(2);
    expect(advisoriesAfter(advisory({ status: "warning" }), advisory({ status: "warning" }))).toBe(2);
  });

  it("collapses a persisted duplicate on reload", async () => {
    const effortState = await hydrated([], [advisory({ id: "a" }), advisory({ id: "b" })]);
    expect(effortState.getActivity(ROOT).map((entry) => entry.id)).toEqual(["a"]);
  });
});
