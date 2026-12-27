/** Zero-spawn detection of the Seslen voice weights in a local directory or the Hugging Face hub cache. */
import { basePathApi } from "./doctor-optional-tools.js";
import { getEnvValue } from "./doctor-proc.js";
import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
import { isOlderVersion, upstream } from "./upstream-manifest.js";

/** The optional `--denetim` recognizer is deliberately not part of this set. */
export const SESLEN_VOICE_FILES = ["metin.onnx", "ses.onnx", "stiller.npz", "sesler.json", "semboller.json"] as const;
export const SESLEN_VOICE_CACHED = "voice-weights: cached";
export const SESLEN_VOICE_MISSING = "voice-weights: missing";

const DEFAULT_REPO = "seslen-tr/seslen-tts";
const REPO_ID = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const COMMIT = /^[0-9a-f]{40,64}$/;

export type SeslenVoiceCache = { cached: true; dir: string } | { cached: false };

/** True when the tested managed package is installed and only the voice weights are absent. */
export function isSeslenPrewarmPending(item: DoctorItem | undefined): boolean {
  return item?.version !== undefined && item.detail === SESLEN_VOICE_MISSING &&
    !isOlderVersion(item.version, upstream["seslen-tts"].version);
}

function complete(deps: DoctorDeps, dir: string): boolean {
  const api = basePathApi(deps.platform, dir);
  try {
    return SESLEN_VOICE_FILES.every((name) => deps.existsSync(api.join(dir, name)));
  } catch {
    return false;
  }
}

/** Mirrors the precedence in `huggingface_hub/constants.py`. */
function hubCacheDir(deps: DoctorDeps): string {
  const value = (name: string): string | undefined => getEnvValue(deps.env, name)?.trim() || undefined;
  const home = (deps.platform === "win32" && value("USERPROFILE")) || deps.homeDir;
  const join = (base: string, ...parts: string[]): string => basePathApi(deps.platform, base).join(base, ...parts);
  const expand = (path: string): string => /^~(?=$|[\\/])/.test(path) ? join(home, path.slice(1)) : path;
  const direct = value("HF_HUB_CACHE") ?? value("HUGGINGFACE_HUB_CACHE");
  if (direct) return expand(direct);
  const hfHome = value("HF_HOME");
  if (hfHome) return join(expand(hfHome), "hub");
  const xdg = value("XDG_CACHE_HOME");
  return join(xdg ? expand(xdg) : join(home, ".cache"), "huggingface", "hub");
}

export function findSeslenVoiceCache(deps: DoctorDeps): SeslenVoiceCache {
  const local = getEnvValue(deps.env, "SESLEN_TTS_MODEL")?.trim();
  if (local && complete(deps, local)) return { cached: true, dir: local };
  const repo = getEnvValue(deps.env, "SESLEN_TTS_HF") ?? DEFAULT_REPO;
  if (!REPO_ID.test(repo) || repo.split("/").some((part) => part === "." || part === "..")) return { cached: false };
  const hub = hubCacheDir(deps);
  const api = basePathApi(deps.platform, hub);
  const repoDir = api.join(hub, `models--${repo.replace("/", "--")}`);
  const snapshots = api.join(repoDir, "snapshots");
  const snapshot = (commit: string): SeslenVoiceCache => {
    // The strict hex match also keeps file contents and directory names from leaving the cache.
    if (!COMMIT.test(commit)) return { cached: false };
    const dir = api.join(snapshots, commit);
    return complete(deps, dir) ? { cached: true, dir } : { cached: false };
  };
  let main = "";
  try { main = deps.readText(api.join(repoDir, "refs", "main"))?.trim() ?? ""; } catch { /* unreadable ref */ }
  const current = snapshot(main);
  if (current.cached) return current;
  let entries: string[] = [];
  try { entries = deps.readDir(snapshots); } catch { /* no snapshots yet */ }
  for (const entry of entries) {
    const found = snapshot(entry);
    if (found.cached) return found;
  }
  return { cached: false };
}
