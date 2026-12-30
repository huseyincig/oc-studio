/** A first delegation may name a project that does not exist yet; its scratch still needs provenance. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCleanupEngine } from "../src/cleanup/cleanup-engine.js";
import { createProvenanceStore } from "../src/cleanup/cleanup-provenance.js";
import { commitScratchRoot, createScratchTracker } from "../src/cleanup/cleanup-scratch.js";
import { memoryStorage, write } from "./cleanup-auto-close-fixtures.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const makeDir = (): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "oc-new-project-")));
  temporary.push(dir);
  return dir;
};

function setup() {
  const workspace = makeDir();
  const store = createProvenanceStore(memoryStorage());
  const ctx = { session: { get: async () => ({ location: { directory: workspace } }) } };
  const scratch = createScratchTracker({ store, ctx });
  const engine = createCleanupEngine({ store, getActivity: () => undefined });
  return { workspace, store, scratch, engine };
}

const layouts = [
  ["projects/new", "new"],
  ["acme/projects/new", "acme:new"],
] as const;

describe("scratch for a project that does not exist yet", () => {
  it.each(layouts)("plans %s without writing anything", async (relative) => {
    const env = setup();
    const plan = await env.scratch.prepare("root", `Cut out the subject into ${relative}/deliverables/a.png`);
    expect(plan?.project.relative).toBe(relative);
    expect(readdirSync(env.workspace)).toEqual([]);
  });

  it.each(layouts)("tracks and auto-closes the scratch of %s", async (relative, projectId) => {
    const env = setup();
    const project = join(env.workspace, relative);
    const plan = (await env.scratch.prepare("root", `Work in ${relative}`))!;
    const created = env.scratch.create(plan)!;
    expect(created.project).toMatchObject({ root: project, dev: expect.stringMatching(/^\d+$/) });
    expect(created.project.ino).toMatch(/^\d+$/);
    expect(await env.scratch.commit(created, "root", "call-1")).toBe(true);
    await env.scratch.settle("root", "call-1", { prompt: plan.line, childSessionId: "child", running: false });
    const temp = write(project, `.oc-work/${created.callId}/tmp.txt`);
    const final = write(project, "deliverables/final.png");

    expect(await env.engine.autoClose(env.workspace, projectId, { sessionID: "root" }))
      .toMatchObject({ ran: true, reclaimedCount: 1 });
    expect(existsSync(temp)).toBe(false);
    expect(existsSync(join(project, ".oc-work"))).toBe(false);
    expect(existsSync(final)).toBe(true);
  });

  it("shares a new project between two launches planned before either created it", async () => {
    const env = setup();
    const first = (await env.scratch.prepare("root", "projects/new"))!;
    const second = (await env.scratch.prepare("root", "projects/new"))!;
    const a = env.scratch.create(first)!;
    const b = env.scratch.create(second)!;
    expect(b.project.ino).toBe(a.project.ino);
    expect(b.project.ino).toMatch(/^\d+$/);
  });

  it("rolls back only the folder of a refused launch", async () => {
    const env = setup();
    const project = join(env.workspace, "projects/new");
    const plan = (await env.scratch.prepare("root", "projects/new"))!;
    const created = env.scratch.create(plan)!;
    await env.scratch.commit(created, "root", "call-1");
    const other = write(project, "brief.md");
    await env.scratch.abandonRefused({ prompt: plan.line });

    expect(existsSync(join(project, ".oc-work", created.callId))).toBe(false);
    expect(existsSync(other)).toBe(true);
    const read = await env.store.read(project);
    expect(read.status === "ok" && read.record.roots).toEqual([]);
  });

  it("prefers the existing project over a missing one named beside it", async () => {
    const env = setup();
    mkdirSync(join(env.workspace, "projects/p1"), { recursive: true });
    const plan = await env.scratch.prepare("root", "Edit projects/p1 like projects/old");
    expect(plan?.project.relative).toBe("projects/p1");
  });

  it("plans nothing when several missing projects are named", async () => {
    const env = setup();
    expect(await env.scratch.prepare("root", "projects/a and projects/b")).toBeUndefined();
  });

  it.each([
    "Write the overview to projects/index.md",
    "Write the overview to projects/index.md.",
    "Work in projects/2026-12-30-<slug>/",
    "Work in projects/YYYY-MM-DD-slug/",
    "Work in projects/${slug}/",
    "Work in projects/2026-12-30-{slug}/",
    "List projects/2026-*",
    "Work in acme/projects/client-[name]",
  ])("creates nothing for %s", async (prompt) => {
    const env = setup();
    expect(await env.scratch.prepare("root", prompt)).toBeUndefined();
    expect(readdirSync(env.workspace)).toEqual([]);
  });

  it("accepts a dotted folder name written with a trailing slash", async () => {
    const env = setup();
    const plan = await env.scratch.prepare("root", "Work in projects/launch.v2/");
    expect(plan?.project.relative).toBe("projects/launch.v2");
  });

  it("keeps an existing folder whose name looks like a file", async () => {
    const env = setup();
    mkdirSync(join(env.workspace, "projects/launch.v2"), { recursive: true });
    const plan = await env.scratch.prepare("root", "Work in projects/launch.v2");
    expect(plan?.project.relative).toBe("projects/launch.v2");
  });

  it.each(["projects/refused-new", "acme/projects/refused-new"])("leaves nothing of a refused %s", async (relative) => {
    const env = setup();
    const plan = (await env.scratch.prepare("root", relative))!;
    const created = env.scratch.create(plan)!;
    await env.scratch.commit(created, "root", "call-1");
    await env.scratch.abandonRefused({ prompt: plan.line });
    expect(readdirSync(env.workspace)).toEqual([]);
  });

  it("leaves nothing of a new project whose provenance was not recorded", async () => {
    const env = setup();
    const plan = (await env.scratch.prepare("root", "projects/refused-new"))!;
    const created = env.scratch.create(plan)!;
    const store = { ...env.store, update: async () => { throw new Error("storage"); } };
    expect(await commitScratchRoot(store, created)).toBe(false);
    expect(readdirSync(env.workspace)).toEqual([]);
  });

  it("keeps the folders that existed before a refused launch", async () => {
    const env = setup();
    mkdirSync(join(env.workspace, "projects"));
    const plan = (await env.scratch.prepare("root", "projects/refused-new"))!;
    await env.scratch.commit(env.scratch.create(plan)!, "root", "call-1");
    await env.scratch.abandonRefused({ prompt: plan.line });
    expect(readdirSync(env.workspace)).toEqual(["projects"]);
    expect(readdirSync(join(env.workspace, "projects"))).toEqual([]);
  });

  it("keeps a new project another launch is using", async () => {
    const env = setup();
    const first = (await env.scratch.prepare("root", "projects/new"))!;
    const second = (await env.scratch.prepare("root", "projects/new"))!;
    await env.scratch.commit(env.scratch.create(first)!, "root", "call-1");
    const other = env.scratch.create(second)!;
    await env.scratch.commit(other, "root", "call-2");
    await env.scratch.abandonRefused({ prompt: first.line });
    expect(existsSync(join(env.workspace, "projects/new/.oc-work", other.callId))).toBe(true);
  });

  it.each([
    ["projects", "projects/new"],
    ["acme", "acme/projects/new"],
    ["acme/projects", "acme/projects/new"],
    ["projects/new", "projects/new"],
  ])("refuses a symlinked %s folder", async (link, relative) => {
    const env = setup();
    const outside = makeDir();
    mkdirSync(join(env.workspace, link, ".."), { recursive: true });
    symlinkSync(outside, join(env.workspace, link), "junction");
    expect(await env.scratch.prepare("root", `Work in ${relative}`)).toBeUndefined();
    expect(readdirSync(outside)).toEqual([]);
  });

  it("creates nothing through a link that appears after planning", async () => {
    const env = setup();
    const outside = makeDir();
    const plan = (await env.scratch.prepare("root", "projects/new"))!;
    symlinkSync(outside, join(env.workspace, "projects"), "junction");
    expect(env.scratch.create(plan)).toBeUndefined();
    expect(readdirSync(outside)).toEqual([]);
  });
});
