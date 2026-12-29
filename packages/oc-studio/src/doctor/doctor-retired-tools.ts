/** Removes venvs and shims that earlier releases installed for tools oc-studio no longer ships. */
import { lstatSync, readlinkSync, realpathSync, rmSync, unlinkSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { failedAction } from "./doctor-apply-results.js";
import { basePathApi, inDataDir, ocStudioUserDataDir } from "./doctor-optional-tools.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";

export const RETIRED_MANAGED_TOOLS = ["edge-tts", "ema-lightning"] as const;

interface Leftover {
  id: string;
  dir?: string;
  shims: string[];
}

function realPath(path: string): string | undefined {
  try { return realpathSync(path); } catch { return undefined; }
}

const stat = (path: string) => {
  try { return lstatSync(path); } catch { return undefined; }
};

function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** True only when the link leads strictly into the venv; dangling links are judged by their target text. */
function pointsInto(link: string, dirs: readonly string[]): boolean {
  if (!stat(link)?.isSymbolicLink()) return false;
  let target: string;
  try { target = resolve(dirname(link), readlinkSync(link)); } catch { return false; }
  const paths = [target, realPath(link)];
  return paths.some((path) => path !== undefined && dirs.some((dir) => isInside(dir, path)));
}

function findLeftovers(deps: DoctorDeps): Leftover[] {
  const data = ocStudioUserDataDir(deps);
  // Shims can outlive the data directory, so a missing one is not the end of the search.
  const root = realPath(data) ?? resolve(data);
  const venvs = inDataDir(deps, "venvs");
  // A redirected `venvs` or tool directory leads outside managed storage, so it is left alone.
  if (stat(venvs) && realPath(venvs) !== resolve(root, "venvs")) return [];
  const homeApi = basePathApi(deps.platform, deps.homeDir);
  const userBin = homeApi.join(deps.homeDir, ".local", "bin");
  let entries: string[] = [];
  try { entries = deps.readDir(userBin); } catch { /* no user bin directory */ }
  return RETIRED_MANAGED_TOOLS.flatMap((id) => {
    const dir = inDataDir(deps, "venvs", id);
    const real = resolve(root, "venvs", id);
    const info = stat(dir);
    if (info && (!info.isDirectory() || realPath(dir) !== real)) return [];
    const shims = entries.map((name) => homeApi.join(userBin, name)).filter((link) => pointsInto(link, [resolve(dir), real]));
    return info || shims.length > 0 ? [{ id, ...(info ? { dir } : {}), shims }] : [];
  });
}

export function probeRetiredTools(deps: DoctorDeps): DoctorItem {
  const base = { id: "retired-tools", target: "retired-tools" as const, title: doctorTargetTitle("retired-tools") };
  const found = findLeftovers(deps);
  if (found.length === 0) {
    return { ...base, status: "ok", fixable: false, summary: "No retired oc-studio-managed tools are installed." };
  }
  return {
    ...base, status: "outdated", fixable: true,
    summary: `Retired oc-studio-managed tools are still installed: ${found.map((entry) => entry.id).join(", ")}; ` +
      'run /oc-doctor or oc_doctor_apply targets: ["all"] to remove them.',
    detail: found.flatMap((entry) => [...(entry.dir ? [entry.dir] : []), ...entry.shims]).join("\n"),
  };
}

export function applyRetiredToolsCleanup(deps: DoctorDeps): DoctorApplyAction {
  const target = "retired-tools" as const;
  const found = findLeftovers(deps);
  if (found.length === 0) return { target, status: "already_ok", message: "No retired tools to remove." };
  try {
    for (const { dir, shims } of found) {
      // Shims first: while the venv exists, their targets can still be verified.
      for (const shim of shims) unlinkSync(shim);
      if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return failedAction(target, `Unable to remove retired tools: ${detail}`, "command-failed");
  }
  return { target, status: "fixed", message: `Removed retired tools: ${found.map((entry) => entry.id).join(", ")}.` };
}
