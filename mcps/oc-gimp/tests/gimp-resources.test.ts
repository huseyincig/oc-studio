import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildGimpBatchArgs, buildGimpBatchRcContent, resolveGimpProcessorCount, runGimpJob,
  type GimpCommandExecutor,
} from "../src/gimp-runner.js";
import type { GimpBinary } from "../src/types.js";

const GiB = 1024 ** 3;
const binary: GimpBinary = {
  cliPath: "/usr/bin/gimp-console-3.2", guiPath: "/usr/bin/gimp", version: "3.2.2",
  versionParts: { major: 3, minor: 2, patch: 2, raw: "GIMP 3.2.2" }, platform: "linux",
  source: "path", supported: true, rawVersion: "GIMP 3.2.2",
};
const BATCH = ["-i", "--quit", "--batch-interpreter=python-fu-eval", "-b", "-"];

describe("resolveGimpProcessorCount", () => {
  const resolve = (total: number, free: number, cpuCount: number, env: NodeJS.ProcessEnv = {}, platform: NodeJS.Platform = "linux"): number =>
    resolveGimpProcessorCount({ totalMemBytes: total * GiB, freeMemBytes: free * GiB, cpuCount, env, platform });

  it("ignores free memory on darwin, where it excludes reclaimable cache", () => {
    expect(resolve(32, 0.5, 16, {}, "darwin")).toBe(4);
    expect(resolve(8, 0.5, 8, {}, "darwin")).toBe(2);
    expect(resolve(6, 5, 8, {}, "darwin")).toBe(1);
    expect(resolve(32, NaN, 16, {}, "darwin")).toBe(4);
    expect(resolve(32, 2, 16, {}, "win32")).toBe(1);
  });

  it.each([NaN, Infinity])("falls back to 1 on the non-finite input %d", (bad) => {
    expect(resolve(bad, 24, 16)).toBe(1);
    expect(resolve(32, bad, 16)).toBe(1);
    expect(resolve(32, 24, bad)).toBe(1);
    expect(resolve(32, 24, bad, {}, "darwin")).toBe(1);
  });

  it("scales the worker count with host memory", () => {
    expect(resolve(3.2, 2.8, 6)).toBe(1);
    expect(resolve(6, 5, 8)).toBe(1);
    expect(resolve(8, 6, 8)).toBe(2);
    expect(resolve(12, 8, 8)).toBe(2);
    expect(resolve(32, 24, 16)).toBe(4);
    expect(resolve(32, 24, 3)).toBe(3);
    expect(resolve(8, 6, 1)).toBe(1);
    expect(resolve(32, 24, 0)).toBe(1);
  });

  it("lowers the count when free memory is short", () => {
    expect(resolve(32, 2, 16)).toBe(1);
    expect(resolve(32, 3, 16)).toBe(2);
  });

  it("honours a valid OC_GIMP_NUM_PROCESSORS override, clamped to 1..16", () => {
    expect(resolve(3.2, 1, 6, { OC_GIMP_NUM_PROCESSORS: "3" })).toBe(3);
    expect(resolve(32, 24, 16, { OC_GIMP_NUM_PROCESSORS: " 1 " })).toBe(1);
    expect(resolve(32, 24, 16, { OC_GIMP_NUM_PROCESSORS: "99" })).toBe(16);
  });

  it.each(["", "0", "-2", "2.5", "many", "4x"])("ignores the invalid override %j", (value) => {
    expect(resolve(3.2, 2.8, 6, { OC_GIMP_NUM_PROCESSORS: value })).toBe(1);
    expect(resolve(32, 24, 16, { OC_GIMP_NUM_PROCESSORS: value })).toBe(4);
  });
});

describe("per-run gimprc", () => {
  it("caps processors and disables OpenCL", () => {
    expect(buildGimpBatchRcContent(2)).toBe("(num-processors 2)\n(use-opencl no)\n");
  });

  it("passes -g before the batch command only when a gimprc path is given", () => {
    expect(buildGimpBatchArgs(binary)).toEqual(BATCH);
    expect(buildGimpBatchArgs(binary, { gimprcPath: "/tmp/oc gimp/gimprc" }))
      .toEqual(["-i", "--quit", "--batch-interpreter=python-fu-eval", "-g", "/tmp/oc gimp/gimprc", "-b", "-"]);
    expect(buildGimpBatchArgs({ ...binary, platform: "win32" }, { gimprcPath: "C:\\Temp\\oc-gimp-1\\gimprc" }))
      .toContain("C:\\Temp\\oc-gimp-1\\gimprc");
  });

  it("passes -g to flatpak GIMP after the flatpak prefix", () => {
    const tail = ["-i", "--quit", "--batch-interpreter=python-fu-eval", "-g", "/tmp/x/gimprc", "-b", "-"];
    const flatpak: GimpBinary = { ...binary, source: "flatpak" };
    expect(buildGimpBatchArgs(flatpak, { gimprcPath: "/tmp/x/gimprc" }))
      .toEqual(["run", "--command=gimp-console-3.2", "org.gimp.GIMP", ...tail]);
    const flatpakPrefix = ["run", "--command=custom", "org.gimp.GIMP"];
    expect(buildGimpBatchArgs({ ...flatpak, flatpakPrefix }, { gimprcPath: "/tmp/x/gimprc" })).toEqual([...flatpakPrefix, ...tail]);
  });

  it.each(["gimprc", "-gimprc", "/tmp/a\0b"])("rejects the unsafe gimprc path %j", (gimprcPath) => {
    expect(() => buildGimpBatchArgs(binary, { gimprcPath })).toThrow(/Invalid gimprcPath/);
  });

  it("writes the gimprc into the run directory, passes it to GIMP and removes it", async () => {
    let gimprcPath = "", content = "", jobDir = "";
    const executor: GimpCommandExecutor = (invocation) => {
      gimprcPath = invocation.args[invocation.args.indexOf("-g") + 1] ?? "";
      if (process.platform !== "win32") expect(statSync(gimprcPath).mode & 0o777).toBe(0o600);
      content = readFileSync(gimprcPath, "utf8");
      jobDir = path.dirname(String(invocation.env.OC_GIMP_JOB_FILE));
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: {} }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    await runGimpJob(binary, { action: "inspect", workingXcfPath: "/workspace/a.xcf", params: {} }, { executor, env: { OC_GIMP_NUM_PROCESSORS: "3" } });
    expect(gimprcPath).toBe(path.join(jobDir, "gimprc"));
    expect(content).toBe("(num-processors 3)\n(use-opencl no)\n");
    expect(existsSync(jobDir)).toBe(false);
  });

  it("names the signal when GIMP is killed before writing a result", async () => {
    let jobDir = "";
    const executor: GimpCommandExecutor = (invocation) => {
      jobDir = path.dirname(String(invocation.env.OC_GIMP_JOB_FILE));
      return { exitCode: null, signal: "SIGKILL", stdout: "", stderr: "" };
    };
    await expect(runGimpJob(binary, { action: "inspect", workingXcfPath: "/workspace/a.xcf", params: {} }, { executor }))
      .rejects.toThrow(/did not produce a fresh result file.*exit code null, signal SIGKILL: /s);
    expect(jobDir).not.toBe("");
    expect(existsSync(jobDir)).toBe(false);
  });
});
