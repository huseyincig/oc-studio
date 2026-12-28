/** Opt-in doctor target: Seslen TTS (expressive offline Turkish voiceover) in a dedicated managed venv. */
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import { basePathApi, findVenvPython, inDataDir, optionalItem, run } from "./doctor-optional-tools.js";
import { extraPathDirs } from "./doctor-probe-helper.js";
import { findOnPath, getEnvValue } from "./doctor-proc.js";
import { findSeslenVoiceCache, SESLEN_VOICE_CACHED, SESLEN_VOICE_MISSING } from "./doctor-seslen-cache.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { installSpec, isOlderVersion, newerThanTestedNote, upstream } from "./upstream-manifest.js";

const PACKAGE = installSpec("seslen-tts");
// Source builds of these need compilers that user machines usually lack.
const PIP_ARGS = ["-I", "-m", "pip", "install", "--upgrade", "--only-binary=onnxruntime,numpy,tokenizers"];
// Distribution metadata only: importing seslen_tts could start the model download.
const PROBE_SCRIPT = [
  "import numpy, onnxruntime, tokenizers",
  "from importlib.metadata import version",
  'for name in ("turkce-vurgu", "turkce-normalize", "turkce-duygu", "turkce-uslup"):',
  "    version(name)",
  'print(version("seslen-tts"))',
].join("\n");
// Downloads only: constructing a model class would load about 1.45 GiB into memory.
// The environment is cleaned in-script because a step env cannot reliably unset inherited keys.
const PREWARM_SCRIPT = [
  "import os, re, sys",
  'os.environ.pop("SESLEN_TTS_INDIRME", None)',
  'os.environ.pop("HF_HUB_OFFLINE", None)',
  'repo = os.environ.get("SESLEN_TTS_HF")',
  'if repo is not None and (not re.fullmatch(r"[A-Za-z0-9._-]+/[A-Za-z0-9._-]+", repo) or {".", ".."} & set(repo.split("/"))):',
  '    sys.exit("invalid SESLEN_TTS_HF repository id")',
  "from seslen_tts.model import DOSYALAR, model_klasoru",
  "folder = model_klasoru()",
  "missing = [name for name in DOSYALAR if not os.path.isfile(os.path.join(folder, name))]",
  "if missing:",
  '    sys.exit("missing voice files: " + ", ".join(missing))',
  "print(folder)",
].join("\n");
const LICENSE_NOTE =
  "Voice weights are CC BY-SA 4.0 (attribution/share-alike); oc_doctor_apply pre-warms them, otherwise they download on the first synthesis.";
const HINT = 'with oc_doctor_apply targets: ["seslen-tts"]';

export const seslenTtsVenvDir = (deps: DoctorDeps): string => inDataDir(deps, "venvs", "seslen-tts");

function venvBinary(deps: DoctorDeps, name: string): string {
  const dir = seslenTtsVenvDir(deps);
  const api = basePathApi(deps.platform, dir);
  return deps.platform === "win32" ? api.join(dir, "Scripts", `${name}.exe`) : api.join(dir, "bin", name);
}

export const seslenTtsVenvPython = (deps: DoctorDeps): string => venvBinary(deps, "python");
export const seslenTtsCliPath = (deps: DoctorDeps): string => venvBinary(deps, "seslen-tts");

function exists(deps: DoctorDeps, candidate: string): boolean {
  try { return deps.existsSync(candidate); } catch { return false; }
}

/** PATH lookup that also covers the per-user bin directories of uv and cargo; spawns nothing. */
async function findUserTool(deps: DoctorDeps, name: string): Promise<string | undefined> {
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

export async function probeSeslenTts(deps: DoctorDeps): Promise<DoctorItem> {
  const { cached } = findSeslenVoiceCache(deps);
  const detail = cached ? SESLEN_VOICE_CACHED : SESLEN_VOICE_MISSING;
  const item = (fixable: boolean, summary: string, extra: Partial<DoctorItem> = {}): DoctorItem =>
    optionalItem("seslen-tts", { ...extra, detail, fixable, summary: `${summary} ${LICENSE_NOTE}` });
  const python = seslenTtsVenvPython(deps);
  if (!exists(deps, python)) {
    const unmanaged = await findUserTool(deps, "seslen-tts");
    if (unmanaged) {
      return item(true, `An unmanaged Seslen TTS CLI is installed (usable, version not verified); install the managed copy ${HINT}.`,
        { path: unmanaged, optionalState: "update-available" });
    }
    return item(true, `Optional expressive offline Turkish TTS (Seslen TTS) is not installed; install on demand ${HINT}.`,
      { optionalState: "not-installed" });
  }
  const cli = seslenTtsCliPath(deps);
  const result = exists(deps, cli) ? await run(deps, python, ["-I", "-c", PROBE_SCRIPT], 60_000, tmpdir()) : undefined;
  if (!result?.ok) {
    return item(true, `Optional Seslen TTS environment is incomplete; repair it ${HINT}.`, { optionalState: "needs-repair" });
  }
  const version = result.stdout.trim().split(/\r?\n/).at(-1)?.trim() || "unknown";
  const tested = upstream["seslen-tts"].version;
  const older = isOlderVersion(version, tested);
  const note = newerThanTestedNote(version, tested);
  const suffix = note ? ` (${note})` : "";
  const summary = older
    ? `Seslen TTS ${version} is older than the tested ${tested}; upgrade ${HINT}.`
    : cached
      ? `Seslen TTS ${version} (offline Turkish TTS) is installed (voice weights cached)${suffix}.`
      : `Seslen TTS ${version} (offline Turkish TTS) is installed${suffix}; voice weights (~330 MB) are not cached yet — pre-warm ${HINT}.`;
  const optionalState = older ? "update-available" : cached ? undefined : "needs-repair";
  return item(older || !cached, summary, { version, path: cli, ...(optionalState ? { optionalState } : {}) });
}

/** The single download-only step that fetches the voice weights into the cache. */
export function planSeslenTtsPrewarm(deps: DoctorDeps): { steps: DoctorInstallStep[]; manualCommand: string } {
  const python = seslenTtsVenvPython(deps);
  return {
    steps: [{
      file: python, args: ["-I", "-c", PREWARM_SCRIPT], cwd: tmpdir(), timeoutMs: 1_800_000,
      env: { HF_HUB_DISABLE_SYMLINKS_WARNING: "1" },
    }],
    manualCommand: `"${python}" -I -c "from seslen_tts.model import model_klasoru; print(model_klasoru())"`,
  };
}

/** After venv and pip succeeded, only the pre-warm command is worth re-running by hand. */
export function seslenFailureManual(deps: DoctorDeps, failedArgs: readonly string[], fallback: string): string {
  return failedArgs.at(-1) === PREWARM_SCRIPT ? planSeslenTtsPrewarm(deps).manualCommand : fallback;
}

/** Explains that a failed weight download leaves a usable package behind. */
export function noteSeslenPrewarmFailure(action: DoctorApplyAction, failedArgs: readonly string[]): DoctorApplyAction {
  if (failedArgs.at(-1) !== PREWARM_SCRIPT) return action;
  return {
    ...action,
    message: `Seslen TTS is installed, but the voice weights were not downloaded; they download on the first synthesis or the next oc_doctor_apply. ${action.message}`,
  };
}

/** Plans the isolated venv; uv brings its own Python 3.12, otherwise a system Python is used. */
export async function planSeslenTtsInstall(
  deps: DoctorDeps,
  options: { prewarmOnly?: boolean } = {},
): Promise<{ steps: DoctorInstallStep[]; manualCommand: string }> {
  if (options.prewarmOnly) return planSeslenTtsPrewarm(deps);
  const warm = findSeslenVoiceCache(deps).cached ? [] : planSeslenTtsPrewarm(deps).steps;
  const venvDir = seslenTtsVenvDir(deps);
  const venvPython = seslenTtsVenvPython(deps);
  const cwd = tmpdir();
  const pipStep = { file: venvPython, args: [...PIP_ARGS, PACKAGE], timeoutMs: 1_800_000, cwd };
  // The spec is quoted so shells such as zsh do not expand the extras brackets.
  const manualPip = `"${venvPython}" ${PIP_ARGS.join(" ")} "${PACKAGE}"`;
  const uvArgs = ["venv", "--no-config", "--allow-existing", "--seed", "--python", "3.12"];
  const uv = await findUserTool(deps, "uv");
  if (uv) {
    return {
      steps: [{ file: uv, args: [...uvArgs, venvDir], timeoutMs: 600_000, cwd }, pipStep, ...warm],
      manualCommand: `uv ${uvArgs.join(" ")} "${venvDir}" && ${manualPip}`,
    };
  }
  const manualCommand = `python3.12 -I -m venv "${venvDir}" && ${manualPip}`;
  const python = await findVenvPython(deps);
  if (!python) {
    return { steps: [], manualCommand: `Install uv or Python 3.11-3.14, then run: ${manualCommand}` };
  }
  const venvArgs = [...python.prefix, "-I", "-m", "venv", "--clear", venvDir];
  return { steps: [{ file: python.file, args: venvArgs, timeoutMs: 120_000, cwd }, pipStep, ...warm], manualCommand };
}

/** Best-effort links the managed `seslen-tts` CLI into `~/.local/bin` on POSIX. */
export function linkSeslenTts(deps: DoctorDeps): void {
  if (deps.platform === "win32") return;
  const source = seslenTtsCliPath(deps);
  if (!exists(deps, source)) return;
  const venvDir = seslenTtsVenvDir(deps);
  const homeApi = basePathApi(deps.platform, deps.homeDir);
  const linkDir = homeApi.join(deps.homeDir, ".local", "bin");
  const linkPath = homeApi.join(linkDir, "seslen-tts");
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
    const tempLink = homeApi.join(linkDir, `.seslen-tts-${randomBytes(6).toString("hex")}.tmp`);
    try {
      symlinkSync(resolve(source), tempLink);
      renameSync(tempLink, linkPath);
    } catch {
      try { unlinkSync(tempLink); } catch { /* ignore */ }
    }
  } catch { /* Linking is best effort; the managed CLI remains usable directly. */ }
}
