import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { managedNpmPrefixDir } from "../src/doctor/doctor-probe-helper.js";
import {
  MAX_TESSDATA_BYTES,
  TESSDATA_SHA256,
  antvInfographicModulePath,
  completeWindowsTesseract,
  probeAntvInfographic,
  downloadTessdata,
  probeTesseract,
  tessdataUserDir,
} from "../src/doctor/doctor-optional-tools.js";
import * as optionalTools from "../src/doctor/doctor-optional-tools.js";
import { probeSeslenTts, seslenTtsCliPath, seslenTtsVenvPython } from "../src/doctor/doctor-seslen-tts.js";
import { probeHyperframesSkills, HYPERFRAMES_ALLOWED_SKILLS } from "../src/doctor/doctor-probes-apps.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import * as publicApi from "../src/index.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

function fakeDeps(
  platform: NodeJS.Platform,
  files: string[] = [],
  exec: DoctorExec = async (file, args) => execFail(file, args),
): DoctorDeps {
  const win = platform === "win32";
  const homeDir = win ? "C:\\Users\\Alice" : "/home/u";
  return {
    platform,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: "" },
    homeDir,
    workspaceDir: homeDir,
    packageRoot: homeDir,
    exec,
    existsSync: (candidate) => files.includes(candidate),
    readText: () => undefined,
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("model")) as typeof fetch,
  };
}

/** Exec that answers as an installed tesseract with the given system languages. */
const tesseractExec = (langs: string[]): DoctorExec => async (file, args) => {
  if (!file.includes("tesseract")) return execFail(file, args);
  return execResult(file, args, {
    stdout: args[0] === "--list-langs"
      ? `List of available languages in "/usr/share/tessdata/" (${langs.length}):\n${langs.join("\n")}\n`
      : "tesseract 5.3.4\n",
  });
};

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const MOCK_HASHES = {
  tur: sha256("model-bytes"), deu: sha256("model-bytes"), eng: sha256("model-bytes"), fra: sha256("model-bytes"),
};

const hasIsolatedPython = (() => {
  try {
    execFileSync("python3", ["-I", "-c", "import sys; sys.exit(sys.version_info < (3, 11))"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("optional doctor targets", () => {
  it("covers all 36 environment tools and retired cleanup with all, leaving only the explicit-only targets out", () => {
    expect(DOCTOR_ALL_TARGETS).toHaveLength(37);
    expect(DOCTOR_TARGET_IDS.filter((target) => !DOCTOR_ALL_TARGETS.includes(target)))
      .toEqual(["oc-studio-models", "studio-isolation", "repo-update"]);
    expect(DOCTOR_ALL_TARGETS).toEqual(expect.arrayContaining([...DOCTOR_OPTIONAL_TARGETS]));
  });

  it("no longer ships the EMA Lightning target or its helpers", () => {
    expect(DOCTOR_TARGET_IDS).not.toContain("ema-lightning");
    expect(DOCTOR_OPTIONAL_TARGETS).toEqual(["uv", "tesseract", "seslen-tts", "piper-tts", "cmudict", "antv-infographic",
      "openpencil", "three", "gltf-transform", "earshot",
      "echarts", "katex", "viz", "clip-onnx", "deepfilternet", "rhubarb", "zxing", "openpencil-skills", "typst", "gmic",
    ]);
    for (const name of ["EMA_TORCH_SPEC", "emaLightningVenvDir", "planEmaLightningInstall", "probeEmaLightning"]) {
      expect(publicApi).not.toHaveProperty(name);
      expect(optionalTools).not.toHaveProperty(name);
    }
    expect(optionalTools).not.toHaveProperty("PYTORCH_CPU_INDEX_URL");
  });

  it("reports missing tools as missing and installable", async () => {
    const deps = fakeDeps("linux");
    const item = await probeTesseract(deps);
    expect(item).toMatchObject({ status: "missing", fixable: true });
    expect(item.summary).toContain("oc_doctor_apply");
    const fx = makeRepoFixture();
    const report = await runDoctor({
      ...fx.deps, existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
    }, { scope: "project" });
    const tesseract = report.items.filter((entry) => entry.target === "tesseract");
    expect(tesseract.map((entry) => entry.status)).toEqual(["missing"]);
    expect(report.missing).toContain("tesseract");
    expect(report.items.map((entry) => entry.id)).not.toContain("ema-lightning");
  });

  it("checks tesseract languages", async () => {
    const files = ["/usr/bin/tesseract"];
    const complete = await probeTesseract(fakeDeps("linux", files, tesseractExec(["deu", "eng", "fra", "osd", "tur"])));
    expect(complete).toMatchObject({ status: "ok", fixable: false, version: "5.3.4" });
    const partialDeps = fakeDeps("linux", files, tesseractExec(["eng", "osd"]));
    const partial = await probeTesseract(partialDeps);
    expect(partial).toMatchObject({ status: "error", fixable: true });
    expect(partial.summary).toContain("tur, deu");
    const userDir = await probeTesseract({
      ...partialDeps,
      readDir: () => ["tur.traineddata", "deu.traineddata", "eng.traineddata", "fra.traineddata"],
    });
    expect(userDir).toMatchObject({ fixable: false, detail: `Pass --tessdata-dir ${tessdataUserDir(partialDeps)}` });
  });

  it("finds tesseract under Program Files on Windows", async () => {
    const exe = "C:\\Program Files\\Tesseract-OCR\\tesseract.exe";
    const item = await probeTesseract(fakeDeps("win32", [exe], tesseractExec(["eng"])));
    expect(item.path).toBe(exe);
  });

  it("plans cross-OS tesseract installs", async () => {
    const linux = await planInstallTarget("tesseract", fakeDeps("linux", ["/usr/bin/apt-get", "/usr/bin/sudo"]));
    expect(linux.steps.at(-1)?.args).toEqual([
      "-n", "/usr/bin/apt-get", "install", "-y",
      "tesseract-ocr", "tesseract-ocr-tur", "tesseract-ocr-deu", "tesseract-ocr-eng", "tesseract-ocr-fra",
    ]);
    const mac = await planInstallTarget("tesseract", fakeDeps("darwin", ["/opt/homebrew/bin/brew"]));
    expect(mac.steps[0]?.args).toEqual(["install", "tesseract", "tesseract-lang"]);
    const win = await planInstallTarget("tesseract", fakeDeps("win32"));
    expect(win.steps[0]?.args.slice(0, 4)).toEqual(["install", "-e", "--id", "tesseract-ocr.tesseract"]);
  });

  it("downloads tessdata_fast atomically from the allowlisted host only", async () => {
    const urls: string[] = [];
    const fx = makeRepoFixture({
      fetchImpl: (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response("model-bytes");
      }) as typeof fetch,
    });
    expect(await downloadTessdata(fx.deps, undefined, MOCK_HASHES)).toEqual(["tur", "deu", "eng", "fra"]);
    const dir = tessdataUserDir(fx.deps);
    expect(readdirSync(dir).sort())
      .toEqual(["deu.traineddata", "eng.traineddata", "fra.traineddata", "tur.traineddata"]);
    expect(readFileSync(join(dir, "tur.traineddata"), "utf8")).toBe("model-bytes");
    expect(urls[0]).toBe("https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0/tur.traineddata");
    expect(await downloadTessdata(fx.deps)).toEqual([]);
  });

  it("pins the tessdata SHA-256 digests and rejects a mismatch before writing", async () => {
    expect(TESSDATA_SHA256).toEqual({
      tur: "7393381111e1152420fc4092cb44eef4237580d21b92bf30d7d221aad192c6b7",
      deu: "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d",
      eng: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
      fra: "ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca",
    });
    const fx = makeRepoFixture({ fetchImpl: (async () => new Response("tampered")) as typeof fetch });
    await expect(downloadTessdata(fx.deps)).rejects.toThrow(/SHA-256 mismatch/);
    expect(readdirSync(tessdataUserDir(fx.deps))).toEqual([]);
  });

  it.each([
    ["off-host redirect", () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } })],
    ["byte cap", () => new Response("x", { headers: { "content-length": String(MAX_TESSDATA_BYTES + 1) } })],
    ["wrong content", () => new Response("<html>")],
  ])("refuses a tessdata %s", async (_label, respond) => {
    const fx = makeRepoFixture({ fetchImpl: (async () => respond()) as typeof fetch });
    await expect(downloadTessdata(fx.deps)).rejects.toThrow();
    expect(readdirSync(tessdataUserDir(fx.deps))).toEqual([]);
  });

  it("completes Windows languages and reports download failures", async () => {
    const exe = "C:\\Program Files\\Tesseract-OCR\\tesseract.exe";
    const deps = fakeDeps("win32", [exe], tesseractExec(["deu", "eng", "fra", "tur"]));
    expect(await completeWindowsTesseract(deps)).toMatchObject({ status: "installed" });
    const fx = makeRepoFixture({ exec: tesseractExec(["eng"]) });
    const failed = await completeWindowsTesseract({
      ...fx.deps,
      existsSync: (candidate) => candidate === "/usr/bin/tesseract",
    });
    expect(failed).toMatchObject({ status: "failed", errorCode: "command-failed" });
  });

  it("runs every Python probe isolated from the workspace cwd", async () => {
    const calls: Array<{ args: string[]; cwd: string | undefined }> = [];
    const venv = "/home/u/.local/share/oc-studio/venvs/seslen-tts/bin";
    const files = [`${venv}/python`, `${venv}/seslen-tts`, "/usr/bin/python3"];
    const deps = fakeDeps("linux", files, async (file, args, options) => {
      calls.push({ args, cwd: options?.cwd });
      return execResult(file, args, { stdout: "Python 3.12.4" });
    });
    deps.env.PATH = "/usr/bin";
    await probeSeslenTts(deps);
    await planInstallTarget("seslen-tts", deps);
    const python = calls.filter((call) => call.args.includes("-c") || call.args.includes("--version"));
    expect(python).toHaveLength(2);
    for (const call of python) {
      expect(call.args[0]).toBe("-I");
      expect(call.cwd).toBe(tmpdir());
      expect(call.cwd).not.toBe(deps.workspaceDir);
    }
  });

  it.skipIf(!hasIsolatedPython)("does not import a numpy.py planted in the working directory", async () => {
    const fx = makeRepoFixture();
    const marker = join(fx.workspaceDir, "imported");
    writeFileSync(join(fx.workspaceDir, "numpy.py"), `open(${JSON.stringify(marker)}, "w").close()\n`);
    const managed = [seslenTtsVenvPython(fx.deps), seslenTtsCliPath(fx.deps)];
    let probeArgs: string[] = [];
    await probeSeslenTts({
      ...fx.deps,
      existsSync: (candidate) => managed.includes(candidate),
      exec: async (file, args) => {
        probeArgs = args;
        return execFail(file, args);
      },
    });
    // Run the real probe arguments from the hostile directory, the worst case for cwd handling.
    const python = (args: string[]): void => {
      try {
        execFileSync("python3", args, { cwd: fx.workspaceDir, stdio: "ignore" });
      } catch { /* the probed packages are normally absent */ }
    };
    python(probeArgs);
    expect(existsSync(marker)).toBe(false);
    python(probeArgs.filter((arg) => arg !== "-I"));
    expect(existsSync(marker)).toBe(true);
  });

  it("installs through all and when named explicitly", async () => {
    let installed = false;
    const commands: string[][] = [];
    const fx = makeRepoFixture();
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) =>
        candidate === "/usr/bin/apt-get" || (installed && candidate === "/usr/bin/tesseract"),
      exec: async (file, args) => {
        if (args.includes("install") && args.includes("tesseract-ocr")) installed = true;
        if (args.includes("apt-get") || args.includes("/usr/bin/apt-get")) {
          commands.push(args);
          return execResult(file, args);
        }
        return tesseractExec(["deu", "eng", "fra", "tur"])(file, args);
      },
    };
    const all = await applyDoctor(deps, { confirm: true, targets: ["all"] });
    expect(all.actions.find((action) => action.target === "tesseract")).toMatchObject({ status: "installed" });
    installed = false;
    const result = await applyDoctor(deps, { confirm: true, targets: ["tesseract"] });
    expect(result.actions).toMatchObject([{ target: "tesseract", status: "installed" }]);
    expect(result.diff.fixed).toEqual(["tesseract"]);
    expect(result.ok).toBe(true);
    const again = await applyDoctor(deps, { confirm: true, targets: ["tesseract"] });
    expect(again.actions[0]?.status).toBe("already_ok");
  });

  it("reports antv-infographic as missing when absent", async () => {
    expect(DOCTOR_TARGET_IDS).toContain("antv-infographic");
    expect(DOCTOR_ALL_TARGETS).toContain("antv-infographic");
    expect(doctorTargetTitle("antv-infographic")).toBe("AntV Infographic (@antv/infographic)");
    const item = await probeAntvInfographic(fakeDeps("linux"));
    expect(item).toMatchObject({ target: "antv-infographic", status: "missing", fixable: true });
    expect(item.summary).toContain('targets: ["all"]');
    const report = await runDoctor(makeRepoFixture().deps, { scope: "project" });
    expect(report.items.find((entry) => entry.target === "antv-infographic")?.status).toBe("missing");
    expect(report.missing).toContain("antv-infographic");
    expect(report.outdated).not.toContain("antv-infographic");
  });

  it.each([
    ["linux", "/home/u/.local/share/oc-studio/npm/node_modules/@antv/infographic"],
    ["linux", "/home/u/.local/share/oc-studio/npm/lib/node_modules/@antv/infographic"],
    ["darwin", "/home/u/.local/share/oc-studio/npm/node_modules/@antv/infographic"],
    ["win32", "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\npm\\node_modules\\@antv\\infographic"],
  ] as const)("detects antv-infographic on %s at %s", async (platform, dir) => {
    const manifest = `${dir}${platform === "win32" ? "\\" : "/"}package.json`;
    const deps: DoctorDeps = {
      ...fakeDeps(platform, [manifest]),
      readText: (candidate) => (candidate === manifest ? '{"version":"0.2.20"}' : undefined),
    };
    expect(await probeAntvInfographic(deps)).toMatchObject({ status: "ok", fixable: false, version: "0.2.20", path: dir });
    expect(antvInfographicModulePath(deps)).toBe(dir);
  });

  it("ignores an antv module planted in the client workspace", async () => {
    const manifest = "/home/u/node_modules/@antv/infographic/package.json";
    const deps: DoctorDeps = { ...fakeDeps("linux", [manifest]), readText: () => '{"version":"0.2.20"}' };
    expect(deps.workspaceDir).toBe("/home/u");
    expect(await probeAntvInfographic(deps)).toMatchObject({ fixable: true });
    expect(antvInfographicModulePath(deps)).toBe("/home/u/.local/share/oc-studio/npm/node_modules/@antv/infographic");
  });

  it.each(["linux", "darwin", "win32"] as const)("plans a pinned, script-free antv install on %s", async (platform) => {
    const deps = fakeDeps(platform);
    const plan = await planInstallTarget("antv-infographic", deps);
    // Windows global installs share <prefix>/node_modules, which a local install would prune.
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0]?.args).toEqual([
      "install", ...(platform === "win32" ? ["-g"] : []), "--prefix", managedNpmPrefixDir(deps),
      "--no-audit", "--no-fund", "--ignore-scripts", "@antv/infographic@0.2.20",
    ]);
    expect(plan.steps[0]?.cwd).toBe(tmpdir());
    expect(plan.manualCommand).toContain("@antv/infographic@0.2.20");
  });

  it("installs antv-infographic through all, once", async () => {
    const fx = makeRepoFixture();
    const manifest = join(managedNpmPrefixDir(fx.deps), "node_modules", "@antv", "infographic", "package.json");
    let installs = 0;
    const deps: DoctorDeps = {
      ...fx.deps,
      exec: async (file, args) => {
        if (!args.includes("@antv/infographic@0.2.20")) return execFail(file, args);
        installs += 1;
        mkdirSync(dirname(manifest), { recursive: true });
        writeFileSync(manifest, '{"version":"0.2.20"}');
        return execResult(file, args);
      },
    };
    const all = await applyDoctor(deps, { confirm: true, targets: ["all"] });
    expect(all.actions.find((action) => action.target === "antv-infographic")).toMatchObject({ status: "installed" });
    expect(all.diff.fixed).toContain("antv-infographic");
    const result = await applyDoctor(deps, { confirm: true, targets: ["antv-infographic"] });
    expect(result.actions).toMatchObject([{ target: "antv-infographic", status: "already_ok" }]);
    expect(result.ok).toBe(true);
    expect(installs).toBe(1);
  });

  it("treats remotion-to-hyperframes as allowed but never required", async () => {
    expect(HYPERFRAMES_ALLOWED_SKILLS).toContain("remotion-to-hyperframes");
    const item = await probeHyperframesSkills(makeRepoFixture().deps);
    expect(item.summary).not.toContain("remotion-to-hyperframes");
  });
});
