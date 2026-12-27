import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, posix, win32 } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { extraPathDirs } from "../src/doctor/doctor-probe-helper.js";
import { OC_DOCTOR_APPLY_TOOL_NAME, registerDoctorTools } from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec, DoctorReport, DoctorTargetId } from "../src/doctor/doctor-types.js";
import { applyUvInstall, probeUv, shouldAutoInjectUv, uvInstallDir } from "../src/doctor/doctor-uv.js";
import { buildLanguageInstallPlan } from "../src/doctor/language-plan.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { buildTestTarGz, cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";
import { sha256Hex } from "./doctor-zip-fixture.js";

const PINNED = upstream.uv.assets["linux-x64"].sha256;

afterEach(() => {
  upstream.uv.assets["linux-x64"].sha256 = PINNED;
  cleanupTempDirs();
});

const posixOnly = describe.skipIf(process.platform === "win32");

function create(path: string, content = "#!/bin/sh\n"): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o755 });
}

function virtualDeps(
  platform: NodeJS.Platform, files: string[], env: NodeJS.ProcessEnv = {}, arch = "x64",
): DoctorDeps {
  const win = platform === "win32";
  const homeDir = win ? "C:\\Users\\Alice" : "/home/u";
  return createDoctorDeps({
    platform,
    arch,
    homeDir,
    workspaceDir: homeDir,
    packageRoot: homeDir,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: win ? "C:\\Tools" : "/bin", ...env },
    existsSync: (candidate) => files.includes(candidate),
    exec: async (file, args) => execResult(file, args, { stdout: "uv 0.9.1" }),
  });
}

describe("uv auto-injection consumers", () => {
  const inject = (platform: NodeJS.Platform, target: DoctorTargetId) => {
    const entry = (id: DoctorTargetId, status: "ok" | "missing") =>
      ({ id, target: id, title: id, status, fixable: true, summary: "" });
    const before = { platform, items: [entry("uv", "ok"), entry(target, "missing")] } as unknown as DoctorReport;
    return shouldAutoInjectUv(new Set([target]), before, new Set([target]));
  };

  it.each(["linux", "darwin", "win32"] as const)("never adds uv for EMA Lightning on %s", (platform) => {
    expect(inject(platform, "ema-lightning")).toBe(false);
  });

  it("adds uv for yt-dlp on Linux only", () => {
    expect(inject("linux", "yt-dlp")).toBe(true);
    expect(inject("darwin", "yt-dlp")).toBe(false);
    expect(inject("win32", "yt-dlp")).toBe(false);
  });
});

describe("uv without a pinned archive", () => {
  it.each([["linux", "riscv64"], ["win32", "ia32"]] as const)("is manual-only on %s/%s", async (platform, arch) => {
    const deps = virtualDeps(platform, [], {}, arch);
    const item = await probeUv(deps);
    expect(item).toMatchObject({ status: "ok", fixable: false });
    expect(item.summary).toContain("https://docs.astral.sh/uv/");
    expect(buildLanguageInstallPlan(["en"], undefined, [item]).recommendedTargets).not.toContain("uv");
    expect(await applyUvInstall(deps)).toMatchObject({ status: "failed", errorCode: "unsupported" });
  });

  it("does not report an explicit request as already installed", async () => {
    const fx = makeRepoFixture();
    const deps = { ...fx.deps, arch: "riscv64", existsSync: (path: string) => path.startsWith(fx.root) && existsSync(path) };
    const result = await applyDoctor(deps, { confirm: true, targets: ["uv"] });
    expect(result.actions).toMatchObject([{ target: "uv", status: "failed", errorCode: "unsupported" }]);
    expect(result.ok).toBe(false);
  });
});

describe("uv discovery is shared with the planners", () => {
  const local = "C:\\Users\\Alice\\AppData\\Local";

  it.each([
    ["linux", "/usr/bin/uv", {}],
    ["linux", "/home/u/.cargo/bin/uv", {}],
    ["linux", "/home/u/.local/bin/uv", {}],
    ["linux", "/home/u/.local/share/oc-studio/tools/uv/uv", {}],
    ["linux", "/opt/custom/uv", { UV_BIN: "/opt/custom/uv" }],
    ["darwin", "/opt/homebrew/bin/uv", {}],
    ["win32", `${local}\\uv\\bin\\uv.exe`, { LOCALAPPDATA: local }],
    ["win32", "C:\\Users\\Alice\\.local\\bin\\uv.exe", {}],
    ["win32", "C:\\Users\\Alice\\.cargo\\bin\\uv.exe", {}],
    ["win32", "D:\\apps\\UV.EXE", { UV_BIN: "D:\\apps\\UV.EXE" }],
  ] as const)("on %s finds %s through extraPathDirs", async (platform, path, env) => {
    const deps = virtualDeps(platform, [path], env);
    expect(await probeUv(deps)).toMatchObject({ fixable: false, path });
    expect(extraPathDirs(deps)).toContain((platform === "win32" ? win32 : posix).dirname(path));
  });

  it.each([
    ["a relative path", "bin/uv"],
    ["a differently named binary", "/opt/custom/uv-nightly"],
    ["a missing file", "/gone/uv"],
  ])("ignores a UV_BIN that is %s", async (_label, override) => {
    const deps = virtualDeps("linux", override === "/gone/uv" ? [] : [override], { UV_BIN: override });
    expect(await probeUv(deps)).toMatchObject({ fixable: true });
    expect(extraPathDirs(deps)).not.toContain(posix.dirname(override));
  });
});

posixOnly("uv install hardening", () => {
  const tarball = buildTestTarGz([{ name: "uv-x/uv", data: "#!/bin/sh\n", mode: 0o755 }]);

  function sandbox(exec: DoctorExec, archive?: Buffer) {
    const base = makeRepoFixture();
    if (archive) upstream.uv.assets["linux-x64"].sha256 = sha256Hex(archive);
    const calls: string[] = [];
    const deps: DoctorDeps = {
      ...base.deps,
      arch: "x64",
      existsSync: (candidate) => candidate.startsWith(base.root) && existsSync(candidate),
      exec: async (file, args, options) => {
        calls.push([file, ...args].join(" "));
        return exec(file, args, options);
      },
      fetchImpl: (async () => archive
        ? new Response(new Uint8Array(archive))
        : new Response(null, { status: 503 })) as typeof fetch,
    };
    return { ...base, deps, calls };
  }

  const works: DoctorExec = async (file, args) => execResult(file, args, { stdout: "uv 0.14.0" });

  it.each(["the tools directory", "a higher directory"])("refuses a symlinked ancestor: %s", async (level) => {
    const fx = sandbox(works, tarball);
    const tools = dirname(uvInstallDir(fx.deps));
    const link = level === "the tools directory" ? tools : dirname(tools);
    const outside = join(fx.root, "outside");
    mkdirSync(outside);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link);
    const result = await applyUvInstall(fx.deps);
    expect(result).toMatchObject({ status: "failed" });
    expect(result.message).toContain("symlink");
    expect(readdirSync(outside)).toEqual([]);
  });

  it("quarantines a broken managed uv so the next tool falls back to pipx", async () => {
    let edge = "";
    const fx = sandbox(async (file, args) => {
      if (file === edge) return execResult(file, args, { stdout: "edge-tts 7.2.0" });
      if (file.endsWith("/pipx") && args[0] === "install") {
        create(edge);
        return execResult(file, args);
      }
      return execFail(file, args, "Exec format error");
    });
    edge = join(fx.homeDir, ".local", "bin", "edge-tts");
    const managed = uvInstallDir(fx.deps);
    create(join(managed, "uv"), "broken");
    create(join(fx.binDir, "pipx"));
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["edge-tts"] });
    expect(result.actions.map((action) => [action.target, action.status]))
      .toEqual([["uv", "skipped"], ["edge-tts", "installed"]]);
    expect(result.ok).toBe(true);
    expect(existsSync(managed)).toBe(false);
    expect(readdirSync(dirname(managed))).toEqual([expect.stringMatching(/^uv\.broken-[0-9a-f]+$/)]);
    expect(fx.calls.some((call) => call.startsWith(`${join(managed, "uv")} tool`))).toBe(false);
  });
});

describe("oc_doctor_apply disclosure", () => {
  it("says uv can be added automatically", () => {
    const fx = makeRepoFixture();
    const tools: DoctorToolDefinitionLike[] = [];
    registerDoctorTools(
      { get: (name: string) => tools.find((entry) => entry.name === name), add: (entry: DoctorToolDefinitionLike) => { tools.push(entry); } },
      { workspaceDir: fx.workspaceDir, packageRoot: fx.packageRoot, deps: fx.deps },
    );
    const tool = tools.find((entry) => entry.name === OC_DOCTOR_APPLY_TOOL_NAME)!;
    expect(tool.description).toContain("uv is also added automatically");
    for (const name of ["seslen-tts", "edge-tts", "rembg", "scenedetect", "Linux yt-dlp"]) {
      expect(tool.description).toContain(name);
    }
  });
});
