import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { probeYtDlp } from "../src/doctor/doctor-local-tools.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExecResult } from "../src/doctor/doctor-types.js";
import { installSpec, loadUpstreamManifest, upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const packageDir = fileURLToPath(new URL("../", import.meta.url));
const manifestText = readFileSync(join(packageDir, "upstream-manifest.json"), "utf8");
const FLOOR = "2026.07.04";
const SPEC = "yt-dlp[default]";
const UV_ARGS = ["tool", "install", "--no-config", "--reinstall", "--prerelease=disallow", SPEC];
const PIPX_ARGS = [["install", SPEC], ["runpip", "yt-dlp", "install", "--upgrade", SPEC]];

function fakeDeps(platform: NodeJS.Platform, files: string[], version?: string): DoctorDeps {
  const homeDir = platform === "win32" ? "C:\\Users\\Alice" : "/home/u";
  return {
    platform,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: "" },
    homeDir,
    workspaceDir: "/workspace",
    packageRoot: "/repo/packages/oc-studio",
    exec: async (file, args) =>
      version !== undefined && files.includes(file) && args[0] === "--version"
        ? execResult(file, args, { stdout: version })
        : execFail(file, args),
    existsSync: (candidate) => files.includes(candidate),
    readText: () => undefined,
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
  };
}

describe("yt-dlp manifest contract", () => {
  it("declares the security floor and EJS spec without adding a component", () => {
    const components = JSON.parse(manifestText).components as Record<string, unknown>;
    expect(Object.keys(components)).toHaveLength(39);
    expect(components["yt-dlp"]).toEqual({ policy: "floor", min: FLOOR, spec: SPEC });
    expect(upstream["yt-dlp"].min).toBe(FLOOR);
    expect(installSpec("yt-dlp")).toBe(SPEC);
  });

  it.each(["min", "spec"])("rejects a manifest without the yt-dlp %s", (field) => {
    const manifest = JSON.parse(manifestText);
    delete manifest.components["yt-dlp"][field];
    expect(() => loadUpstreamManifest(manifest)).toThrow(`upstream-manifest-invalid: components.yt-dlp.${field}`);
  });

  it("keeps the floor and spec out of doctor sources", () => {
    const dir = join(packageDir, "src", "doctor");
    for (const name of readdirSync(dir).filter((entry) => entry.endsWith(".ts"))) {
      const code = readFileSync(join(dir, name), "utf8");
      expect(code, name).not.toContain(FLOOR);
      expect(code, name).not.toContain(SPEC);
    }
  });
});

describe("yt-dlp security floor probe", () => {
  const probe = (version: string) => probeYtDlp(fakeDeps("linux", ["/usr/bin/yt-dlp"], version));

  it.each(["2026.03.17", "2026.7.3", "2026.07.03.232837", "2025.12.30"])("reports %s as outdated", async (version) => {
    const item = await probe(version);
    expect(item).toMatchObject({ status: "outdated", fixable: true, path: "/usr/bin/yt-dlp" });
    expect(item.summary).toContain(FLOOR);
    expect(item.hint).toMatch(/EJS/);
    expect(item.hint).toMatch(/Node/);
  });

  it.each(["2026.07.04", "2026.7.4", "2026.07.04.123456", "2026.12.12"])("reports %s as ok", async (version) => {
    expect(await probe(version)).toMatchObject({ status: "ok", fixable: false });
  });
});

describe("yt-dlp install plans", () => {
  const apt = ["/usr/bin/apt-get", "/usr/bin/sudo"];

  it("prefers uv over a native Linux package", async () => {
    const plan = await planInstallTarget("yt-dlp", fakeDeps("linux", [...apt, "/usr/bin/uv"]));
    expect(plan.steps.map((step) => [step.file, step.args])).toEqual([["/usr/bin/uv", UV_ARGS]]);
    expect(plan.manualCommand).toContain(`"${SPEC}"`);
  });

  it("uses pipx over a native package and upgrades an existing pipx venv", async () => {
    const plan = await planInstallTarget("yt-dlp", fakeDeps("linux", [...apt, "/usr/bin/pipx"]));
    expect(plan.steps.map((step) => step.args)).toEqual(PIPX_ARGS);
    expect(plan.steps.every((step) => step.file === "/usr/bin/pipx")).toBe(true);
  });

  it("falls back to uv on macOS without Homebrew", async () => {
    const plan = await planInstallTarget("yt-dlp", fakeDeps("darwin", ["/usr/local/bin/uv"]));
    expect(plan.steps.map((step) => step.args)).toEqual([UV_ARGS]);
  });

  it("falls back to uv on Windows without winget", async () => {
    const uv = "C:\\Users\\Alice\\.local\\bin\\uv.exe";
    const plan = await planInstallTarget("yt-dlp", fakeDeps("win32", [uv]));
    expect(plan.steps.map((step) => [step.file, step.args])).toEqual([[uv, UV_ARGS]]);
  });
});

describe("yt-dlp unverifiable version", () => {
  it.each(["", "yt-dlp: unknown build"])("warns instead of passing for output %j", async (output) => {
    const item = await probeYtDlp(fakeDeps("linux", ["/usr/bin/yt-dlp"], output));
    expect(item).toMatchObject({ status: "warning", fixable: true, path: "/usr/bin/yt-dlp" });
    expect(item.summary).toContain("could not be verified");
    expect(item.summary).toContain(FLOOR);
  });
});

describe("yt-dlp apply", () => {
  function world(
    platform: "linux" | "darwin", tools: string[], installed: (file: string) => string | undefined, uvError?: string,
  ) {
    const fx = makeRepoFixture({ platform });
    for (const name of tools) writeFileSync(join(fx.binDir, name), "#!/bin/sh\n", { mode: 0o755 });
    const targetBin = join(fx.homeDir, ".local", "bin", "yt-dlp");
    const uvTool = join(fx.homeDir, ".local", "share", "uv", "tools", "yt-dlp", "bin", "yt-dlp");
    const calls: string[][] = [];
    const exec = async (file: string, args: string[]): Promise<DoctorExecResult> => {
      calls.push([file, ...args]);
      if (args[0] === "--version") {
        const version = existsSync(file) ? installed(file) : undefined;
        return version === undefined ? execFail(file, args) : execResult(file, args, { stdout: version });
      }
      if (file === join(fx.binDir, "brew")) return execResult(file, args, { ok: false, status: 1, stderr: "brew broke" });
      if (file === join(fx.binDir, "uv")) {
        if (uvError) return execResult(file, args, { ok: false, status: 2, stderr: uvError });
        if (existsSync(targetBin) && !(existsSync(uvTool) && realpathSync(targetBin) === realpathSync(uvTool))) {
          const stderr = "Resolved 2 packages\nerror: Executable already exists: yt-dlp (use `--force` to overwrite)";
          return execResult(file, args, { ok: false, status: 2, stderr });
        }
        mkdirSync(dirname(uvTool), { recursive: true });
        writeFileSync(uvTool, "#!/bin/sh\n", { mode: 0o755 });
        mkdirSync(dirname(targetBin), { recursive: true });
        if (!existsSync(targetBin)) symlinkSync(uvTool, targetBin);
      }
      return execResult(file, args, { stdout: "installed" });
    };
    const deps = createDoctorDeps({
      platform,
      env: { HOME: fx.homeDir, PATH: fx.binDir },
      homeDir: fx.homeDir,
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      exec,
      existsSync: (candidate) => candidate.startsWith(fx.root) && existsSync(candidate),
      fetchImpl: (async () => new Response("{}")) as typeof fetch,
    });
    return { fx, deps, calls, targetBin };
  }

  it("fails honestly when a stale copy still resolves after the install", async () => {
    const { fx, deps } = world("linux", ["uv", "yt-dlp"], () => "2026.03.17");
    const result = await applyDoctor(deps, { confirm: true, targets: ["yt-dlp"] });
    const action = result.actions.find((entry) => entry.target === "yt-dlp");
    expect(action).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(action?.message).toContain(join(fx.binDir, "yt-dlp"));
    expect(action?.message).toContain("2026.3.17");
    expect(result.ok).toBe(false);
  });

  it("falls back to uv when Homebrew fails", async () => {
    const { fx, deps, calls } = world("darwin", ["brew", "uv"], () => "2026.07.04");
    const result = await applyDoctor(deps, { confirm: true, targets: ["yt-dlp"] });
    expect(result.actions.find((entry) => entry.target === "yt-dlp")).toMatchObject({ status: "installed" });
    expect(calls).toContainEqual([join(fx.binDir, "uv"), ...UV_ARGS]);
  });

  const apply = async (deps: DoctorDeps) => {
    const result = await applyDoctor(deps, { confirm: true, targets: ["yt-dlp"] });
    return { result, action: result.actions.find((entry) => entry.target === "yt-dlp") };
  };

  it.each(["", "unknown build"])("rejects an install that still prints %j", async (output) => {
    const { deps } = world("linux", ["uv"], () => output);
    const { result, action } = await apply(deps);
    expect(action).toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(action?.message).toContain("could not be verified");
    expect(result.ok).toBe(false);
  });

  it.each(["linux", "darwin"] as const)("upgrades a pipx-owned copy through pipx on %s", async (platform) => {
    let upgraded = false;
    const tools = platform === "darwin" ? ["brew", "uv", "pipx"] : ["uv", "pipx"];
    const { fx, deps, calls, targetBin } = world(platform, tools, () => (upgraded ? "2026.07.04" : "2026.03.17"));
    const venvBin = join(fx.homeDir, ".local", "share", "pipx", "venvs", "yt-dlp", "bin", "yt-dlp");
    mkdirSync(dirname(venvBin), { recursive: true });
    writeFileSync(venvBin, "#!/bin/sh\n", { mode: 0o755 });
    mkdirSync(dirname(targetBin), { recursive: true });
    symlinkSync(venvBin, targetBin);
    const pipx = join(fx.binDir, "pipx");
    const exec = deps.exec;
    deps.exec = async (file, args, options) => {
      if (file === pipx && args[0] === "runpip") upgraded = true;
      return exec(file, args, options);
    };
    const { action } = await apply(deps);
    expect(action).toMatchObject({ status: "installed" });
    const managed = calls.filter((call) => call[0]!.startsWith(fx.binDir) && call[1] !== "--version");
    expect(managed).toEqual([[pipx, ...PIPX_ARGS[1]!]]);
  });

  it("names the unowned copy uv refuses to overwrite", async () => {
    const { deps, calls, targetBin } = world("linux", ["uv"], () => "2026.03.17");
    mkdirSync(dirname(targetBin), { recursive: true });
    writeFileSync(targetBin, "manual", { mode: 0o755 });
    const { action } = await apply(deps);
    expect(action).toMatchObject({ status: "failed" });
    expect(action?.message).toContain(targetBin);
    expect(action?.message).toMatch(/remove or update/i);
    expect(calls.flat()).not.toContain("--force");
    expect(readFileSync(targetBin, "utf8")).toBe("manual");
  });

  it("reports a Linux uv failure without trying the system package", async () => {
    const { fx, deps, calls } = world("linux", ["uv", "sudo", "apt-get"], () => "2026.03.17", "network down");
    const { action } = await apply(deps);
    expect(action).toMatchObject({ status: "failed" });
    expect(action?.message).toContain("network down");
    expect(calls.some((call) => call[0] === join(fx.binDir, "sudo"))).toBe(false);
  });

  it("does not claim the EJS spec was installed by a stale system package", async () => {
    const { fx, deps, calls } = world("linux", ["sudo", "apt-get", "yt-dlp"], () => "2026.03.17");
    const { action } = await apply(deps);
    expect(calls.some((call) => call[0] === join(fx.binDir, "sudo") && call.includes("yt-dlp"))).toBe(true);
    expect(action).toMatchObject({ status: "failed" });
    expect(action?.message).not.toContain(`Installed ${SPEC}`);
    expect(action?.message).toContain(join(fx.binDir, "yt-dlp"));
    expect(action?.message).toMatch(/uv or pipx/);
    expect(action?.message).toContain(SPEC);
  });

  it("falls back to uv when winget fails on Windows", async () => {
    const local = "C:\\Users\\Alice\\AppData\\Local";
    const winget = `${local}\\Microsoft\\WinGet\\Links\\winget.exe`;
    const uv = "C:\\Users\\Alice\\.local\\bin\\uv.exe";
    const ytDlp = "C:\\Users\\Alice\\.local\\bin\\yt-dlp.exe";
    const files = [winget, uv];
    const calls: string[][] = [];
    const base = fakeDeps("win32", files);
    const deps: DoctorDeps = {
      ...base,
      env: { ...base.env, LOCALAPPDATA: local },
      exec: async (file, args) => {
        calls.push([file, ...args]);
        if (file === ytDlp && args[0] === "--version") return execResult(file, args, { stdout: "2026.07.04" });
        if (file !== uv || args[0] !== "tool") return execFail(file, args);
        files.push(ytDlp);
        return execResult(file, args);
      },
    };
    const { action } = await apply(deps);
    expect(action).toMatchObject({ status: "installed" });
    expect(calls.filter((call) => call[1] === "install" || call[1] === "tool").map((call) => call[0])).toEqual([winget, uv]);
  });
});
