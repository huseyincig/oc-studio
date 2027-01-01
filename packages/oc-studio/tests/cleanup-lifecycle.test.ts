import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync,
  symlinkSync, truncateSync, writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionProbe } from "../src/campaign-continuity.js";
import { createCleanupEngine } from "../src/cleanup/cleanup-engine.js";
import { workspaceRelative } from "../src/cleanup/cleanup-evidence.js";
import { hashFileAsync } from "../src/cleanup/cleanup-hash.js";
import { removeStaleLock, withProjectLock } from "../src/cleanup/cleanup-lock.js";
import type { CleanupEngineOptions } from "../src/cleanup/cleanup-engine.js";
import {
  assertCleanupWorkspace, isSafeName, isScratchName, resolveProjectTarget, resolveStrictCleanupWorkspaceRoot,
} from "../src/cleanup/cleanup-paths.js";
import { cleanupStorageKey, createProvenanceStore } from "../src/cleanup/cleanup-provenance.js";
import { assignedScratchId, createScratchTracker, registerScratchRoot } from "../src/cleanup/cleanup-scratch.js";
import { registerCleanupTool } from "../src/cleanup/cleanup-tool.js";
import type { CleanupCallContext } from "../src/cleanup/cleanup-tool.js";
import { createDefaultConfig } from "../src/config.js";
import { createFileWriteLease } from "../src/file-write-lease.js";
import { listWorkspaceAssets } from "../src/workspace-assets.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const DAY = 86_400_000;

function makeDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "oc-cleanup-")));
  temporary.push(dir);
  return dir;
}

function write(root: string, path: string, content = "data"): string {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

function memoryStorage() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key: string) => structuredClone(data.get(key)),
    set: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
    remove: async (key: string) => void data.delete(key),
  };
}

async function setup(options: Partial<CleanupEngineOptions> & { projectId?: string; terminal?: boolean } = {}) {
  const projectId = options.projectId ?? "p1";
  const relative = projectId.includes(":") ? projectId.replace(":", "/projects/") : `projects/${projectId}`;
  const workspace = makeDir();
  const project = join(workspace, relative);
  mkdirSync(project, { recursive: true });
  const storage = memoryStorage();
  const store = createProvenanceStore(storage);
  const clock = { now: Date.now() };
  const engine = createCleanupEngine({
    store, getActivity: () => undefined, minAgeMs: 0, now: () => clock.now, ...options,
  });
  const scratch = (await registerScratchRoot(store, { workspaceRoot: workspace, projectId }))!;
  const scratchRel = `.oc-work/${scratch.callId}`;
  if (options.terminal !== false) {
    await store.update(project, (record) => {
      record.roots[0]!.state = "terminal";
    });
  }
  const plan = () => engine.plan(workspace, projectId);
  const apply = async () => engine.apply(workspace, projectId, (await plan()).planId);
  const classOf = async (path: string) => (await plan()).candidates.find((item) => item.path === path)?.class;
  const record = async () => {
    const read = await store.read(project);
    if (read.status !== "ok") throw new Error(read.status);
    return read.record;
  };
  return { workspace, project, projectId, storage, store, engine, clock, scratch, scratchRel, plan, apply, classOf, record };
}

describe("cleanup happy path", () => {
  it.each(["p1", "acme:p1"])("quarantines, restores and purges in %s", async (projectId) => {
    const env = await setup({ projectId });
    const rel = `${env.scratchRel}/tmp.txt`;
    const file = write(env.project, rel, "temporary");

    const plan = await env.plan();
    expect(plan.readOnly).toEqual([]);
    expect(plan.counts).toEqual({ PROTECT: 0, QUARANTINE: 1, REVIEW: 0 });
    expect(existsSync(file)).toBe(true);

    const applied = await env.engine.apply(env.workspace, projectId, plan.planId);
    expect(applied).toMatchObject({ quarantinedCount: 1, quarantinedBytes: 9, reclaimedBytes: 0, errors: [] });
    expect(existsSync(file)).toBe(false);
    await expect(env.engine.apply(env.workspace, projectId, plan.planId)).rejects.toThrow(/planId/);

    const { quarantineId } = applied.quarantine[0]!;
    write(env.project, rel, "newer work");
    const conflict = await env.engine.restore(env.workspace, projectId, quarantineId);
    expect(conflict).toMatchObject({ restored: false, reason: expect.stringContaining("conflict") });
    expect(readFileSync(file, "utf8")).toBe("newer work");
    rmSync(join(env.project, env.scratchRel), { recursive: true });
    expect(await env.engine.restore(env.workspace, projectId, quarantineId)).toMatchObject({ restored: true });
    expect(readFileSync(file, "utf8")).toBe("temporary");

    await env.apply();
    const early = await env.plan();
    expect(await env.engine.purge(env.workspace, projectId, early.planId)).toMatchObject({ purgedCount: 0, reclaimedBytes: 0 });
    env.clock.now += 8 * DAY;
    const late = await env.plan();
    expect(await env.engine.purge(env.workspace, projectId, late.planId)).toMatchObject({ purgedCount: 1, reclaimedBytes: 9 });
    expect((await env.record()).roots.flatMap((root) => root.quarantineEntries)).toEqual([]);
    expect(existsSync(join(env.project, ".oc-work", ".quarantine"))).toBe(false);
    expect(existsSync(join(env.project, env.scratchRel))).toBe(false);
  });

  it("refuses a planId of another project", async () => {
    const env = await setup();
    mkdirSync(join(env.workspace, "projects/p2"), { recursive: true });
    const { planId } = await env.plan();
    await expect(env.engine.apply(env.workspace, "p2", planId)).rejects.toThrow(/planId/);
  });
});

describe("cleanup of dot-prefixed scratch names", () => {
  it("quarantines them, keeps provenance readable and restores or purges them", async () => {
    const env = await setup();
    const rels = [
      `${env.scratchRel}/snapshots/.hyperframes-export.json`,
      `${env.scratchRel}/.render-raw.hf-transaction-ab12/frame.png`,
    ];
    for (const rel of rels) {
      write(env.project, rel);
      expect(await env.classOf(rel)).toBe("QUARANTINE");
    }

    const applied = await env.apply();
    expect(applied).toMatchObject({ quarantinedCount: 2, reviewCount: 0, errors: [] });
    const entries = (await env.record()).roots.flatMap((root) => root.quarantineEntries);
    expect(entries.map((entry) => entry.originRel).sort()).toEqual([...rels].sort());
    expect(entries.map((entry) => entry.name)).toContain(".hyperframes-export.json");
    expect((await env.plan()).readOnly).toEqual([]);

    for (const { quarantineId } of applied.quarantine) {
      expect(await env.engine.restore(env.workspace, "p1", quarantineId)).toMatchObject({ restored: true });
    }
    for (const rel of rels) expect(readFileSync(join(env.project, rel), "utf8")).toBe("data");
  });

  it.each([" lead", "trail.", "trail ", "bad\u0001name"])("still holds %j for review", async (name) => {
    const env = await setup();
    const rel = `${env.scratchRel}/${name}`;
    write(env.project, rel);
    expect(await env.classOf(rel)).toBe("REVIEW");
  });
});

describe("scratch name rule", () => {
  it("allows a leading dot and nothing else isSafeName refuses", () => {
    for (const name of [".hyperframes-export.json", ".render-raw.hf-transaction-1", "a.txt"]) {
      expect(isScratchName(name)).toBe(true);
    }
    for (const name of ["", ".", "..", "...", " a", "\ta", "a ", "a.", "a/b", "a\\b", "a\u0000b"]) {
      expect(isScratchName(name)).toBe(false);
    }
    expect(isSafeName(".hidden")).toBe(false);
  });
});

describe("cleanup never trusts project files", () => {
  it("keeps files without host provenance, legacy folders and .oc-inkscape", async () => {
    const env = await setup();
    const user = write(env.project, ".oc-work/mine.txt");
    const forged = write(env.project, ".oc-work/call-forged/asset.png");
    write(env.project, ".oc-work/manifest.json", JSON.stringify({ roots: [{ callId: "call-forged", state: "terminal" }] }));
    write(env.project, "sources/a.svg");
    write(env.project, "exports/b.png");
    write(env.project, "qa/notes.txt");
    write(env.project, ".oc-inkscape/session.svg");

    const plan = await env.plan();
    expect(plan.counts.QUARANTINE).toBe(0);
    expect(plan.candidates.map((item) => item.path)).not.toContain(".oc-inkscape/session.svg");
    expect(plan.candidates.filter((item) => item.class === "REVIEW")).toHaveLength(6);
    expect((await env.apply()).quarantinedCount).toBe(0);
    for (const file of [user, forged]) expect(existsSync(file)).toBe(true);
  });

  it.each(["missing", "corrupt", "conflicting"])("is read-only when the host record is %s", async (kind) => {
    const env = await setup();
    const file = write(env.project, `${env.scratchRel}/tmp.txt`);
    const key = cleanupStorageKey(env.project);
    if (kind === "missing") env.storage.data.delete(key);
    else if (kind === "corrupt") env.storage.data.set(key, { version: 1, roots: "x" });
    else {
      const record = await env.record();
      env.storage.data.set(key, { ...record, roots: [...record.roots, ...record.roots] });
    }
    const plan = await env.plan();
    expect(plan.counts.QUARANTINE).toBe(0);
    expect(plan.readOnly.join(" ")).toContain("provenance");
    await expect(env.engine.apply(env.workspace, "p1", plan.planId)).rejects.toThrow(/read-only/);
    expect(existsSync(file)).toBe(true);
  });

  it("does not adopt a replaced scratch folder", async () => {
    const env = await setup();
    renameSync(join(env.project, env.scratchRel), join(env.project, "old"));
    write(env.project, `${env.scratchRel}/tmp.txt`);
    expect(await env.classOf(`${env.scratchRel}/tmp.txt`)).toBe("REVIEW");
  });
});

describe("cleanup containment", () => {
  it("refuses a project folder that is a link into another client", async () => {
    const env = await setup({ projectId: "bb:p1" });
    write(env.project, "final.png");
    mkdirSync(join(env.workspace, "aa/projects"), { recursive: true });
    symlinkSync(env.project, join(env.workspace, "aa/projects/p1"), "dir");
    await expect(env.engine.plan(env.workspace, "aa:p1")).rejects.toThrow(/not a real project folder/);
  });

  it("never moves through a cross-client file link or a hard link", async () => {
    const env = await setup({ projectId: "aa:p1" });
    const other = write(env.workspace, "bb/projects/p1/client.txt", "client b");
    symlinkSync(other, join(env.project, env.scratchRel, "link.txt"));
    symlinkSync(dirname(other), join(env.project, env.scratchRel, "linked-dir"), "dir");
    linkSync(other, join(env.project, env.scratchRel, "hard.txt"));
    const applied = await env.apply();
    expect(applied).toMatchObject({ quarantinedCount: 0, reviewCount: 3 });
    expect(readFileSync(other, "utf8")).toBe("client b");
    expect(readdirSync(join(env.project, env.scratchRel))).toHaveLength(3);
  });

  it.each(["../p1", "a:..", "projects/p1", ""])("refuses the project id %j", async (projectId) => {
    const env = await setup();
    await expect(env.engine.plan(env.workspace, projectId)).rejects.toThrow(/oc_cleanup refused/);
  });

  it("skips a file that changed between plan and apply", async () => {
    const env = await setup();
    const file = write(env.project, `${env.scratchRel}/tmp.txt`, "aaaa");
    const same = write(env.project, `${env.scratchRel}/other.txt`, "aaaa");
    const { planId } = await env.plan();
    writeFileSync(file, "a longer body");
    writeFileSync(same, "bbbb");
    const applied = await env.engine.apply(env.workspace, "p1", planId);
    expect(applied.quarantinedCount).toBe(0);
    expect(applied.skipped).toHaveLength(2);
    expect(readFileSync(same, "utf8")).toBe("bbbb");
  });

  it("holds back files younger than the minimum age", async () => {
    const env = await setup({ minAgeMs: 5_000 });
    write(env.project, `${env.scratchRel}/tmp.txt`);
    expect(await env.classOf(`${env.scratchRel}/tmp.txt`)).toBe("REVIEW");
    env.clock.now += 10_000;
    expect(await env.classOf(`${env.scratchRel}/tmp.txt`)).toBe("QUARANTINE");
  });

  it("releases the project lock and refuses while another process holds it", async () => {
    const env = await setup();
    write(env.project, `${env.scratchRel}/tmp.txt`);
    const lock = write(env.project, ".oc-work/.cleanup.lock", JSON.stringify({ pid: 1, host: "elsewhere" }));
    await expect(env.apply()).rejects.toThrow(/another cleanup/);
    rmSync(lock);
    expect((await env.apply()).quarantinedCount).toBe(1);
    expect(existsSync(lock)).toBe(false);
  });
});

describe("cleanup activity guard", () => {
  it.each([
    ["a worker", () => "a delegated worker is still active."],
    ["an unknown state", () => {
      throw new Error("no state");
    }],
  ])("is read-only with %s", async (_label, getActivity) => {
    const env = await setup({ getActivity });
    const file = write(env.project, `${env.scratchRel}/tmp.txt`);
    await expect(env.apply()).rejects.toThrow(/read-only/);
    expect(existsSync(file)).toBe(true);
  });

  it("is read-only while a scratch root is not confirmed finished", async () => {
    const env = await setup({ terminal: false });
    write(env.project, `${env.scratchRel}/tmp.txt`);
    await expect(env.apply()).rejects.toThrow(/still active/);
  });

  it("reports a held file-write lease under the project", async () => {
    const workspace = makeDir();
    const lease = createFileWriteLease({ workspaceDir: workspace });
    const project = join(workspace, "projects/p1");
    mkdirSync(project, { recursive: true });
    expect(lease.touches(project)).toBe(false);
    await lease.wrapBefore(async () => undefined)({
      tool: "write", sessionID: "s", id: "c", input: { path: join(project, "a.txt") },
    } as never);
    expect(lease.touches(project)).toBe(true);
    expect(lease.touches(join(workspace, "projects/p"))).toBe(false);
    lease.dispose();
  });
});

describe("cleanup QA evidence", () => {
  it.each(["not json", "[]", "x".repeat(70_000)])("makes the project read-only for a bad report", async (content) => {
    const env = await setup();
    const file = write(env.project, `${env.scratchRel}/tmp.txt`);
    write(env.project, "qa/hero/qa-report.json", content);
    const plan = await env.plan();
    expect(plan.counts.QUARANTINE).toBe(0);
    await expect(env.engine.apply(env.workspace, "p1", plan.planId)).rejects.toThrow(/QA report/);
    expect(existsSync(file)).toBe(true);
  });

  it.each([
    ["workspace path", (rel: string) => `projects/p1/${rel}`],
    ["project path", (rel: string) => rel],
    ["case variant", (rel: string) => `PROJECTS/P1/${rel.toUpperCase()}`],
    ["backslashes", (rel: string) => rel.replaceAll("/", "\\")],
  ])("protects evidence named by %s", async (_label, name) => {
    const env = await setup();
    const rel = `${env.scratchRel}/proof.png`;
    write(env.project, rel);
    write(env.project, "qa/qa-report.json", JSON.stringify({ checked: [name(rel)] }));
    expect(await env.classOf(rel)).toBe("PROTECT");
    expect((await env.apply()).quarantinedCount).toBe(0);
  });

  it.each(["project", "workspace"])("is read-only when a linked %s qa folder could hide a report", async (scope) => {
    const env = await setup();
    write(env.project, `${env.scratchRel}/tmp.txt`);
    const elsewhere = makeDir();
    write(elsewhere, "qa-report.json", "{}");
    const qa = join(scope === "project" ? env.project : env.workspace, "qa");
    mkdirSync(qa);
    symlinkSync(elsewhere, join(qa, "hero"), "dir");
    await expect(env.apply()).rejects.toThrow(/link inside a qa folder/);
  });

  it("reads workspace-level legacy reports", async () => {
    const env = await setup();
    const rel = `${env.scratchRel}/proof.png`;
    write(env.project, rel);
    write(env.workspace, "qa/x/qa-report.json", JSON.stringify({ fileHashes: [{ path: `projects/p1/${rel}`, sha256: "a" }] }));
    expect(await env.classOf(rel)).toBe("PROTECT");
  });
});

describe("cleanup crash recovery", () => {
  async function interrupted(moved: boolean) {
    const env = await setup();
    const file = write(env.project, `${env.scratchRel}/tmp.txt`, "crash");
    // QA evidence stays put, so the scratch folder survives the move as it would after a crash.
    write(env.project, `${env.scratchRel}/keep.txt`);
    write(env.project, "qa/qa-report.json", JSON.stringify({ checked: [`${env.scratchRel}/keep.txt`] }));
    await env.apply();
    const [entry] = (await env.record()).roots[0]!.quarantineEntries;
    const held = join(env.project, ".oc-work/.quarantine", entry!.id, entry!.name);
    if (!moved) renameSync(held, file);
    await env.store.update(env.project, (record) => {
      record.roots[0]!.quarantineEntries = [];
      record.roots[0]!.pendingIntent = {
        op: "quarantine", quarantineId: entry!.id, quarantineName: `${entry!.id}/${entry!.name}`,
        originRel: entry!.originRel, dev: entry!.dev, ino: entry!.ino, size: entry!.size, sha256: entry!.sha256, at: 1,
      };
    });
    return { env, file, held, entry: entry! };
  }

  it("records a move that finished before the crash", async () => {
    const { env, held, entry } = await interrupted(true);
    const plan = await env.plan();
    expect(plan.quarantine.map((item) => item.quarantineId)).toEqual([entry.id]);
    expect((await env.record()).roots[0]!.pendingIntent).toBeUndefined();
    expect(existsSync(held)).toBe(true);
  });

  it("forgets a move that never happened", async () => {
    const { env, file } = await interrupted(false);
    const plan = await env.plan();
    expect(plan.quarantine).toEqual([]);
    expect(plan.counts.QUARANTINE).toBe(1);
    expect(existsSync(file)).toBe(true);
  });

  it("finishes a restore interrupted between link and unlink", async () => {
    const { env, file, held } = await interrupted(true);
    linkSync(held, file);
    await env.store.update(env.project, (record) => {
      record.roots[0]!.pendingIntent!.op = "restore";
    });
    await env.plan();
    expect(existsSync(held)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("crash");
    expect(await env.classOf(`${env.scratchRel}/tmp.txt`)).toBe("QUARANTINE");
  });

  it("stays read-only when both sides are ambiguous", async () => {
    const { env, file, held } = await interrupted(true);
    writeFileSync(file, "someone else");
    const plan = await env.plan();
    expect(plan.readOnly.join(" ")).toContain("human check");
    expect(existsSync(held)).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("someone else");
  });
});

describe("cleanup workspace root", () => {
  const session = (result: () => unknown) => ({ session: { get: async () => result() }, location: { directory: "/fallback" } });

  it("never falls back to the plugin folder", async () => {
    const failing = session(() => {
      throw new Error("gone");
    });
    await expect(resolveStrictCleanupWorkspaceRoot(failing, "s")).rejects.toThrow(/could not read/);
    await expect(resolveStrictCleanupWorkspaceRoot(session(() => ({})), "s")).rejects.toThrow(/no workspace folder/);
    await expect(resolveStrictCleanupWorkspaceRoot(session(() => ({})), undefined)).rejects.toThrow(/no readable session/);
  });

  it("refuses the home folder, filesystem root and global config", () => {
    for (const root of ["/", homedir(), dirname(homedir()), join(homedir(), ".config"), join(homedir(), ".config/opencode/x")]) {
      expect(() => assertCleanupWorkspace(root)).toThrow(/oc_cleanup refused/);
    }
  });
});

describe("cleanup scratch tracking", () => {
  async function tracked(prompt = "Edit projects/p1 assets") {
    const workspace = makeDir();
    const project = join(workspace, "projects/p1");
    mkdirSync(project, { recursive: true });
    const store = createProvenanceStore(memoryStorage());
    const ctx = { session: { get: async () => ({ location: { directory: workspace } }) } };
    const tracker = createScratchTracker({ store, ctx });
    const plan = await tracker.prepare("root", prompt);
    const state = async () => {
      const read = await store.read(project);
      return read.status === "ok" ? read.record.roots.map((root) => root.state) : [];
    };
    return { workspace, project, tracker, plan, state };
  }

  it("creates nothing without exactly one project", async () => {
    for (const prompt of ["Write copy", "projects/a and projects/b", "projects/p1 and projects/p2"]) {
      const env = await tracked("x");
      mkdirSync(join(env.workspace, "projects/p2"));
      expect(await env.tracker.prepare("root", prompt)).toBeUndefined();
      expect(existsSync(join(env.project, ".oc-work"))).toBe(false);
    }
  });

  it("follows a foreground call to its end", async () => {
    const env = await tracked();
    const created = env.tracker.create(env.plan!)!;
    await env.tracker.commit(created, "root", "call-1");
    expect(await env.state()).toEqual(["active"]);
    await env.tracker.settle("root", "call-1", { prompt: env.plan!.line, childSessionId: "child", running: false });
    expect(await env.state()).toEqual(["terminal"]);
    await env.tracker.childStarted("child");
    expect(await env.state()).toEqual(["active"]);
    await env.tracker.childEnded("child");
    expect(await env.state()).toEqual(["terminal"]);
  });

  it("finishes the only folder of a call when the host reports the original prompt", async () => {
    const env = await tracked();
    await env.tracker.commit(env.tracker.create(env.plan!)!, "root", "call-1");
    await env.tracker.settle("root", "call-1", { prompt: "Edit projects/p1 assets", running: false });
    expect(await env.state()).toEqual(["terminal"]);
  });

  it.each([false, true])("keeps a background child active until it ends (ended first: %s)", async (first) => {
    const env = await tracked();
    await env.tracker.commit(env.tracker.create(env.plan!)!, "root", "call-1");
    if (first) await env.tracker.childEnded("child");
    await env.tracker.settle("root", "call-1", { prompt: env.plan!.line, childSessionId: "child", running: true });
    expect(await env.state()).toEqual([first ? "terminal" : "active"]);
    await env.tracker.childEnded("child");
    expect(await env.state()).toEqual(["terminal"]);
  });
});

describe("oc_cleanup authorization", () => {
  type Execute = (input: unknown, context?: CleanupCallContext) => Promise<{ content: string }>;
  async function tool(record: (sessionID: string) => unknown) {
    const env = await setup();
    let execute: Execute | undefined;
    let options: unknown;
    const ctx = { session: { get: async ({ sessionID }: { sessionID: string }) => record(sessionID) } };
    registerCleanupTool(
      { add: (entry) => { execute = entry.execute as Execute; options = entry.options; } },
      { ctx, getConfig: createDefaultConfig, engine: env.engine },
    );
    const run = (context: CleanupCallContext) => execute!({ action: "plan", projectId: "p1" }, context);
    return { env, run, execute: execute!, options };
  }
  const director = (workspace: () => string, extra: Record<string, unknown> = {}) => () =>
    ({ agent: "creative-director", location: { directory: workspace() }, ...extra });

  it("allows the root director and registers outside Code Mode", async () => {
    let workspace = "";
    const { env, run, execute, options } = await tool(director(() => workspace));
    workspace = env.workspace;
    expect(options).toEqual({ codemode: false });
    const context = { agent: "creative-director", sessionID: "root" };
    expect(JSON.parse((await run(context)).content).action).toBe("plan");
    for (const input of [{ action: "plan", projectId: "p1", paths: ["x"] }, { action: "apply", projectId: "p1" }]) {
      await expect(execute(input, context)).rejects.toThrow(/oc_cleanup refused/);
    }
  });

  it.each([
    "build", "plan", "art-director", "copywriter", "motion-designer", "brand-strategist", "brand-guardian",
    "creative-lab-seat", "", undefined,
  ])("refuses the agent %j", async (agent) => {
    const { run } = await tool(() => ({ agent: "creative-director" }));
    await expect(run({ sessionID: "s", ...(agent === undefined ? {} : { agent }) })).rejects.toThrow(/root session/);
  });

  it.each([
    ["an unknown session", () => undefined],
    ["a session of another agent", () => ({ agent: "build" })],
    ["a director running as a child", () => ({ agent: "creative-director", parentID: "parent" })],
    ["a failing lookup", () => {
      throw new Error("gone");
    }],
  ])("refuses %s", async (_label, record) => {
    const { run } = await tool(record);
    await expect(run({ agent: "creative-director", sessionID: "s" })).rejects.toThrow(/oc_cleanup refused/);
  });

  it("refuses Code Mode and a missing session id", async () => {
    const { run } = await tool(() => ({ agent: "creative-director" }));
    await expect(run({ agent: "creative-director", sessionID: "s", codemode: true })).rejects.toThrow(/Code Mode/);
    await expect(run({ agent: "creative-director" })).rejects.toThrow(/root session/);
  });
});

describe("cleanup stale scratch roots", () => {
  async function stale(probe?: SessionProbe, childSessionId?: string) {
    const workspace = makeDir();
    const project = join(workspace, "projects/p1");
    mkdirSync(project, { recursive: true });
    const store = createProvenanceStore(memoryStorage());
    const first = (await registerScratchRoot(store, {
      workspaceRoot: workspace, projectId: "p1", ...(childSessionId ? { childSessionId } : {}),
    }))!;
    // A new tracker stands for the plugin instance after a restart.
    const ctx = { session: { get: async () => ({}) } };
    const tracker = createScratchTracker({ store, ctx, ...(probe ? { probe } : {}) });
    const engine = createCleanupEngine({
      store, getActivity: () => undefined, settleStale: (root) => tracker.settleStale(root), minAgeMs: 0,
    });
    const state = async () => {
      const read = await store.read(project);
      return read.status === "ok" ? read.record.roots.map((root) => root.state) : [];
    };
    const later = (await registerScratchRoot(store, { workspaceRoot: workspace, projectId: "p1" }))!;
    await store.update(project, (record) => {
      record.roots[1]!.state = "terminal";
    });
    write(project, `.oc-work/${first.callId}/left.txt`);
    write(project, `.oc-work/${later.callId}/done.txt`);
    return { workspace, project, engine, state, first };
  }

  it("orphans an unbound root after a restart without locking the project", async () => {
    const env = await stale();
    const plan = await env.engine.plan(env.workspace, "p1");
    expect(plan.readOnly).toEqual([]);
    expect(await env.state()).toEqual(["orphaned", "terminal"]);
    expect((await env.engine.apply(env.workspace, "p1", plan.planId)).quarantinedCount).toBe(1);
    expect(existsSync(join(env.project, ".oc-work", env.first.callId, "left.txt"))).toBe(true);
  });

  it.each([
    ["finished", async () => ({ status: "completed" }), "terminal"],
    ["unknown to the host", async () => undefined, "orphaned"],
    ["still running", async () => ({ active: true }), "active"],
    ["unreadable", async () => {
      throw new Error("busy");
    }, "active"],
  ] as Array<[string, SessionProbe, string]>)("settles a bound child that is %s", async (_label, probe, expected) => {
    const env = await stale(probe, "child");
    await env.engine.plan(env.workspace, "p1");
    expect((await env.state())[0]).toBe(expected);
  });

  it("removes the folder of a refused launch and keeps a used one report-only", async () => {
    const workspace = makeDir();
    const project = join(workspace, "projects/p1");
    mkdirSync(project, { recursive: true });
    const store = createProvenanceStore(memoryStorage());
    const tracker = createScratchTracker({ store, ctx: { session: { get: async () => ({ location: { directory: workspace } }) } } });
    for (const used of [false, true]) {
      const planned = (await tracker.prepare("root", "projects/p1"))!;
      const created = tracker.create(planned)!;
      await tracker.commit(created, "root", `call-${used}`);
      expect(assignedScratchId(`old .oc-work/call-0000000000000000/x\n${planned.line}`)).toBe(created.callId);
      if (used) write(project, `.oc-work/${created.callId}/x.txt`);
      await tracker.abandon(created.callId);
      expect(existsSync(join(project, ".oc-work", created.callId))).toBe(used);
    }
    const read = await store.read(project);
    expect(read.status === "ok" && read.record.roots.map((root) => root.state)).toEqual(["orphaned"]);
  });

  it("binds a foreground child early so its end survives a restart", async () => {
    const workspace = makeDir();
    const project = join(workspace, "projects/p1");
    mkdirSync(project, { recursive: true });
    const store = createProvenanceStore(memoryStorage());
    const ctx = { session: { get: async () => ({ location: { directory: workspace } }) } };
    const tracker = createScratchTracker({ store, ctx });
    await tracker.commit(tracker.create((await tracker.prepare("root", "projects/p1"))!)!, "root", "call-1");
    await tracker.bindCall("root", "call-1", "child");
    await createScratchTracker({ store, ctx }).childEnded("child");
    const read = await store.read(project);
    expect(read.status === "ok" && read.record.roots.map((root) => root.state)).toEqual(["terminal"]);
  });
});

describe("cleanup late changes", () => {
  async function racing(op: "quarantine" | "restore" | "purge") {
    let mutate: (() => void) | undefined;
    const env = await setup();
    const update = env.store.update;
    env.store.update = async (root, change) => {
      await update(root, change);
      const read = await env.store.read(root);
      if (read.status === "ok" && read.record.roots[0]?.pendingIntent?.op === op) {
        mutate?.();
        mutate = undefined;
      }
    };
    const file = write(env.project, `${env.scratchRel}/tmp.txt`, "original");
    return { env, file, during: (task: () => void) => void (mutate = task) };
  }

  it("does not move a file edited after the journal write", async () => {
    const { env, file, during } = await racing("quarantine");
    during(() => writeFileSync(file, "edited!!"));
    const applied = await env.apply();
    expect(applied.quarantinedCount).toBe(0);
    expect(readFileSync(file, "utf8")).toBe("edited!!");
    expect((await env.record()).roots[0]!.pendingIntent).toBeUndefined();
  });

  it("does not follow a parent swapped for a link after the journal write", async () => {
    const { env, during } = await racing("quarantine");
    const outside = makeDir();
    const victim = write(outside, "tmp.txt", "original");
    during(() => {
      renameSync(join(env.project, env.scratchRel), join(env.project, "aside"));
      symlinkSync(outside, join(env.project, env.scratchRel), "dir");
    });
    expect((await env.apply()).quarantinedCount).toBe(0);
    expect(readFileSync(victim, "utf8")).toBe("original");
  });

  it("does not restore into a parent swapped for a link", async () => {
    const { env, during } = await racing("restore");
    write(env.project, `${env.scratchRel}/keep.txt`);
    write(env.project, "qa/qa-report.json", JSON.stringify({ checked: [`${env.scratchRel}/keep.txt`] }));
    const { quarantineId } = (await env.apply()).quarantine[0]!;
    const outside = makeDir();
    during(() => {
      renameSync(join(env.project, env.scratchRel), join(env.project, "aside"));
      symlinkSync(outside, join(env.project, env.scratchRel), "dir");
    });
    expect(await env.engine.restore(env.workspace, "p1", quarantineId)).toMatchObject({ restored: false });
    expect(readdirSync(outside)).toEqual([]);
  });

  it("does not purge a file edited after the journal write", async () => {
    const { env, during } = await racing("purge");
    await env.apply();
    const [entry] = (await env.record()).roots[0]!.quarantineEntries;
    const held = join(env.project, ".oc-work/.quarantine", entry!.id, entry!.name);
    env.clock.now += 8 * DAY;
    const { planId } = await env.plan();
    during(() => writeFileSync(held, "edited!!"));
    expect(await env.engine.purge(env.workspace, "p1", planId)).toMatchObject({ purgedCount: 0 });
    expect(readFileSync(held, "utf8")).toBe("edited!!");
  });

  it("hashes without blocking the event loop", async () => {
    const path = write(makeDir(), "big.bin", "x".repeat(8 * 1024 * 1024));
    let yielded = false;
    setImmediate(() => void (yielded = true));
    await hashFileAsync(path);
    expect(yielded).toBe(true);
  });
});

describe("cleanup lock ownership", () => {
  const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid!;

  async function locked() {
    const env = await setup();
    const target = resolveProjectTarget(env.workspace, "p1");
    const path = join(env.project, ".oc-work/.cleanup.lock");
    return { env, target, path };
  }

  it("lets exactly one contender take over a stale lock", async () => {
    const { target, path } = await locked();
    writeFileSync(path, JSON.stringify({ pid: deadPid(), host: hostname(), token: "old" }));
    let release!: () => void;
    const held = new Promise<void>((done) => void (release = done));
    const first = withProjectLock(target, () => held);
    await expect(withProjectLock(target, async () => undefined)).rejects.toThrow(/another cleanup/);
    release();
    await first;
    expect(readdirSync(dirname(path)).filter((name) => name.startsWith(".cleanup.lock"))).toEqual([]);
  });

  it("puts back a live lock that replaced the stale one", async () => {
    const { path } = await locked();
    writeFileSync(path, JSON.stringify({ pid: process.pid, host: hostname(), token: "new" }));
    removeStaleLock(path, { pid: deadPid(), token: "old" }, "mine");
    expect(JSON.parse(readFileSync(path, "utf8")).token).toBe("new");
    expect(existsSync(`${path}.stale-mine`)).toBe(false);
  });

  it("releases only its own token", async () => {
    const { target, path } = await locked();
    await withProjectLock(target, async () => writeFileSync(path, JSON.stringify({ token: "someone-else" })));
    expect(existsSync(path)).toBe(true);
  });
});

describe("cleanup scan limits and reporting", () => {
  it("does not spend the hash budget on oversized files", async () => {
    const env = await setup();
    for (const name of ["a1", "a2", "a3", "a4"]) {
      truncateSync(write(env.project, `${env.scratchRel}/${name}.bin`), 512 * 1024 * 1024 + 1);
    }
    write(env.project, `${env.scratchRel}/z.txt`);
    expect((await env.plan()).counts).toEqual({ PROTECT: 0, QUARANTINE: 1, REVIEW: 4 });
  });

  it.each(["canonical", "alias"])("protects evidence named by an absolute %s path", async (kind) => {
    const env = await setup();
    const rel = `${env.scratchRel}/proof.png`;
    write(env.project, rel);
    const alias = join(makeDir(), "link");
    symlinkSync(env.workspace, alias, "dir");
    const base = kind === "alias" ? alias : env.workspace;
    write(env.project, "qa/qa-report.json", JSON.stringify({ checked: [join(base, "projects/p1", rel)] }));
    expect(await env.classOf(rel)).toBe("PROTECT");
  });

  it("is read-only for an unresolvable absolute entry naming the project", async () => {
    const env = await setup();
    write(env.project, `${env.scratchRel}/tmp.txt`);
    write(env.project, "qa/qa-report.json", JSON.stringify({ checked: ["D:\\old\\projects\\p1\\a.png"] }));
    expect((await env.plan()).readOnly.join(" ")).toContain("cannot be resolved");
  });

  it("folds drive and path case only where the platform does", () => {
    const entry = "c:\\work\\Projects\\p1\\a.png";
    expect(workspaceRelative(entry, "C:\\Work", "win32")).toBe("Projects/p1/a.png");
    expect(workspaceRelative(entry, "C:\\Work", "linux")).toBeUndefined();
  });

  it("reports an unrecorded quarantine folder and never deletes it", async () => {
    const env = await setup();
    const file = write(env.project, ".oc-work/.quarantine/deadbeefdeadbeef/a.png");
    const plan = await env.plan();
    expect(plan.candidates).toContainEqual(expect.objectContaining({
      path: ".oc-work/.quarantine/deadbeefdeadbeef", class: "REVIEW",
    }));
    env.clock.now += 8 * DAY;
    await env.engine.purge(env.workspace, "p1", (await env.plan()).planId);
    expect(existsSync(file)).toBe(true);
  });
});

describe("cleanup folders in asset listings", () => {
  it("hides quarantine but keeps ordinary *-work folders", () => {
    const workspace = makeDir();
    write(workspace, "projects/p1/.oc-work/.quarantine/abc/a.png");
    write(workspace, "assets/client-work/logo.png");
    const paths = listWorkspaceAssets(workspace, ["assets", "projects"]).map((asset) => asset.path);
    expect(paths).toEqual(["assets/client-work/logo.png"]);
  });
});
