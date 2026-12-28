import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig } from "../src/config.js";
import {
  assignCouncil,
  councilStorageKey,
  flushCouncils,
  getCouncils,
  hydrateCouncils,
} from "../src/creative-lab-council.js";
import { buildCreativeLabMeetings } from "../src/creative-lab-meetings.js";
import type { SeatRound } from "../src/creative-lab-seat.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createServerHandlers } from "../src/server-handlers.js";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T0 = Date.parse("2026-03-01T10:00:00.000Z");
const at = (minutes: number) => T0 + minutes * 60_000;
const iso = (minutes: number) => new Date(at(minutes)).toISOString();
let seatCount = 0;

interface LaunchOptions {
  minute?: number;
  round?: SeatRound;
  prompt?: string;
  session?: string;
}

function launch(state: EffortStateManager, model: string, options: LaunchOptions = {}) {
  const { minute = 0, round = "ideation", prompt = "Brief.", session = "s1" } = options;
  const councilId = assignCouncil(state, session, { round }, model, prompt, at(minute));
  const id = `seat-${(seatCount += 1)}`;
  state.upsertWorkerDetail(session, {
    id,
    roleId: "creative-lab-seat",
    councilId,
    seatRound: round,
    model: model.split("#")[0]!,
    status: "running",
    startedAt: iso(minute),
  });
  const end = (endMinute: number, status = "completed", resultExcerpt: string | undefined = "Cards") =>
    state.removeWorkerDetail(session, id, {
      status,
      endedAt: iso(endMinute),
      ...(resultExcerpt ? { resultExcerpt } : {}),
    });
  return { id, councilId, end };
}

function workspace(files: Record<string, [content: string, minute: number]> = {}, projects: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), "oc-studio-meetings-"));
  tempDirs.push(root);
  for (const id of projects) mkdirSync(join(root, "projects", id), { recursive: true });
  const write = (path: string, content: string, minute: number) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
    utimesSync(join(root, path), new Date(at(minute)), new Date(at(minute)));
  };
  for (const [path, [content, minute]] of Object.entries(files)) write(path, content, minute);
  return { root, write };
}

const meetings = (root: string, state: EffortStateManager) =>
  buildCreativeLabMeetings({
    root,
    projects: listWorkspaceProjects(root),
    effortState: state,
    sessionID: "s1",
    workers: state.getWorkerHistory("s1"),
  });

function handlersFor(root: string, effortState: EffortStateManager) {
  const config = createDefaultConfig();
  return createServerHandlers({
    ctx: { session: { get: async () => ({}) } } as never,
    config,
    loaded: { config, warnings: [], configPaths: { global: "/g.json", loaded: [] }, loadedPaths: [] } as never,
    effortState,
    getModelCatalog: async () => [],
    workspaceDir: root,
    emitState: async () => undefined,
    emitPreview: async () => undefined,
  });
}

const DOC = "projects/alpha/concepts.md";
const inAlpha = { prompt: "Use projects/alpha/brief.md" };

describe("meeting aggregation", () => {
  it("is empty without councils or documents", () => {
    expect(meetings(workspace().root, new EffortStateManager())).toEqual([]);
  });

  it("pairs the finished council with the document written after it", () => {
    const state = new EffortStateManager();
    const seat = launch(state, "a/x", inAlpha);
    const { root, write } = workspace({ [DOC]: ["# Old", -5] }, ["alpha"]);
    expect(meetings(root, state).map((meeting) => meeting.id)).toEqual([seat.councilId, `doc:${DOC}`]);
    seat.end(2);
    write(DOC, "# First", 3);
    expect(meetings(root, state)).toEqual([
      {
        id: seat.councilId,
        projectId: "alpha",
        startedAt: iso(0),
        updatedAt: iso(3),
        decision: expect.objectContaining({ title: "First", path: DOC }),
        seatIds: [seat.id],
      },
    ]);
  });

  it("keeps an overwritten decision and pairs its archive copy despite a newer mtime", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x", inAlpha);
    first.end(1);
    const { root, write } = workspace({ [DOC]: ["# First", 2] }, ["alpha"]);
    meetings(root, state);
    const second = launch(state, "a/x", { ...inAlpha, minute: 20 });
    second.end(21);
    write("projects/alpha/concepts-v1.md", "# First", 22);
    write(DOC, "# Second", 23);
    const result = meetings(root, state);
    expect(result.map((meeting) => [meeting.id, meeting.decision?.title])).toEqual([
      [second.councilId, "Second"],
      [first.councilId, "First"],
    ]);
    expect(result[1]).toMatchObject({ updatedAt: iso(2) });
    expect(result[1]).not.toHaveProperty("documentReplaced");
    expect(result[1]?.decision?.path).toBe("projects/alpha/concepts-v1.md");

    rmSync(join(root, "projects/alpha/concepts-v1.md"));
    expect(meetings(root, state)[1]).toMatchObject({ documentReplaced: true, decision: { title: "First" } });
  });

  it("does not attach a document while a seat still runs", () => {
    const state = new EffortStateManager();
    launch(state, "a/x", inAlpha).end(1);
    const running = launch(state, "b/y", { ...inAlpha, minute: 2 });
    const { root } = workspace({ [DOC]: ["# Early", 5] }, ["alpha"]);
    const result = meetings(root, state);
    expect(result.map((meeting) => meeting.id)).toEqual([running.councilId, `doc:${DOC}`]);
    expect(result[0]).not.toHaveProperty("decision");
  });

  it("never pairs across projects", () => {
    const state = new EffortStateManager();
    const named = launch(state, "a/x", inAlpha);
    named.end(1);
    const other = workspace({ "projects/beta/concepts.md": ["# Beta", 5] }, ["alpha", "beta"]);
    expect(meetings(other.root, state).map((meeting) => meeting.id)).toEqual([
      "doc:projects/beta/concepts.md",
      named.councilId,
    ]);

    const unnamed = new EffortStateManager();
    const seat = launch(unnamed, "a/x");
    seat.end(1);
    const both = workspace({ [DOC]: ["# A", 4], "projects/beta/concepts.md": ["# B", 5] });
    expect(meetings(both.root, unnamed).map((meeting) => meeting.id)).toEqual([
      "doc:projects/beta/concepts.md",
      `doc:${DOC}`,
      seat.councilId,
    ]);
    const single = workspace({ [DOC]: ["# A", 4] }, ["alpha", "beta"]);
    expect(meetings(single.root, unnamed)[0]).toMatchObject({ id: seat.councilId, projectId: "alpha" });
  });

  it("reads root documents, at most three archives, and returns three meetings", () => {
    const { root } = workspace({
      "concepts.md": ["# Current", 9],
      "concepts-1.md": ["# One", 1],
      "concepts-2.md": ["# Two", 2],
      "concepts-3.md": ["# Three", 3],
      "concepts-4.md": ["# Four", 4],
      "old-concepts.md": ["# Ignored", 20],
    });
    expect(meetings(root, new EffortStateManager()).map((meeting) => meeting.decision?.title)).toEqual([
      "Current",
      "Four",
      "Three",
    ]);
  });

  it("skips superseded rows and empty councils, and caps seat ids", () => {
    const state = new EffortStateManager();
    const gone = launch(state, "a/x");
    gone.end(1, "superseded");
    expect(meetings(workspace().root, state)).toEqual([]);
    for (let index = 0; index < 26; index += 1) launch(state, `m/${index}`, { minute: 2 });
    expect(meetings(workspace().root, state)[0]?.seatIds).toHaveLength(24);
    expect(meetings(workspace().root, state)[0]?.seatIds).not.toContain(gone.id);
  });
});

describe("running meeting order", () => {
  it("sorts a running meeting ahead of an older one that finished or was decided later", () => {
    const state = new EffortStateManager();
    const older = launch(state, "a/x", inAlpha);
    older.end(50);
    const next = launch(state, "a/x", { ...inAlpha, minute: 20 });
    expect(next.councilId).not.toBe(older.councilId);
    const marker = `<!-- oc-council: ${older.councilId} -->\n`;
    const { root } = workspace({ [DOC]: [`${marker}# Decided`, 60] }, ["alpha"]);
    const result = meetings(root, state);
    expect(result.map((meeting) => meeting.id)).toEqual([next.councilId, older.councilId]);
    expect(result[1]).toMatchObject({ updatedAt: iso(60), decision: { title: "Decided" } });
  });

  it("never slices a running meeting off behind newer documents", () => {
    const state = new EffortStateManager();
    const running = launch(state, "a/x", inAlpha);
    const { root } = workspace(
      {
        [DOC]: ["# Current", 9],
        "projects/alpha/concepts-1.md": ["# One", 7],
        "projects/alpha/concepts-2.md": ["# Two", 8],
      },
      ["alpha"],
    );
    expect(meetings(root, state).map((meeting) => meeting.id)).toEqual([
      running.councilId,
      `doc:${DOC}`,
      "doc:projects/alpha/concepts-2.md",
    ]);
  });

  it.each(["running", "active", "working"])("orders meetings with a %s seat by their start", (status) => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x", inAlpha);
    first.end(25);
    const second = launch(state, "a/x", { ...inAlpha, minute: 20 });
    expect(second.councilId).not.toBe(first.councilId);
    const workers = state.getWorkerHistory("s1").map(({ endedAt: _, ...row }) => ({ ...row, status }));
    const { root } = workspace({ [DOC]: ["# Newer", 30] }, ["alpha"]);
    const result = buildCreativeLabMeetings({
      root,
      projects: listWorkspaceProjects(root),
      effortState: state,
      sessionID: "s1",
      workers,
    });
    expect(result.map((meeting) => meeting.id)).toEqual([second.councilId, first.councilId, `doc:${DOC}`]);
  });
});

describe("meetings per project", () => {
  const inBeta = { prompt: "Use projects/beta/brief.md" };

  it.each(["alpha", "beta"])("returns the three meetings of %s despite other projects", (projectSlug) => {
    const state = new EffortStateManager();
    const ids: Record<string, string[]> = { alpha: [], beta: [] };
    let minute = 0;
    for (const project of ["alpha", "beta"]) {
      for (let index = 0; index < 3; index += 1) {
        const prompt = `Use projects/${project}/brief.md`;
        const seat = launch(state, `${project}/${index}`, { prompt, minute });
        seat.end(minute + 1);
        ids[project]!.unshift(seat.councilId);
        minute += 20;
      }
    }
    const { root } = workspace({}, ["alpha", "beta"]);
    const result = buildCreativeLabMeetings({
      root,
      projects: listWorkspaceProjects(root),
      projectSlug,
      effortState: state,
      sessionID: "s1",
      workers: state.getWorkerHistory("s1"),
    });
    expect(result.map((meeting) => meeting.id)).toEqual(ids[projectSlug]);
  });

  it.each([
    ["alpha", ["alpha", undefined]],
    ["__brand__", [undefined]],
    ["all", ["beta", "alpha", undefined]],
  ])("scopes %s like the GUI", (projectSlug, expected) => {
    const state = new EffortStateManager();
    launch(state, "a/x", { round: "critique" }).end(1);
    launch(state, "a/x", { ...inAlpha, minute: 20 }).end(21);
    launch(state, "a/x", { ...inBeta, minute: 40 }).end(41);
    const workers = [...state.getWorkerHistory("s1")];
    const build = (slug: string) =>
      buildCreativeLabMeetings({
        root: workspace().root,
        projects: [],
        projectSlug: slug,
        effortState: state,
        sessionID: "s1",
        workers,
      }).map((meeting) => meeting.projectId);
    const all = build("all");
    expect(build(projectSlug)).toEqual(all.filter((id) => expected.includes(id)));
  });
});

describe("bounded archives", () => {
  it("stats only the highest names and ignores links", () => {
    const files: Record<string, [string, number]> = { "concepts-000.md": ["# Beyond the cap", 99] };
    for (let index = 100; index < 120; index += 1) files[`concepts-${index}.md`] = [`# ${index}`, index - 100];
    const { root } = workspace(files);
    for (let index = 0; index < 3; index += 1) {
      symlinkSync(join(root, "concepts-000.md"), join(root, `concepts-9${index}.md`));
    }
    expect(meetings(root, new EffortStateManager()).map((meeting) => meeting.decision?.title)).toEqual([
      "119",
      "118",
      "117",
    ]);
  });
});

describe("meeting identity", () => {
  const doc = (card: string, extra = "") => `# Lab\n${extra}## Candidates\n${card}\n## Recommendation\nPick B.`;

  it("keeps two documents with the same title and recommendation apart", () => {
    const { root } = workspace({ "concepts.md": [doc("Card C"), 9], "concepts-1.md": [doc("Card A"), 1] });
    expect(meetings(root, new EffortStateManager()).map((meeting) => meeting.id)).toEqual([
      "doc:concepts.md",
      "doc:concepts-1.md",
    ]);
  });

  it("gives each council its own document despite an identical excerpt", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x", inAlpha);
    first.end(1);
    const { root, write } = workspace({ [DOC]: [doc("Card A"), 2] }, ["alpha"]);
    meetings(root, state);
    const second = launch(state, "a/x", { ...inAlpha, minute: 20 });
    second.end(21);
    write("projects/alpha/concepts-v1.md", doc("Card A"), 22);
    write(DOC, doc("Card C"), 23);
    expect(meetings(root, state).map((meeting) => [meeting.id, meeting.decision?.path])).toEqual([
      [second.councilId, DOC],
      [first.councilId, "projects/alpha/concepts-v1.md"],
    ]);
  });

  it("matches an explicit council id before guessing by time", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x", inAlpha);
    first.end(1);
    const second = launch(state, "a/x", { ...inAlpha, minute: 20 });
    second.end(21);
    const marker = `<!-- oc-council: ${first.councilId} -->\n`;
    const { root } = workspace({ [DOC]: [doc("Card A", marker), 30] }, ["alpha"]);
    const result = meetings(root, state);
    expect(result.find((meeting) => meeting.id === first.councilId)?.decision?.path).toBe(DOC);
    expect(result.find((meeting) => meeting.id === second.councilId)).not.toHaveProperty("decision");
    expect(result).toHaveLength(2);
  });

  it.each([
    ["fenced", "```\n<!-- oc-council: council-fake -->\n```\n"],
    ["quoted", "Write `<!-- oc-council: council-fake -->` on top.\n"],
    ["body", "a\nb\nc\nd\n<!-- oc-council: council-fake -->\n"],
  ])("still pairs a document carrying a %s marker", (_, marker) => {
    const state = new EffortStateManager();
    const seat = launch(state, "a/x", inAlpha);
    seat.end(1);
    const { root } = workspace({ [DOC]: [doc("Card A", marker), 30] }, ["alpha"]);
    expect(meetings(root, state)).toEqual([expect.objectContaining({ id: seat.councilId, seatIds: [seat.id] })]);
    expect(meetings(root, state)[0]?.decision?.path).toBe(DOC);
  });

  it("attributes no council when the marker names one that started after the document", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x", inAlpha);
    first.end(1);
    const second = launch(state, "a/x", { ...inAlpha, minute: 20 });
    second.end(21);
    const marker = `<!-- oc-council: ${second.councilId} -->\n`;
    const { root } = workspace({ [DOC]: [doc("Card A", marker), 10] }, ["alpha"]);
    const attributed = meetings(root, state).filter((meeting) => meeting.decision);
    expect(attributed.map((meeting) => meeting.id)).toEqual([`doc:${DOC}`]);
  });
});

function memoryStorage() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key: string) => structuredClone(data.get(key)),
    set: async (key: string, value: unknown) => {
      data.set(key, JSON.parse(JSON.stringify(value)));
    },
    remove: async (key: string) => {
      data.delete(key);
    },
  };
}

/** A manager whose stored councils hold one finished seat. */
async function storedSeat() {
  const storage = memoryStorage();
  const before = new EffortStateManager(storage);
  const old = launch(before, "a/x", inAlpha);
  old.end(1);
  await flushCouncils(before, "s1");
  return { storage, old, after: new EffortStateManager(storage) };
}

describe("councils across a plugin restart", () => {
  it("keeps the final figures of a finished seat", async () => {
    const storage = memoryStorage();
    const before = new EffortStateManager(storage);
    const seat = launch(before, "a/x", inAlpha);
    const figures = {
      inputTokens: 100, outputTokens: 50, reasoningTokens: 5, cacheReadTokens: 10,
      cacheWriteTokens: 4, costUsd: 0.25, ttftMs: 200, tps: 50.5,
    };
    const [running] = before.getWorkerDetails("s1");
    before.upsertWorkerDetail("s1", { ...running!, ...figures });
    seat.end(1);
    await flushCouncils(before, "s1");

    const state = await handlersFor(workspace().root, new EffortStateManager(storage)).getState({ sessionID: "s1" });
    expect(state.councilSeats![0]).toMatchObject({ id: seat.id, ...figures });
    expect(state.workerHistory).toEqual([]);
  });

  it("restores councils, seat rows and the decision", async () => {
    const storage = memoryStorage();
    const before = new EffortStateManager(storage);
    const seat = launch(before, "a/x", inAlpha);
    seat.end(1);
    const { root, write } = workspace({ [DOC]: ["# Result", 2] }, ["alpha"]);
    const live = await handlersFor(root, before).getState({ sessionID: "s1" });
    await flushCouncils(before, "s1");

    write(DOC, "# Rewritten earlier", -10);
    const after = new EffortStateManager(storage);
    const restored = await handlersFor(root, after).getState({ sessionID: "s1" });
    const meeting = restored.creativeLabMeetings?.find((entry) => entry.id === seat.councilId);
    expect(meeting).toEqual({ ...live.creativeLabMeetings![0], documentReplaced: true });
    expect(meeting).toMatchObject({ seatIds: [seat.id], decision: { title: "Result" } });
    expect(restored.workerHistory).toEqual([]);
    expect(restored.councilSeats).toEqual([
      expect.objectContaining({
        id: seat.id,
        councilId: seat.councilId,
        status: "completed",
        seatRound: "ideation",
        resultExcerpt: "Cards",
      }),
    ]);
  });

  it.each([false, true])("keeps seats out of the history restored by both stores (production worker: %s)", async (mixed) => {
    const storage = memoryStorage();
    const before = new EffortStateManager(storage);
    const seat = launch(before, "a/x", inAlpha);
    seat.end(1);
    if (mixed) {
      before.upsertWorkerDetail("s1", { id: "writer", roleId: "copywriter", status: "running", startedAt: iso(0) });
      before.removeWorkerDetail("s1", "writer", { status: "completed", endedAt: iso(1) });
    }
    const { root } = workspace({ [DOC]: ["# Result", 2] }, ["alpha"]);
    const production = mixed ? ["writer"] : [];
    const live = await handlersFor(root, before).getState({ sessionID: "s1" });
    expect(live.workerHistory.map((row) => row.id)).toEqual(production);
    expect(live.councilSeats?.map((row) => row.id)).toEqual([seat.id]);
    await before.flushActivity();
    await flushCouncils(before, "s1");

    const after = new EffortStateManager(storage);
    const restored = await handlersFor(root, after).getState({ sessionID: "s1" });
    expect(after.getWorkerHistory("s1").map((row) => row.id)).toContain(seat.id);
    expect(restored.workerHistory.map((row) => row.id)).toEqual(production);
    expect(restored.councilSeats?.map((row) => row.id)).toEqual([seat.id]);
    expect(restored.creativeLabMeetings).toEqual([
      expect.objectContaining({ id: seat.councilId, seatIds: [seat.id], decision: expect.objectContaining({ title: "Result" }) }),
    ]);
  });

  it("does not overwrite stored councils when a seat starts before the first read", async () => {
    const { storage, old, after } = await storedSeat();
    const fresh = launch(after, "a/x", { ...inAlpha, minute: 60 });
    await flushCouncils(after, "s1");
    expect(getCouncils(after, "s1").map((council) => council.id)).toEqual([old.councilId, fresh.councilId]);
    expect(getCouncils(after, "s1")[0]?.seatIds).toEqual([old.id]);
    expect(JSON.stringify(storage.data.get(councilStorageKey("s1")))).toContain(old.councilId);
  });

  it("joins a critique launched after the restart to its stored council", async () => {
    const { old, after } = await storedSeat();
    const hook = createBeforeExecuteHook({
      ctx: {},
      config: createDefaultConfig(),
      effortState: after,
      getModelCatalog: async () => [{ providerID: "a", id: "x" }],
      getCouncilModels: () => ["a/x"],
    });
    await hook({
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "creative-director",
      id: "critique",
      input: {
        agent: "creative-lab-seat",
        description: "Seat",
        prompt: inAlpha.prompt,
        seatRound: "critique",
        seatModel: "a/x",
      },
    });
    expect(after.getWorkerDetails("s1")[0]?.councilId).toBe(old.councilId);
  });

  it("closes a seat that was still running when the plugin stopped", async () => {
    const storage = memoryStorage();
    const before = new EffortStateManager(storage);
    const seat = launch(before, "a/x");
    await flushCouncils(before, "s1");

    const after = new EffortStateManager(storage);
    const state = await handlersFor(workspace().root, after).getState({ sessionID: "s1" });
    expect(state.workerHistory).toEqual([]);
    expect(state.councilSeats).toEqual([
      expect.objectContaining({ id: seat.id, status: "interrupted", endedAt: iso(0) }),
    ]);
  });

  it("keeps the stored seats bounded", async () => {
    const state = new EffortStateManager(memoryStorage());
    for (let index = 0; index < 30; index += 1) launch(state, `m/${index}`);
    await flushCouncils(state, "s1");
    expect(getCouncils(state, "s1")[0]?.seatIds).toHaveLength(24);
  });

  it("ignores malformed stored data and strips unknown decision fields", async () => {
    const storage = memoryStorage();
    const decision = { path: DOC, updatedAt: iso(1), excerpt: "e", hasRecommendation: false, surprise: 1 };
    const valid = { id: "council-ok", startedAt: iso(0), assignedAt: at(0), critiqued: false, decision };
    storage.data.set(councilStorageKey("s1"), [null, "x", { id: 7 }, valid]);
    const state = new EffortStateManager(storage);
    await hydrateCouncils(state, "s1");
    expect(getCouncils(state, "s1").map((council) => council.id)).toEqual(["council-ok"]);
    expect(getCouncils(state, "s1")[0]?.decision).not.toHaveProperty("surprise");
  });

  it("caps the text of oversized stored seat rows", async () => {
    const storage = memoryStorage();
    const long = "x".repeat(9_000);
    const row = { id: "s", roleId: long, label: long, status: "completed", councilId: "c", endedAt: iso(1) };
    const seatSnapshots = [{ ...row, taskSummary: long, resultExcerpt: long, description: long }];
    const council = { id: "c", startedAt: iso(0), assignedAt: at(0), seatSnapshots };
    storage.data.set(councilStorageKey("s1"), [council]);
    const state = await handlersFor(workspace().root, new EffortStateManager(storage)).getState({ sessionID: "s1" });
    expect(state.workerHistory).toEqual([]);
    const restored = state.councilSeats![0]!;
    expect(restored.resultExcerpt).toHaveLength(2_000);
    expect([restored.roleId, restored.label, restored.taskSummary].map((text) => text?.length)).toEqual([500, 500, 500]);
    expect(restored).not.toHaveProperty("description");
  });

  it("does not replace stored councils while storage cannot be read", async () => {
    const storage = memoryStorage();
    storage.data.set(councilStorageKey("s1"), ["kept"]);
    let failing = true;
    const state = new EffortStateManager({
      ...storage,
      get: async (key: string) => {
        if (failing) throw new Error("offline");
        return storage.get(key);
      },
    });
    launch(state, "a/x");
    await flushCouncils(state, "s1");
    expect(storage.data.get(councilStorageKey("s1"))).toEqual(["kept"]);
    failing = false;
    launch(state, "b/y");
    await flushCouncils(state, "s1");
    expect(storage.data.get(councilStorageKey("s1"))).toHaveLength(1);
  });

  it("forgets a deleted session, including a write in flight", async () => {
    const storage = memoryStorage();
    const state = new EffortStateManager(storage);
    launch(state, "a/x");
    await state.clearSession("s1");
    await flushCouncils(state, "s1");
    expect(storage.data.has(councilStorageKey("s1"))).toBe(false);
    expect(getCouncils(state, "s1")).toEqual([]);
  });
});
