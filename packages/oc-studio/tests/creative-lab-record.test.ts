import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readCappedText } from "../src/brand-summary.js";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig } from "../src/config.js";
import { assignCouncil, getCouncils, rememberCouncilDecision } from "../src/creative-lab-council.js";
import { readCreativeLabDecision, readDecisionFile, readDecisionRecord } from "../src/creative-lab-record.js";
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

function workspace(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), "oc-studio-lab-"));
  tempDirs.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const read = (root: string, slug?: string) => readCreativeLabDecision(root, listWorkspaceProjects(root), slug);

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

const inAlpha = { prompt: "Use projects/alpha/brief.md" };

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

  it("snapshots a decision in its session only", () => {
    const state = new EffortStateManager();
    const seat = launch(state, "a/x");
    const path = "projects/alpha/concepts.md";
    const decision = { path, updatedAt: iso(1), excerpt: "e", hasRecommendation: false };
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
    const root = workspace({ "projects/alpha/concepts.md": "# Result" });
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

describe("readCreativeLabDecision scope", () => {
  it("isolates project A from project B", () => {
    const root = workspace({ "projects/a/concepts.md": "# Alpha", "projects/b/concepts.md": "# Beta" });
    expect(read(root, "a")).toMatchObject({ projectId: "a", path: "projects/a/concepts.md", title: "Alpha" });
    expect(read(root, "b")).toMatchObject({ projectId: "b", path: "projects/b/concepts.md", title: "Beta" });
  });

  it("returns nothing without a slug when several projects exist", () => {
    const root = workspace({ "concepts.md": "# Root", "projects/a/concepts.md": "# A", "projects/b/brief.md": "b" });
    expect(read(root)).toBeUndefined();
  });

  it("uses the only project, or the root document when there are no projects", () => {
    expect(read(workspace({ "projects/a/concepts.md": "# A" }))?.path).toBe("projects/a/concepts.md");
    const flat = read(workspace({ "concepts.md": "# Root" }));
    expect(flat?.path).toBe("concepts.md");
    expect(flat).not.toHaveProperty("projectId");
  });

  it.each(["unknown", "__brand__", "all", "..", "../..", "a/../b", "/etc"])("rejects slug %s", (slug) => {
    const root = workspace({ "concepts.md": "# Root", "projects/a/concepts.md": "# A" });
    expect(read(root, slug)).toBeUndefined();
  });

  it("returns nothing for a missing or empty document", () => {
    expect(read(workspace())).toBeUndefined();
    expect(read(workspace({ "concepts.md": " \n " }))).toBeUndefined();
  });
});

describe("readCreativeLabDecision containment", () => {
  it("rejects a symlinked leaf, even when it points inside the workspace", () => {
    const outside = workspace({ "secret.md": "# Secret" });
    const root = workspace({ "projects/a/brief.md": "a", "projects/b/concepts.md": "# B" });
    symlinkSync(join(outside, "secret.md"), join(root, "projects/a/concepts.md"));
    expect(read(root, "a")).toBeUndefined();
    rmSync(join(root, "projects/a/concepts.md"));
    symlinkSync(join(root, "projects/b/concepts.md"), join(root, "projects/a/concepts.md"));
    expect(read(root, "a")).toBeUndefined();
  });

  it("rejects a symlinked parent even with a forged project list", () => {
    const outside = workspace({ "concepts.md": "# Secret" });
    const root = workspace({ "projects/a/brief.md": "a" });
    symlinkSync(outside, join(root, "projects/evil"));
    expect(readCreativeLabDecision(root, [{ id: "evil" }], "evil")).toBeUndefined();
  });

  it("caps the read at 32 KB and marks it truncated", () => {
    const small = read(workspace({ "concepts.md": "# T\nbody" }));
    expect(small).not.toHaveProperty("truncated");
    const late = `# T\n${"x".repeat(40_000)}\n## Recommendation\nLate`;
    const large = read(workspace({ "concepts.md": late }))!;
    expect(large.truncated).toBe(true);
    expect(large.hasRecommendation).toBe(false);
    expect(large.excerpt).toHaveLength(4000);
  });
});

describe("readCreativeLabDecision hardening", () => {
  it.each([5_000, 10_000])("marks a %s byte document whose excerpt was cut as truncated", (size) => {
    const record = read(workspace({ "concepts.md": "x".repeat(size) }))!;
    expect(record.excerpt).toHaveLength(4000);
    expect(record.truncated).toBe(true);
  });

  it("judges truncation by the recommendation section, not the whole file", () => {
    const short = read(workspace({ "concepts.md": `${"x".repeat(6_000)}\n## Recommendation\nPick B.` }))!;
    expect(short).not.toHaveProperty("truncated");
    const long = read(workspace({ "concepts.md": `## Recommendation\n${"y".repeat(5_000)}` }))!;
    expect(long.truncated).toBe(true);
  });

  it("applies project containment to Windows-style separators", () => {
    const escapes = ["..\\b\\exports\\other.png", "..\\..\\other\\img.png"];
    const root = workspace({
      "projects/a/concepts.md": [...escapes, "exports\\hero.png"].map((path) => `![x](${path})`).join("\n"),
      "projects/a/exports/hero.png": "x",
      "projects/b/exports/other.png": "x",
      // Literal POSIX file names that would satisfy an unnormalized lookup.
      ...Object.fromEntries(escapes.map((path) => [`projects/a/${path}`, "x"])),
    });
    expect(read(root, "a")!.mediaPaths).toEqual(["projects/a/exports/hero.png"]);
  });

  it("strips bidi, format and line separator characters from title and excerpt", () => {
    const record = read(workspace({ "concepts.md": "# Ti\u202Etle\u2028\nbo\u200Bdy\u2066\u2029" }))!;
    expect(record.title).toBe("Title");
    expect(record.excerpt).toBe("# Title\nbody");
  });
});

describe("readCappedText", () => {
  it("reads regular files and refuses a symlinked leaf", () => {
    const root = workspace({ "kit.json": "{}" });
    symlinkSync(join(root, "kit.json"), join(root, "link.json"));
    expect(readCappedText(join(root, "kit.json"), 10)).toBe("{}");
    expect(readCappedText(join(root, "link.json"), 10)).toBeUndefined();
  });
});

describe("readCreativeLabDecision content", () => {
  it.each(["Recommendation", "Öneri"])("prefers the ## %s section", (heading) => {
    const record = read(workspace({ "concepts.md": `# Lab\nintro\n## ${heading}\nPick B.\n### Why\nReach.\n## Next\nlater` }))!;
    expect(record.hasRecommendation).toBe(true);
    expect(record.excerpt).toBe(`## ${heading}\nPick B.\n### Why\nReach.`);
    expect(record.title).toBe("Lab");
    expect(Number.isNaN(Date.parse(record.updatedAt))).toBe(false);
  });

  it("falls back to the start of the document and caps the title", () => {
    const record = read(workspace({ "concepts.md": `# ${"t".repeat(300)}\nbody` }))!;
    expect(record.hasRecommendation).toBe(false);
    expect(record.excerpt.startsWith("# t")).toBe(true);
    expect(record.title).toHaveLength(160);
  });

  it("keeps only existing, non-empty image and video files of the same project", () => {
    const names = Array.from({ length: 8 }, (_, index) => `exports/n${index}.png`);
    const root = workspace({
      "projects/a/concepts.md": [
        "![hero](exports/hero.png)",
        "[cut](<exports/my cut.mp4>)",
        "`projects/a/exports/logo.svg` `projects/b/exports/other.png` [b](../b/exports/other.png)",
        "[gone](exports/gone.png) [empty](exports/empty.png) [doc](brief.md) [url](https://x.test/a.png)",
        "[link](exports/link.png)",
        "Produced files:",
        "- exports/logo.svg",
        ...names.map((name) => `- ${name}`),
      ].join("\n"),
      "projects/a/brief.md": "x",
      "projects/a/exports/hero.png": "x",
      "projects/a/exports/my cut.mp4": "x",
      "projects/a/exports/logo.svg": "x",
      "projects/a/exports/empty.png": "",
      "projects/b/exports/other.png": "x",
      ...Object.fromEntries(names.map((name) => [`projects/a/${name}`, "x"])),
    });
    symlinkSync(join(root, "projects/b/exports/other.png"), join(root, "projects/a/exports/link.png"));
    const paths = read(root, "a")!.mediaPaths!;
    // Linked files first, then declared deliverables, capped at six.
    expect(paths).toEqual(
      ["hero.png", "my cut.mp4", "logo.svg", "n0.png", "n1.png", "n2.png"].map((name) => `projects/a/exports/${name}`),
    );
  });
});

type Schema = {
  type?: string; properties?: Record<string, Schema>; required?: readonly string[];
  additionalProperties?: boolean | Schema; items?: Schema; enum?: readonly unknown[];
};

function violations(value: unknown, schema: Schema, at = "$"): string[] {
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: enum`];
  if (schema.type === "array") {
    if (!Array.isArray(value)) return [`${at}: not an array`];
    return value.flatMap((item, index) => violations(item, schema.items ?? {}, `${at}[${index}]`));
  }
  if (schema.type !== "object") {
    return !schema.type || typeof value === schema.type || (schema.type === "integer" && Number.isInteger(value))
      ? [] : [`${at}: not a ${schema.type}`];
  }
  const record = value as Record<string, unknown>;
  const missing = (schema.required ?? []).filter((key) => record[key] === undefined).map((key) => `${at}.${key}: missing`);
  return [...missing, ...Object.entries(record).flatMap(([key, item]) => {
    const child = schema.properties?.[key];
    if (child) return violations(item, child, `${at}.${key}`);
    return schema.additionalProperties === false ? [`${at}.${key}: unexpected`] : [];
  })];
}

describe("readDecisionRecord identity", () => {
  const record = (content: string) =>
    readDecisionRecord(realpathSync(workspace({ "concepts.md": content })), "", "concepts.md")!;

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
    const root = realpathSync(workspace({ "concepts.md": "# Lab\n<!-- oc-council: council-1 -->" }));
    const decision = readDecisionFile(root, "", "concepts.md")!;
    expect(Object.keys(decision).sort()).toEqual(["excerpt", "hasRecommendation", "path", "title", "updatedAt"]);
  });
});

describe("getState creative lab decision", () => {
  function handlers(root: string) {
    const config = createDefaultConfig();
    return createServerHandlers({
      ctx: { session: { get: async () => ({}) } } as never,
      config,
      loaded: { config, warnings: [], configPaths: { global: "/g.json", loaded: [] }, globalPath: "/g.json", loadedPaths: [] },
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [],
      workspaceDir: root,
      emitState: async () => undefined,
      emitPreview: async () => undefined,
    });
  }

  it("returns the scoped decision and matches the closed output schema", async () => {
    const root = workspace({
      "projects/a/concepts.md": "# A\n![x](x.png)\n## Recommendation\nGo.",
      "projects/a/x.png": "x",
      "projects/b/concepts.md": "# B",
    });
    const schema = OcStudioRpc.methods.getState.output as unknown as Schema;
    const state = await handlers(root).getState({ sessionID: "s1", projectSlug: "a" });
    expect(state.creativeLabDecision).toMatchObject({ projectId: "a", mediaPaths: ["projects/a/x.png"] });
    expect(violations(state, schema)).toEqual([]);
    const extra = { ...state, creativeLabDecision: { ...state.creativeLabDecision, surprise: 1 } };
    expect(violations(extra, schema)).toEqual(["$.creativeLabDecision.surprise: unexpected"]);
    expect(await handlers(root).getState({ sessionID: "s1" })).not.toHaveProperty("creativeLabDecision");
  });

  it("accepts an optional projectSlug in the closed input schema", () => {
    const schema = OcStudioRpc.methods.getState.input as unknown as Schema;
    expect(violations({ sessionID: "s1", projectSlug: "a" }, schema)).toEqual([]);
    expect(violations({ sessionID: "s1" }, schema)).toEqual([]);
  });
});
