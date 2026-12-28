import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readCappedText } from "../src/brand-summary.js";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig } from "../src/config.js";
import { assignCouncil, getCouncils } from "../src/creative-lab-council.js";
import { buildCreativeLabMeetings, refreshCouncilDecisions } from "../src/creative-lab-meetings.js";
import { readCreativeLabDecision, readDecisionFile, readDecisionRecord } from "../src/creative-lab-record.js";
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

const PROMPT = "Use projects/alpha/brief.md";

function finishedSeat(
  state: EffortStateManager,
  session: string,
  minute: number,
  round: "ideation" | "critique" = "ideation",
  model = "a/x",
) {
  const councilId = assignCouncil(state, session, { round }, model, PROMPT, at(minute));
  const id = `${session}-${minute}`;
  const row = { id, councilId, seatRound: round, status: "running", startedAt: iso(minute) };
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

describe("decisions without a getState poll", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function launchThroughHook(root: string, state: EffortStateManager, seat: object, minute: number) {
    vi.setSystemTime(at(minute));
    const hook = createBeforeExecuteHook({
      ctx: { location: { directory: root } } as never,
      config: createDefaultConfig(),
      effortState: state,
      getModelCatalog: async () => [{ providerID: "a", id: "x" }, { providerID: "b", id: "y" }],
      getCouncilModels: () => ["a/x", "b/y"],
    });
    await hook({
      tool: "oc_delegate",
      sessionID: "s1",
      agent: "creative-director",
      id: `seat-at-${minute}`,
      input: { agent: "creative-lab-seat", description: "Seat", prompt: PROMPT, ...seat },
    });
    return getCouncils(state, "s1").at(-1)!.id;
  }

  it.each([
    ["an ideation seat", { seatRound: "ideation", seatModel: "b/y" }, 4],
    ["a critique of the idle council", { seatRound: "critique", seatModel: "a/x" }, 30],
  ])("reads the stamped document when %s is launched", async (_, seat, minute) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const state = new EffortStateManager();
    const first = finishedSeat(state, "s1", 0);
    const { root, write } = workspace();
    write(DOC, `<!-- oc-council: ${first} -->\n# Decided`, 2);
    expect(await launchThroughHook(root, state, seat, minute)).not.toBe(first);
    expect(getCouncils(state, "s1")).toHaveLength(2);
    expect(getCouncils(state, "s1")[0]?.decision).toMatchObject({ title: "Decided", path: DOC });
  });

  it("does not look up the workspace for a session without councils", async () => {
    let reads = 0;
    const ctx = { session: { get: async () => ((reads += 1), {}) } };
    await refreshCouncilDecisions(ctx, new EffortStateManager(), "s1");
    expect(reads).toBe(0);
  });

  it("keeps a standalone review apart from the decided and the enhanced meeting", async () => {
    const state = new EffortStateManager();
    const first = finishedSeat(state, "s1", 0);
    const stamped = (id: string, title: string) => `<!-- oc-council: ${id} -->\n# ${title}`;
    const { root, write } = workspace();
    write(DOC, stamped(first, "First"), 2);
    const refresh = () => refreshCouncilDecisions({ location: { directory: root } }, state, "s1");
    await refresh();
    const review = finishedSeat(state, "s1", 20, "critique");
    expect(review).not.toBe(first);
    expect(meetings(root, state).map((meeting) => [meeting.id, meeting.decision?.path])).toEqual([
      [review, undefined],
      [first, DOC],
    ]);

    write(ARCHIVE, stamped(first, "First"), 22);
    const enhanced = finishedSeat(state, "s1", 23, "ideation", "b/y");
    write(DOC, stamped(enhanced, "Enhanced"), 25);
    await refresh();
    expect(meetings(root, state).map((meeting) => [meeting.id, meeting.decision?.title])).toEqual([
      [enhanced, "Enhanced"],
      [review, undefined],
      [first, "First"],
    ]);
  });
});

/** A workspace without project folders unless `files` names one. */
function filesOnly(files: Record<string, string>): string {
  const { root, write } = workspace();
  rmSync(join(root, "projects"), { recursive: true });
  for (const [path, content] of Object.entries(files)) write(path, content, 0);
  return root;
}

describe("readCreativeLabDecision hardening", () => {
  const read = (root: string, slug?: string) => readCreativeLabDecision(root, listWorkspaceProjects(root), slug);

  it.each([5_000, 10_000])("marks a %s byte document whose excerpt was cut as truncated", (size) => {
    const record = read(filesOnly({ "concepts.md": "x".repeat(size) }))!;
    expect(record.excerpt).toHaveLength(4000);
    expect(record.truncated).toBe(true);
  });

  it("judges truncation by the recommendation section, not the whole file", () => {
    const short = read(filesOnly({ "concepts.md": `${"x".repeat(6_000)}\n## Recommendation\nPick B.` }))!;
    expect(short).not.toHaveProperty("truncated");
    const long = read(filesOnly({ "concepts.md": `## Recommendation\n${"y".repeat(5_000)}` }))!;
    expect(long.truncated).toBe(true);
  });

  it("applies project containment to Windows-style separators", () => {
    const escapes = ["..\\b\\exports\\other.png", "..\\..\\other\\img.png"];
    const root = filesOnly({
      "projects/a/concepts.md": [...escapes, "exports\\hero.png"].map((path) => `![x](${path})`).join("\n"),
      "projects/a/exports/hero.png": "x",
      "projects/b/exports/other.png": "x",
      // Literal POSIX file names that would satisfy an unnormalized lookup.
      ...Object.fromEntries(escapes.map((path) => [`projects/a/${path}`, "x"])),
    });
    expect(read(root, "a")!.mediaPaths).toEqual(["projects/a/exports/hero.png"]);
  });

  it("strips bidi, format and line separator characters from title and excerpt", () => {
    const record = read(filesOnly({ "concepts.md": "# Ti\u202Etle\u2028\nbo\u200Bdy\u2066\u2029" }))!;
    expect(record.title).toBe("Title");
    expect(record.excerpt).toBe("# Title\nbody");
  });
});

describe("readCappedText", () => {
  it("reads regular files and refuses a symlinked leaf", () => {
    const root = filesOnly({ "kit.json": "{}" });
    symlinkSync(join(root, "kit.json"), join(root, "link.json"));
    expect(readCappedText(join(root, "kit.json"), 10)).toBe("{}");
    expect(readCappedText(join(root, "link.json"), 10)).toBeUndefined();
  });
});

describe("readDecisionRecord identity", () => {
  const record = (content: string) =>
    readDecisionRecord(filesOnly({ "concepts.md": content }), "", "concepts.md")!;

  it("hashes the whole normalized document, not only the excerpt", () => {
    const first = record("# Lab\n## Cards\nA\n## Recommendation\nPick B.");
    const second = record("# Lab\n## Cards\nC\n## Recommendation\nPick B.");
    expect(second.decision.excerpt).toBe(first.decision.excerpt);
    expect(first.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(second.contentHash).not.toBe(first.contentHash);
    const windows = record("\uFEFF# Lab\r\n## Cards\r\nA\r\n## Recommendation\r\nPick B.");
    expect(windows.contentHash).toBe(first.contentHash);
  });

  it.each([
    "<!-- oc-council: council-1a2b-3c -->",
    "Council ID: council-1a2b-3c",
    "- **Council ID:** `council-1a2b-3c`",
  ])("reads the council id from '%s'", (line) => {
    expect(record(`# Lab\n${line}\nbody`).councilId).toBe("council-1a2b-3c");
  });

  it("has no council id without a marker and keeps the public decision closed", () => {
    expect(record("# Lab")).not.toHaveProperty("councilId");
    const root = filesOnly({ "concepts.md": "# Lab\n<!-- oc-council: council-1 -->" });
    const decision = readDecisionFile(root, "", "concepts.md")!;
    expect(Object.keys(decision).sort()).toEqual(["excerpt", "hasRecommendation", "path", "title", "updatedAt"]);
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
    `Council ID: ${id} (when writing this council's decision, stamp <!-- oc-council: ${id} --> on line 1 of concepts.md).`;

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
