import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig } from "../src/config.js";
import { assignCouncil } from "../src/creative-lab-council.js";
import { buildCreativeLabMeetings } from "../src/creative-lab-meetings.js";
import { readDecisionRecord } from "../src/creative-lab-record.js";
import { createAfterExecuteHook, createBeforeExecuteHook } from "../src/delegation.js";
import type { AfterExecuteEventLike, BeforeExecuteEventLike } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const T0 = Date.parse("2026-03-01T10:00:00.000Z");
const at = (minutes: number) => T0 + minutes * 60_000;
const iso = (minutes: number) => new Date(at(minutes)).toISOString();
const DOC = "projects/alpha/concepts.md";
const ARCHIVE = "projects/alpha/concepts-v1.md";

function finishedSeat(state: EffortStateManager, session: string, minute: number) {
  const prompt = "Use projects/alpha/brief.md";
  const councilId = assignCouncil(state, session, { round: "ideation" }, "a/x", prompt, at(minute));
  const id = `${session}-${minute}`;
  const row = { id, councilId, seatRound: "ideation" as const, status: "running", startedAt: iso(minute) };
  state.upsertWorkerDetail(session, row);
  state.removeWorkerDetail(session, id, { status: "completed", endedAt: iso(minute + 1) });
  return councilId;
}

function workspace() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "oc-studio-meetings-extra-")));
  tempDirs.push(root);
  mkdirSync(join(root, "projects", "alpha"), { recursive: true });
  const write = (path: string, content: string, minute: number) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
    utimesSync(join(root, path), new Date(at(minute)), new Date(at(minute)));
  };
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

const big = (tail: string) => `# Lab\n## Recommendation\nPick B.\n## Notes\n${"filler line\n".repeat(3_000)}${tail}\n`;
const hashOf = (root: string, path: string) => readDecisionRecord(root, "", path)?.contentHash;

describe("documents larger than the read cap", () => {
  it("hashes the whole file, so a late difference keeps two meetings apart", () => {
    const { root, write } = workspace();
    rmSync(join(root, "projects"), { recursive: true });
    write("concepts.md", big("Card C"), 9);
    write("concepts-1.md", big("Card A"), 1);
    expect(big("").length).toBeGreaterThan(35_000);
    expect(hashOf(root, "concepts.md")).not.toBe(hashOf(root, "concepts-1.md"));
    expect(meetings(root, new EffortStateManager()).map((meeting) => meeting.id)).toEqual([
      "doc:concepts.md",
      "doc:concepts-1.md",
    ]);
  });

  it("matches an identical archive copy to its council", () => {
    const state = new EffortStateManager();
    const first = finishedSeat(state, "s1", 0);
    const { root, write } = workspace();
    write(DOC, big("Card A"), 2);
    meetings(root, state);
    const second = finishedSeat(state, "s1", 20);
    write(ARCHIVE, big("Card A"), 22);
    write(DOC, big("Card C"), 23);
    const result = meetings(root, state);
    expect(result.map((meeting) => [meeting.id, meeting.decision?.path])).toEqual([
      [second, DOC],
      [first, ARCHIVE],
    ]);
    expect(result[1]).not.toHaveProperty("documentReplaced");
  });

  it("normalizes BOM and line endings the same way across chunk boundaries", () => {
    const { root, write } = workspace();
    const head = "# T\n";
    // With one BOM (3 bytes) the "\r" is the last byte of the first 32 KB chunk.
    const filler = "x".repeat(32 * 1024 - 3 - head.length - 1 - 1);
    write("concepts-lf.md", `${head}${filler}\nend ü\n`, 1);
    write("concepts-crlf.md", `\uFEFF# T\r\n${filler.slice(0, -1)}x\r\nend ü\r\n`, 1);
    expect(hashOf(root, "concepts-crlf.md")).toMatch(/^[a-f0-9]{64}$/);
    expect(hashOf(root, "concepts-crlf.md")).toBe(hashOf(root, "concepts-lf.md"));
  });

  it("still tells files past the hash cap apart by size", () => {
    const { root, write } = workspace();
    const huge = `# T\n${"y".repeat(4 * 1024 * 1024)}`;
    write("concepts-1.md", `${huge}a`, 1);
    write("concepts-2.md", `${huge}ab`, 1);
    expect(hashOf(root, "concepts-1.md")).not.toBe(hashOf(root, "concepts-2.md"));
  });
});

describe("decisions across sessions", () => {
  it("does not attribute a document naming an unknown council", () => {
    const state = new EffortStateManager();
    const mine = finishedSeat(state, "s1", 0);
    const { root, write } = workspace();
    write(DOC, "<!-- oc-council: council-fake -->\n# Unknown", 30);
    const result = meetings(root, state);
    expect(result.map((meeting) => meeting.id)).toEqual([`doc:${DOC}`, mine]);
    expect(result[1]).not.toHaveProperty("decision");
  });

  it("never hands another session's document to this session's council", () => {
    const state = new EffortStateManager();
    const mine = finishedSeat(state, "s1", 0);
    const { root, write } = workspace();
    write(DOC, `<!-- oc-council: ${mine} -->\n# Mine`, 2);
    meetings(root, state);
    const other = finishedSeat(state, "s2", 20);
    write(DOC, `<!-- oc-council: ${other} -->\n# Theirs`, 22);
    const result = meetings(root, state);
    expect(result.map((meeting) => [meeting.id, meeting.decision?.title])).toEqual([
      [`doc:${DOC}`, "Theirs"],
      [mine, "Mine"],
    ]);
    expect(result[0]?.seatIds).toEqual([]);
    expect(result[1]).toMatchObject({ documentReplaced: true });
  });
});

describe("council id handoff to the chair", () => {
  async function launch(result: unknown, status: "completed" | "error" = "completed") {
    const effortState = new EffortStateManager();
    const before = createBeforeExecuteHook({
      ctx: {},
      config: createDefaultConfig(),
      effortState,
      getModelCatalog: async () => [{ providerID: "a", id: "x" }],
      getCouncilModels: () => ["a/x"],
    });
    const event: BeforeExecuteEventLike = {
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "creative-director",
      id: "seat-call",
      input: {
        agent: "creative-lab-seat",
        description: "Seat",
        prompt: "Brief.",
        seatRound: "critique",
        seatModel: "a/x",
      },
    };
    await before(event);
    const councilId = effortState.getWorkerDetails("s1")[0]!.councilId!;
    const after: AfterExecuteEventLike = { ...event, status, result };
    await createAfterExecuteHook({ effortState })(after);
    return { effortState, councilId, result: after.result as { content: unknown; metadata?: object } };
  }
  const notice = (id: string) =>
    `Council ID: ${id} (stamp <!-- oc-council: ${id} --> on line 1 of concepts.md).`;

  it("appends the id to a finished seat without touching its excerpt", async () => {
    const { effortState, councilId, result } = await launch({ content: "Cards text" });
    expect(councilId).toMatch(/^council-/);
    expect(result.content).toBe(`Cards text\n\n${notice(councilId)}`);
    expect(result.metadata).toEqual({ ocCouncilId: councilId });
    expect(effortState.getWorkerHistory("s1")[0]).toMatchObject({ status: "completed", resultExcerpt: "Cards text" });
  });

  it("appends the id to a background launch and keeps the seat running", async () => {
    const metadata = { status: "running", sessionID: "handoff-child" };
    const content = [{ type: "text", text: "Started." }];
    const { effortState, councilId, result } = await launch({ content, metadata });
    expect(result.content).toEqual([...content, { type: "text", text: notice(councilId) }]);
    expect(result.metadata).toEqual({ ...metadata, ocCouncilId: councilId });
    expect(effortState.getWorkerDetails("s1")[0]).toMatchObject({ childSessionID: "handoff-child" });
  });

  it("leaves a failed call unchanged", async () => {
    const { result } = await launch({ content: "boom" }, "error");
    expect(result).toEqual({ content: "boom" });
  });
});
