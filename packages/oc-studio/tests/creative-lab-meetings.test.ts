import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig } from "../src/config.js";
import { assignCouncil, getCouncils, rememberCouncilDecision } from "../src/creative-lab-council.js";
import { buildCreativeLabMeetings } from "../src/creative-lab-meetings.js";
import type { SeatRound } from "../src/creative-lab-seat.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import { OcStudioRpc } from "../src/rpc.js";
import { creativeLabMeetingsSchema } from "../src/rpc-creative-lab.js";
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

describe("council assignment", () => {
  it("groups ideation and critique seats of one round", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x");
    const second = launch(state, "b/y");
    first.end(2);
    second.end(3);
    const critique = launch(state, "a/x", { minute: 30, round: "critique" });
    expect(new Set([first, second, critique].map((seat) => seat.councilId)).size).toBe(1);
  });

  it("creates a council for a critique without one", () => {
    const state = new EffortStateManager();
    const critique = launch(state, "a/x", { round: "critique" });
    expect(getCouncils(state, "s1").map((council) => council.id)).toEqual([critique.councilId]);
  });

  it("starts a new council after a critique", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x");
    launch(state, "a/x", { minute: 1, round: "critique" });
    expect(launch(state, "b/y", { minute: 2 }).councilId).not.toBe(first.councilId);
  });

  it("starts a new council when the same model already delivered", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x#high");
    first.end(1);
    expect(launch(state, "a/x#low", { minute: 2 }).councilId).not.toBe(first.councilId);
  });

  it.each([
    ["failed", "Cards"],
    ["completed", ""],
  ])("keeps a retry after a %s seat with excerpt '%s'", (status, excerpt) => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x");
    first.end(1, status, excerpt);
    expect(launch(state, "a/x", { minute: 2 }).councilId).toBe(first.councilId);
  });

  it("starts a new council ten idle minutes after the last seat, but not while one runs", () => {
    const state = new EffortStateManager();
    const first = launch(state, "a/x");
    const second = launch(state, "b/y");
    first.end(1);
    expect(launch(state, "c/z", { minute: 30 }).councilId).toBe(second.councilId);
    const idle = new EffortStateManager();
    const done = launch(idle, "a/x");
    done.end(1);
    expect(launch(idle, "b/y", { minute: 11 }).councilId).toBe(done.councilId);
    const later = new EffortStateManager();
    const old = launch(later, "a/x");
    old.end(1);
    expect(launch(later, "b/y", { minute: 12 }).councilId).not.toBe(old.councilId);
  });

  it.each([
    ["Read projects/alpha/brief.md and projects/alpha/assets.", "alpha"],
    ["Compare projects/alpha/brief.md with projects/beta/brief.md.", undefined],
    ["Write under projects/<id>/ later.", undefined],
    ["The old-projects/alpha folder.", undefined],
    ["Brief in projects/alpha.", "alpha"],
  ])("reads the project of '%s'", (prompt, projectId) => {
    const state = new EffortStateManager();
    launch(state, "a/x", { prompt });
    expect(getCouncils(state, "s1")[0]?.projectId).toBe(projectId);
  });

  it("keeps three councils per session and 200 sessions", () => {
    const state = new EffortStateManager();
    const ids = [0, 1, 2, 3].map((index) => {
      launch(state, "a/x", { minute: index, round: "critique" });
      return launch(state, "b/y", { minute: index }).councilId;
    });
    expect(getCouncils(state, "s1")).toHaveLength(3);
    expect(getCouncils(state, "s1").map((council) => council.id)).toContain(ids[3]);
    for (let index = 0; index < 200; index += 1) launch(state, "a/x", { session: `other-${index}` });
    expect(getCouncils(state, "s1")).toEqual([]);
    expect(getCouncils(state, "other-199")).toHaveLength(1);
  });

  it("stamps parallel oc_delegate seats with one council id", async () => {
    const effortState = new EffortStateManager();
    const hook = createBeforeExecuteHook({
      ctx: {},
      config: createDefaultConfig(),
      effortState,
      getModelCatalog: async () => [{ providerID: "a", id: "x" }, { providerID: "b", id: "y" }],
      getCouncilModels: () => ["a/x", "b/y"],
    });
    await Promise.all(
      ["a/x", "b/y"].map((seatModel) =>
        hook({
          tool: "oc_delegate",
          sessionID: "s1",
          agent: "creative-director",
          id: seatModel,
          input: {
            agent: "creative-lab-seat",
            description: "Seat",
            prompt: "Read projects/alpha/brief.md.",
            seatRound: "ideation",
            seatModel,
          },
        }),
      ),
    );
    const ids = effortState.getWorkerDetails("s1").map((detail) => detail.councilId);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toEqual(expect.any(String));
    expect(ids[1]).toBe(ids[0]);
    expect(getCouncils(effortState, "s1")[0]?.projectId).toBe("alpha");
  });
});

describe("worker history cap", () => {
  it("protects the seats of the three newest councils", () => {
    const state = new EffortStateManager();
    const seats = [0, 1, 2, 3].map((index) => {
      const seat = launch(state, "a/x", { minute: index, round: "critique" });
      seat.end(index + 1);
      // A later ideation seat cannot join a critiqued council.
      const next = launch(state, "b/y", { minute: index });
      next.end(index + 1);
      return next;
    });
    for (let index = 0; index < 40; index += 1) state.upsertWorkerDetail("s1", { id: `plain-${index}` });
    const history = state.getWorkerHistory("s1");
    const kept = new Set(history.map((detail) => detail.id));
    expect(history.filter((detail) => detail.id.startsWith("plain-"))).toHaveLength(30);
    expect(kept.has(seats[3]!.id)).toBe(true);
    expect(kept.has(seats[2]!.id)).toBe(true);
    expect(kept.has(seats[0]!.id)).toBe(false);
  });

  it("keeps at most 24 extra seats", () => {
    const state = new EffortStateManager();
    for (let index = 0; index < 40; index += 1) {
      state.upsertWorkerDetail("s1", { id: `seat-${index}`, councilId: "c1", startedAt: iso(index) });
    }
    for (let index = 0; index < 30; index += 1) state.upsertWorkerDetail("s1", { id: `plain-${index}` });
    expect(state.getWorkerHistory("s1")).toHaveLength(54);
  });
});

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
    expect(result.map((meeting) => meeting.id)).toEqual([`doc:${DOC}`, running.councilId]);
    expect(result[1]).not.toHaveProperty("decision");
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

  it("snapshots a decision in its session only", () => {
    const state = new EffortStateManager();
    const seat = launch(state, "a/x");
    const decision = { path: DOC, updatedAt: iso(1), excerpt: "e", hasRecommendation: false };
    rememberCouncilDecision(state, "s2", seat.councilId, decision);
    expect(getCouncils(state, "s1")[0]?.decision).toBeUndefined();
    rememberCouncilDecision(state, "s1", seat.councilId, decision);
    expect(getCouncils(state, "s1")[0]?.decision).toEqual(decision);
  });
});

describe("project-aware councils", () => {
  const inBeta = { prompt: "Use projects/beta/brief.md" };

  it("keeps interleaved ideation and critique with their own project", () => {
    const state = new EffortStateManager();
    const alpha = launch(state, "a/x", inAlpha);
    const beta = launch(state, "b/y", inBeta);
    expect(beta.councilId).not.toBe(alpha.councilId);
    expect(launch(state, "c/z", inAlpha).councilId).toBe(alpha.councilId);
    expect(launch(state, "a/x", { ...inAlpha, round: "critique" }).councilId).toBe(alpha.councilId);
    expect(launch(state, "b/y", { ...inBeta, round: "critique" }).councilId).toBe(beta.councilId);
    expect(getCouncils(state, "s1").map((council) => council.projectId)).toEqual(["alpha", "beta"]);
  });

  it("opens a new council for a critique of another project", () => {
    const state = new EffortStateManager();
    const alpha = launch(state, "a/x", inAlpha);
    expect(launch(state, "a/x", { ...inBeta, round: "critique" }).councilId).not.toBe(alpha.councilId);
  });

  it("keeps three councils per project and twelve per session", () => {
    const state = new EffortStateManager();
    for (let project = 0; project < 5; project += 1) {
      for (let index = 0; index < 4; index += 1) {
        launch(state, "a/x", { round: "critique", prompt: `projects/p${project}/brief.md` });
        launch(state, "b/y", { prompt: `projects/p${project}/brief.md` });
      }
    }
    const projects = getCouncils(state, "s1").map((council) => council.projectId);
    expect(projects).toHaveLength(12);
    expect(projects.filter((id) => id === "p4")).toHaveLength(3);
  });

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

describe("meetings over RPC", () => {
  it("declares a strict bounded schema", () => {
    expect(creativeLabMeetingsSchema).toMatchObject({
      type: "array",
      maxItems: 3,
      items: { additionalProperties: false, properties: { seatIds: { maxItems: 24 } } },
    });
    const output = OcStudioRpc.methods.getState.output as unknown as {
      properties: Record<string, { items?: { properties: Record<string, unknown> } }>;
    };
    expect(output.properties.creativeLabMeetings).toBe(creativeLabMeetingsSchema);
    expect(output.properties).toHaveProperty("creativeLabDecision");
    for (const key of ["workerDetails", "workerHistory"]) {
      expect(output.properties[key]!.items!.properties).toHaveProperty("councilId");
    }
  });

  it("returns meetings joined to the worker history", async () => {
    const effortState = new EffortStateManager();
    const seat = launch(effortState, "a/x", inAlpha);
    seat.end(1);
    const { root } = workspace({ [DOC]: ["# Result", 2] }, ["alpha"]);
    const config = createDefaultConfig();
    const handlers = createServerHandlers({
      ctx: { session: { get: async () => ({}) } } as never,
      config,
      loaded: { config, warnings: [], configPaths: { global: "/g.json", loaded: [] }, loadedPaths: [] } as never,
      effortState,
      getModelCatalog: async () => [],
      workspaceDir: root,
      emitState: async () => undefined,
      emitPreview: async () => undefined,
    });
    const result = await handlers.getState({ sessionID: "s1" });
    expect(result.creativeLabMeetings).toEqual([
      expect.objectContaining({ id: seat.councilId, seatIds: [seat.id] }),
    ]);
    expect(result.workerHistory?.[0]).toMatchObject({ id: seat.id, councilId: seat.councilId });
    expect(result.creativeLabDecision).toMatchObject({ title: "Result" });
  });
});
