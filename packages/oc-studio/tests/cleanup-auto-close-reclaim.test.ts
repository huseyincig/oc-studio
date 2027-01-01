import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupStorageKey } from "../src/cleanup/cleanup-provenance.js";
import { makeWorkspace, pluginHost, removeWorkspaces, setup, write } from "./cleanup-auto-close-fixtures.js";

afterEach(removeWorkspaces);

const DAY = 86_400_000;

describe("automatic project-close reclamation", () => {
  it("deletes fresh scratch, reclaims its bytes and removes the emptied folders", async () => {
    const env = await setup();
    const files = [
      write(env.project, `${env.scratchRel}/a.txt`, "12345"),
      write(env.project, `${env.scratchRel}/frames/deep/b.txt`, "123"),
    ];

    expect(await env.close("root")).toEqual({
      ran: true, reclaimedCount: 2, reclaimedBytes: 8, skipped: [], errors: [], blockers: [], busy: false,
    });
    for (const file of files) expect(existsSync(file)).toBe(false);
    expect(existsSync(join(env.project, ".oc-work"))).toBe(false);
  });

  it("leaves nothing behind for dot-prefixed scratch files and folders", async () => {
    const env = await setup();
    const files = [
      write(env.project, `${env.scratchRel}/.hyperframes-export.json`, "{}"),
      write(env.project, `${env.scratchRel}/.render-raw.hf-transaction-ab12/.state`, "123"),
    ];

    expect(await env.close("root")).toEqual({
      ran: true, reclaimedCount: 2, reclaimedBytes: 5, skipped: [], errors: [], blockers: [], busy: false,
    });
    for (const file of files) expect(existsSync(file)).toBe(false);
    expect(existsSync(join(env.project, ".oc-work"))).toBe(false);
  });

  it("never touches project folders or QA evidence", async () => {
    const env = await setup();
    const kept = [
      "sources/a.svg", "deliverables/b.png", "assets/c.png", "brand/d.md", "qa/notes.txt", `${env.scratchRel}/proof.png`,
    ].map((path) => write(env.project, path, path));
    write(env.project, "qa/qa-report.json", JSON.stringify({ checked: [`${env.scratchRel}/proof.png`] }));
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);

    expect(await env.close("root")).toMatchObject({ reclaimedCount: 1, errors: [] });
    expect(existsSync(temp)).toBe(false);
    for (const file of kept) expect(existsSync(file)).toBe(true);
    expect(readdirSync(join(env.project, ".oc-work"))).toEqual([env.scratchRel.split("/")[1]]);
  });

  it("purges expired quarantine entries and keeps recent manual ones", async () => {
    const env = await setup({ minAgeMs: 0 });
    write(env.project, `${env.scratchRel}/old.txt`, "old!");
    const { planId } = await env.engine.plan(env.workspace, "p1");
    await env.engine.apply(env.workspace, "p1", planId);

    expect(await env.close("root")).toMatchObject({ ran: true, reclaimedCount: 0 });
    expect(await env.close("other")).toMatchObject({ reclaimedCount: 0 });
    env.clock.now += 8 * DAY;
    expect(await env.close("other")).toMatchObject({ reclaimedCount: 0 });
    expect(await env.close("root")).toMatchObject({ reclaimedCount: 1, reclaimedBytes: 4 });
    expect(existsSync(join(env.project, ".oc-work"))).toBe(false);
  });

  it("does nothing while another launch is still running in the project", async () => {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    await env.launch("call-2", { running: true });

    const result = await env.close("root");
    expect(result).toMatchObject({ ran: false, reclaimedCount: 0, busy: true });
    expect(result.blockers.join(" ")).toContain("still active");
    expect(existsSync(temp)).toBe(true);
  });

  it.each(["a delegated worker is still active.", "a file write is held or waiting in this project."])(
    "does nothing when %s",
    async (reason) => {
      const env = await setup({ getActivity: () => reason });
      const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
      expect(await env.close()).toMatchObject({ ran: false, busy: true, blockers: expect.arrayContaining([reason]) });
      expect(existsSync(temp)).toBe(true);
    },
  );

  it("fails closed on corrupt provenance", async () => {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    env.storage.data.set(cleanupStorageKey(env.project), { version: 1, roots: "x" });

    const result = await env.close();
    expect(result).toMatchObject({ ran: false, reclaimedCount: 0 });
    expect(result.blockers.join(" ")).toContain("corrupt");
    expect(existsSync(temp)).toBe(true);
  });

  it("keeps files of an orphaned root and of folders without provenance", async () => {
    const env = await setup();
    const orphaned = write(env.project, `${env.scratchRel}/tmp.txt`);
    const forged = write(env.project, ".oc-work/call-forged/tmp.txt");
    await env.store.update(env.project, (record) => {
      record.roots[0]!.state = "orphaned";
    });

    expect(await env.close()).toMatchObject({ reclaimedCount: 0, errors: [] });
    for (const file of [orphaned, forged]) expect(existsSync(file)).toBe(true);
  });

  it("keeps symlinks, hard links and what they point to", async () => {
    const env = await setup();
    const target = write(env.project, "sources/original.txt", "keep");
    linkSync(target, join(env.project, env.scratchRel, "hard.txt"));
    symlinkSync(target, join(env.project, env.scratchRel, "link.txt"));

    expect(await env.close()).toMatchObject({ reclaimedCount: 0, errors: [] });
    expect(readFileSync(target, "utf8")).toBe("keep");
    expect(readdirSync(join(env.project, env.scratchRel)).sort()).toEqual(["hard.txt", "link.txt"]);
  });

  it("refuses a linked work folder and a held lock without throwing", async () => {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    const lock = write(env.project, ".oc-work/.cleanup.lock", JSON.stringify({ pid: 1, host: "elsewhere" }));
    expect(await env.close()).toMatchObject({ ran: false, busy: true });
    expect(existsSync(temp)).toBe(true);
    rmSync(lock);

    const outside = makeWorkspace().workspace;
    rmSync(join(env.project, ".oc-work"), { recursive: true });
    symlinkSync(outside, join(env.project, ".oc-work"), "dir");
    expect(await env.close()).toMatchObject({ ran: false, blockers: [".oc-work is not a real folder."] });
    expect(readdirSync(outside)).toEqual(["projects"]);
  });

  it("returns a result for an unknown project and creates nothing for one without scratch", async () => {
    const env = await setup();
    await expect(env.engine.autoClose(env.workspace, "../x")).resolves.toMatchObject({ ran: false });
    mkdirSync(join(env.workspace, "projects/p2"));
    expect(await env.engine.autoClose(env.workspace, "p2")).toMatchObject({ ran: false, blockers: [] });
    expect(readdirSync(join(env.workspace, "projects/p2"))).toEqual([]);
  });
});

describe("plugin wiring", () => {
  const settle = () => new Promise<void>((done) => setTimeout(done, 100));

  it("cleans a project when the delegating session completes", async () => {
    const env = await pluginHost();
    const temp = await env.delegate();
    env.emit("session.execution.succeeded", "root");
    await expect.poll(() => existsSync(join(env.project, ".oc-work"))).toBe(false);
    expect(existsSync(temp)).toBe(false);
    await env.dispose();
  });

  it("runs a deferred close once the last background worker ends", async () => {
    const env = await pluginHost();
    const first = await env.delegate("c1");
    await env.delegate("c2", true);
    env.emit("session.execution.succeeded", "root");
    await settle();
    expect(existsSync(first)).toBe(true);

    env.emit("session.execution.succeeded", "child-c2");
    await expect.poll(() => existsSync(join(env.project, ".oc-work"))).toBe(false);
    await env.dispose();
  });

  it("keeps the scratch of a delegation that returned an error", async () => {
    const env = await pluginHost();
    const failed = await env.delegate("c1", false, "error");
    const done = await env.delegate("c2");
    env.emit("session.execution.succeeded", "root");
    await expect.poll(() => existsSync(done)).toBe(false);
    expect(existsSync(failed)).toBe(true);
    await env.dispose();
  });

  it.each(["session.execution.failed", "session.execution.interrupted"])("keeps scratch on %s", async (type) => {
    const env = await pluginHost();
    const temp = await env.delegate();
    env.emit(type, "root");
    await settle();
    expect(existsSync(temp)).toBe(true);
    await env.dispose();
  });
});
