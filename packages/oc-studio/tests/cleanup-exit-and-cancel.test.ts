/** Exit-time reclamation of finished scratch, and preservation of cancelled or failed work. */
import { existsSync } from "node:fs";
import { relative, sep } from "node:path";
import type { Plugin } from "@opencode/plugin";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAutoCloser } from "../src/cleanup/cleanup-auto-closer.js";
import { createCleanupEngine } from "../src/cleanup/cleanup-engine.js";
import type { CleanupEngine } from "../src/cleanup/cleanup-engine.js";
import { cleanupStorageKey, createProvenanceStore } from "../src/cleanup/cleanup-provenance.js";
import { createScratchTracker, registerScratchRoot } from "../src/cleanup/cleanup-scratch.js";
import { createDefaultConfig } from "../src/config.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import { sessionProbe } from "../src/watchdog/session-probe.js";
import { makeWorkspace, memoryStorage, removeWorkspaces, setup, write } from "./cleanup-auto-close-fixtures.js";

afterEach(() => {
  vi.restoreAllMocks();
  removeWorkspaces();
});

const DAY = 86_400_000;
const settleEvents = () => new Promise<void>((done) => setTimeout(done, 100));

type Hook = (event: Record<string, unknown>) => Promise<void> | void;

/** The real plugin on a minimal host, with child reuse, the idle hook and a storage that can hang. */
async function host() {
  const { workspace, project } = makeWorkspace();
  write(project, "deliverables/final.png");
  const hooks = new Map<string, Hook>();
  const agents = new Map<string, Record<string, unknown>>();
  const memory = memoryStorage();
  const state = { hang: false };
  const storage = {
    ...memory,
    get: (key: string) =>
      state.hang && key.startsWith("cleanup:v1:") ? new Promise<never>(() => undefined) : memory.get(key),
  };
  const queue: Array<{ type: string; data: unknown }> = [];
  let wake: (() => void) | undefined;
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
    storage,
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
    session: {
      hook: hook("session"),
      get: async ({ sessionID }: { sessionID: string }) => ({
        id: sessionID, location: { directory: workspace },
        ...(sessionID === "root" ? { agent: "creative-director" } : { agent: "art-director", parentID: "root" }),
      }),
    },
    model: { list: async () => [] },
    rpc: { register: async () => ({ ...registration, events: { emit: async () => undefined } }) },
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
  const emit = (type: string, sessionID: string) => {
    queue.push({ type, data: { sessionID } });
    wake?.();
  };
  const delegate = async (id: string, how: { background?: boolean; reuse?: string } = {}) => {
    const event = {
      tool: "oc_delegate", sessionID: "root", agent: "creative-director", id,
      input: {
        agent: "art-director", description: "visuals", prompt: "Edit projects/p1 assets",
        ...(how.reuse ? { sessionID: how.reuse } : {}),
      } as Record<string, unknown>,
    };
    await hooks.get("tool:execute.before")!(event);
    const callDir = /\.oc-work\/call-[a-f0-9]{16}/.exec(String(event.input.prompt))![0];
    const temp = write(project, `${callDir}/tmp.txt`);
    await hooks.get("tool:execute.after")!({
      ...event, status: "completed",
      result: {
        content: "done", output: "done",
        metadata: { sessionID: how.reuse ?? `child-${id}`, status: how.background ? "running" : "completed" },
      },
    });
    return temp;
  };
  const idle = (background: Array<{ kind: string; shellID?: string }> = []) =>
    hooks.get("session:experimental.idle")!({ sessionID: "root", background });
  return { workspace, project, storage, state, emit, delegate, idle, dispose };
}

/** A root bound to `child` whose terminal event was lost, as seen by a restarted plugin with the real probe. */
async function lostEnd(info: Record<string, unknown>) {
  const { workspace, project } = makeWorkspace();
  const store = createProvenanceStore(memoryStorage());
  const root = (await registerScratchRoot(store, { workspaceRoot: workspace, projectId: "p1", childSessionId: "child" }))!;
  const ctx = { session: { get: async () => ({ id: "child", ...info }) } } as unknown as Plugin.Context;
  const tracker = createScratchTracker({ store, ctx, probe: sessionProbe(ctx) });
  const clock = { now: Date.now() };
  const engine = createCleanupEngine({
    store, getActivity: () => undefined, settleStale: (path) => tracker.settleStale(path), minAgeMs: 0,
    now: () => clock.now,
  });
  const rel = `.oc-work/${root.callId}/left.txt`;
  const file = write(project, rel);
  const recorded = async () => {
    const read = await store.read(project);
    return read.status === "ok" ? read.record.roots[0]! : undefined;
  };
  return { workspace, engine, clock, rel, file, recorded };
}

/** Runs `plan`, `apply` and a late `purge`; the file must be listed for review and never leave its place. */
async function expectReportOnly(
  env: { workspace: string; engine: CleanupEngine; clock: { now: number }; rel: string; file: string },
) {
  const plan = await env.engine.plan(env.workspace, "p1");
  expect(plan.candidates.find((item) => item.path === env.rel)?.class).toBe("REVIEW");
  expect((await env.engine.apply(env.workspace, "p1", plan.planId)).quarantinedCount).toBe(0);
  env.clock.now += 8 * DAY;
  const late = await env.engine.plan(env.workspace, "p1");
  expect((await env.engine.purge(env.workspace, "p1", late.planId)).purgedCount).toBe(0);
  expect(existsSync(env.file)).toBe(true);
}

describe("a lost terminal event never makes unfinished work disposable", () => {
  it.each([
    [{ outcome: "failed" }, "failed"],
    [{ status: "error" }, "failed"],
    [{ outcome: "interrupted" }, "interrupted"],
    [{ status: "cancelled" }, "interrupted"],
    [{ status: "aborted" }, "interrupted"],
  ])("records the outcome of a child the host reports as %j", async (info, outcome) => {
    const env = await lostEnd(info);
    await expectReportOnly(env);
    expect(await env.recorded()).toMatchObject({ state: "terminal", childOutcome: outcome });
  });

  it.each([{ status: "idle" }, { status: "mystery" }, { active: false }, {}])(
    "orphans a child without an explicit completion, reported as %j",
    async (info) => {
      const env = await lostEnd(info);
      await expectReportOnly(env);
      expect((await env.recorded())?.state).toBe("orphaned");
    },
  );

  it("still reclaims a child the host reports as succeeded", async () => {
    const env = await lostEnd({ outcome: "succeeded" });
    const plan = await env.engine.plan(env.workspace, "p1");
    expect(plan.counts.QUARANTINE).toBe(1);
    expect(await env.recorded()).toMatchObject({ state: "terminal", childOutcome: "completed" });
  });

  it("orphans the running root of a deleted session", async () => {
    const env = await host();
    const temp = await env.delegate("c1", { background: true });
    env.emit("session.deleted", "child-c1");
    await settleEvents();

    const store = createProvenanceStore(env.storage);
    const engine = createCleanupEngine({ store, getActivity: () => undefined, minAgeMs: 0 });
    const rel = relative(env.project, temp).split(sep).join("/");
    await expectReportOnly({ workspace: env.workspace, engine, clock: { now: 0 }, rel, file: temp });
    const read = await store.read(env.project);
    expect(read.status === "ok" && read.record.roots[0]!.state).toBe("orphaned");
    await env.dispose();
  });

  it("keeps the root of a child deleted before it was bound", async () => {
    const env = await setup({ minAgeMs: 0 });
    const planned = (await env.scratch.prepare("root", "projects/p1"))!;
    const created = env.scratch.create(planned)!;
    await env.scratch.commit(created, "root", "call-2");
    const rel = `.oc-work/${created.callId}/left.txt`;
    const file = write(env.project, rel);

    await env.scratch.childDeleted("late-child");
    await env.scratch.settle("root", "call-2", { prompt: planned.line, childSessionId: "late-child", running: true });

    const plan = await env.engine.plan(env.workspace, "p1");
    expect(plan.candidates.find((item) => item.path === rel)?.class).toBe("REVIEW");
    expect(existsSync(file)).toBe(true);
  });
});

describe("quarantine of a root sealed afterwards", () => {
  it("is not purged and can still be restored", async () => {
    const env = await setup({ minAgeMs: 0 });
    const file = write(env.project, `${env.scratchRel}/tmp.txt`);
    const first = await env.engine.plan(env.workspace, "p1");
    const applied = await env.engine.apply(env.workspace, "p1", first.planId);
    await env.store.update(env.project, (record) => {
      record.roots[0]!.state = "orphaned";
    });
    env.clock.now += 8 * DAY;
    const late = await env.engine.plan(env.workspace, "p1");

    const purged = await env.engine.purge(env.workspace, "p1", late.planId);

    expect(purged).toMatchObject({ purgedCount: 0, skipped: [{ reason: "no confirmed owner" }] });
    const restored = await env.engine.restore(env.workspace, "p1", applied.quarantine[0]!.quarantineId);
    expect(restored).toMatchObject({ restored: true });
    expect(existsSync(file)).toBe(true);
  });
});

describe("cancelled work survives a later successful turn", () => {
  it("keeps the interrupted root of a child that is reused and completes", async () => {
    const env = await host();
    const cancelled = await env.delegate("c1", { background: true });
    env.emit("session.execution.interrupted", "child-c1");
    env.emit("session.execution.interrupted", "root");
    await settleEvents();

    const done = await env.delegate("c2", { reuse: "child-c1" });
    env.emit("session.execution.started", "child-c1");
    env.emit("session.execution.succeeded", "child-c1");
    env.emit("session.execution.succeeded", "root");

    await expect.poll(() => existsSync(done)).toBe(false);
    await settleEvents();
    expect(existsSync(cancelled)).toBe(true);
    await env.dispose();
  });

  it("keeps the files of an interrupted child while another child's are reclaimed", async () => {
    const env = await host();
    const cancelled = await env.delegate("c1", { background: true });
    env.emit("session.execution.interrupted", "child-c1");
    env.emit("session.execution.interrupted", "root");
    await settleEvents();

    const done = await env.delegate("c2");
    env.emit("session.execution.succeeded", "root");

    await expect.poll(() => existsSync(done)).toBe(false);
    expect(existsSync(cancelled)).toBe(true);
    await env.dispose();
  });

  it.each(["failed", "interrupted"] as const)("never changes a %s root again", async (outcome) => {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    await env.scratch.childEnded("child-call-1", outcome);
    await env.scratch.childStarted("child-call-1");
    await env.scratch.childEnded("child-call-1", "completed");

    const read = await env.store.read(env.project);
    expect(read.status === "ok" && read.record.roots[0]).toMatchObject({ state: "terminal", childOutcome: outcome });
    expect(await env.close("root")).toMatchObject({ ran: true, reclaimedCount: 0 });
    expect(existsSync(temp)).toBe(true);
  });

  it("seals the unfinished roots of a child and leaves its completed ones", async () => {
    const env = await setup();
    await env.launch("call-2", { running: true });
    await env.scratch.bindCall("root", "call-2", "child-call-1");
    await env.store.update(env.project, (record) => {
      record.roots[1]!.childSessionId = "child-call-1";
    });

    await env.scratch.sealChild("child-call-1");

    const read = await env.store.read(env.project);
    expect(read.status === "ok" && read.record.roots.map((root) => root.state)).toEqual(["terminal", "orphaned"]);
  });

  it.each(["oc_delegate", "subagent"])("seals a reused child before a %s call returns", async (tool) => {
    const sealed: string[] = [];
    const before = createBeforeExecuteHook({
      ctx: {
        session: {
          get: async ({ sessionID }) => ({
            id: sessionID,
            ...(sessionID === "root" ? { agent: "creative-director" } : { agent: "art-director", parentID: "root" }),
          }),
        },
      },
      config: createDefaultConfig(),
      effortState: new EffortStateManager(),
      scratch: {
        prepare: async () => undefined,
        create: () => undefined,
        commit: async () => false,
        settle: async () => undefined,
        sealChild: async (childID) => void sealed.push(childID),
      },
    });
    await before({
      tool, sessionID: "root", agent: "creative-director", id: "c1",
      input: { agent: "art-director", description: "revise", prompt: "Revise", sessionID: "child-1" },
    });
    expect(sealed).toEqual(["child-1"]);
  });
});

describe("manual cleanup never removes unfinished work", () => {
  it("lists failed and interrupted roots for review and leaves them in place", async () => {
    const env = await setup({ minAgeMs: 0 });
    const done = write(env.project, `${env.scratchRel}/tmp.txt`);
    const rels = [
      `${await env.launch("call-2", { outcome: "failed" })}/tmp.txt`,
      `${await env.launch("call-3", { outcome: "interrupted" })}/tmp.txt`,
    ];
    const kept = rels.map((rel) => write(env.project, rel));

    const plan = await env.engine.plan(env.workspace, "p1");
    for (const rel of rels) expect(plan.candidates.find((item) => item.path === rel)?.class).toBe("REVIEW");
    expect((await env.engine.apply(env.workspace, "p1", plan.planId)).quarantinedCount).toBe(1);
    expect(existsSync(done)).toBe(false);
    for (const file of kept) expect(existsSync(file)).toBe(true);
  });

  it.each(["failed", "interrupted"] as const)("does not purge the quarantine of a %s root", async (outcome) => {
    const env = await setup({ minAgeMs: 0 });
    write(env.project, `${env.scratchRel}/tmp.txt`);
    const first = await env.engine.plan(env.workspace, "p1");
    await env.engine.apply(env.workspace, "p1", first.planId);
    await env.store.update(env.project, (record) => {
      record.roots[0]!.childOutcome = outcome;
    });
    env.clock.now += 8 * DAY;
    const late = await env.engine.plan(env.workspace, "p1");

    const purged = await env.engine.purge(env.workspace, "p1", late.planId);

    expect(purged).toMatchObject({ purgedCount: 0, reclaimedBytes: 0 });
    expect(purged.skipped).toHaveLength(1);
    const read = await env.store.read(env.project);
    expect(read.status === "ok" && read.record.roots[0]!.quarantineEntries).toHaveLength(1);
  });
});

describe("reclamation before an ephemeral process exits", () => {
  it("reclaims inside the idle hook, without any event", async () => {
    const env = await host();
    const temp = await env.delegate("c1");
    await env.idle();
    expect(existsSync(temp)).toBe(false);
    await env.dispose();
  });

  it.each(["subagent", "shell", "codemode"])("keeps everything while background %s work runs", async (kind) => {
    const env = await host();
    const temp = await env.delegate("c1");
    await env.idle([{ kind }]);
    expect(existsSync(temp)).toBe(true);
    await env.dispose();
  });

  it("finishes a close that started just before dispose", async () => {
    const env = await host();
    const temp = await env.delegate("c1");
    env.emit("session.execution.succeeded", "root");
    await new Promise((done) => setImmediate(done));
    await env.dispose();
    expect(existsSync(temp)).toBe(false);
  });

  it("neither fails the idle hook nor hangs dispose on a stuck close", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const env = await host();
    const temp = await env.delegate("c1");
    env.state.hang = true;
    const started = Date.now();

    await env.idle();
    const idled = Date.now() - started;
    await env.dispose();

    expect(idled).toBeGreaterThanOrEqual(1_500);
    expect(idled).toBeLessThan(4_000);
    expect(Date.now() - started).toBeLessThan(8_000);
    expect(existsSync(temp)).toBe(true);
  }, 15_000);
});

describe("blocked close diagnostics", () => {
  async function closeTwice(env: Awaited<ReturnType<typeof setup>>) {
    const closer = createAutoCloser({ scratch: env.scratch, engine: env.engine, isBusy: () => false });
    for (let turn = 0; turn < 2; turn += 1) {
      await closer.closeNow("root");
      closer.onTerminal("root", "completed");
      await closer.drain();
    }
  }

  it("keeps an undelivered preview quietly", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const env = await setup({ delivered: false });
    const preview = write(env.project, `${env.scratchRel}/preview.png`);

    await closeTwice(env);

    expect(existsSync(preview)).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs an unexpected blocker once, however often the close repeats", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    env.storage.data.set(cleanupStorageKey(env.project), { version: 1, roots: "x" });

    await closeTwice(env);

    expect(existsSync(temp)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("corrupt");
    expect(String(warn.mock.calls[0]![0]).length).toBeLessThanOrEqual(400);
  });
});
