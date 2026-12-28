/** Pipelined per-deliverable QA: concurrent `oc_qa_check` runs beside saturated heavy renders. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toAssetRows } from "../src/asset-rows.js";
import { createDefaultConfig } from "../src/config.js";
import type { QaExecResult } from "../src/qa/qa-exec.js";
import { OC_QA_CHECK_TOOL_NAME, registerQaTool } from "../src/qa/qa-tool.js";
import { createResourceGate } from "../src/resource-gate.js";
import { listWorkspaceAssets } from "../src/workspace-assets.js";

const PROJECT = "projects/2026-12-26-launch";
const C1 = `${PROJECT}/deliverables/c1.png`;
const C2 = `${PROJECT}/deliverables/c2.png`;
const R1 = `${PROJECT}/deliverables/r1.mp4`;
const reportOf = (name: string): string => `${PROJECT}/qa/${name}/qa-report.json`;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-pipeline-"));
  mkdirSync(join(root, PROJECT, "deliverables"), { recursive: true });
  for (const path of [C1, C2, R1]) writeFileSync(join(root, path), `bytes of ${basename(path)}`);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const ok = (stdout = ""): QaExecResult => ({
  ok: true, code: 0, stdout, stderr: "", truncated: false, timedOut: false, aborted: false, missingBinary: false,
});

function runner(onExec: (input: string) => Promise<void> = async () => undefined) {
  const exec = async (file: string, args: string[]) => {
    const input = args.find((arg) => arg.startsWith("file:")) ?? "";
    await onExec(input);
    if (!file.endsWith("ffprobe")) return ok();
    const streams: unknown[] = [{ codec_type: "video", width: 1080, height: 1920 }];
    if (input.endsWith(".mp4")) streams.push({ codec_type: "audio" });
    return ok(JSON.stringify({ streams, format: { duration: "10.0" } }));
  };
  return { exec, find: async (name: string) => `/bin/${name}` };
}

/** Holds every tool run until all of `files` have one in flight, so their checks must overlap. */
function barrier(files: string[]) {
  const waiting = new Set(files.map((path) => basename(path)));
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return async (input: string): Promise<void> => {
    waiting.delete(basename(input));
    if (waiting.size === 0) open();
    await opened;
  };
}

function qaTool(deps = runner()): any {
  const tools: any[] = [];
  registerQaTool(
    { add: (tool: unknown) => tools.push(tool) },
    { workspaceDir: root, ctx: {}, config: createDefaultConfig(), runner: deps },
  );
  return tools[0];
}

const read = (path: string): any => JSON.parse(readFileSync(join(root, path), "utf8"));
const sha256 = (path: string): string => createHash("sha256").update(readFileSync(join(root, path))).digest("hex");
const proofs = (path: string): Array<[string, string]> =>
  read(path).fileHashes.map((proof: { path: string; sha256: string }) => [proof.path, proof.sha256]);

function approve(reportPath: string): string {
  const approved = `${JSON.stringify({ ...read(reportPath), pass: true }, null, 2)}\n`;
  writeFileSync(join(root, reportPath), approved);
  return approved;
}

describe("pipelined per-deliverable QA", () => {
  it("keeps an approved verdict while other deliverables are checked concurrently", async () => {
    const first = await qaTool().execute({ files: [C1], reportPath: reportOf("c1") }, { agent: "brand-guardian" });
    expect(first.output).toMatchObject({ status: "pass", demotedVerdict: false });
    const approved = approve(reportOf("c1"));

    const tool = qaTool(runner(barrier([R1, C2])));
    const results = await Promise.all([
      tool.execute({ files: [R1], reportPath: reportOf("r1") }, { agent: "brand-guardian" }),
      tool.execute({ files: [C2], reportPath: reportOf("c2") }, { agent: "brand-guardian" }),
    ]);

    for (const { output } of results) expect(output).toMatchObject({ status: "pass", demotedVerdict: false });
    expect(readFileSync(join(root, reportOf("c1")), "utf8")).toBe(approved);
    for (const [name, path] of [["r1", R1], ["c2", C2]] as const) {
      expect(proofs(reportOf(name))).toEqual([[path, sha256(path)]]);
      expect(read(reportOf(name)).checked).toEqual([path]);
      expect(read(reportOf(name))).not.toHaveProperty("pass");
    }

    const rows = await toAssetRows(listWorkspaceAssets(root, ["projects"]), root);
    const annotated = rows.filter((row) => row.qa !== undefined);
    expect(annotated.map((row) => row.path).sort()).toEqual(
      [C1, C2, R1, reportOf("c1"), reportOf("c2"), reportOf("r1")].sort(),
    );
    for (const [name, path] of [["c1", C1], ["c2", C2], ["r1", R1]] as const) {
      const file = { path, hashStatus: "match", width: 1080, height: 1920, ...(path.endsWith(".mp4") ? { durationSec: 10 } : {}) };
      const verdict = name === "c1" ? { verdict: "pass" } : {};
      expect(annotated.find((row) => row.path === reportOf(name))!.qa).toEqual({
        hashStatus: "verified", stale: false, ...verdict, files: [{ ...file, ...verdict }],
      });
      expect(annotated.find((row) => row.path === path)!.qa).toEqual({
        hashStatus: "verified", stale: false, ...verdict, reportPath: reportOf(name), files: [{ ...file, ...verdict }],
      });
      expect(read(reportOf(name)).technical.status).toBe("pass");
    }
    expect(read(reportOf("c1")).pass).toBe(true);
  });

  it("merges concurrent checks that share one report path", async () => {
    const reportPath = `${PROJECT}/qa/qa-report.json`;
    const tool = qaTool(runner(barrier([C1, R1])));
    const results = await Promise.all([
      tool.execute({ files: [C1], reportPath }),
      tool.execute({ files: [R1], reportPath }),
    ]);

    for (const { output } of results) expect(output).toMatchObject({ reportPath, demotedVerdict: false });
    expect(proofs(reportPath).sort()).toEqual([[C1, sha256(C1)], [R1, sha256(R1)]]);
    expect(read(reportPath).checked.sort()).toEqual([C1, R1]);
    expect(read(reportPath).technical).toMatchObject({ status: "pass", files: { [C1]: "pass", [R1]: "pass" } });
  });

  it("merges separate tool instances that spell one report path differently", async () => {
    const reportPath = `${PROJECT}/qa/qa-report.json`;
    const hold = barrier([C1, C2]);
    const results = await Promise.all([
      qaTool(runner(hold)).execute({ files: [C1], reportPath }),
      qaTool(runner(hold)).execute({ files: [C2], reportPath: `./${reportPath}` }),
    ]);

    for (const { output } of results) expect(output).toMatchObject({ reportPath });
    expect(proofs(reportPath).sort()).toEqual([[C1, sha256(C1)], [C2, sha256(C2)]]);
  });

  it("admits QA and lightweight checks while a render holds the only heavy slot", async () => {
    const gate = createResourceGate({
      hardware: { limits: async () => ({ maxHeavyConcurrentJobs: 1, maxParallelStaticJobs: 3 }) },
    });
    const before = gate.wrapBefore(async () => undefined);
    const after = gate.wrapAfter(async () => undefined);
    const shell = (id: string, command: string) => ({ tool: "shell", sessionID: "motion", id, input: { command } });
    const admit = async (call: Parameters<typeof before>[0]) => {
      const state = { admitted: false };
      void before(call).then(() => {
        state.admitted = true;
      });
      await new Promise((resolve) => setImmediate(resolve));
      return state;
    };

    try {
      const render = shell("render-1", "npx hyperframes render");
      expect((await admit(render)).admitted).toBe(true);
      const queued = await admit(shell("render-2", "npx hyperframes render"));
      expect(queued.admitted).toBe(false);

      const input = { files: [C1], reportPath: reportOf("c1") };
      for (const call of [
        { tool: OC_QA_CHECK_TOOL_NAME, sessionID: "guardian", id: "qa-1", input },
        shell("probe-1", `ffprobe -v error -show_streams -i ${R1}`),
        shell("check-1", "npx hyperframes check"),
      ]) {
        expect((await admit(call)).admitted, call.id).toBe(true);
      }
      const { output } = await qaTool().execute(input, { agent: "brand-guardian" });
      expect(output).toMatchObject({ status: "pass", demotedVerdict: false });

      expect(queued.admitted).toBe(false);
      expect(gate.snapshot().heavy).toEqual({ active: 1, queued: 1, limit: 1 });

      await after({ status: "completed", result: {}, ...render });
      await new Promise((resolve) => setImmediate(resolve));
      expect(queued.admitted).toBe(true);
    } finally {
      gate.dispose();
    }
  });
});
