import {
  existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createCleanupEngine } from "../src/cleanup/cleanup-engine.js";
import { createProvenanceStore } from "../src/cleanup/cleanup-provenance.js";
import { registerScratchRoot } from "../src/cleanup/cleanup-scratch.js";
import { CLEANUP_LIMITS } from "../src/cleanup/cleanup-types.js";

const temporary: string[] = [];
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "oc-cleanup-bak-")));
  temporary.push(dir);
  return dir;
}

function write(root: string, path: string): string {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, "data");
  return target;
}

async function setup({ scratch = true } = {}) {
  const workspace = makeDir();
  const project = join(workspace, "projects/p1");
  mkdirSync(project, { recursive: true });
  const data = new Map<string, unknown>();
  const store = createProvenanceStore({
    get: async (key: string) => structuredClone(data.get(key)),
    set: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
    remove: async (key: string) => void data.delete(key),
  });
  const engine = createCleanupEngine({ store, getActivity: () => undefined, minAgeMs: 0 });
  if (scratch) {
    await registerScratchRoot(store, { workspaceRoot: workspace, projectId: "p1" });
    await store.update(project, (record) => {
      record.roots[0]!.state = "terminal";
      record.roots[0]!.childOutcome = "completed";
    });
  }
  const plan = () => engine.plan(workspace, "p1");
  const apply = async () => engine.apply(workspace, "p1", (await plan()).planId);
  return { workspace, project, data, store, engine, plan, apply };
}

const HYPERFRAMES = "sources/slideshow/.hyperframes";

describe("cleanup of HyperFrames internal backups", () => {
  it("removes .bak and .bak* files and keeps everything else", async () => {
    const env = await setup();
    const backups = ["video-state.json.bak", "video-state.json.bak.1"].map((name) =>
      write(env.project, `${HYPERFRAMES}/${name}`));
    const kept = [
      "sources/slideshow/index.html",
      "sources/slideshow/index.html.bak",
      "sources/slideshow/media/photo.png",
      "exports/final.mp4",
      `${HYPERFRAMES}/video-state.json`,
      `${HYPERFRAMES}/bakery.json`,
    ].map((path) => write(env.project, path));

    await env.apply();

    expect(backups.filter((file) => existsSync(file))).toEqual([]);
    expect(kept.filter((file) => !existsSync(file))).toEqual([]);
  });

  it("quarantines and restores backups in a project that never had a scratch record", async () => {
    const env = await setup({ scratch: false });
    const path = "sources/a/b/.hyperframes/video-state.json.bak";
    const backup = write(env.project, path);

    const applied = await env.apply();

    expect(applied.quarantine.map((item) => item.path)).toEqual([path]);
    expect(existsSync(backup)).toBe(false);
    expect(existsSync(dirname(backup))).toBe(true);
    expect((await env.plan()).readOnly).toEqual([]);

    rmSync(join(env.project, "sources"), { recursive: true });
    const restored = await env.engine.restore(env.workspace, "p1", applied.quarantine[0]!.quarantineId);

    expect(restored).toMatchObject({ restored: true, path });
    expect(readFileSync(backup, "utf8")).toBe("data");
  });

  it("keeps backups named by a QA report and hard-linked ones", async () => {
    const env = await setup();
    const named = write(env.project, `${HYPERFRAMES}/named.bak`);
    const linked = write(env.project, `${HYPERFRAMES}/linked.bak`);
    linkSync(linked, join(env.project, "sources/slideshow/copy.html"));
    const report = write(env.project, "qa/qa-report.json");
    writeFileSync(report, JSON.stringify({ files: [`${HYPERFRAMES}/named.bak`] }));

    await env.apply();

    expect(existsSync(named)).toBe(true);
    expect(existsSync(linked)).toBe(true);
  });

  it("moves nothing while the project is in use", async () => {
    const env = await setup();
    const backup = write(env.project, `${HYPERFRAMES}/video-state.json.bak`);
    const busy = createCleanupEngine({ store: env.store, getActivity: () => "a worker is running.", minAgeMs: 0 });

    const { planId } = await busy.plan(env.workspace, "p1");

    await expect(busy.apply(env.workspace, "p1", planId)).rejects.toThrow("a worker is running.");
    expect(existsSync(backup)).toBe(true);
  });

  it("is never deleted permanently by project close", async () => {
    const env = await setup();
    write(env.project, "deliverables/final.mp4");
    const first = write(env.project, `${HYPERFRAMES}/first.bak`);
    const applied = await env.apply();
    const second = write(env.project, `${HYPERFRAMES}/second.bak`);

    const closed = await env.engine.autoClose(env.workspace, "p1");

    expect(closed).toMatchObject({ ran: true, reclaimedCount: 0 });
    expect(existsSync(second)).toBe(true);
    await env.engine.restore(env.workspace, "p1", applied.quarantine[0]!.quarantineId);
    expect(existsSync(first)).toBe(true);
  });

  it("never follows a linked file or a linked .hyperframes folder", async () => {
    const env = await setup();
    const outside = makeDir();
    const victim = write(outside, "video-state.json.bak");
    mkdirSync(join(env.project, HYPERFRAMES), { recursive: true });
    const linkedFile = join(env.project, HYPERFRAMES, "linked.json.bak");
    symlinkSync(victim, linkedFile);
    mkdirSync(join(env.project, "sources/other"), { recursive: true });
    const linkedFolder = join(env.project, "sources/other/.hyperframes");
    symlinkSync(outside, linkedFolder, "dir");

    await env.apply();

    expect(existsSync(victim)).toBe(true);
    expect(lstatSync(linkedFile).isSymbolicLink()).toBe(true);
    expect(lstatSync(linkedFolder).isSymbolicLink()).toBe(true);
  });

  it("takes only real backup names", async () => {
    const env = await setup();
    const backups = [
      "video-state.json.bak", "a.bak.1", "a.bak2", "a.bak-2026", "a.bak_old", "a.bak~",
    ].map((name) => write(env.project, `.hyperframes/${name}`));
    const kept = ["scene.baked.json", "lighting.bake.png", ".bakery.json", "state.baker.json", ".bak"]
      .map((name) => write(env.project, `${HYPERFRAMES}/${name}`));

    await env.apply();

    expect(backups.filter((file) => existsSync(file))).toEqual([]);
    expect(kept.filter((file) => !existsSync(file))).toEqual([]);
  });

  it("looks only in the project root and sources", async () => {
    const env = await setup();
    const kept = [
      "deliverables/bundle/.hyperframes/video-state.json.bak",
      "assets/pack/.hyperframes/x.bak",
      "brand/.hyperframes/x.bak",
      "qa/run/.hyperframes/x.bak",
    ].map((path) => write(env.project, path));

    await env.apply();

    expect(kept.filter((file) => !existsSync(file))).toEqual([]);
  });

  it("leaves a folder that shares the internal record's name alone", async () => {
    const env = await setup();
    write(env.project, `${HYPERFRAMES}/a.bak`);
    const applied = await env.apply();
    const folder = join(env.project, ".oc-work/hyperframes-backups");
    mkdirSync(folder);

    await env.engine.restore(env.workspace, "p1", applied.quarantine[0]!.quarantineId);
    await env.engine.purge(env.workspace, "p1", (await env.plan()).planId);
    expect(existsSync(folder)).toBe(true);

    await env.store.update(env.project, (record) => {
      const finished = record.roots[0] ?? {
        callId: "", projectId: "p1", canonicalProjectRoot: env.project, rootDev: "0", rootIno: "0", createdAt: 0,
        state: "terminal" as const, quarantineEntries: [],
      };
      record.roots = Array.from({ length: CLEANUP_LIMITS.maxRootsPerProject }, (_, index) => ({
        ...finished, callId: index === 0 ? "hyperframes-backups" : `call-${String(index).padStart(16, "0")}`,
        quarantineEntries: [],
      }));
    });
    await registerScratchRoot(env.store, { workspaceRoot: env.workspace, projectId: "p1" });
    expect(existsSync(folder)).toBe(true);

    write(env.project, ".oc-work/hyperframes-backups/stray.tmp");
    await env.store.update(env.project, (record) => {
      record.roots = [{
        callId: "hyperframes-backups", projectId: "p1", canonicalProjectRoot: env.project, rootDev: "0",
        rootIno: "0", createdAt: 0, state: "terminal", quarantineEntries: [],
      }];
    });
    expect((await env.plan()).candidates).toContainEqual(expect.objectContaining({
      path: ".oc-work/hyperframes-backups/stray.tmp", class: "REVIEW", reason: "no host provenance",
    }));
  });

  it("does not create a record when a project without one is closed", async () => {
    const env = await setup({ scratch: false });
    write(env.project, "deliverables/final.mp4");
    const scratch = write(env.project, ".oc-work/call-0000000000000000/frame.png");
    const backup = write(env.project, `${HYPERFRAMES}/a.bak`);

    const closed = await env.engine.autoClose(env.workspace, "p1");

    expect(closed).toMatchObject({ ran: false, reclaimedCount: 0, errors: [] });
    expect(env.data.size).toBe(0);
    expect(existsSync(scratch)).toBe(true);
    expect(existsSync(backup)).toBe(true);
  });

  it("skips a planned backup that disappeared from a project without a record", async () => {
    const env = await setup({ scratch: false });
    const backup = write(env.project, `${HYPERFRAMES}/a.bak`);
    const { planId } = await env.plan();
    rmSync(backup);

    const applied = await env.engine.apply(env.workspace, "p1", planId);

    expect(applied).toMatchObject({ quarantinedCount: 0, errors: [] });
    expect(applied.skipped).toEqual([{ path: `${HYPERFRAMES}/a.bak`, reason: "changed since the plan" }]);
    expect(env.data.size).toBe(0);
  });

  it("does not call a project read-only because its only backup is fresh", async () => {
    const env = await setup({ scratch: false });
    write(env.project, `${HYPERFRAMES}/a.bak`);
    const engine = createCleanupEngine({ store: env.store, getActivity: () => undefined });

    expect((await engine.plan(env.workspace, "p1")).readOnly).toEqual([]);
  });

  it("stays read-only when scratch has no record, even next to a backup", async () => {
    const env = await setup({ scratch: false });
    const scratch = write(env.project, ".oc-work/call-0000000000000000/frame.png");
    const backup = write(env.project, `${HYPERFRAMES}/a.bak`);

    await expect(env.apply()).rejects.toThrow("the host provenance record is missing.");
    expect(existsSync(scratch)).toBe(true);
    expect(existsSync(backup)).toBe(true);
  });
});
