import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, posix } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseJsonc, patchOpenCodeConfigText } from "../src/doctor/doctor-config-patch.js";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { detectMakeMyClipConfig } from "../src/doctor/doctor-opencode-config.js";
import { probeEnvironment, runDoctor } from "../src/doctor/doctor-probes-env.js";
import { extractSafeTarGz } from "../src/doctor/doctor-tar.js";
import { DOCTOR_ALL_TARGETS, DOCTOR_TARGET_IDS, createDoctorDeps, doctorTargetTitle } from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import {
  applyMakeMyClipSkillsInstall, applyWhisperCppInstall, applyWhisperModelInstall, planMakeMyClipInstall,
  planMakeMyClipSkillsInstall, planScenedetectInstall,
} from "../src/doctor/doctor-video-install.js";
import {
  MAX_WHISPER_CPP_DOWNLOAD_BYTES, WHISPER_CPP_RELEASE_SHA256, WHISPER_CPP_RELEASE_TAG, WHISPER_CPP_RELEASE_URLS,
  WHISPER_MODEL_MIN_BYTES, WHISPER_MODEL_OVERRIDE_MIN_BYTES, WHISPER_SMALL_MODEL_BYTES, WHISPER_SMALL_MODEL_SHA256,
  WHISPER_SMALL_MODEL_URL, makeMyClipSkillInstallDir, probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect, probeWhisperCpp, probeWhisperModel,
  scenedetectVenvDir, whisperCppReleaseSha256, whisperInstallDir, whisperModelDir, whisperModelPath,
} from "../src/doctor/doctor-video-tools.js";
import { buildTestTarGz, cleanupTempDirs, execFail, execResult, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);
function writeEditorSkill(skillFile: string): void {
  const references = join(dirname(skillFile), "references");
  mkdirSync(references, { recursive: true });
  writeFileSync(skillFile, "# MakeMyClip\n");
  for (const name of ["effects", "captions", "presets", "delivery"]) writeFileSync(join(references, `${name}.md`), `# ${name}\n`);
}
const NEW_TARGETS = ["scenedetect", "makemyclip", "makemyclip-skills", "whisper-cpp", "whisper-model"] as const;
function fakeDeps(platform: NodeJS.Platform, files: string[] = []): DoctorDeps {
  const win = platform === "win32";
  const home = win ? "C:\\Users\\Alice" : "/home/u";
  const set = new Set(files);
  return createDoctorDeps({
    platform,
    env: win ? { HOME: home, USERPROFILE: home, LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local", PATH: "" }
      : { HOME: home, PATH: "" },
    homeDir: home, workspaceDir: win ? "C:\\Users\\Alice\\workspace" : "/workspace",
    packageRoot: win ? "C:\\repo\\packages\\oc-studio" : "/repo/packages/oc-studio",
    existsSync: (candidate) => set.has(candidate), exec: async (file, args) => execFail(file, args),
    fetchImpl: (async () => new Response("{}")) as typeof fetch,
  });
}
function makeClipFixture() {
  const fx = makeRepoFixture({ platform: "linux" });
  const node = join(fx.binDir, "node"), clip = join(fx.binDir, "clip");
  writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(clip, "#!/bin/sh\n", { mode: 0o755 });
  const exec: DoctorExec = async (file, args) => {
    if (basename(file) === "node" && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
    if (basename(file) === "clip" && args[0] === "--version") return execResult(file, args, { stdout: "MakeMyClip Editor 1.2.3" });
    return execFail(file, args);
  };
  return { fx, node, clip, deps: { ...fx.deps, exec } };
}

describe("video tool metadata and probes", () => {
  it("registers targets, titles, pinned digests, paths, and probes", async () => {
    for (const target of NEW_TARGETS) {
      expect(DOCTOR_TARGET_IDS).toContain(target);
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(doctorTargetTitle("scenedetect")).toBe("PySceneDetect (scenedetect-headless)");
    expect(doctorTargetTitle("makemyclip")).toBe("MakeMyClip Editor CLI & MCP");
    expect(doctorTargetTitle("makemyclip-skills")).toBe("MakeMyClip upstream skill");
    expect(doctorTargetTitle("whisper-cpp")).toBe("Whisper.cpp (whisper-cli)");
    expect(doctorTargetTitle("whisper-model")).toBe("Whisper.cpp multilingual model (ggml-small.bin)");
    expect(WHISPER_CPP_RELEASE_TAG).toBe("b5907");
    expect(WHISPER_CPP_RELEASE_URLS.linux).toEqual({
      x64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz",
      arm64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-ubuntu-arm64.tar.gz",
    });
    expect(WHISPER_CPP_RELEASE_URLS.win32).toEqual({
      x64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
      arm64: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-win-cpu-arm64.zip",
    });
    expect(WHISPER_CPP_RELEASE_SHA256.linux).toEqual({
      x64: "a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd",
      arm64: "da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef",
    });
    expect(WHISPER_CPP_RELEASE_SHA256.win32).toEqual({
      x64: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
      arm64: "4e522946827dcbc517d3cd7ee8d6cfe760e8143076924ac8513622694aa3ccfd",
    });
    expect(whisperCppReleaseSha256("linux", "x64")).toBe(WHISPER_CPP_RELEASE_SHA256.linux.x64);
    expect(WHISPER_SMALL_MODEL_URL).toBe("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin");
    expect(WHISPER_SMALL_MODEL_BYTES).toBe(487_601_967);
    expect(WHISPER_SMALL_MODEL_SHA256).toBe("1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b");
    expect(WHISPER_MODEL_MIN_BYTES).toBeGreaterThan(WHISPER_MODEL_OVERRIDE_MIN_BYTES);
    const linux = fakeDeps("linux");
    expect(scenedetectVenvDir(linux)).toBe("/home/u/.local/share/oc-studio/venvs/scenedetect");
    expect(whisperInstallDir(linux)).toBe("/home/u/.local/share/oc-studio/tools/whisper-cpp");
    expect(whisperModelDir(linux)).toBe("/home/u/.cache/oc-studio/whisper");
    expect(whisperModelPath(linux)).toBe("/home/u/.cache/oc-studio/whisper/ggml-small.bin");
    expect(whisperModelDir({ ...linux, env: { ...linux.env, XDG_CACHE_HOME: "/cache" } })).toBe("/cache/oc-studio/whisper");
    const win = fakeDeps("win32");
    expect(scenedetectVenvDir(win)).toBe("C:\\Users\\Alice\\AppData\\Local\\oc-studio\\venvs\\scenedetect");
    expect(whisperInstallDir(win)).toBe("C:\\Users\\Alice\\AppData\\Local\\oc-studio\\tools\\whisper-cpp");
    expect(whisperModelDir(win)).toBe("C:\\Users\\Alice\\AppData\\Local\\oc-studio\\cache\\whisper");
    expect(whisperModelPath(win)).toBe("C:\\Users\\Alice\\AppData\\Local\\oc-studio\\cache\\whisper\\ggml-small.bin");
    const report = await runDoctor(makeRepoFixture({ platform: "linux" }).deps);
    for (const target of NEW_TARGETS.filter((target) => target !== "makemyclip-skills")) expect(report.items.some((item) => item.target === target)).toBe(true);
    expect(report.items.some((item) => item.target === "makemyclip-skills")).toBe(false);
  });

  it("probes scenedetect, whisper-cli, and model exact-size/override rules", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const pathBin = join(fx.binDir, "scenedetect");
    const venvBin = join(scenedetectVenvDir(fx.deps), "bin", "scenedetect");
    const override = join(fx.root, "custom-scenedetect");
    for (const file of [pathBin, venvBin, override]) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
    }
    const scExec: DoctorExec = async (file, args) => args[0] === "--version" && [pathBin, venvBin, override].includes(file)
      ? execResult(file, args, { stdout: "PySceneDetect 0.6.7" }) : execFail(file, args);
    const deps = { ...fx.deps, exec: scExec };
    expect(await probeScenedetect(deps)).toMatchObject({ status: "ok", version: "0.6.7", path: venvBin });
    expect((await probeScenedetect({ ...deps, env: { ...deps.env, SCENEDETECT_BIN: override } })).path).toBe(override);
    expect((await probeScenedetect(makeRepoFixture({ platform: "linux" }).deps)).status).toBe("missing");

    const wFx = makeRepoFixture({ platform: "linux" });
    const managed = join(whisperInstallDir(wFx.deps), "Release", "whisper-cli");
    mkdirSync(dirname(managed), { recursive: true });
    writeFileSync(managed, "#!/bin/sh\n", { mode: 0o755 });
    const wExec: DoctorExec = async (file, args) => file === managed && args[0] === "-h"
      ? execResult(file, args, { ok: false, status: 1, stderr: "usage: whisper-cli [options]" }) : execFail(file, args);
    expect(await probeWhisperCpp({ ...wFx.deps, exec: wExec })).toMatchObject({ status: "ok", path: managed });

    const mFx = makeRepoFixture({ platform: "linux" });
    const modelPath = whisperModelPath(mFx.deps);
    expect((await probeWhisperModel(mFx.deps)).status).toBe("missing");
    mkdirSync(dirname(modelPath), { recursive: true });
    writeFileSync(modelPath, "bad");
    expect((await probeWhisperModel(mFx.deps)).status).toBe("warning");
    truncateSync(modelPath, WHISPER_SMALL_MODEL_BYTES - 1);
    expect((await probeWhisperModel(mFx.deps)).status).toBe("warning");
    truncateSync(modelPath, WHISPER_SMALL_MODEL_BYTES);
    expect((await probeWhisperModel(mFx.deps)).status).toBe("ok");
    const badOverride = join(mFx.root, "override.bin");
    writeFileSync(badOverride, "bad");
    expect(await probeWhisperModel({ ...mFx.deps, env: { ...mFx.deps.env, MAKEMYCLIP_WHISPER_MODEL: badOverride } }))
      .toMatchObject({ status: "ok", path: modelPath });
    const custom = join(mFx.root, "custom.bin");
    writeFileSync(custom, "");
    truncateSync(custom, WHISPER_MODEL_OVERRIDE_MIN_BYTES);
    expect(await probeWhisperModel({ ...mFx.deps, env: { ...mFx.deps.env, MAKEMYCLIP_WHISPER_MODEL: custom } }))
      .toMatchObject({ status: "ok", path: custom });
  });

  it("rejects MakeMyClip on Node < 24 and probes clip plus skills", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const node = join(fx.binDir, "node"), clip = join(fx.binDir, "clip");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(clip, "#!/bin/sh\n", { mode: 0o755 });
    let nodeVersion = "v22.19.0";
    const calls: string[] = [];
    const exec: DoctorExec = async (file, args) => {
      calls.push(basename(file));
      if (basename(file) === "node" && args[0] === "--version") return execResult(file, args, { stdout: nodeVersion });
      if (basename(file) === "clip" && args[0] === "--version") return execResult(file, args, { stdout: "MakeMyClip Editor 1.4.0" });
      return execFail(file, args);
    };
    const deps = { ...fx.deps, exec };
    expect(await probeMakeMyClip(deps)).toMatchObject({ status: "unsupported", errorCode: "node-too-old", fixable: false });
    expect(calls).not.toContain("clip");
    nodeVersion = "v24.0.0";
    expect(await probeMakeMyClip(deps)).toMatchObject({ status: "ok", path: clip, version: "1.4.0" });
    const skillFx = makeRepoFixture({ platform: "linux" });
    expect((await probeMakeMyClipSkills(skillFx.deps)).status).toBe("missing");
    const agentsSkill = join(skillFx.homeDir, ".agents", "skills", "editor", "SKILL.md");
    writeEditorSkill(agentsSkill);
    expect((await probeMakeMyClipSkills(skillFx.deps)).path).toBe(agentsSkill);
  });
});

describe("video tool install planning", () => {
  it("plans isolated installs with filtered scenedetect PATH and bundled skills", async () => {
    const uvFx = makeRepoFixture({ platform: "linux" });
    const uv = join(uvFx.binDir, "uv");
    writeFileSync(uv, "#!/bin/sh\n", { mode: 0o755 });
    expect((await planInstallTarget("scenedetect", { ...uvFx.deps, existsSync: (c) => c === uv })).steps[0])
      .toMatchObject({ file: uv, args: ["tool", "install", "--no-config", "--reinstall", "--prerelease=disallow", "scenedetect-headless"] });
    const pipxFx = makeRepoFixture({ platform: "linux" });
    const pipx = join(pipxFx.binDir, "pipx");
    writeFileSync(pipx, "#!/bin/sh\n", { mode: 0o755 });
    expect((await planInstallTarget("scenedetect", { ...pipxFx.deps, existsSync: (c) => c === pipx })).steps[0])
      .toMatchObject({ file: pipx, args: ["install", "scenedetect-headless"] });
    const pyFx = makeRepoFixture({ platform: "linux" });
    const python = join(pyFx.binDir, "python3");
    writeFileSync(python, "#!/bin/sh\n", { mode: 0o755 });
    const pyDeps = {
      ...pyFx.deps, env: { HOME: pyFx.homeDir, PATH: `${pyFx.binDir}:/opt/gimp/bin:/opt/krita/bin` },
      existsSync: (c: string) => c === python,
    };
    const venvPlan = await planScenedetectInstall(pyDeps);
    const venvDir = scenedetectVenvDir(pyDeps);
    expect(venvPlan.steps[0]).toMatchObject({ file: python, args: ["-I", "-m", "venv", "--clear", venvDir] });
    expect(venvPlan.steps[1]).toMatchObject({
      file: join(venvDir, "bin", "python"), args: ["-I", "-m", "pip", "install", "--upgrade", "scenedetect-headless"],
    });
    expect(venvPlan.steps.every((step) => step.env?.PATH === pyFx.binDir)).toBe(true);
    expect(venvPlan.steps.some((step) => Object.keys(step.env ?? {}).filter((k) => /^path$/i.test(k)).length !== 1)).toBe(false);
    expect(venvPlan.steps.some((step) => /gimp|krita/i.test(JSON.stringify(step)))).toBe(false);

    const nodeFx = makeRepoFixture({ platform: "linux" });
    const node = join(nodeFx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    let nodeVersion = "v22.19.0";
    const nodeDeps = {
      ...nodeFx.deps,
      exec: (async (file: string, args: string[]) => basename(file) === "node" && args[0] === "--version"
        ? execResult(file, args, { stdout: nodeVersion }) : execFail(file, args)) as DoctorExec,
    };
    expect((await planMakeMyClipInstall(nodeDeps)).steps).toEqual([]);
    nodeVersion = "v24.0.0";
    expect((await planMakeMyClipInstall(nodeDeps)).steps[0]).toMatchObject({
      file: "npm", args: ["install", "-g", "@makemyclip/editor@0.7.7"],
    });
    const skillFx = makeRepoFixture({ platform: "linux" });
    expect((await planMakeMyClipSkillsInstall(skillFx.deps)).steps[0]).toMatchObject({
      file: "npx", args: ["--yes", "skills", "add", "MakeMyClip/editor", "--global", "--agent", "opencode", "--yes"], cwd: tmpdir(),
    });
    const bundledFx = makeRepoFixture({ platform: "linux" });
    const globalRoot = join(bundledFx.root, "global-node-modules");
    const bundledSkill = join(globalRoot, "@makemyclip", "editor", "skills", "editor", "SKILL.md");
    writeEditorSkill(bundledSkill);
    const bundledDeps = {
      ...bundledFx.deps,
      exec: (async (file: string, args: string[]) => file === "npm" && args[0] === "root"
        ? execResult(file, args, { stdout: `${globalRoot}\n` }) : execFail(file, args)) as DoctorExec,
    };
    const bundledPlan = await planInstallTarget("makemyclip-skills", bundledDeps);
    expect(bundledPlan).toMatchObject({ kind: "internal", steps: [] });
    expect(bundledPlan.manualCommand).toMatch(/Bundled @makemyclip\/editor\/skills/);
  });
});

describe("makemyclip-skills install from the pinned package", () => {
  function makeBundledFixture(env: Record<string, string> = {}) {
    const fx = makeRepoFixture({ platform: "linux" });
    const modules = join(fx.root, "global-node-modules");
    const source = join(modules, "@makemyclip", "editor", "skills", "editor");
    writeEditorSkill(join(source, "SKILL.md"));
    writeFileSync(join(fx.binDir, "node"), "#!/bin/sh\n", { mode: 0o755 });
    const calls: string[] = [];
    const exec: DoctorExec = async (file, args) => {
      calls.push([basename(file), ...args].join(" "));
      if (basename(file) === "node" && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
      if (basename(file) === "npm" && args[0] === "root") return execResult(file, args, { stdout: `${modules}\n` });
      return execFail(file, args);
    };
    const deps: DoctorDeps = { ...fx.deps, env: { ...fx.deps.env, ...env }, exec };
    const skills = join(env.XDG_CONFIG_HOME ?? join(fx.homeDir, ".config"), "opencode", "skills");
    return { fx, deps, source, skills, target: join(skills, "editor"), calls };
  }
  const apply = async (deps: DoctorDeps) => {
    const result = await applyDoctor(deps, { confirm: true, targets: ["makemyclip-skills"] });
    return { result, action: result.actions.find((entry) => entry.target === "makemyclip-skills") };
  };

  it("reports missing when the skill exists only in global node_modules", async () => {
    const { deps } = makeBundledFixture();
    const item = await probeMakeMyClipSkills(deps);
    expect(item).toMatchObject({ status: "missing", fixable: true });
    expect(`${item.summary} ${item.hint}`).toContain("@makemyclip/editor");
  });

  it.each(["home", "xdg"] as const)("copies the bundled skill into the %s OpenCode root without npx", async (kind) => {
    const xdg = kind === "xdg" ? makeTempDir("oc-xdg-") : undefined;
    const { fx, deps, source, skills, target, calls } = makeBundledFixture(xdg ? { XDG_CONFIG_HOME: xdg } : {});
    if (process.platform !== "win32") symlinkSync(join(fx.root, "outside.md"), join(source, "references", "linked.md"));
    const { result, action } = await apply(deps);
    expect(action?.status).toBe("installed");
    expect(result.ok).toBe(true);
    expect(result.diff.regressed).toEqual([]);
    for (const file of ["SKILL.md", "references/effects.md", "references/captions.md"]) {
      expect(readFileSync(join(target, file), "utf8")).toBe(readFileSync(join(source, file), "utf8"));
    }
    expect(readdirSync(join(target, "references"))).not.toContain("linked.md");
    expect(readdirSync(skills)).toEqual(["editor"]);
    expect(calls.filter((call) => call.startsWith("npx"))).toEqual([]);
    expect(await probeMakeMyClipSkills(deps)).toMatchObject({ status: "ok", path: join(target, "SKILL.md") });
  });

  it("replaces a broken copy at the install target and leaves a workspace override alone", async () => {
    const { fx, deps, target } = makeBundledFixture();
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "SKILL.md"), "");
    const override = join(fx.workspaceDir, ".opencode", "skills", "editor");
    mkdirSync(override, { recursive: true });
    writeFileSync(join(override, "SKILL.md"), "");
    const { result, action } = await apply(deps);
    expect(action?.status).toBe("installed");
    expect(result.diff.regressed).toEqual([]);
    expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe("# MakeMyClip\n");
    expect(readFileSync(join(override, "SKILL.md"), "utf8")).toBe("");
    expect(readdirSync(override)).toEqual(["SKILL.md"]);
  });

  it.each(["target", "parent"] as const)("never writes through a symlinked destination %s", async (kind) => {
    if (process.platform === "win32") return;
    const { fx, deps, source, skills, target } = makeBundledFixture();
    const outside = join(fx.root, "outside");
    mkdirSync(outside);
    const link = kind === "target" ? target : skills;
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link, "dir");
    let reloads = 0;
    const action = await applyMakeMyClipSkillsInstall({ ...deps, reloadSkill: () => { reloads += 1; } }, dirname(source));
    expect(action).toMatchObject({ status: "failed" });
    expect(action.message).toMatch(/symlink/i);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readdirSync(outside)).toEqual([]);
    expect(reloads).toBe(0);
  });

  it.each(["dangling", "incomplete"] as const)("reports a %s symlinked target as manual-only", async (kind) => {
    if (process.platform === "win32") return;
    const { fx, deps, skills, target, calls } = makeBundledFixture();
    const linked = join(fx.root, "linked-editor");
    if (kind === "incomplete") mkdirSync(linked);
    mkdirSync(skills, { recursive: true });
    symlinkSync(linked, target, "dir");
    const item = await probeMakeMyClipSkills(deps);
    expect(item).toMatchObject({ status: "warning", fixable: false });
    expect(item.hint).toMatch(/remove or repair the symlink/i);
    expect(item.hint).not.toContain("oc_doctor_apply");
    const { result, action } = await apply(deps);
    expect(action?.status).toBe("already_ok");
    expect(result.ok).toBe(true);
    expect(lstatSync(target).isSymbolicLink()).toBe(true);
    expect(existsSync(linked)).toBe(kind === "incomplete");
    expect(calls.filter((call) => call.startsWith("npx"))).toEqual([]);
  });

  it("never overwrites an unrelated user skill named editor", async () => {
    const { deps, target } = makeBundledFixture();
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "SKILL.md"), "# My text editor helper\n");
    writeFileSync(join(target, "notes.md"), "keep me\n");
    let reloads = 0;
    const { result, action } = await apply({ ...deps, reloadSkill: () => { reloads += 1; } });
    expect(action).toMatchObject({ status: "failed" });
    expect(action?.message).toMatch(/not.*MakeMyClip/i);
    expect(result.ok).toBe(false);
    expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe("# My text editor helper\n");
    expect(readFileSync(join(target, "notes.md"), "utf8")).toBe("keep me\n");
    expect(readdirSync(target).sort()).toEqual(["SKILL.md", "notes.md"]);
    expect(reloads).toBe(0);
  });

  it.each(["resolves", "throws"] as const)("reloads skills after a successful copy when reload %s", async (kind) => {
    const { deps } = makeBundledFixture();
    let reloads = 0;
    const { action } = await apply({
      ...deps,
      reloadSkill: () => {
        reloads += 1;
        if (kind === "throws") throw new Error("reload failed");
      },
    });
    expect(action?.status).toBe("installed");
    expect(action?.message).toMatch(/new session or restart OpenCode/);
    expect(reloads).toBe(1);
  });

  it("keeps a complete project opencode config ok after installing the skill", async () => {
    const { fx, deps: base } = makeBundledFixture();
    writeFileSync(join(fx.binDir, "clip"), "#!/bin/sh\n", { mode: 0o755 });
    const deps: DoctorDeps = {
      ...base,
      exec: async (file, args, options) => basename(file) === "clip" && args[0] === "--version"
        ? execResult(file, args, { stdout: "MakeMyClip Editor 0.7.7" }) : base.exec(file, args, options),
    };
    const configPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, patchOpenCodeConfigText("{}", { packageRoot: fx.packageRoot, platform: "linux" }).content);
    await applyDoctor(deps, { confirm: true, targets: ["opencode-config"] });
    const before = readFileSync(configPath, "utf8");
    const { result } = await apply(deps);
    expect(result.before.items.find((item) => item.id === "opencode-config")?.status).toBe("ok");
    expect(result.after.items.find((item) => item.id === "opencode-config")?.status).toBe("ok");
    expect(result.ok).toBe(true);
    expect(result.diff.regressed).toEqual([]);
    expect(readFileSync(configPath, "utf8")).toBe(before);
  });

  it.each([
    ["linux", "/home/u", undefined, "/home/u/.config/opencode/skills/editor"],
    ["darwin", "/Users/u", undefined, "/Users/u/.config/opencode/skills/editor"],
    ["darwin", "/Users/u", "/Users/u/xdg", "/Users/u/xdg/opencode/skills/editor"],
    ["win32", "C:\\Users\\Alice", undefined, "C:\\Users\\Alice\\.config\\opencode\\skills\\editor"],
    ["win32", "C:\\Users\\Alice", "D:\\xdg", "D:\\xdg\\opencode\\skills\\editor"],
  ] as const)("targets the %s OpenCode skills root (home %s, XDG %s)", (platform, homeDir, xdg, expected) => {
    const deps = { ...fakeDeps(platform), homeDir, env: xdg ? { XDG_CONFIG_HOME: xdg } : {} };
    expect(makeMyClipSkillInstallDir(deps)).toBe(expected);
  });

  it("falls back to npx skills add when no bundled copy exists", async () => {
    const { deps, source, calls } = makeBundledFixture();
    rmSync(source, { recursive: true });
    await apply(deps);
    expect(calls).toContain("npx --yes skills add MakeMyClip/editor --global --agent opencode --yes");
  });
});

describe("Whisper.cpp pinned installs and safe extraction", () => {
  it("uses Homebrew on macOS, rejects archive SHA mismatch, and safely extracts tar.gz", async () => {
    const mac = makeRepoFixture({ platform: "darwin" });
    const brew = "/opt/homebrew/bin/brew";
    const calls: string[][] = [];
    const macDeps = {
      ...mac.deps, existsSync: (candidate: string) => candidate === brew,
      exec: (async (file: string, args: string[]) => {
        calls.push([file, ...args]);
        return execResult(file, args, { stdout: "installed" });
      }) as DoctorExec,
    };
    expect(await applyWhisperCppInstall(macDeps)).toMatchObject({ target: "whisper-cpp", status: "installed" });
    expect(calls[0]).toEqual([brew, "install", "whisper-cpp"]);
    const noBrew = await applyWhisperCppInstall({ ...macDeps, existsSync: () => false });
    expect(noBrew).toMatchObject({ status: "failed", errorCode: "not-found" });
    expect(noBrew.message).toContain("https://brew.sh");
    if (process.arch === "x64" || process.arch === "arm64") {
      const fx = makeRepoFixture({ platform: "linux" });
      let fetches = 0;
      const archive = buildTestTarGz([{ name: "whisper-cli", data: "#!/bin/sh\n", mode: 0o755 }]);
      const mismatch = await applyWhisperCppInstall({
        ...fx.deps,
        fetchImpl: (async () => {
          fetches += 1;
          return new Response(new Uint8Array(archive), { status: 200 });
        }) as typeof fetch,
      });
      expect(mismatch).toMatchObject({ target: "whisper-cpp", status: "failed", errorCode: "command-failed" });
      expect(mismatch.message).toMatch(/SHA-256|mismatch/i);
      expect(fetches).toBe(1);
      expect(existsSync(whisperInstallDir(fx.deps))).toBe(false);
      expect(existsSync(join(fx.homeDir, ".local", "bin", "whisper-cli"))).toBe(false);
      const denied = await applyWhisperCppInstall({
        ...fx.deps,
        fetchImpl: (async () => new Response(null, {
          status: 302, headers: { location: "https://evil.example/whisper.tar.gz" },
        })) as typeof fetch,
      });
      expect(denied.message).toMatch(/not allowed|evil\.example/i);
      const oversized = await applyWhisperCppInstall({
        ...fx.deps,
        fetchImpl: (async () => new Response(null, {
          status: 200, headers: { "content-length": String(MAX_WHISPER_CPP_DOWNLOAD_BYTES + 1) },
        })) as typeof fetch,
      });
      expect(oversized.message).toMatch(/exceeds|limit/i);
    }
    const outer = makeTempDir("oc-tar-"), stage = join(outer, "stage");
    mkdirSync(stage);
    extractSafeTarGz(buildTestTarGz([
      { name: "whisper-cli", data: "#!/bin/sh\n", mode: 0o755 },
      { name: "models/a.bin", data: "x", mode: 0o644 },
    ]), stage);
    expect(readFileSync(join(stage, "whisper-cli"), "utf8")).toBe("#!/bin/sh\n");
    if (process.platform !== "win32") {
      expect([statSync(join(stage, "whisper-cli")).mode & 0o777, statSync(join(stage, "models", "a.bin")).mode & 0o777]).toEqual([0o755, 0o644]);
    }
    const badParent = makeTempDir("oc-tar-bad-"), badStage = join(badParent, "stage");
    mkdirSync(badStage);
    expect(() => extractSafeTarGz(buildTestTarGz([{ name: "../evil.txt", data: "evil" }]), badStage))
      .toThrow(/traversal|Rejected/i);
    expect(readdirSync(badStage)).toEqual([]);
    expect(existsSync(join(badParent, "evil.txt"))).toBe(false);
    const symlinkStage = join(badParent, "symlink-stage");
    mkdirSync(symlinkStage);
    expect(() => extractSafeTarGz(buildTestTarGz([{ name: "link", type: "2", linkName: "/etc/passwd" }]), symlinkStage))
      .toThrow(/symlink/i);
    expect(readdirSync(symlinkStage)).toEqual([]);
  });

  it("verifies model SHA-256, tightens redirects, fails closed without reader, and re-downloads corrupt models", async () => {
    const fx = makeRepoFixture({ platform: "linux" });
    let fetches = 0;
    const bad = await applyWhisperModelInstall({
      ...fx.deps,
      fetchImpl: (async () => {
        fetches += 1;
        return new Response("corrupt", { status: 200 });
      }) as typeof fetch,
    });
    expect(bad).toMatchObject({ target: "whisper-model", status: "failed", errorCode: "command-failed" });
    expect(bad.message).toMatch(/SHA-256/i);
    expect(fetches).toBe(1);
    const modelPath = whisperModelPath(fx.deps);
    expect(existsSync(modelPath)).toBe(false);
    const tmp = existsSync(dirname(modelPath)) ? readdirSync(dirname(modelPath)).filter((n) => n.endsWith(".tmp")) : [];
    expect(tmp).toEqual([]);
    const denied = await applyWhisperModelInstall({
      ...fx.deps,
      fetchImpl: (async () => new Response(null, {
        status: 302, headers: { location: "https://evil.example/model.bin" },
      })) as typeof fetch,
    });
    expect(denied.message).toMatch(/not allowed|evil\.example/i);
    const cloudfront = await applyWhisperModelInstall({
      ...fx.deps,
      fetchImpl: (async () => new Response(null, {
        status: 302, headers: { location: "https://cdn.example.cloudfront.net/model.bin" },
      })) as typeof fetch,
    });
    expect(cloudfront.status).toBe("failed");
    expect(cloudfront.message).toMatch(/not allowed|cloudfront/i);
    const noReader = await applyWhisperModelInstall({
      ...fx.deps,
      fetchImpl: (async () => ({
        ok: true, status: 200, headers: new Headers(), body: null,
        arrayBuffer: async () => { throw new Error("unbounded fallback"); },
      })) as unknown as typeof fetch,
    });
    expect(noReader.status).toBe("failed");
    expect(noReader.message).toMatch(/Content-Length|unbounded/i);

    const corruptFx = makeRepoFixture({ platform: "linux" });
    const corruptPath = whisperModelPath(corruptFx.deps);
    mkdirSync(dirname(corruptPath), { recursive: true });
    writeFileSync(corruptPath, "");
    truncateSync(corruptPath, WHISPER_SMALL_MODEL_BYTES);
    let refetches = 0;
    const redownload = await applyWhisperModelInstall({
      ...corruptFx.deps,
      fetchImpl: (async () => {
        refetches += 1;
        return new Response("corrupt", { status: 200 });
      }) as typeof fetch,
    });
    expect(refetches).toBe(1);
    expect(redownload.status).toBe("failed");
    expect(redownload.message).toMatch(/SHA-256/i);
  });
});

describe("MakeMyClip OpenCode config wiring", () => {
  it("preserves custom/remote entries, rejects bad env, and keeps omitted behavior unchanged", () => {
    const fx = makeRepoFixture({ platform: "linux" });
    const source = [
      "{", "  // keep comment", '  "plugins": ["oc-studio"],', '  "mcp": { "servers": {',
      '    "makemyclip-editor": { "type": "local", "command": ["custom-clip", "mcp"], "env": { "MAKEMYCLIP_FFMPEG_PATH": "/custom/ffmpeg", "KEEP": "1" } },',
      '    "other": { "type": "remote", "url": "https://example.test/mcp" }',
      "  } },", '  "skills": ["/existing/skills"]', "}",
    ].join("\n");
    const options = {
      packageRoot: fx.packageRoot, platform: "linux" as const, pluginEntry: "oc-studio",
      makeMyClip: {
        workspaceDir: "/workspace/project", ffmpegPath: "/usr/bin/ffmpeg", whisperPath: "/usr/local/bin/whisper-cli",
        whisperModelPath: "/home/u/.cache/oc-studio/whisper/ggml-small.bin", skillDir: "/home/u/.agents/skills/editor",
        existsSync: (candidate: string) => candidate === "/custom/ffmpeg",
      },
    };
    const result = patchOpenCodeConfigText(source, options);
    expect(result.changed).toBe(true);
    expect(result.content).toContain("// keep comment");
    const parsed = parseJsonc(result.content) as { mcp: { servers: Record<string, unknown> }; skills: string[] };
    expect(parsed.mcp.servers["makemyclip-editor"]).toEqual({
      type: "local", command: ["custom-clip", "mcp"],
      env: { KEEP: "1" },
      environment: {
        MAKEMYCLIP_FFMPEG_PATH: "/custom/ffmpeg", MAKEMYCLIP_WHISPER_PATH: "/usr/local/bin/whisper-cli",
        MAKEMYCLIP_WHISPER_MODEL: "/home/u/.cache/oc-studio/whisper/ggml-small.bin",
        MAKEMYCLIP_WORKSPACE: "/workspace/project",
      },
    });
    expect(parsed.mcp.servers.other).toEqual({ type: "remote", url: "https://example.test/mcp" });
    expect(parsed.skills).toEqual(expect.arrayContaining(["/existing/skills", "/home/u/.agents/skills/editor"]));
    expect(patchOpenCodeConfigText(result.content, options).changed).toBe(false);
    const fresh = patchOpenCodeConfigText("{}", {
      packageRoot: fx.packageRoot, platform: "linux",
      makeMyClip: { workspaceDir: "/ws", ffmpegPath: "", whisperPath: "/w/whisper-cli" },
    });
    expect((parseJsonc(fresh.content) as { mcp: { servers: Record<string, unknown> } }).mcp.servers["makemyclip-editor"])
      .toEqual({
        type: "local", command: ["clip", "mcp"],
        environment: { MAKEMYCLIP_WHISPER_PATH: "/w/whisper-cli", MAKEMYCLIP_WORKSPACE: "/ws" },
      });
    expect(parseJsonc(patchOpenCodeConfigText("{}", { packageRoot: fx.packageRoot, platform: "linux" }).content))
      .not.toHaveProperty("mcp");
    const remoteSource = '{"plugins":["oc-studio"],"mcp":{"servers":{"makemyclip-editor":{"type":"remote","url":"https://example.test/mcp"}}},"skills":[]}';
    const remote = patchOpenCodeConfigText(remoteSource, {
      packageRoot: fx.packageRoot, platform: "linux",
      makeMyClip: { command: ["clip", "mcp"], ffmpegPath: "/usr/bin/ffmpeg" },
    });
    expect(remote.warnings.some((w) => /url|remote|Skipping/i.test(w))).toBe(true);
    expect((parseJsonc(remote.content) as { mcp: { servers: Record<string, unknown> } })
      .mcp.servers["makemyclip-editor"]).toEqual({ type: "remote", url: "https://example.test/mcp" });
    const badEnvSource = '{"plugins":["oc-studio"],"mcp":{"servers":{"makemyclip-editor":{"type":"local","command":["clip","mcp"],"env":"bad"}}},"skills":[]}';
    const badEnv = patchOpenCodeConfigText(badEnvSource, {
      packageRoot: fx.packageRoot, platform: "linux", makeMyClip: { ffmpegPath: "/usr/bin/ffmpeg" },
    });
    expect(badEnv.warnings.some((w) => /env|Skipping/i.test(w))).toBe(true);
    expect((parseJsonc(badEnv.content) as { mcp: { servers: { "makemyclip-editor": { env: unknown } } } })
      .mcp.servers["makemyclip-editor"].env).toBe("bad");
  });

  it("flags missing makemyclip-editor, patches it, resolves command path, and omits workspace on global scope", async () => {
    const { fx, clip, deps } = makeClipFixture();
    const baseConfig = patchOpenCodeConfigText("{}", { packageRoot: fx.packageRoot, platform: "linux" }).content;
    const configPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, baseConfig);
    const flagged = (await probeEnvironment(deps, "project")).find((item) => item.id === "opencode-config");
    expect(flagged).toMatchObject({ status: "warning", fixable: true });
    expect(flagged?.summary).toContain("makemyclip-editor");
    const applied = await applyDoctor(deps, { confirm: true, targets: ["opencode-config"] });
    expect(applied.ok).toBe(true);
    expect(applied.actions.find((action) => action.target === "opencode-config")?.status).toBe("fixed");
    const patched = JSON.parse(readFileSync(configPath, "utf8")) as {
      mcp: { servers: { "makemyclip-editor": { command: string[]; environment: Record<string, string> } } };
    };
    expect(patched.mcp.servers["makemyclip-editor"].command).toEqual([clip, "mcp"]);
    expect(patched.mcp.servers["makemyclip-editor"].environment.MAKEMYCLIP_WORKSPACE).toBe(fx.workspaceDir);
    const skillFile = join(fx.workspaceDir, ".opencode", "skills", "editor", "SKILL.md");
    writeEditorSkill(skillFile);
    const projectOptions = await detectMakeMyClipConfig(deps, true);
    expect(projectOptions).toMatchObject({ command: [clip, "mcp"], workspaceDir: fx.workspaceDir });
    expect(projectOptions).not.toHaveProperty("skillDir");
    expect(projectOptions).not.toHaveProperty("whisperModelPath");
    const globalOptions = await detectMakeMyClipConfig(deps, false);
    expect(globalOptions).toMatchObject({ command: [clip, "mcp"] });
    expect(globalOptions).not.toHaveProperty("workspaceDir");
    expect(globalOptions).not.toHaveProperty("skillDir");
    const globalPatch = patchOpenCodeConfigText("{}", {
      packageRoot: fx.packageRoot, platform: "linux", makeMyClip: globalOptions,
    });
    const globalEntry = (parseJsonc(globalPatch.content) as {
      mcp: { servers: { "makemyclip-editor": { command: string[]; environment: Record<string, string> } } };
    }).mcp.servers["makemyclip-editor"];
    expect(globalEntry.command).toEqual([clip, "mcp"]);
    expect(globalEntry.environment.MAKEMYCLIP_WORKSPACE).toBeUndefined();

    const batchFx = makeRepoFixture({ platform: "linux" });
    const node = join(batchFx.binDir, "node");
    writeFileSync(node, "#!/bin/sh\n", { mode: 0o755 });
    const batchConfig = join(batchFx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(dirname(batchConfig), { recursive: true });
    writeFileSync(batchConfig, patchOpenCodeConfigText("{}", { packageRoot: batchFx.packageRoot, platform: "linux" }).content);
    let npmInstalled = false;
    const batchDeps = {
      ...batchFx.deps,
      exec: (async (file: string, args: string[]) => {
        if (basename(file) === "node" && args[0] === "--version") return execResult(file, args, { stdout: "v24.0.0" });
        if (basename(file) === "npm" && args[0] === "install") {
          npmInstalled = true;
          writeFileSync(join(batchFx.binDir, "clip"), "#!/bin/sh\n", { mode: 0o755 });
          return execResult(file, args, { stdout: "installed" });
        }
        if (basename(file) === "clip" && args[0] === "--version") {
          return execResult(file, args, { stdout: "MakeMyClip Editor 1.2.3" });
        }
        return execFail(file, args);
      }) as DoctorExec,
    };
    const batch = await applyDoctor(batchDeps, { confirm: true, targets: ["makemyclip", "opencode-config"] });
    expect(npmInstalled).toBe(true);
    expect(batch.requested).toContain("opencode-config");
    expect(batch.actions.find((action) => action.target === "opencode-config")?.status).toBe("fixed");
    const batchEntry = (JSON.parse(readFileSync(batchConfig, "utf8")) as {
      mcp: { servers: { "makemyclip-editor": { command: string[] } } };
    }).mcp.servers["makemyclip-editor"];
    expect(batchEntry.command).toEqual([join(batchFx.binDir, "clip"), "mcp"]);
    expect(lstatSync(join(batchFx.binDir, "clip")).isFile()).toBe(true);
  });
});
