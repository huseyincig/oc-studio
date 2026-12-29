/** Safety, ownership and campaign-close gating of the automatic project close. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAutoCloser } from "../src/cleanup/cleanup-auto-closer.js";
import { removeWorkspaces, setup, write } from "./cleanup-auto-close-fixtures.js";

afterEach(removeWorkspaces);

type Env = Awaited<ReturnType<typeof setup>>;

const closerFor = (env: Env, isBusy: () => boolean = () => false) =>
  createAutoCloser({ scratch: env.scratch, engine: env.engine, isBusy });

describe("campaign-close gating", () => {
  it("keeps scratch until the project has a deliverable", async () => {
    const env = await setup({ delivered: false });
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    write(env.project, "qa/qa-report.json", JSON.stringify({ status: "fail", checked: [] }));

    expect(await env.close("root")).toMatchObject({
      ran: false, busy: false, blockers: ["project has no finished deliverables yet"],
    });
    expect(existsSync(temp)).toBe(true);

    write(env.project, "deliverables/final.png");
    expect(await env.close("root")).toMatchObject({ ran: true, reclaimedCount: 1 });
  });

  it.each([{ status: "pass" }, { ok: true }, { verdict: "pass" }])("accepts a passing QA report %j", async (report) => {
    const env = await setup({ delivered: false });
    write(env.project, `${env.scratchRel}/tmp.txt`);
    write(env.project, "qa/hero/qa-report.json", JSON.stringify(report));
    expect(await env.close("root")).toMatchObject({ ran: true, reclaimedCount: 1 });
  });

  it.each(["failed", "interrupted"] as const)("keeps the scratch of a %s child", async (outcome) => {
    const env = await setup();
    const done = write(env.project, `${env.scratchRel}/tmp.txt`);
    const kept = write(env.project, `${await env.launch("call-2", { outcome })}/tmp.txt`);

    expect(await env.close("root")).toMatchObject({ reclaimedCount: 1 });
    expect(existsSync(done)).toBe(false);
    expect(existsSync(kept)).toBe(true);
  });

  // A failed run is sealed: resuming the child and completing must not turn its old files into disposable ones,
  // because the later success says nothing about the work that was left unfinished.
  it("keeps a failed root preserved after its child resumes and completes", async () => {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    await env.scratch.childEnded("child-call-1", "failed");
    await env.scratch.childStarted("child-call-1");
    await env.scratch.childEnded("child-call-1", "completed");
    expect(await env.close("root")).toMatchObject({ reclaimedCount: 0 });
    expect(existsSync(temp)).toBe(true);
  });

  it("takes the outcome of a child from its terminal event, and clears a completed one on resume", async () => {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    await env.scratch.childStarted("child-call-1");
    expect(await env.close("root")).toMatchObject({ ran: false, busy: true });
    expect(existsSync(temp)).toBe(true);
    await env.scratch.childEnded("child-call-1", "completed");
    expect(await env.close("root")).toMatchObject({ reclaimedCount: 1 });
  });

  it("keeps the scratch of a background child that failed before its call returned", async () => {
    const env = await setup();
    await env.scratch.childEnded("child-call-2", "failed");
    const planned = (await env.scratch.prepare("root", "projects/p1"))!;
    await env.scratch.commit(env.scratch.create(planned)!, "root", "call-2");
    await env.scratch.childEnded("child-call-2", "failed");
    await env.scratch.settle("root", "call-2", { prompt: planned.line, childSessionId: "child-call-2", running: true });
    const temp = write(env.project, `.oc-work/${planned.callId}/tmp.txt`);
    await env.close("root");
    expect(existsSync(temp)).toBe(true);
  });

  it("leaves even the empty folder of a failed child in place", async () => {
    const env = await setup();
    write(env.project, `${env.scratchRel}/tmp.txt`);
    const empty = join(env.project, await env.launch("call-2", { outcome: "failed" }));
    await env.close("root");
    expect(existsSync(empty)).toBe(true);
  });

  it("puts a file back when a worker becomes active during its move", async () => {
    let active = false;
    const env = await setup({ getActivity: () => (active ? "a delegated worker is still active." : undefined) });
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    const update = env.store.update;
    env.store.update = async (root, change) => {
      await update(root, change);
      active = true;
    };
    expect(await env.close("root")).toMatchObject({ reclaimedCount: 0, busy: true });
    expect(existsSync(temp)).toBe(true);
  });

  it("only reclaims the scratch of the closing session", async () => {
    const env = await setup();
    const mine = write(env.project, `${env.scratchRel}/tmp.txt`);
    const theirs = write(env.project, `${await env.launch("call-2", { parent: "other" })}/tmp.txt`);

    expect(await env.close("root")).toMatchObject({ reclaimedCount: 1 });
    expect(existsSync(mine)).toBe(false);
    expect(existsSync(theirs)).toBe(true);
  });

  it("keeps an explicitly restored file", async () => {
    const env = await setup({ minAgeMs: 0 });
    const restored = write(env.project, `${env.scratchRel}/keep.txt`);
    const { planId } = await env.engine.plan(env.workspace, "p1");
    const applied = await env.engine.apply(env.workspace, "p1", planId);
    await env.engine.restore(env.workspace, "p1", applied.quarantine[0]!.quarantineId);
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);

    expect(await env.close("root")).toMatchObject({ reclaimedCount: 1 });
    expect(existsSync(temp)).toBe(false);
    expect(existsSync(restored)).toBe(true);
  });

  it.each(["a resumed child", "a new QA report"])("puts a file back when %s appears during its move", async (kind) => {
    const env = await setup();
    const rel = `${env.scratchRel}/tmp.txt`;
    const temp = write(env.project, rel);
    const update = env.store.update;
    let armed = true;
    env.store.update = async (root, change) => {
      await update(root, change);
      const read = await env.store.read(root);
      if (!armed || read.status !== "ok" || read.record.roots[0]?.pendingIntent?.op !== "quarantine") return;
      armed = false;
      if (kind === "a new QA report") write(env.project, "qa/qa-report.json", JSON.stringify({ checked: [rel] }));
      else await update(root, (record) => void delete record.roots[0]!.childOutcome);
    };
    expect(await env.close("root")).toMatchObject({ reclaimedCount: 0 });
    expect(existsSync(temp)).toBe(true);
  });

  it("stops after the current file when aborted", async () => {
    const env = await setup();
    const files = ["a", "b", "c"].map((name) => write(env.project, `${env.scratchRel}/${name}.txt`));
    const controller = new AbortController();
    const update = env.store.update;
    env.store.update = async (root, change) => {
      await update(root, change);
      controller.abort();
    };

    expect(await env.close("root", controller.signal)).toMatchObject({ reclaimedCount: 1, errors: [], busy: true });
    expect(files.map((file) => existsSync(file))).toEqual([false, true, true]);
    expect(await env.close("root", controller.signal)).toMatchObject({ ran: false, reclaimedCount: 0 });
  });
});

describe("automatic close scheduling", () => {
  async function scheduled(isBusy?: () => boolean) {
    const env = await setup();
    const temp = write(env.project, `${env.scratchRel}/tmp.txt`);
    return { env, temp, closer: closerFor(env, isBusy) };
  }

  it.each(["failed", "interrupted"] as const)("keeps scratch after a %s run", async (status) => {
    const { env, temp, closer } = await scheduled();
    closer.onTerminal("root", status);
    closer.onWorkersIdle();
    await closer.drain();
    expect(existsSync(temp)).toBe(true);
    expect(env.scratch.sessionProjects("root")).toHaveLength(1);
  });

  it("runs a deferred close once workers go idle", async () => {
    let busy = true;
    const { env, temp, closer } = await scheduled(() => busy);
    closer.onTerminal("root", "completed");
    closer.onWorkersIdle();
    await closer.drain();
    expect(existsSync(temp)).toBe(true);

    busy = false;
    closer.onWorkersIdle();
    await closer.drain();
    expect(existsSync(temp)).toBe(false);
    expect(env.scratch.sessionProjects("root")).toEqual([]);
  });

  it("drops a deferred close when the session runs again", async () => {
    let busy = true;
    const { temp, closer } = await scheduled(() => busy);
    closer.onTerminal("root", "completed");
    await closer.drain();
    closer.onStarted("root");
    busy = false;
    closer.onWorkersIdle();
    await closer.drain();
    expect(existsSync(temp)).toBe(true);
  });

  it("remembers a session whose project is not delivered yet", async () => {
    const env = await setup({ delivered: false });
    write(env.project, `${env.scratchRel}/tmp.txt`);
    const closer = closerFor(env);
    closer.onTerminal("root", "completed");
    await closer.drain();
    write(env.project, "deliverables/final.png");
    closer.onTerminal("root", "completed");
    await closer.drain();
    expect(existsSync(join(env.project, ".oc-work"))).toBe(false);
  });

  it("sees a child end that is still being stored", async () => {
    const env = await setup();
    const temp = write(env.project, `${await env.launch("call-2", { running: true })}/tmp.txt`);
    const closer = closerFor(env);
    void env.scratch.childEnded("child-call-2", "completed");
    closer.onTerminal("root", "completed");
    await closer.drain();
    expect(existsSync(temp)).toBe(false);
  });
});
