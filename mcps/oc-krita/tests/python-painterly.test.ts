/** Runs the stdlib unittest suite for painterly tips, keyframe ops and transform masks. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findPython3 } from "./python-probe";

const testDir = path.dirname(fileURLToPath(import.meta.url));

describe("painterly tips, keyframes and transform masks (python)", () => {
  const python = findPython3();
  it.skipIf(!python)("passes test_painterly_ops.py", () => {
    const result = spawnSync(python!, ["-B", "-m", "unittest", "test_painterly_ops"], {
      cwd: testDir, encoding: "utf8", timeout: 60000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr || result.stdout).toBe(0);
  }, 65000);
});
