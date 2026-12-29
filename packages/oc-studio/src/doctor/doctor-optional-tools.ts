/** Opt-in doctor targets (Tesseract OCR, AntV Infographic) and their shared helpers. */
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, posix, relative, resolve, sep, win32 } from "node:path";
import { tesseractLangsFor } from "../language-config.js";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import { readProductionLanguages } from "./doctor-languages.js";
import { isWindowsRootedPath, pathApiFor } from "./doctor-path.js";
import {
  extraPathDirs, managedNpmPrefixDir, parseVersionParts, probeBinary, windowsLocations,
} from "./doctor-probe-helper.js";
import { findOnPath, getEnvValue } from "./doctor-proc.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorApplyAction, DoctorDeps, DoctorExecResult, DoctorItem } from "./doctor-types.js";
import { downloadBufferWithPolicy } from "./doctor-video-download.js";
import { installSpec, upstream } from "./upstream-manifest.js";

export const TESSERACT_LANGS = ["tur", "deu", "eng"] as const;
type TesseractLang = (typeof TESSERACT_LANGS)[number];
/** The pinned packs the saved production languages call for. */
const requiredLangs = (deps: DoctorDeps): TesseractLang[] =>
  tesseractLangsFor(readProductionLanguages(deps)) as TesseractLang[];
export const TESSDATA_FAST_BASE_URL = upstream.tessdata.baseUrl;
export const TESSDATA_SHA256: Readonly<Record<(typeof TESSERACT_LANGS)[number], string>> = {
  tur: upstream.tessdata.assets.tur.sha256,
  deu: upstream.tessdata.assets.deu.sha256,
  eng: upstream.tessdata.assets.eng.sha256,
};
export const TESSDATA_HOST = "raw.githubusercontent.com";
export const MAX_TESSDATA_BYTES = 32 * 1024 * 1024;
export const ANTV_INFOGRAPHIC_VERSION = upstream["antv-infographic"].version;
const ANTV_PACKAGE = installSpec("antv-infographic");

export function basePathApi(platform: NodeJS.Platform, base: string): typeof posix | typeof win32 {
  if (platform === "win32") return isWindowsRootedPath(base) ? win32 : posix;
  return pathApiFor(platform, base);
}

/** Managed per-user oc-studio data directory. */
export function ocStudioUserDataDir(deps: DoctorDeps): string {
  if (deps.platform === "win32") {
    const home = getEnvValue(deps.env, "USERPROFILE")?.trim() || deps.homeDir;
    const base = windowsLocations(deps).localAppData || basePathApi("win32", home).join(home, "AppData", "Local");
    return basePathApi("win32", base).join(base, "oc-studio");
  }
  return basePathApi(deps.platform, deps.homeDir).join(deps.homeDir, ".local", "share", "oc-studio");
}

export function inDataDir(deps: DoctorDeps, ...parts: string[]): string {
  const base = ocStudioUserDataDir(deps);
  return basePathApi(deps.platform, base).join(base, ...parts);
}

export const tessdataUserDir = (deps: DoctorDeps): string => inDataDir(deps, "tessdata");

export async function run(
  deps: DoctorDeps, file: string, args: string[], timeoutMs: number, cwd?: string,
): Promise<DoctorExecResult | undefined> {
  try {
    return await deps.exec(file, args, {
      timeoutMs,
      ...(cwd ? { cwd } : {}),
      env: { ...deps.env, LANG: "C", LC_ALL: "C", LANGUAGE: "en" },
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
  } catch {
    return undefined;
  }
}

export interface TesseractState {
  path?: string;
  version?: string;
  systemLangs: string[];
  userLangs: string[];
  /** Required languages that no single tessdata directory can currently serve. */
  missingLangs: string[];
  /** True when the managed user tessdata directory must be passed with `--tessdata-dir`. */
  useUserDir: boolean;
}

export async function inspectTesseract(deps: DoctorDeps): Promise<TesseractState> {
  const known: string[] = [];
  if (deps.platform === "win32") {
    known.push(win32.join(windowsLocations(deps).programFiles, "Tesseract-OCR", "tesseract.exe"));
  } else {
    known.push("/usr/bin/tesseract", "/usr/local/bin/tesseract", "/opt/homebrew/bin/tesseract");
  }
  const found = await probeBinary(deps, ["tesseract"], known, parseVersionParts);
  let userEntries: string[] = [];
  try { userEntries = deps.readDir(tessdataUserDir(deps)); } catch { userEntries = []; }
  const userLangs = userEntries.filter((entry) => entry.endsWith(".traineddata")).map((entry) => entry.slice(0, -12)).sort();
  let systemLangs: string[] = [];
  if (found) {
    const listed = await run(deps, found.path, ["--list-langs"], 15_000);
    if (listed?.ok) {
      systemLangs = `${listed.stdout}\n${listed.stderr}`
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^[A-Za-z][A-Za-z0-9_]*(?:\/[A-Za-z0-9_]+)?$/.test(line));
    }
  }
  const required = requiredLangs(deps);
  const missingFrom = (langs: string[]): string[] => required.filter((lang) => !langs.includes(lang));
  const useUserDir = missingFrom(systemLangs).length > 0 && missingFrom(userLangs).length === 0;
  return {
    ...(found ? { path: found.path } : {}),
    ...(found?.version ? { version: found.version.version } : {}),
    systemLangs,
    userLangs,
    missingLangs: useUserDir ? [] : missingFrom(systemLangs),
    useUserDir,
  };
}

/** Optional items stay `ok` so they never fail the report; `fixable` marks them installable. */
export function optionalItem(
  target: "uv" | "tesseract" | "seslen-tts" | "piper-tts" | "cmudict" | "antv-infographic"
    | "openpencil" | "three" | "gltf-transform" | "earshot"
    | "echarts" | "katex" | "viz" | "clip-onnx" | "deepfilternet" | "rhubarb" | "zxing",
  fields: Pick<DoctorItem, "summary" | "fixable"> & Partial<DoctorItem>,
): DoctorItem {
  return { id: target, target, title: doctorTargetTitle(target), status: "ok", ...fields };
}

export async function probeTesseract(deps: DoctorDeps): Promise<DoctorItem> {
  const state = await inspectTesseract(deps);
  if (!state.path) {
    return optionalItem("tesseract", {
      fixable: true,
      optionalState: "not-installed",
      summary: 'Optional Tesseract OCR is not installed; install on demand with oc_doctor_apply targets: ["tesseract"] for deterministic text/glyph QA.',
    });
  }
  const found = { path: state.path, ...(state.version ? { version: state.version } : {}) };
  const label = `Tesseract ${state.version ?? "OCR"}`;
  if (state.missingLangs.length > 0) {
    return optionalItem("tesseract", {
      ...found,
      fixable: true,
      optionalState: "needs-repair",
      summary: `${label} is installed but lacks OCR languages: ${state.missingLangs.join(", ")}. Add them with oc_doctor_apply targets: ["tesseract"].`,
    });
  }
  // Every pinned pack on disk, so a narrower saved list never hides what is installed.
  const available = state.useUserDir ? state.userLangs : state.systemLangs;
  return optionalItem("tesseract", {
    ...found,
    fixable: false,
    summary: `${label} is installed with ${TESSERACT_LANGS.filter((lang) => available.includes(lang)).join(", ")}.`,
    ...(state.useUserDir ? { detail: `Pass --tessdata-dir ${tessdataUserDir(deps)}` } : {}),
  });
}

export interface AntvInfographicInstall {
  dir: string;
  version: string;
}

/** Only the managed prefix is trusted: a client workspace's node_modules must never be executed. */
function antvInfographicDirs(deps: DoctorDeps): string[] {
  const join = (base: string, ...parts: string[]): string => basePathApi(deps.platform, base).join(base, ...parts);
  const prefix = managedNpmPrefixDir(deps);
  const parts = ["node_modules", "@antv", "infographic"];
  return [
    join(prefix, ...parts),
    ...(deps.platform === "win32" ? [] : [join(prefix, "lib", ...parts)]),
  ];
}

export function findAntvInfographic(deps: DoctorDeps): AntvInfographicInstall | undefined {
  for (const dir of antvInfographicDirs(deps)) {
    const manifest = basePathApi(deps.platform, dir).join(dir, "package.json");
    try {
      if (!deps.existsSync(manifest)) continue;
      const parsed = JSON.parse(deps.readText(manifest) ?? "") as { version?: unknown };
      if (typeof parsed.version === "string") return { dir, version: parsed.version };
    } catch {
      // An unreadable or corrupt manifest counts as not installed.
    }
  }
  return undefined;
}

/** The detected module directory, or the managed install location when absent. */
export function antvInfographicModulePath(deps: DoctorDeps): string {
  return findAntvInfographic(deps)?.dir ?? antvInfographicDirs(deps)[0]!;
}

export async function probeAntvInfographic(deps: DoctorDeps): Promise<DoctorItem> {
  const found = findAntvInfographic(deps);
  const hint = 'with oc_doctor_apply targets: ["antv-infographic"]';
  if (!found) {
    return optionalItem("antv-infographic", {
      fixable: true,
      optionalState: "not-installed",
      summary: `Optional AntV Infographic (@antv/infographic) is not installed; install on demand ${hint} for ~200 offline HyperFrames/browser infographic templates.`,
    });
  }
  const pinned = found.version === ANTV_INFOGRAPHIC_VERSION;
  return optionalItem("antv-infographic", {
    fixable: !pinned,
    ...(pinned ? {} : { optionalState: "update-available" as const }),
    version: found.version,
    path: found.dir,
    summary: pinned
      ? `AntV Infographic ${found.version} is installed.`
      : `AntV Infographic ${found.version} is installed; install the tested ${ANTV_INFOGRAPHIC_VERSION} ${hint}.`,
  });
}

/** Plans the pinned, script-free install into the managed npm prefix. */
export function planAntvInfographicInstall(deps: DoctorDeps): { steps: DoctorInstallStep[]; manualCommand: string } {
  const prefix = managedNpmPrefixDir(deps);
  // Windows global installs share <prefix>/node_modules; a local install there would prune them.
  const args = [
    "install", ...(deps.platform === "win32" ? ["-g"] : []), "--prefix", prefix,
    "--no-audit", "--no-fund", "--ignore-scripts", ANTV_PACKAGE,
  ];
  return {
    steps: [{ file: "npm", args, timeoutMs: 600_000, cwd: tmpdir() }],
    manualCommand: `npm ${args.map((arg) => (arg === prefix ? `"${arg}"` : arg)).join(" ")}`,
  };
}

/**
 * Downloads the required tessdata_fast models into the managed directory (atomic, size capped,
 * SHA-256 verified). `expected` is overridable for tests only.
 */
export async function downloadTessdata(
  deps: DoctorDeps, signal?: AbortSignal, expected: typeof TESSDATA_SHA256 = TESSDATA_SHA256,
): Promise<string[]> {
  const dir = tessdataUserDir(deps);
  const api = basePathApi(deps.platform, dir);
  mkdirSync(dir, { recursive: true });
  const present = new Set(deps.readDir(dir));
  const written: string[] = [];
  for (const lang of requiredLangs(deps)) {
    const fileName = `${lang}.traineddata`;
    if (present.has(fileName)) continue;
    const data = await downloadBufferWithPolicy(deps.fetchImpl, `${TESSDATA_FAST_BASE_URL}${fileName}`, {
      allowedHost: (host) => host === TESSDATA_HOST,
      maxBytes: MAX_TESSDATA_BYTES,
      maxRedirects: 3,
      timeoutMs: 120_000,
      ...(signal ? { signal } : {}),
    });
    const digest = createHash("sha256").update(data).digest("hex");
    if (digest !== expected[lang]) {
      throw new Error(`Downloaded ${fileName} SHA-256 mismatch (expected ${expected[lang]}, got ${digest}).`);
    }
    const tmpPath = api.join(dir, `.${fileName}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    try {
      writeFileSync(tmpPath, data, { flag: "wx" });
      renameSync(tmpPath, api.join(dir, fileName));
    } catch (error) {
      try { unlinkSync(tmpPath); } catch { /* ignore */ }
      throw error;
    }
    written.push(lang);
  }
  return written;
}

/** Adds Windows language models when the system tessdata cannot serve the required ones. */
export async function completeWindowsTesseract(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction> {
  const target = "tesseract" as const;
  const state = await inspectTesseract(deps);
  if (!state.path) {
    return { target, status: "failed", message: "Tesseract was not found after installation; restart OpenCode and retry.", errorCode: "not-found" };
  }
  try {
    const written = state.missingLangs.length > 0 ? await downloadTessdata(deps, signal) : [];
    return {
      target,
      status: "installed",
      message: written.length > 0 || state.useUserDir
        ? `Tesseract is ready; pass --tessdata-dir ${tessdataUserDir(deps)} (downloaded: ${written.join(", ") || "none"}).`
        : "Tesseract is ready with the system language data.",
    };
  } catch (error) {
    if (signal?.aborted) return { target, status: "skipped", message: "tessdata download aborted.", errorCode: "aborted" };
    const detail = error instanceof Error ? error.message : String(error);
    return {
      target,
      status: "failed",
      message: `tessdata_fast download failed: ${detail}. Download ${requiredLangs(deps).join(", ")} from ${TESSDATA_FAST_BASE_URL} into ${tessdataUserDir(deps)}.`,
      errorCode: "command-failed",
    };
  }
}

/** PATH lookup that also covers the per-user bin directories of uv and cargo; spawns nothing. */
export async function findUserTool(deps: DoctorDeps, name: string): Promise<string | undefined> {
  const home = (deps.platform === "win32" && getEnvValue(deps.env, "USERPROFILE")?.trim()) || deps.homeDir;
  const api = basePathApi(deps.platform, home);
  try {
    return await findOnPath(name, {
      platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
      extraDirs: [...extraPathDirs(deps), api.join(home, ".local", "bin"), api.join(home, ".cargo", "bin")],
      includeWindowsRegistryRefresh: false,
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
  } catch {
    return undefined;
  }
}

/** Best-effort links a managed venv CLI into `~/.local/bin` on POSIX. */
export function linkVenvCli(deps: DoctorDeps, source: string, venvDir: string, name: string): void {
  if (deps.platform === "win32") return;
  try { if (!deps.existsSync(source)) return; } catch { return; }
  const homeApi = basePathApi(deps.platform, deps.homeDir);
  const linkDir = homeApi.join(deps.homeDir, ".local", "bin");
  const linkPath = homeApi.join(linkDir, name);
  let realVenv = resolve(venvDir);
  try { realVenv = realpathSync(venvDir); } catch { /* synthetic calls may not create the venv */ }
  try {
    mkdirSync(linkDir, { recursive: true });
    try {
      // Regular files, foreign links and dangling links belong to the user.
      if (!lstatSync(linkPath).isSymbolicLink()) return;
      const rel = relative(realVenv, realpathSync(linkPath));
      if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT" || lstatSync(linkPath, { throwIfNoEntry: false })) return;
    }
    const tempLink = homeApi.join(linkDir, `.${name}-${randomBytes(6).toString("hex")}.tmp`);
    try {
      symlinkSync(resolve(source), tempLink);
      renameSync(tempLink, linkPath);
    } catch {
      try { unlinkSync(tempLink); } catch { /* ignore */ }
    }
  } catch { /* Linking is best effort; the managed CLI remains usable directly. */ }
}

/** Plans a managed venv plus one pip install; uv brings its own Python 3.12, otherwise a system Python is used. */
export async function planManagedVenvInstall(
  deps: DoctorDeps,
  venv: { dir: string; python: string; pipArgs: readonly string[]; spec: string },
): Promise<{ steps: DoctorInstallStep[]; manualCommand: string }> {
  const cwd = tmpdir();
  const pipStep = { file: venv.python, args: [...venv.pipArgs, venv.spec], timeoutMs: 1_800_000, cwd };
  // The spec is quoted so shells such as zsh do not expand the extras brackets.
  const manualPip = `"${venv.python}" ${venv.pipArgs.join(" ")} "${venv.spec}"`;
  const uvArgs = ["venv", "--no-config", "--allow-existing", "--seed", "--python", "3.12"];
  const uv = await findUserTool(deps, "uv");
  if (uv) {
    return {
      steps: [{ file: uv, args: [...uvArgs, venv.dir], timeoutMs: 600_000, cwd }, pipStep],
      manualCommand: `uv ${uvArgs.join(" ")} "${venv.dir}" && ${manualPip}`,
    };
  }
  const manualCommand = `python3.12 -I -m venv "${venv.dir}" && ${manualPip}`;
  const python = await findVenvPython(deps);
  if (!python) {
    return { steps: [], manualCommand: `Install uv or Python 3.11-3.14, then run: ${manualCommand}` };
  }
  const venvArgs = [...python.prefix, "-I", "-m", "venv", "--clear", venv.dir];
  return { steps: [{ file: python.file, args: venvArgs, timeoutMs: 120_000, cwd }, pipStep], manualCommand };
}

/** Finds a Python 3.11 to 3.14 interpreter (the `py` launcher is included on Windows). */
export async function findVenvPython(deps: DoctorDeps): Promise<{ file: string; prefix: string[] } | undefined> {
  const names = ["python3.13", "python3.12", "python3.11", "python3.14", "python3", "python"];
  const candidates: Array<{ name: string; prefix: string[] }> = [
    ...(deps.platform === "win32" ? ["-3.13", "-3.12", "-3.11", "-3.14"].map((flag) => ({ name: "py", prefix: [flag] })) : []),
    ...names.map((name) => ({ name, prefix: [] })),
  ];
  for (const { name, prefix } of candidates) {
    let file: string | undefined;
    try {
      file = await findOnPath(name, {
        platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
        extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: false,
        ...(deps.signal ? { signal: deps.signal } : {}),
      });
    } catch {
      continue;
    }
    if (!file || /[\\/]WindowsApps[\\/]/i.test(file)) continue;
    const result = await run(deps, file, [...prefix, "-I", "--version"], 8_000, tmpdir());
    const version = result?.ok ? parseVersionParts(`${result.stdout}\n${result.stderr}`) : undefined;
    if (version && version.major === 3 && version.minor >= 11 && version.minor <= 14) return { file, prefix };
  }
  return undefined;
}
