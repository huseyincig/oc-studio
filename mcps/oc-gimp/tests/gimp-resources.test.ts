import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  batchGimprcSatisfies, buildGimpBatchArgs, buildGimpBatchRcContent, resolveGimpProcessorCount, runGimpJob,
  type GimpCommandExecutor, type GimpRunOptions,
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

describe("batchGimprcSatisfies", () => {
  it("requires the exact processor count and no enabled OpenCL", () => {
    expect(batchGimprcSatisfies(buildGimpBatchRcContent(1), 1)).toBe(true);
    expect(batchGimprcSatisfies("(num-processors  2)\n", 2)).toBe(true);
    expect(batchGimprcSatisfies("(num-processors 16)\n", 1)).toBe(false);
    expect(batchGimprcSatisfies("(config-version \"3.2.2\")\n", 1)).toBe(false);
    expect(batchGimprcSatisfies("(num-processors 1)\n(use-opencl  YES)\n", 1)).toBe(false);
    expect(batchGimprcSatisfies("", 1)).toBe(false);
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

});

describe("cached gimprc", () => {
  let root = "", rcCacheDir = "";
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "oc-gimp-test-"));
    rcCacheDir = path.join(root, "rc");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  async function run(options: GimpRunOptions = {}, processors = "3") {
    const seen = { gimprcPath: "", content: "", mode: 0, jobDir: "" };
    const executor: GimpCommandExecutor = (invocation) => {
      seen.gimprcPath = invocation.args[invocation.args.indexOf("-g") + 1] ?? "";
      seen.content = readFileSync(seen.gimprcPath, "utf8");
      seen.mode = statSync(seen.gimprcPath).mode & 0o777;
      seen.jobDir = path.dirname(String(invocation.env.OC_GIMP_JOB_FILE));
      expect(existsSync(String(invocation.env.OC_GIMP_JOB_FILE))).toBe(true);
      writeFileSync(String(invocation.env.OC_GIMP_RESULT_FILE), JSON.stringify({ ok: true, data: {} }));
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    await runGimpJob(binary, { action: "inspect", workingXcfPath: "/workspace/a.xcf", params: {} },
      { executor, rcCacheDir, env: { OC_GIMP_NUM_PROCESSORS: processors }, ...options });
    return seen;
  }

  it("reuses one untouched gimprc while each run gets a fresh, removed job directory", async () => {
    const first = await run();
    const past = new Date("2020-01-01T00:00:00Z");
    utimesSync(first.gimprcPath, past, past);
    const second = await run();

    expect(first.gimprcPath).toBe(path.join(rcCacheDir, "gimprc-3.rc"));
    expect(second.gimprcPath).toBe(first.gimprcPath);
    expect(statSync(second.gimprcPath).mtimeMs).toBe(past.getTime());
    expect(second.content).toBe("(num-processors 3)\n(use-opencl no)\n");
    if (process.platform !== "win32") expect(second.mode).toBe(0o600);
    expect(second.jobDir).not.toBe(first.jobDir);
    expect(existsSync(first.jobDir)).toBe(false);
    expect(existsSync(second.jobDir)).toBe(false);
    expect(readdirSync(rcCacheDir)).toEqual(["gimprc-3.rc"]);
  });

  it("keeps one file per processor count and repairs changed content", async () => {
    const three = await run();
    const two = await run({}, "2");
    expect(two.gimprcPath).toBe(path.join(rcCacheDir, "gimprc-2.rc"));
    writeFileSync(three.gimprcPath, "(num-processors 16)\n");
    expect((await run()).content).toBe("(num-processors 3)\n(use-opencl no)\n");
    expect(readdirSync(rcCacheDir).sort()).toEqual(["gimprc-2.rc", "gimprc-3.rc"]);
  });

  const rewrittenByGimp = (processors: number, extra = ""): string => [
    "# GIMP gimprc",
    "#",
    "# This is your personal gimprc file.",
    "",
    "(config-version \"3.2.2\")",
    `(num-processors ${processors})`,
    "(fill-options",
    "    (antialias yes))",
    extra,
    "# end of gimprc",
    "",
  ].join("\n");

  it("leaves a gimprc rewritten by GIMP untouched", async () => {
    const { gimprcPath } = await run({}, "1");
    const rewritten = rewrittenByGimp(1);
    writeFileSync(gimprcPath, rewritten);
    const past = new Date("2020-01-01T00:00:00Z");
    utimesSync(gimprcPath, past, past);

    const next = await run({}, "1");
    expect(next.gimprcPath).toBe(gimprcPath);
    expect(next.content).toBe(rewritten);
    expect(statSync(gimprcPath).mtimeMs).toBe(past.getTime());
  });

  it.each([
    ["the wrong processor count", rewrittenByGimp(6)],
    ["OpenCL enabled", rewrittenByGimp(1, "(use-opencl yes)")],
  ])("repairs a gimprc with %s", async (_label, stale) => {
    const { gimprcPath } = await run({}, "1");
    writeFileSync(gimprcPath, stale);
    expect((await run({}, "1")).content).toBe("(num-processors 1)\n(use-opencl no)\n");
  });

  it("defaults to a stable per-user directory under the temp directory", async () => {
    const first = await run({ rcCacheDir: undefined });
    const second = await run({ rcCacheDir: undefined });
    expect(second.gimprcPath).toBe(first.gimprcPath);
    expect(path.dirname(path.dirname(first.gimprcPath))).toBe(os.tmpdir());
    expect(path.basename(path.dirname(first.gimprcPath))).toMatch(/^oc-gimp-rc-[A-Za-z0-9_-]+$/);
  });

  it.skipIf(process.platform === "win32").each(["symlink", "group-writable", "file"])(
    "falls back to the job directory when the cache directory is a %s", async (kind) => {
      const target = path.join(root, "target");
      mkdirSync(target, { mode: 0o700 });
      if (kind === "symlink") symlinkSync(target, rcCacheDir);
      else if (kind === "file") writeFileSync(rcCacheDir, "");
      else { mkdirSync(rcCacheDir); chmodSync(rcCacheDir, 0o770); }

      const seen = await run();
      expect(seen.gimprcPath).toBe(path.join(seen.jobDir, "gimprc"));
      expect(seen.content).toBe("(num-processors 3)\n(use-opencl no)\n");
      expect(seen.mode).toBe(0o600);
      expect(readdirSync(target)).toEqual([]);
      expect(existsSync(seen.jobDir)).toBe(false);
    });

  it("removes the job directory and names the signal when GIMP is killed", async () => {
    let jobDir = "";
    const executor: GimpCommandExecutor = (invocation) => {
      jobDir = path.dirname(String(invocation.env.OC_GIMP_JOB_FILE));
      return { exitCode: null, signal: "SIGKILL", stdout: "", stderr: "" };
    };
    await expect(runGimpJob(binary, { action: "inspect", workingXcfPath: "/workspace/a.xcf", params: {} }, { executor, rcCacheDir }))
      .rejects.toThrow(/did not produce a fresh result file.*exit code null, signal SIGKILL: /s);
    expect(jobDir).not.toBe("");
    expect(existsSync(jobDir)).toBe(false);
  });
});
