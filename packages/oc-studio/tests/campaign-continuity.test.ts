import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CampaignContinuity, verifyBackgroundClaimReceipt } from "../src/campaign-continuity.js";
import type { SessionProbe } from "../src/campaign-continuity.js";
import {
  CAMPAIGN_ENTRY_KEY, CAMPAIGN_NOTE_MAX_BYTES, buildCampaignNote, emptyRecord,
} from "../src/campaign-continuity-entry.js";
import { createDefaultConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createStudioRuntime } from "../src/studio-runtime-wiring.js";

const ROOT = "ses_root";
const KEY = `oc-studio:continuity:v1:${ROOT}`;

function fakeHost() {
  const data = new Map<string, unknown>();
  const notes = new Map<string, unknown>();
  const counts = { set: 0, put: 0, remove: 0, inFlight: 0, maxInFlight: 0 };
  let failReads = false;
  const storage = {
    get: async (key: string) => {
      if (failReads) throw new Error("read failed");
      return structuredClone(data.get(key));
    },
    set: async (key: string, value: unknown) => {
      counts.set += 1;
      data.set(key, structuredClone(value));
    },
    remove: async (key: string) => {
      data.delete(key);
    },
  };
  const entry = {
    put: async (input: { sessionID: string; key: string; value: unknown }) => {
      counts.put += 1;
      counts.inFlight += 1;
      counts.maxInFlight = Math.max(counts.maxInFlight, counts.inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      notes.set(`${input.sessionID}:${input.key}`, structuredClone(input.value));
      counts.inFlight -= 1;
    },
    remove: async (input: { sessionID: string; key: string }) => {
      counts.remove += 1;
      notes.delete(`${input.sessionID}:${input.key}`);
    },
  };
  const create = () => new CampaignContinuity({ storage, entry: () => entry, probeTimeoutMs: 20 });
  const note = (root = ROOT) => notes.get(`${root}:${CAMPAIGN_ENTRY_KEY}`) as Record<string, any> | undefined;
  return { data, notes, counts, create, note, storage, failReads: (value: boolean) => { failReads = value; } };
}

const worker = (child: string, agent = "art-director") => ({
  childSessionID: child, agent, workerKey: agent, taskSummary: `task ${child}`,
});

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("campaign ledger persistence", () => {
  it("persists under the per-root key and hydrates after a reload", async () => {
    const host = fakeHost();
    const first = host.create();
    await first.setActiveProject(ROOT, "projects/2026-12-26-launch/");
    await first.setCouncil(ROOT, "council-1");
    await first.workerStarted(ROOT, worker("child-1"));
    await first.addVerifiedDeliverables(ROOT, [{ path: "projects/a/x.png", agent: "art-director", sizeBytes: 3 }]);
    await first.setInterruptStamp(ROOT, "art-director", 7);
    await first.setFallbackState(ROOT, { active: true, activeModel: "p/m" });
    await first.dispose({ preserveEntries: true });
    expect(host.data.has(KEY)).toBe(true);

    const second = host.create();
    const record = (await second.getRecord(ROOT))!;
    expect(record).toMatchObject({
      rootSessionID: ROOT,
      activeProject: "projects/2026-12-26-launch/",
      councilId: "council-1",
      interruptStamps: { "art-director": 7 },
      fallbackState: { active: true, activeModel: "p/m" },
    });
    expect(record.activeWorkers.map((entry) => entry.childSessionID)).toEqual(["child-1"]);
    expect(await second.activeRoots()).toEqual([ROOT]);
    expect(await second.getSnapshot(ROOT)).toEqual({
      activeProject: "projects/2026-12-26-launch/",
      verifiedCount: 1,
      interruptedCount: 0,
      verifiedDeliverables: [
        { path: "projects/a/x.png", agent: "art-director", sizeBytes: 3, verifiedAt: expect.any(String) },
      ],
      fallbackState: { active: true, activeModel: "p/m" },
    });
  });

  it("does not overwrite stored state while storage cannot be read", async () => {
    const host = fakeHost();
    const first = host.create();
    await first.setCouncil(ROOT, "council-1");
    await first.flush();
    const second = host.create();
    host.failReads(true);
    await second.setActiveProject(ROOT, "projects/b/");
    await second.flush();
    expect(host.data.get(KEY)).toMatchObject({ councilId: "council-1" });
    host.failReads(false);
    await second.workerStarted(ROOT, worker("child-1"));
    await second.flush();
    expect(host.data.get(KEY)).toMatchObject({ councilId: "council-1", activeProject: "projects/b/" });
  });

  it("bounds every list and the root index", async () => {
    const host = fakeHost();
    const ledger = host.create();
    for (let i = 0; i < 20; i += 1) await ledger.workerStarted(ROOT, worker(`c${i}`));
    for (let i = 0; i < 10; i += 1) await ledger.workerInterrupted(ROOT, `c${i + 10}`, "stalled", ["a.png"]);
    for (let i = 0; i < 30; i += 1) {
      await ledger.addVerifiedDeliverables(ROOT, [{ path: `f${i}.png`, agent: "art-director" }]);
    }
    await ledger.addVerifiedDeliverables(ROOT, [{ path: "f29.png", agent: "motion-designer" }]);
    const record = (await ledger.getRecord(ROOT))!;
    expect(record.activeWorkers.length).toBeLessThanOrEqual(16);
    expect(record.interruptedWorkers).toHaveLength(8);
    expect(record.verifiedDeliverables).toHaveLength(24);
    expect(record.verifiedDeliverables.filter((item) => item.path === "f29.png")).toEqual([
      expect.objectContaining({ agent: "motion-designer" }),
    ]);
    for (let i = 0; i < 40; i += 1) await ledger.setCouncil(`root-${i}`, "council");
    await ledger.flush();
    expect(await ledger.activeRoots()).toHaveLength(32);
    expect(host.data.has(KEY)).toBe(false);
    expect([...host.data.keys()].filter((key) => key.startsWith("oc-studio:continuity:v1:"))).toHaveLength(32);
  });
});

describe("campaign council in the live wiring", () => {
  it("keeps the ideation council when a critique seat starts", async () => {
    const host = fakeHost();
    const effortState = new EffortStateManager();
    const runtime = createStudioRuntime({
      ctx: { session: { get: async () => ({}) } },
      getConfig: createDefaultConfig,
      effortState,
      storage: host.storage,
      workspaceDir: tmpdir(),
      cooldowns: {}, hardware: {},
      getModelCatalog: async () => [],
      signal: new AbortController().signal,
      emitWorker: async () => undefined,
    } as unknown as Parameters<typeof createStudioRuntime>[0]);
    const seat = async (id: string, councilId: string, seatRound: "ideation" | "critique") => {
      effortState.upsertWorkerDetail(ROOT, {
        id, roleId: "creative-lab-seat", status: "running", childSessionID: `child-${id}`, councilId, seatRound,
      });
      await runtime.onWorkerChange({ sessionID: ROOT, workerId: id, status: "running" } as never);
    };
    await seat("one", "council-ideation", "ideation");
    await seat("two", "council-review", "critique");
    await runtime.dispose();
    expect(host.data.get(KEY)).toMatchObject({
      councilId: "council-ideation",
      activeWorkers: [{ councilId: "council-ideation" }, { councilId: "council-review" }],
    });
  });
});

describe("startup and reconnect reconciliation", () => {
  it("re-adopts running children, settles completed ones and marks deleted ones interrupted", async () => {
    const host = fakeHost();
    const first = host.create();
    for (const child of ["running", "idle", "gone", "deleted", "flaky", "hung", "vague"]) {
      await first.workerStarted(ROOT, worker(child));
    }
    await first.dispose({ preserveEntries: true });

    const getSession: SessionProbe = async (id) => {
      if (id === "running") return { id, status: "running" };
      if (id === "idle") return { id, status: "idle" };
      if (id === "deleted") return { id, deleted: true };
      if (id === "flaky") throw new Error("offline");
      if (id === "hung") return new Promise(() => {});
      if (id === "vague") return { id };
      return undefined;
    };
    const readopted: string[] = [];
    const settled: Array<[string, string]> = [];
    const second = host.create();
    const results = await second.reconcileActiveWorkers(getSession, {
      onReadoptedWorker: (entry) => { readopted.push(entry.childSessionID); },
      onSettledWorker: (entry, outcome) => { settled.push([entry.childSessionID, outcome]); },
    });
    expect(results).toHaveLength(1);
    expect(readopted).toEqual(["running"]);
    expect(settled.sort()).toEqual([["deleted", "interrupted"], ["gone", "interrupted"], ["idle", "completed"]]);
    const record = (await second.getRecord(ROOT))!;
    // Unknown probe outcomes keep the worker: a transient error must not discard live work.
    expect(record.activeWorkers.map((entry) => entry.childSessionID).sort())
      .toEqual(["flaky", "hung", "running", "vague"]);
    expect(record.interruptedWorkers.map((entry) => entry.childSessionID).sort()).toEqual(["deleted", "gone"]);
    expect((await second.getSnapshot(ROOT))?.reconciledAt).toEqual(expect.any(String));

    // A settled worker is never reported again.
    settled.length = 0;
    await second.reconcileRoot(ROOT, getSession, { onSettledWorker: (entry, outcome) => { settled.push([entry.childSessionID, outcome]); } });
    expect(settled).toEqual([]);
  });

  it("shares one pass between concurrent reconciliations", async () => {
    const host = fakeHost();
    const ledger = host.create();
    await ledger.workerStarted(ROOT, worker("done"));
    let settled = 0;
    const handlers = { onSettledWorker: () => { settled += 1; } };
    const getSession: SessionProbe = async (id) => ({ id, active: false });
    await Promise.all([
      ledger.reconcileRoot(ROOT, getSession, handlers),
      ledger.reconcileRoot(ROOT, getSession, handlers),
    ]);
    expect(settled).toBe(1);
  });
});

describe("disconnected and unreadable workers", () => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 40));

  it("keeps a notice for a worker that completed while disconnected", async () => {
    const host = fakeHost();
    const ledger = host.create();
    await ledger.workerStarted(ROOT, { ...worker("done"), producedFiles: ["projects/a/x.png"] });
    await ledger.reconcileRoot(ROOT, async (id) => ({ id, status: "completed" }));
    await ledger.flush();
    const notice = expect.objectContaining({
      childSessionID: "done",
      reason: "completed while disconnected; inspect its output before relaunching",
      producedFiles: ["projects/a/x.png"],
    });
    expect((await ledger.getRecord(ROOT))!.completedWorkers).toEqual([notice]);
    expect((await ledger.getRecord(ROOT))!.interruptedWorkers).toEqual([]);
    expect(host.note()!.completedWorkers).toHaveLength(1);
    expect((await host.create().getRecord(ROOT))!.completedWorkers).toHaveLength(1);
  });

  const unreadable = (retryDelaysMs: number[]) => {
    const host = fakeHost();
    const ledger = new CampaignContinuity({ storage: {
      get: async (key) => host.data.get(key), set: async (key, value) => void host.data.set(key, value),
      remove: async (key) => void host.data.delete(key),
    }, entry: () => undefined, retryDelaysMs });
    const probes = { count: 0 };
    const getSession: SessionProbe = async () => {
      probes.count += 1;
      throw new Error("offline");
    };
    return { ledger, probes, getSession };
  };

  it("re-probes an unknown worker twice, then reports it for checking", async () => {
    const env = unreadable([1, 2]);
    await env.ledger.workerStarted(ROOT, worker("flaky"));
    await env.ledger.reconcileRoot(ROOT, env.getSession);
    await pause();
    expect(env.probes.count).toBe(3);
    const record = (await env.ledger.getRecord(ROOT))!;
    expect(record.activeWorkers).toEqual([]);
    expect(record.interruptedWorkers).toEqual([
      expect.objectContaining({ childSessionID: "flaky", reason: "status unknown; check before relaunching" }),
    ]);
  });

  it("cancels the pending re-probe on dispose", async () => {
    const env = unreadable([10, 10]);
    await env.ledger.workerStarted(ROOT, worker("flaky"));
    await env.ledger.reconcileRoot(ROOT, env.getSession);
    await env.ledger.dispose({ preserveEntries: true });
    await pause();
    expect(env.probes.count).toBe(1);
  });

  it("strips bidi and format characters from stored text", async () => {
    const ledger = fakeHost().create();
    await ledger.workerStarted(ROOT, { ...worker("c"), taskSummary: "safe\u202Egnp.\u200Bexe" });
    expect((await ledger.getRecord(ROOT))!.activeWorkers[0]!.taskSummary).not.toMatch(/\p{Cf}/u);
  });
});

describe("campaign instructions entry", () => {
  it("is absent without campaign state and only rewritten on transitions", async () => {
    const host = fakeHost();
    const ledger = host.create();
    await ledger.setInterruptStamp(ROOT, "art-director", 1);
    await ledger.setFallbackState(ROOT, { active: true });
    await ledger.flush();
    expect(host.counts.put).toBe(0);
    await ledger.setActiveProject(ROOT, "projects/a/");
    await ledger.flush();
    const puts = host.counts.put;
    const sets = host.counts.set;
    await ledger.setActiveProject(ROOT, "projects/a/");
    await ledger.setInterruptStamp(ROOT, "art-director", 2);
    await ledger.flush();
    expect(host.counts.put).toBe(puts);
    expect(host.counts.set).toBe(sets + 1);
    await ledger.setActiveProject(ROOT, undefined);
    await ledger.flush();
    expect(host.note()).toBeUndefined();
  });

  it("stays within 2 KiB, deterministic, with at most one put in flight", async () => {
    const host = fakeHost();
    const ledger = host.create();
    const long = "ş".repeat(400);
    await ledger.setActiveProject(ROOT, `projects/${long}/`);
    await ledger.setCouncil(ROOT, "council-1");
    await Promise.all([
      ...Array.from({ length: 16 }, (_, i) => ledger.workerStarted(ROOT, { ...worker(`c${i}`), taskSummary: long })),
      ...Array.from({ length: 24 }, (_, i) =>
        ledger.addVerifiedDeliverables(ROOT, [{ path: `projects/${long}/${i}.png`, agent: "art-director" }])),
    ]);
    await ledger.flush();
    const note = host.note()!;
    expect(Buffer.byteLength(JSON.stringify(note), "utf8")).toBeLessThanOrEqual(CAMPAIGN_NOTE_MAX_BYTES);
    expect(note).toMatchObject({ kind: "campaign-continuity", councilId: "council-1" });
    expect(host.counts.maxInFlight).toBe(1);

    // Survives compaction and reload: the host replays the same entry, and reconcile rewrites identical bytes.
    await ledger.dispose({ preserveEntries: true });
    const before = JSON.stringify(note);
    await host.create().reconcileRoot(ROOT, async (id) => ({ id, status: "running" }));
    expect(JSON.stringify(host.note())).toBe(before);
  });

  it("keeps the newest worker notices beside recent verified deliverables", () => {
    const notices = (prefix: string) => Array.from({ length: 8 }, (_, i) => ({
      childSessionID: `${prefix}-${i}`, agent: "art-director", reason: "r".repeat(80),
      producedFiles: [`projects/a/sources/${prefix}-${i}.svg`], recordedAt: "",
    }));
    const paths = Array.from({ length: 24 }, (_, i) =>
      `projects/2026-12-27-spring-campaign/deliverables/story-artwork-final-${String(i).padStart(2, "0")}.png`);
    const note = buildCampaignNote({
      ...emptyRecord(ROOT),
      verifiedDeliverables: paths.map((path) => ({ path, agent: "art-director", verifiedAt: "" })),
      interruptedWorkers: notices("interrupted"),
      completedWorkers: notices("completed"),
    })!;
    const ids = (key: string) => (note[key] as { childSessionID: string }[]).map((item) => item.childSessionID);
    const verified = note.verifiedDeliverables as string[];
    expect(Buffer.byteLength(JSON.stringify(note), "utf8")).toBeLessThanOrEqual(CAMPAIGN_NOTE_MAX_BYTES);
    expect(ids("interruptedWorkers")).toEqual(["interrupted-6", "interrupted-7"]);
    expect(ids("completedWorkers")).toEqual(["completed-6", "completed-7"]);
    expect(verified.length).toBeGreaterThanOrEqual(12);
    expect(verified).toEqual(paths.slice(-verified.length));
  });

  it("keeps running children when the Director fails terminally", async () => {
    const host = fakeHost();
    const ledger = host.create();
    await ledger.workerStarted(ROOT, worker("c1"));
    await ledger.workerStarted(ROOT, worker("c2", "motion-designer"));
    await ledger.recordDirectorFailure(ROOT, { failureClass: "quota", summary: "provider usage quota is exhausted" });
    await ledger.flush();
    const puts = host.counts.put;
    await ledger.recordDirectorFailure(ROOT, { failureClass: "quota", summary: "provider usage quota is exhausted" });
    await ledger.flush();
    expect(host.counts.put).toBe(puts);
    const record = (await ledger.getRecord(ROOT))!;
    expect(record.activeWorkers).toHaveLength(2);
    expect(record.directorFailure).toMatchObject({ failureClass: "quota", activeWorkerCount: 2 });
    expect(host.note()).toMatchObject({ directorFailure: { failureClass: "quota", activeWorkerCount: 2 } });
    await ledger.clearDirectorFailure(ROOT);
    await ledger.flush();
    expect(host.note()).not.toHaveProperty("directorFailure");
  });

  it("preserves entries on reload and removes everything when the session is deleted", async () => {
    const host = fakeHost();
    const first = host.create();
    await first.setCouncil(ROOT, "council-1");
    await first.dispose({ preserveEntries: true });
    expect(host.note()).toBeDefined();
    expect(host.data.has(KEY)).toBe(true);
    expect(host.counts.remove).toBe(0);

    const second = host.create();
    const pending = second.setActiveProject(ROOT, "projects/a/");
    await second.forgetSession(ROOT);
    await pending;
    // A late event must not recreate a deleted campaign.
    await second.setCouncil(ROOT, "council-2");
    await second.flush();
    expect(host.note()).toBeUndefined();
    expect(host.data.has(KEY)).toBe(false);
    expect(await second.activeRoots()).toEqual([]);
  });
});

describe("background claim receipt", () => {
  it("verifies real files and blocks missing, empty and symlink-escaping claims", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-continuity-"));
    dirs.push(dir);
    const workspaceDir = join(dir, "workspace");
    mkdirSync(join(workspaceDir, "projects/a"), { recursive: true });
    writeFileSync(join(workspaceDir, "projects/a/hero.png"), "png");
    writeFileSync(join(workspaceDir, "projects/a/extra.svg"), "<svg/>");
    writeFileSync(join(workspaceDir, "projects/a/input.md"), "brief");
    writeFileSync(join(workspaceDir, "projects/a/empty.png"), "");
    writeFileSync(join(dir, "secret.png"), "secret");
    symlinkSync(join(dir, "secret.png"), join(workspaceDir, "projects/a/leak.png"));
    const finalText = [
      "Used `projects/a/input.md`.",
      "Produced files:",
      "- projects/a/hero.png",
      "- projects/a/empty.png",
      "- projects/a/leak.png",
      "- projects/a/nope.png",
    ].join("\n");
    const roles = { "art-director": {} };

    const receipt = await verifyBackgroundClaimReceipt({
      finalText, workspaceDir, agent: "art-director", roles, producedFiles: ["projects/a/extra.svg"],
    });
    expect(receipt.verifiedPaths).toEqual([
      { path: "projects/a/hero.png", sizeBytes: 3 },
      { path: "projects/a/extra.svg", sizeBytes: 6 },
    ]);
    expect(receipt.missingPaths.sort())
      .toEqual(["projects/a/empty.png", "projects/a/leak.png", "projects/a/nope.png"]);
    expect(await verifyBackgroundClaimReceipt({ finalText, workspaceDir, agent: "build", roles }))
      .toEqual({ verifiedPaths: [], missingPaths: [] });
  });
});

describe("campaign detail arrays and resolved alerts", () => {
  const clocked = () => {
    let now = 1_000_000;
    const ledger = new CampaignContinuity({ now: () => now });
    return { ledger, tick: () => (now += 1_000), iso: () => new Date(now).toISOString() };
  };

  it("exposes copies of the bounded deliverable and worker lists", async () => {
    const { ledger } = clocked();
    await ledger.addVerifiedDeliverables(ROOT, [{ path: "a.png", agent: "art-director", sizeBytes: 3 }]);
    await ledger.workerStarted(ROOT, worker("child-1"));
    await ledger.workerInterrupted(ROOT, "child-1", "stalled", ["b.png"]);
    const snapshot = (await ledger.getSnapshot(ROOT))!;
    expect(snapshot.verifiedDeliverables).toEqual([
      { path: "a.png", agent: "art-director", sizeBytes: 3, verifiedAt: expect.any(String) },
    ]);
    expect(snapshot.interruptedWorkers).toEqual([{
      childSessionID: "child-1", agent: "art-director", reason: "stalled",
      producedFiles: ["b.png"], recordedAt: expect.any(String),
    }]);
    expect(snapshot).not.toHaveProperty("completedWorkers");
    snapshot.interruptedWorkers![0]!.producedFiles.push("mutated");
    expect((await ledger.getRecord(ROOT))!.interruptedWorkers[0]!.producedFiles).toEqual(["b.png"]);
  });

  it("drops an agent's older alerts once a worker started after them succeeds", async () => {
    const { ledger, tick, iso } = clocked();
    await ledger.workerStarted(ROOT, worker("old"));
    await ledger.workerStarted(ROOT, worker("other", "copywriter"));
    await ledger.workerStarted(ROOT, { ...worker("parallel"), startedAt: iso() });
    tick();
    await ledger.workerInterrupted(ROOT, "old", "stalled");
    await ledger.workerInterrupted(ROOT, "other", "stalled");

    // A sibling that was already running says nothing about the interrupted work.
    await ledger.workerSettled(ROOT, "parallel");
    expect((await ledger.getSnapshot(ROOT))!.interruptedCount).toBe(2);

    tick();
    await ledger.workerStarted(ROOT, worker("retry"));
    await ledger.workerSettled(ROOT, "retry");
    expect((await ledger.getSnapshot(ROOT))!.interruptedWorkers!.map((item) => item.agent)).toEqual(["copywriter"]);
  });

  it("lets a successful Director turn supersede the interruptions that preceded it", async () => {
    const { ledger, tick } = clocked();
    await ledger.workerStarted(ROOT, worker("early"));
    await ledger.workerStarted(ROOT, worker("late", "copywriter"));
    await ledger.workerInterrupted(ROOT, "early", "stalled");
    const turnStarted = tick();
    tick();
    await ledger.workerInterrupted(ROOT, "late", "stalled");
    await ledger.clearDirectorFailure(ROOT, turnStarted);
    expect((await ledger.getSnapshot(ROOT))!.interruptedWorkers!.map((item) => item.childSessionID)).toEqual(["late"]);
  });

  it("drops a resolved disconnected completion notice too", async () => {
    const { ledger, tick } = clocked();
    await ledger.workerStarted(ROOT, worker("gone"));
    await ledger.reconcileRoot(ROOT, async () => ({ status: "completed" }));
    expect((await ledger.getSnapshot(ROOT))!.completedWorkers).toHaveLength(1);
    tick();
    await ledger.workerStarted(ROOT, worker("fresh"));
    await ledger.workerSettled(ROOT, "fresh");
    expect(await ledger.getSnapshot(ROOT)).not.toHaveProperty("completedWorkers");
  });
});
