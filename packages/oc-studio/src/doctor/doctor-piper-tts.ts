/** Opt-in doctor target: Piper TTS (offline English, German and French voiceover) with pinned voices. */
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { classifyExecFailure, failedAction, failureDetail } from "./doctor-apply-results.js";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import { basePathApi, inDataDir, optionalItem, planManagedVenvInstall, run } from "./doctor-optional-tools.js";
import { scrubInstallerEnv } from "./doctor-proc.js";
import type { DoctorApplyAction, DoctorDeps, DoctorExecResult, DoctorItem } from "./doctor-types.js";
import {
  downloadPinnedFile, isAllowedHuggingFaceHost, isPinnedFile, VideoDownloadError,
} from "./doctor-video-download.js";
import { installSpec, isOlderVersion, newerThanTestedNote, upstream } from "./upstream-manifest.js";

type PiperVoiceAssets = typeof upstream["piper-voices"]["assets"];

const PACKAGE = installSpec("piper-tts");
// Wheels only: a source build needs a C++ toolchain that user machines usually lack.
const PIP_ARGS = ["-I", "-m", "pip", "install", "--upgrade", "--only-binary", ":all:"];
const PROBE_SCRIPT = [
  "import onnxruntime, piper",
  "from importlib.metadata import version",
  'print(version("piper-tts"))',
].join("\n");
const WHEEL_TARGETS: ReadonlySet<string> = new Set(["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64"]);
const VOICES_MISSING = "voices: missing";
const HINT = 'with oc_doctor_apply targets: ["piper-tts"]';

export const PIPER_VOICES_CACHED = "voices: cached";

export const piperTtsVenvDir = (deps: DoctorDeps): string => inDataDir(deps, "venvs", "piper-tts");
export const piperVoicesDir = (deps: DoctorDeps): string => inDataDir(deps, "voices", "piper");

function venvBinary(deps: DoctorDeps, name: string): string {
  const dir = piperTtsVenvDir(deps);
  const api = basePathApi(deps.platform, dir);
  return deps.platform === "win32" ? api.join(dir, "Scripts", `${name}.exe`) : api.join(dir, "bin", name);
}

const venvPython = (deps: DoctorDeps): string => venvBinary(deps, "python");
export const piperTtsBinPath = (deps: DoctorDeps): string => venvBinary(deps, "piper");

const platformKey = (deps: DoctorDeps): string => `${deps.platform}-${deps.arch ?? process.arch}`;
const unsupportedWheel = (deps: DoctorDeps): string =>
  `Piper TTS has no prebuilt wheel for ${platformKey(deps)}, and oc-studio does not build it from source.`;

function exists(deps: DoctorDeps, candidate: string): boolean {
  try { return deps.existsSync(candidate); } catch { return false; }
}

function voicePath(deps: DoctorDeps, name: string): string {
  const dir = piperVoicesDir(deps);
  return basePathApi(deps.platform, dir).join(dir, name);
}

/** Size only, so the probe stays fast; installs verify SHA-256. */
function hasAllVoices(deps: DoctorDeps, assets: PiperVoiceAssets): boolean {
  return Object.entries(assets).every(([name, asset]) => {
    try {
      const info = statSync(voicePath(deps, name));
      return info.isFile() && info.size === asset.bytes;
    } catch {
      return false;
    }
  });
}

/** Installed package version, or `undefined` when the managed venv cannot run Piper. */
async function installedVersion(deps: DoctorDeps): Promise<string | undefined> {
  const python = venvPython(deps);
  if (!exists(deps, python) || !exists(deps, piperTtsBinPath(deps))) return undefined;
  const result = await run(deps, python, ["-I", "-c", PROBE_SCRIPT], 60_000, tmpdir());
  return result?.ok ? result.stdout.trim().split(/\r?\n/).at(-1)?.trim() || "unknown" : undefined;
}

export async function probePiperTts(
  deps: DoctorDeps, assets: PiperVoiceAssets = upstream["piper-voices"].assets,
): Promise<DoctorItem> {
  const cached = hasAllVoices(deps, assets);
  const dir = piperVoicesDir(deps);
  const model = basePathApi(deps.platform, dir).join(dir, "<voice>.onnx");
  const usage = `Voices directory: ${dir}; use --model ${model}.`;
  const item = (fixable: boolean, summary: string, extra: Partial<DoctorItem> = {}): DoctorItem =>
    optionalItem("piper-tts", {
      ...extra, detail: cached ? PIPER_VOICES_CACHED : VOICES_MISSING, fixable, summary: `${summary} ${usage}`,
    });
  // Checked before the venv: a leftover one cannot be repaired without wheels either.
  if (!WHEEL_TARGETS.has(platformKey(deps))) {
    return item(false, unsupportedWheel(deps), { optionalState: "unavailable" });
  }
  if (!exists(deps, venvPython(deps))) {
    return item(true, `Optional offline English/German/French TTS (Piper) is not installed; install on demand ${HINT}.`,
      { optionalState: "not-installed" });
  }
  const version = await installedVersion(deps);
  if (version === undefined) {
    return item(true, `Optional Piper TTS environment is incomplete; repair it ${HINT}.`, { optionalState: "needs-repair" });
  }
  const found = { version, path: piperTtsBinPath(deps) };
  const tested = upstream["piper-tts"].version;
  if (isOlderVersion(version, tested)) {
    return item(true, `Piper TTS ${version} is older than the tested ${tested}; upgrade ${HINT}.`,
      { ...found, optionalState: "update-available" });
  }
  if (!cached) {
    return item(true, `Piper TTS ${version} is installed, but pinned voice files are missing or incomplete; download them ${HINT}.`,
      { ...found, optionalState: "needs-repair" });
  }
  const note = newerThanTestedNote(version, tested);
  return item(false, `Piper TTS ${version} is installed with the pinned voices${note ? ` (${note})` : ""}.`, found);
}

/** A current package that lacks only voice files; installing it needs no Python tooling. */
export function isPiperVoicesOnlyPending(item: DoctorItem | undefined): boolean {
  return item?.fixable === true && item.detail === VOICES_MISSING && item.version !== undefined &&
    !isOlderVersion(item.version, upstream["piper-tts"].version);
}

export async function planPiperTtsInstall(
  deps: DoctorDeps,
): Promise<{ steps: DoctorInstallStep[]; manualCommand: string }> {
  if (!WHEEL_TARGETS.has(platformKey(deps))) return { steps: [], manualCommand: unsupportedWheel(deps) };
  return planManagedVenvInstall(deps, {
    dir: piperTtsVenvDir(deps), python: venvPython(deps), pipArgs: PIP_ARGS, spec: PACKAGE,
  });
}

const aborted = (): DoctorApplyAction =>
  ({ target: "piper-tts", status: "skipped", message: "Piper TTS installation aborted.", errorCode: "aborted" });

async function installPackage(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction | undefined> {
  const target = "piper-tts" as const;
  const plan = await planPiperTtsInstall(deps);
  if (plan.steps.length === 0) {
    return failedAction(target, `No installer is available for Piper TTS. ${plan.manualCommand}`, "not-found");
  }
  for (const step of plan.steps) {
    if (signal?.aborted) return aborted();
    const command = [step.file, ...step.args];
    let result: DoctorExecResult;
    try {
      result = await deps.exec(step.file, step.args, {
        timeoutMs: step.timeoutMs,
        env: scrubInstallerEnv(deps.env),
        ...(step.cwd ? { cwd: step.cwd } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return failedAction(target, `Installer failed: ${detail}. Manual command: ${plan.manualCommand}`, "command-failed", command);
    }
    if (!result.ok) {
      const code = classifyExecFailure(result);
      if (code === "aborted") return aborted();
      return failedAction(target, `Installer failed: ${failureDetail(result)}. Manual command: ${plan.manualCommand}`,
        code, command, result.status);
    }
  }
  return undefined;
}

/** Installs or upgrades the package when needed, then fetches missing or mismatched voice files. */
export async function installPiperTts(
  deps: DoctorDeps, signal?: AbortSignal, assets: PiperVoiceAssets = upstream["piper-voices"].assets,
): Promise<DoctorApplyAction> {
  const target = "piper-tts" as const;
  const active = signal ?? deps.signal;
  if (active?.aborted) return aborted();
  const version = await installedVersion(deps);
  const needsPackage = version === undefined || isOlderVersion(version, upstream["piper-tts"].version);
  if (needsPackage) {
    const failure = await installPackage(deps, active);
    if (failure) return failure;
  }
  const dir = piperVoicesDir(deps);
  let downloaded = 0;
  try {
    for (const [name, asset] of Object.entries(assets)) {
      if (active?.aborted) return aborted();
      const path = voicePath(deps, name);
      if (isPinnedFile(path, asset)) continue;
      await downloadPinnedFile(deps.fetchImpl, asset, path, {
        allowedHost: isAllowedHuggingFaceHost,
        maxBytes: asset.bytes,
        maxRedirects: 5,
        timeoutMs: 900_000,
        ...(active ? { signal: active } : {}),
      });
      downloaded += 1;
    }
  } catch (error) {
    if (active?.aborted) return aborted();
    const code = error instanceof VideoDownloadError && error.code === "timeout" ? "timeout" : "command-failed";
    const detail = error instanceof Error ? error.message : String(error);
    return failedAction(target, `Piper voice download failed: ${detail} Re-run oc_doctor_apply to resume.`, code);
  }
  if (!needsPackage && downloaded === 0) {
    return { target, status: "already_ok", message: `Piper TTS and its voices are already installed in ${dir}.` };
  }
  return {
    target,
    status: "installed",
    message: `Installed Piper TTS (${piperTtsBinPath(deps)}); downloaded ${downloaded} voice files into ${dir}.`,
  };
}
