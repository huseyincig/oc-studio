import { lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import { findSeslenVoiceCache, SESLEN_VOICE_FILES } from "../src/doctor/doctor-seslen-cache.js";
import {
  linkSeslenTts, planSeslenTtsInstall, planSeslenTtsPrewarm, probeSeslenTts, seslenTtsCliPath, seslenTtsVenvDir,
  seslenTtsVenvPython,
} from "../src/doctor/doctor-seslen-tts.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { installSpec, upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const PIN = upstream["seslen-tts"].version;
const SPEC = installSpec("seslen-tts");
const PIP_ARGS = ["-I", "-m", "pip", "install", "--upgrade", "--only-binary=onnxruntime,numpy,tokenizers", SPEC];
const LINUX_VENV = "/home/u/.local/share/oc-studio/venvs/seslen-tts";

interface Call { file: string; args: string[]; cwd?: string; timeoutMs?: number }

function fakeDeps(platform: NodeJS.Platform, files: string[] = [], stdout?: string) {
  const win = platform === "win32";
  const homeDir = win ? "C:\\Users\\Alice" : "/home/u";
  const calls: Call[] = [];
  const exec: DoctorExec = async (file, args, options) => {
    calls.push({
      file, args: [...args],
      ...(options?.cwd ? { cwd: options.cwd } : {}),
      ...(options?.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    });
    return stdout === undefined ? execFail(file, args) : execResult(file, args, { stdout });
  };
  const deps: DoctorDeps = {
    platform,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: win ? "C:\\Tools" : "/usr/bin" },
    homeDir,
    workspaceDir: homeDir,
    packageRoot: homeDir,
    exec,
    existsSync: (candidate) => files.includes(candidate),
    readText: () => undefined,
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("")) as typeof fetch,
  };
  return { deps, calls };
}

const managedFiles = [`${LINUX_VENV}/bin/python`, `${LINUX_VENV}/bin/seslen-tts`];

const SHA = "0123456789abcdef".repeat(3).slice(0, 40);
const REPO_DIR = "models--seslen-tr--seslen-tts";
const LINUX_HUB = "/home/u/.cache/huggingface/hub";
const voiceFiles = (dir: string, sep = "/"): string[] => SESLEN_VOICE_FILES.map((name) => `${dir}${sep}${name}`);
const linuxSnapshot = `${LINUX_HUB}/${REPO_DIR}/snapshots/${SHA}`;
const cachedFiles = voiceFiles(linuxSnapshot);

describe("seslen-tts registration", () => {
  it("belongs to all and is reported as missing when absent", async () => {
    expect(DOCTOR_TARGET_IDS.indexOf("seslen-tts")).toBe(DOCTOR_TARGET_IDS.indexOf("tesseract") + 1);
    expect(DOCTOR_TARGET_IDS).not.toContain("ema-lightning");
    expect(DOCTOR_OPTIONAL_TARGETS).toContain("seslen-tts");
    expect(DOCTOR_ALL_TARGETS).toContain("seslen-tts");
    expect(doctorTargetTitle("seslen-tts")).toBe("Seslen TTS expressive Turkish voiceover");
    const fx = makeRepoFixture();
    const report = await runDoctor({
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
    }, { scope: "project" });
    expect(report.items.find((item) => item.target === "seslen-tts")).toMatchObject({ status: "missing", fixable: true });
    expect(report.missing).toContain("seslen-tts");
    expect(report.outdated).not.toContain("seslen-tts");
  });
});

describe("seslen-tts layout", () => {
  it.each([
    ["linux", LINUX_VENV, `${LINUX_VENV}/bin/python`, `${LINUX_VENV}/bin/seslen-tts`],
    ["darwin", LINUX_VENV, `${LINUX_VENV}/bin/python`, `${LINUX_VENV}/bin/seslen-tts`],
    [
      "win32",
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\seslen-tts",
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\seslen-tts\\Scripts\\python.exe",
      "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\seslen-tts\\Scripts\\seslen-tts.exe",
    ],
  ] as const)("uses a dedicated managed venv on %s", (platform, dir, python, cli) => {
    const { deps } = fakeDeps(platform);
    expect(seslenTtsVenvDir(deps)).toBe(dir);
    expect(seslenTtsVenvPython(deps)).toBe(python);
    expect(seslenTtsCliPath(deps)).toBe(cli);
  });
});

describe("seslen-tts install plan", () => {
  it.each([
    ["linux", "/usr/bin/uv"],
    ["linux", "/home/u/.local/bin/uv"],
    ["darwin", "/home/u/.cargo/bin/uv"],
    ["win32", "C:\\Users\\Alice\\.local\\bin\\uv.exe"],
  ] as const)("seeds a Python 3.12 venv with uv on %s at %s", async (platform, uv) => {
    const { deps } = fakeDeps(platform, [uv]);
    const plan = await planInstallTarget("seslen-tts", deps);
    expect(plan.steps).toEqual([
      {
        file: uv,
        args: ["venv", "--no-config", "--allow-existing", "--seed", "--python", "3.12", seslenTtsVenvDir(deps)],
        timeoutMs: 600_000,
        cwd: tmpdir(),
      },
      { file: seslenTtsVenvPython(deps), args: PIP_ARGS, timeoutMs: 1_800_000, cwd: tmpdir() },
      ...planSeslenTtsPrewarm(deps).steps,
    ]);
    expect(plan.manualCommand).toContain(`"${SPEC}"`);
  });

  it.each(["linux", "darwin", "win32"] as const)("falls back to Python venv without uv on %s", async (platform) => {
    const python = platform === "win32" ? "C:\\Tools\\python.exe" : "/usr/bin/python3.12";
    const { deps } = fakeDeps(platform, [python], "Python 3.12.4");
    const plan = await planInstallTarget("seslen-tts", deps);
    expect(plan.steps).toEqual([
      { file: python, args: ["-I", "-m", "venv", "--clear", seslenTtsVenvDir(deps)], timeoutMs: 120_000, cwd: tmpdir() },
      { file: seslenTtsVenvPython(deps), args: PIP_ARGS, timeoutMs: 1_800_000, cwd: tmpdir() },
      ...planSeslenTtsPrewarm(deps).steps,
    ]);
  });

  it("skips the pre-warm step when the voice weights are already cached", async () => {
    const { deps } = fakeDeps("linux", ["/usr/bin/uv", ...cachedFiles]);
    deps.readDir = () => [SHA];
    expect((await planSeslenTtsInstall(deps)).steps).toHaveLength(2);
  });

  it("plans only the pre-warm step on request", async () => {
    const { deps } = fakeDeps("linux", ["/usr/bin/uv"]);
    const plan = await planSeslenTtsInstall(deps, { prewarmOnly: true });
    expect(plan.steps).toEqual(planSeslenTtsPrewarm(deps).steps);
    expect(plan.manualCommand).toContain("model_klasoru");
  });

  it("downloads the voice weights without loading a model", () => {
    const { deps } = fakeDeps("linux");
    const [step, ...rest] = planSeslenTtsPrewarm(deps).steps;
    expect(rest).toEqual([]);
    expect(step).toMatchObject({
      file: seslenTtsVenvPython(deps), cwd: tmpdir(), timeoutMs: 1_800_000,
      env: { HF_HUB_DISABLE_SYMLINKS_WARNING: "1" },
    });
    expect(step!.args.slice(0, 2)).toEqual(["-I", "-c"]);
    const script = step!.args[2]!;
    const imported = script.indexOf("from seslen_tts.model import");
    for (const name of ["SESLEN_TTS_INDIRME", "HF_HUB_OFFLINE"]) {
      expect(script.indexOf(`os.environ.pop("${name}", None)`)).toBeGreaterThan(-1);
      expect(script.indexOf(`os.environ.pop("${name}", None)`)).toBeLessThan(imported);
    }
    expect(script.indexOf("SESLEN_TTS_HF")).toBeLessThan(imported);
    expect(script).toContain("model_klasoru()");
    expect(script).toContain("DOSYALAR");
    for (const forbidden of ["SesModeli", "Seslen(", "onnxruntime", "denetim"]) expect(script).not.toContain(forbidden);
  });

  it("returns a quoted manual command when neither uv nor a supported Python exists", async () => {
    const { deps } = fakeDeps("linux", ["/usr/bin/python3"], "Python 3.10.12");
    const plan = await planInstallTarget("seslen-tts", deps);
    expect(plan.steps).toEqual([]);
    expect(plan.manualCommand).toContain("uv or Python 3.11-3.14");
    expect(plan.manualCommand).toContain(`"${SPEC}"`);
  });
});

describe("seslen-tts probe", () => {
  const probe = async (files: string[], stdout?: string) => {
    const { deps, calls } = fakeDeps("linux", files, stdout);
    return { item: await probeSeslenTts(deps), calls };
  };

  it.each(["linux", "darwin", "win32"] as const)("spawns nothing when absent on %s", async (platform) => {
    const { deps, calls } = fakeDeps(platform);
    const item = await probeSeslenTts(deps);
    expect(item).toMatchObject({ target: "seslen-tts", status: "missing", fixable: true });
    expect(item.summary).toContain('targets: ["all"]');
    expect(item.summary).toContain("CC BY-SA 4.0");
    expect(item.summary).toContain("first synthesis");
    expect(calls).toEqual([]);
  });

  it("ignores a CLI reachable only through a relative Windows PATH entry", async () => {
    const { deps, calls } = fakeDeps("win32");
    deps.env.PATH = ".;C:\\Tools";
    deps.existsSync = (candidate) => /^seslen-tts(\.\w+)?$/i.test(candidate);
    const item = await probeSeslenTts(deps);
    expect(item).toMatchObject({ status: "missing", fixable: true });
    expect(item.path).toBeUndefined();
    expect(item.summary).toContain("is not installed");
    expect(calls).toEqual([]);
  });

  it("reports an unmanaged CLI without running it", async () => {
    const { item, calls } = await probe(["/usr/bin/seslen-tts"]);
    expect(item).toMatchObject({ status: "outdated", fixable: true, path: "/usr/bin/seslen-tts" });
    expect(item.summary).toContain("usable, version not verified");
    expect(calls).toEqual([]);
  });

  it("reports an incomplete environment", async () => {
    const noCli = await probe([managedFiles[0]!], PIN);
    const broken = await probe(managedFiles);
    for (const { item } of [noCli, broken]) {
      expect(item).toMatchObject({ status: "error", fixable: true });
      expect(item.summary).toContain("environment is incomplete");
    }
    expect(noCli.calls).toEqual([]);
  });

  it("offers a pre-warm when installed without voice weights", async () => {
    const { item } = await probe(managedFiles, `${PIN}\n`);
    expect(item).toMatchObject({
      fixable: true, version: PIN, path: managedFiles[1], detail: "voice-weights: missing",
    });
    expect(item.summary).toContain("~330 MB");
    expect(item.summary).toContain('targets: ["seslen-tts"]');
  });

  it("ignores the optional denetim recognizer when the five voice files exist", async () => {
    const { deps } = fakeDeps("linux", [...managedFiles, ...cachedFiles], `${PIN}\n`);
    deps.readText = () => SHA;
    const item = await probeSeslenTts(deps);
    expect(item).toMatchObject({ fixable: false, detail: "voice-weights: cached" });
    expect(item.summary).toContain("(voice weights cached)");
  });

  it("offers an upgrade only when older than the pin, reporting the CLI path", async () => {
    const cli = managedFiles[1];
    const files = [...managedFiles, ...cachedFiles];
    const cachedProbe = async (stdout: string) => {
      const { deps } = fakeDeps("linux", files, stdout);
      deps.readDir = () => [SHA];
      return { item: await probeSeslenTts(deps) };
    };
    const older = await cachedProbe("0.0.1\n");
    expect(older.item).toMatchObject({ status: "outdated", fixable: true, version: "0.0.1", path: cli });
    expect(older.item.summary).toContain(PIN);
    expect((await cachedProbe(`${PIN}\n`)).item)
      .toMatchObject({ status: "ok", fixable: false, version: PIN, path: cli });
    const newer = await cachedProbe("999.0.0\n");
    expect(newer.item).toMatchObject({ status: "ok", fixable: false, version: "999.0.0", path: cli });
    expect(newer.item.summary).toContain(`newer than tested ${PIN}; not verified with oc-studio`);
  });

  it("runs isolated from the workspace and never loads the model", async () => {
    const { calls } = await probe(managedFiles, `${PIN}\n`);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ file: managedFiles[0], cwd: tmpdir(), timeoutMs: 60_000 });
    expect(calls[0]!.args.slice(0, 2)).toEqual(["-I", "-c"]);
    const script = calls[0]!.args[2]!;
    expect(script).toContain("import numpy, onnxruntime, tokenizers");
    for (const name of ["turkce-vurgu", "turkce-normalize", "turkce-duygu", "turkce-uslup", "seslen-tts"]) {
      expect(script).toContain(`"${name}"`);
    }
    expect(script).not.toContain("seslen_tts");
  });
});

describe("findSeslenVoiceCache", () => {
  const find = (
    platform: NodeJS.Platform, files: string[], env: NodeJS.ProcessEnv = {}, ref: string | undefined = SHA,
    entries: string[] = [],
  ) => {
    const { deps, calls } = fakeDeps(platform, files);
    Object.assign(deps.env, env);
    deps.readText = () => ref;
    deps.readDir = () => entries;
    const result = findSeslenVoiceCache(deps);
    expect(calls).toEqual([]);
    return result;
  };
  const snapshot = (hub: string, repo = REPO_DIR): string => `${hub}/${repo}/snapshots/${SHA}`;

  it.each([
    ["linux", {}, LINUX_HUB],
    ["darwin", {}, LINUX_HUB],
    ["linux", { XDG_CACHE_HOME: "/xdg" }, "/xdg/huggingface/hub"],
    ["linux", { HF_HOME: "/hf", XDG_CACHE_HOME: "/xdg" }, "/hf/hub"],
    ["linux", { HF_HOME: "~/hf" }, "/home/u/hf/hub"],
    ["linux", { HUGGINGFACE_HUB_CACHE: "/legacy", HF_HOME: "/hf" }, "/legacy"],
    ["linux", { HF_HUB_CACHE: "/direct", HUGGINGFACE_HUB_CACHE: "/legacy" }, "/direct"],
  ] as const)("resolves the hub cache on %s with %j", (platform, env, hub) => {
    expect(find(platform, voiceFiles(snapshot(hub)), { ...env })).toEqual({ cached: true, dir: snapshot(hub) });
  });

  it("uses USERPROFILE on Windows", () => {
    const dir = `C:\\Users\\Alice\\.cache\\huggingface\\hub\\${REPO_DIR}\\snapshots\\${SHA}`;
    expect(find("win32", voiceFiles(dir, "\\"))).toEqual({ cached: true, dir });
  });

  it("accepts a complete SESLEN_TTS_MODEL directory only", () => {
    const env = { SESLEN_TTS_MODEL: "/models/tr" };
    expect(find("linux", voiceFiles("/models/tr"), env)).toEqual({ cached: true, dir: "/models/tr" });
    expect(find("linux", voiceFiles("/models/tr").slice(1), env)).toEqual({ cached: false });
  });

  it("treats four of five files as missing", () => {
    expect(find("linux", cachedFiles.slice(0, 4), {}, SHA, [SHA])).toEqual({ cached: false });
  });

  it("falls back to any complete snapshot when refs/main is absent or stale", () => {
    expect(find("linux", cachedFiles, {}, undefined, ["junk", SHA])).toEqual({ cached: true, dir: linuxSnapshot });
    expect(find("linux", cachedFiles, {}, "f".repeat(40), [SHA])).toEqual({ cached: true, dir: linuxSnapshot });
  });

  it("follows a valid custom repository id", () => {
    const dir = snapshot(LINUX_HUB, "models--acme--voice.v2");
    expect(find("linux", voiceFiles(dir), { SESLEN_TTS_HF: "acme/voice.v2" })).toEqual({ cached: true, dir });
  });

  it.each(["", "../..", "a/..", "a/b/c", "a", "a b/c"])("rejects the repository id %j", (repo) => {
    const everywhere = fakeDeps("linux").deps;
    everywhere.existsSync = () => true;
    everywhere.env.SESLEN_TTS_HF = repo;
    everywhere.readDir = () => [SHA];
    expect(findSeslenVoiceCache(everywhere)).toEqual({ cached: false });
  });

  it("rejects a path traversal in refs/main and in snapshot names", () => {
    const { deps } = fakeDeps("linux");
    deps.existsSync = () => true;
    deps.readText = () => "../../../../etc";
    deps.readDir = () => ["..", "not-a-sha"];
    expect(findSeslenVoiceCache(deps)).toEqual({ cached: false });
  });
});

describe.skipIf(process.platform === "win32")("seslen-tts CLI link", () => {
  function fixture() {
    const fx = makeRepoFixture();
    const cli = seslenTtsCliPath(fx.deps);
    const link = join(fx.homeDir, ".local", "bin", "seslen-tts");
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(cli, "#!/bin/sh\n", { mode: 0o755 });
    return { fx, cli, link };
  }

  it("creates and refreshes a managed link", () => {
    const { fx, cli, link } = fixture();
    linkSeslenTts(fx.deps);
    expect(readlinkSync(link)).toBe(cli);
    linkSeslenTts(fx.deps);
    expect(readlinkSync(link)).toBe(cli);
  });

  it("preserves a foreign file and a foreign symlink", () => {
    const { fx, link } = fixture();
    mkdirSync(dirname(link), { recursive: true });
    writeFileSync(link, "keep me");
    linkSeslenTts(fx.deps);
    expect(lstatSync(link).isFile()).toBe(true);
    expect(readFileSync(link, "utf8")).toBe("keep me");
    unlinkSync(link);
    const outside = join(fx.root, "outside");
    writeFileSync(outside, "#!/bin/sh\n", { mode: 0o755 });
    symlinkSync(outside, link);
    linkSeslenTts(fx.deps);
    expect(readlinkSync(link)).toBe(outside);
  });

  it("does nothing on Windows", () => {
    const { fx, link } = fixture();
    linkSeslenTts({ ...fx.deps, platform: "win32" });
    expect(() => lstatSync(link)).toThrow();
  });
});

describe.skipIf(process.platform === "win32")("seslen-tts apply", () => {
  it("installs when named, links the CLI, then reports already_ok", async () => {
    const fx = makeRepoFixture();
    const uv = join(fx.binDir, "uv");
    writeFileSync(uv, "#!/bin/sh\n", { mode: 0o755 });
    const python = seslenTtsVenvPython(fx.deps);
    const cli = seslenTtsCliPath(fx.deps);
    const create = (path: string): void => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
    };
    let installs = 0;
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
      exec: async (file, args) => {
        if (file === uv && args[0] === "venv") {
          create(python);
          return execResult(file, args);
        }
        if (file === python && args.includes("pip")) {
          installs += 1;
          create(cli);
          return execResult(file, args);
        }
        if (file === python && args.at(-1)!.includes("model_klasoru")) {
          const snapshot = join(fx.homeDir, ".cache", "huggingface", "hub", REPO_DIR, "snapshots", SHA);
          for (const name of SESLEN_VOICE_FILES) create(join(snapshot, name));
          return execResult(file, args);
        }
        if (file === python) return execResult(file, args, { stdout: `${PIN}\n` });
        return execFail(file, args);
      },
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["seslen-tts"] });
    expect(result.actions).toMatchObject([{ target: "seslen-tts", status: "installed" }]);
    expect(result.diff.fixed).toEqual(["seslen-tts"]);
    expect(result.ok).toBe(true);
    expect(readlinkSync(join(fx.homeDir, ".local", "bin", "seslen-tts"))).toBe(cli);
    const again = await applyDoctor(deps, { confirm: true, targets: ["seslen-tts"] });
    expect(again.actions).toMatchObject([{ target: "seslen-tts", status: "already_ok" }]);
    expect(installs).toBe(1);
  });
});
