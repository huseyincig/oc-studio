/** CMUdict pronunciation dictionary: opt-in doctor probe and verified install into the managed cache. */
import { failedAction } from "./doctor-apply-results.js";
import { inDataDir } from "./doctor-optional-tools.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { downloadPinnedFile, isPinnedFile, VideoDownloadError } from "./doctor-video-download.js";
import { upstream } from "./upstream-manifest.js";

type CmudictAssets = typeof upstream.cmudict.assets;
type CmudictAsset = CmudictAssets["dict"];

const HOST = "raw.githubusercontent.com";
const MAX_BYTES = 8 * 1024 * 1024;

export const cmudictPath = (deps: DoctorDeps): string => inDataDir(deps, "cache", "cmudict", "cmudict.dict");
export const cmudictLicensePath = (deps: DoctorDeps): string => inDataDir(deps, "cache", "cmudict", "LICENSE");

/** `assets` is overridable for tests only. */
export function probeCmudict(deps: DoctorDeps, assets: CmudictAssets = upstream.cmudict.assets): DoctorItem {
  const path = cmudictPath(deps);
  const item = (summary: string, optionalState?: DoctorItem["optionalState"]): DoctorItem => ({
    id: "cmudict", target: "cmudict", title: doctorTargetTitle("cmudict"), status: "ok",
    fixable: optionalState !== undefined, ...(optionalState ? { optionalState } : {}), summary,
  });
  const hint = 'with oc_doctor_apply targets: ["cmudict"]';
  if (!deps.existsSync(path)) {
    return item(`Optional CMUdict pronunciation dictionary is not installed; install on demand ${hint}.`, "not-installed");
  }
  if (!isPinnedFile(path, assets.dict)) {
    return item(`CMUdict dictionary is corrupt or differs from the pinned copy; reinstall it ${hint}.`, "needs-repair");
  }
  if (!isPinnedFile(cmudictLicensePath(deps), assets.license)) {
    return item(`CMUdict license file is missing or differs from the pinned copy; repair it ${hint}.`, "needs-repair");
  }
  return { ...item("CMUdict pronunciation dictionary is installed."), path };
}

/** Installs the license before the dictionary, so a valid dictionary implies its license is present. */
export async function applyCmudictInstall(
  deps: DoctorDeps, signal?: AbortSignal, assets: CmudictAssets = upstream.cmudict.assets,
): Promise<DoctorApplyAction> {
  const target = "cmudict" as const;
  const activeSignal = signal ?? deps.signal;
  const path = cmudictPath(deps);
  const files: Array<[CmudictAsset, string]> = [[assets.license, cmudictLicensePath(deps)], [assets.dict, path]];
  let installed = false;
  try {
    for (const [asset, filePath] of files) {
      if (activeSignal?.aborted) throw new VideoDownloadError("aborted", "Download aborted.");
      if (isPinnedFile(filePath, asset)) continue;
      await downloadPinnedFile(deps.fetchImpl, asset, filePath, {
        allowedHost: (host) => host === HOST,
        maxBytes: MAX_BYTES,
        maxRedirects: 3,
        timeoutMs: 120_000,
        ...(activeSignal ? { signal: activeSignal } : {}),
      });
      installed = true;
    }
  } catch (error) {
    if (activeSignal?.aborted) return failedAction(target, "CMUdict installation aborted.", "aborted");
    const code = error instanceof VideoDownloadError && error.code === "timeout" ? "timeout" : "command-failed";
    const detail = error instanceof Error ? error.message : String(error);
    return failedAction(target, `CMUdict installation failed: ${detail}`, code);
  }
  return installed
    ? { target, status: "installed", message: `Installed CMUdict and its BSD-2-Clause license to ${path}.` }
    : { target, status: "already_ok", message: `CMUdict is already installed at ${path}.` };
}
