import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildGimpPythonScript } from "../src/gimp-python-gen";
import { findPython3 } from "./python-probe";

const fakeGiRoot = fileURLToPath(new URL("./fake_gi", import.meta.url));
const python3 = findPython3();
const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function runCurves(op: Record<string, unknown>) {
  const root = mkdtempSync(path.join(tmpdir(), "oc-gimp-curves-"));
  tempDirs.push(root);
  const scriptPath = path.join(root, "job.py"), jobFile = path.join(root, "job.json");
  const resultFile = path.join(root, "result.json"), logFile = path.join(root, "calls.ndjson");
  writeFileSync(scriptPath, buildGimpPythonScript(), "utf8");
  writeFileSync(jobFile, JSON.stringify({
    action: "color_grade", workingXcfPath: path.join(root, "work.xcf"), params: { kind: "curves", layer: "base", ...op },
  }), "utf8");
  const run = spawnSync(python3 ?? "python3", ["-B", scriptPath], {
    encoding: "utf8", timeout: 20000,
    env: { ...process.env, PYTHONPATH: fakeGiRoot, PYTHONDONTWRITEBYTECODE: "1", OC_GIMP_JOB_FILE: jobFile, OC_GIMP_RESULT_FILE: resultFile, FAKE_GIMP_LOG: logFile },
  });
  const payload = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) as { ok: boolean; error?: string } : null;
  const points = existsSync(logFile)
    ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean)
      .map((line) => JSON.parse(line) as { kind: string; points?: number[] })
      .filter((call) => call.kind === "curves_spline").map((call) => call.points)
    : [];
  return { payload, points, stderr: run.stderr };
}

describe.skipIf(python3 === null)("curves control points", () => {
  it.each([
    ["0-255 scale", { points: [0, 0, 1, 5, 128, 191.25, 255, 300] }, [0, 0, 1 / 255, 5 / 255, 128 / 255, 0.75, 1, 1]],
    ["0-1 scale", { points: [0, 0, 0.5, 0.75, 1, 1] }, [0, 0, 0.5, 0.75, 1, 1]],
    ["negative values", { points: [-0.5, 0, 1, 1] }, [0, 0, 1, 1]],
    ["{x,y} pairs", { points: [{ x: 0, y: 0 }, { x: 255, y: 127.5 }] }, [0, 0, 1, 0.5]],
    ["[x,y] pairs", { curves: [[0, 0], [1, 1]] }, [0, 0, 1, 1]],
  ])("normalizes %s", (_label, op, expected) => {
    const run = runCurves(op);
    expect(run.payload?.ok, `${run.stderr}\n${run.payload?.error}`).toBe(true);
    expect(run.points).toEqual([expected]);
  });

  it.each([
    ["missing points", {}],
    ["non-array points", { points: "0,0,1,1" }],
    ["odd count", { points: [0, 0, 1, 1, 0.5] }],
    ["short array", { points: [0, 0] }],
    ["single pair", { points: [{ x: 0, y: 0 }] }],
    ["incomplete object", { points: [{ x: 0 }, { x: 1, y: 1 }] }],
    ["long pair", { points: [[0, 0, 0], [1, 1]] }],
    ["non-numeric value", { points: [0, 0, "a", 1] }],
    ["boolean value", { points: [0, 0, true, 1] }],
  ])("rejects %s", (_label, op) => {
    const run = runCurves(op);
    expect(run.payload?.ok).toBe(false);
    expect(run.payload?.error).toMatch(/curves/i);
    expect(run.points).toEqual([]);
  });
});
