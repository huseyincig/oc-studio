/** Offline audio and vision add-ons: CLIP ViT-B/32 ONNX, DeepFilterNet and Rhubarb Lip Sync. */
import { chmodSync, lstatSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { classifyExecFailure, failedAction, failureDetail } from "./doctor-apply-results.js";
import {
  exists, hint, joinFor, managedModule, pending, planNpmGlobalInstall, unmanagedItem, versioned,
} from "./doctor-media-extensions.js";
import { findUserTool, inDataDir, linkVenvCli, optionalItem, run } from "./doctor-optional-tools.js";
import { extraPathDirs, parseVersionParts } from "./doctor-probe-helper.js";
import { findOnPath, scrubInstallerEnv } from "./doctor-proc.js";
import { extractSafeZipArchive } from "./doctor-realesrgan-zip.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { downloadFailure, downloadVerified, writeExecutable } from "./doctor-verified-download.js";
import { downloadPinnedFile, isAllowedHuggingFaceHost, isPinnedFile } from "./doctor-video-download.js";
import { isOlderVersion, upstream } from "./upstream-manifest.js";
import type { UpstreamAsset } from "./upstream-manifest.js";

type ClipAssets = typeof upstream["clip-model"]["assets"];
type BinaryTarget = "deepfilternet" | "rhubarb";
type Asset = Required<UpstreamAsset>;

const platformKey = (deps: DoctorDeps): string => `${deps.platform}-${deps.arch ?? process.arch}`;

const skipped = (target: "clip-onnx" | BinaryTarget): DoctorApplyAction =>
  ({ target, status: "skipped", message: "Installation aborted.", errorCode: "aborted" });

// CLIP: the transformers.js package plus a commit-pinned model in its offline cache layout.

const CLIP_PACKAGE = "@huggingface/transformers";
// The package's onnxruntime-node dependency ships no native binding elsewhere (notably Intel macOS).
const CLIP_ONNX_TARGETS = new Set(["linux-x64", "linux-arm64", "darwin-arm64", "win32-x64", "win32-arm64"]);

const clipUnsupported = (deps: DoctorDeps): string | undefined => CLIP_ONNX_TARGETS.has(platformKey(deps))
  ? undefined
  : `CLIP ViT-B/32 ONNX has no onnxruntime-node binary for ${platformKey(deps)}.`;

export const clipModelCacheDir = (deps: DoctorDeps): string => inDataDir(deps, "models", "clip-vit-base-patch32");

const clipModelPath = (deps: DoctorDeps, name: string): string =>
  joinFor(deps, clipModelCacheDir(deps), "Xenova", "clip-vit-base-patch32", ...name.split("/"));

function clipPackage(deps: DoctorDeps): { dir: string; version: string; complete: boolean } | undefined {
  const found = managedModule(deps, CLIP_PACKAGE);
  return found && { ...found, complete: exists(deps, joinFor(deps, found.dir, "dist")) };
}

/** Size only, so the probe stays fast; installs verify SHA-256. */
function hasSize(path: string, bytes: number): boolean {
  try {
    const info = statSync(path);
    return info.isFile() && info.size === bytes;
  } catch {
    return false;
  }
}

export async function probeClipOnnx(
  deps: DoctorDeps, assets: ClipAssets = upstream["clip-model"].assets,
): Promise<DoctorItem> {
  const target = "clip-onnx" as const;
  const unsupported = clipUnsupported(deps);
  if (unsupported) return optionalItem(target, { fixable: false, optionalState: "unavailable", summary: unsupported });
  const found = clipPackage(deps);
  if (!found) {
    return pending(target, "not-installed",
      `Optional CLIP ViT-B/32 image-text matching is not installed; install on demand ${hint(target)}.`);
  }
  const cache = { detail: `Offline cacheDir: ${clipModelCacheDir(deps)}` };
  const broken = (summary: string): DoctorItem =>
    ({ ...pending(target, "needs-repair", `${summary}; repair it ${hint(target)}.`, found.dir), version: found.version, ...cache });
  if (!found.complete) return broken(`${CLIP_PACKAGE} lacks dist`);
  const item = { ...versioned(target, CLIP_PACKAGE, found.version, found.dir), ...cache };
  if (item.fixable) return item;
  const complete = Object.entries(assets).every(([name, asset]) => hasSize(clipModelPath(deps, name), asset.bytes));
  return complete ? item : broken("Pinned CLIP model files are missing or incomplete");
}

export function clipOnnxManualCommand(deps: DoctorDeps): string {
  const { version, assets } = upstream["clip-model"];
  return clipUnsupported(deps) ?? `${planNpmGlobalInstall(deps, "clip-onnx").manualCommand}, then download ${Object.keys(assets).join(", ")} ` +
    `from Xenova/clip-vit-base-patch32 at ${version} into ${clipModelPath(deps, "")} and verify their SHA-256.`;
}

async function installClipPackage(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction | undefined> {
  const target = "clip-onnx" as const;
  const step = planNpmGlobalInstall(deps, target).steps[0]!;
  // Windows needs the resolved npm.cmd shim, as command-kind plans do.
  const resolved = deps.platform === "win32"
    ? await findOnPath(step.file, {
      platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
      extraDirs: extraPathDirs(deps), includeWindowsRegistryRefresh: true, ...(signal ? { signal } : {}),
    })
    : undefined;
  const file = resolved ?? step.file;
  const result = await deps.exec(file, step.args, {
    timeoutMs: step.timeoutMs,
    env: scrubInstallerEnv(deps.env),
    ...(step.cwd ? { cwd: step.cwd } : {}),
    ...(signal ? { signal } : {}),
  });
  if (result.ok) return undefined;
  const code = classifyExecFailure(result);
  if (code === "aborted") return skipped(target);
  return failedAction(target, `Installer failed: ${failureDetail(result)}. Manual action: ${clipOnnxManualCommand(deps)}`,
    code, [file, ...step.args], result.status);
}

/** The caller applies the Node.js gate. `assets` is overridable for tests only. */
export async function applyClipOnnxInstall(
  deps: DoctorDeps, signal?: AbortSignal, assets: ClipAssets = upstream["clip-model"].assets,
): Promise<DoctorApplyAction> {
  const target = "clip-onnx" as const;
  const active = signal ?? deps.signal;
  if (active?.aborted) return skipped(target);
  const unsupported = clipUnsupported(deps);
  if (unsupported) return { target, status: "skipped", message: unsupported, errorCode: "unsupported" };
  const found = clipPackage(deps);
  const needsPackage = !found?.complete || isOlderVersion(found.version, upstream[target].version);
  let downloaded = 0;
  try {
    if (needsPackage) {
      const failure = await installClipPackage(deps, active);
      if (failure) return failure;
    }
    for (const [name, asset] of Object.entries(assets)) {
      if (active?.aborted) return skipped(target);
      const path = clipModelPath(deps, name);
      if (isPinnedFile(path, asset)) continue;
      await downloadPinnedFile(deps.fetchImpl, asset, path, {
        allowedHost: isAllowedHuggingFaceHost, maxBytes: asset.bytes, maxRedirects: 5, timeoutMs: 900_000,
        ...(active ? { signal: active } : {}),
      });
      downloaded += 1;
    }
  } catch (error) {
    return active?.aborted ? skipped(target) : downloadFailure(target, error, clipOnnxManualCommand(deps));
  }
  if (!needsPackage && downloaded === 0) {
    return { target, status: "already_ok", message: "CLIP ONNX and its model files are already installed." };
  }
  return {
    target, status: "installed",
    message: `Installed CLIP ViT-B/32 ONNX; downloaded ${downloaded} model files. Offline cacheDir: ${clipModelCacheDir(deps)}`,
  };
}

// Single-release binaries from GitHub.

export const deepFilterNetBinPath = (deps: DoctorDeps): string =>
  inDataDir(deps, "tools", "deepfilternet", deps.platform === "win32" ? "deep-filter.exe" : "deep-filter");
export const rhubarbInstallDir = (deps: DoctorDeps): string => inDataDir(deps, "tools", "rhubarb");
export const rhubarbBinPath = (deps: DoctorDeps): string =>
  joinFor(deps, rhubarbInstallDir(deps), deps.platform === "win32" ? "rhubarb.exe" : "rhubarb");

const BINARIES = {
  deepfilternet: { label: "DeepFilterNet", command: "deep-filter", path: deepFilterNetBinPath },
  rhubarb: { label: "Rhubarb Lip Sync", command: "rhubarb", path: rhubarbBinPath },
} as const;

/** Rhubarb ships no Apple silicon build; the Intel one runs under Rosetta 2. */
const needsRosetta = (target: BinaryTarget, deps: DoctorDeps): boolean =>
  target === "rhubarb" && platformKey(deps) === "darwin-arm64";

function releaseAsset(target: BinaryTarget, deps: DoctorDeps): Asset | undefined {
  const assets: Partial<Record<string, Asset>> = upstream[target].assets;
  return assets[needsRosetta(target, deps) ? "darwin-x64" : platformKey(deps)];
}

const ROSETTA_REQUIRED = "Rhubarb uses the macOS Intel build on Apple Silicon; " +
  "install Rosetta 2 with `softwareupdate --install-rosetta` and retry.";

const rhubarbOnDisk = (deps: DoctorDeps): boolean =>
  exists(deps, rhubarbBinPath(deps)) && exists(deps, joinFor(deps, rhubarbInstallDir(deps), "res"));

async function binaryVersion(deps: DoctorDeps, binary: string): Promise<string | undefined> {
  const result = await run(deps, binary, ["--version"], 15_000, tmpdir());
  return result?.ok ? parseVersionParts(`${result.stdout}\n${result.stderr}`)?.version : undefined;
}

const unsupportedText = (target: BinaryTarget, deps: DoctorDeps): string =>
  `${BINARIES[target].label} publishes no prebuilt binary for ${platformKey(deps)}.`;

export function binaryManualCommand(target: BinaryTarget, deps: DoctorDeps): string {
  const asset = releaseAsset(target, deps);
  if (!asset) return unsupportedText(target, deps);
  const rosetta = needsRosetta(target, deps) ? " Requires Rosetta 2." : "";
  return `Download ${asset.url}, verify SHA-256 ${asset.sha256}, and install it at ${BINARIES[target].path(deps)}.${rosetta}`;
}

async function inspectBinary(deps: DoctorDeps, target: BinaryTarget): Promise<DoctorItem> {
  const { label, command, path } = BINARIES[target];
  if (!releaseAsset(target, deps)) {
    return optionalItem(target, { fixable: false, optionalState: "unavailable", summary: unsupportedText(target, deps) });
  }
  const binary = path(deps);
  if (!exists(deps, binary)) {
    const unmanaged = await findUserTool(deps, command);
    if (unmanaged) {
      return unmanagedItem(target, unmanaged,
        `An unmanaged ${command} is installed (not verified); install the managed copy ${hint(target)}.`);
    }
    return pending(target, "not-installed", `Optional ${label} is not installed; install on demand ${hint(target)}.`);
  }
  const complete = target !== "rhubarb" || rhubarbOnDisk(deps);
  const version = complete ? await binaryVersion(deps, binary) : undefined;
  if (!version) {
    return pending(target, "needs-repair", complete && needsRosetta(target, deps)
      ? ROSETTA_REQUIRED
      : `The managed ${label} install is broken; repair it ${hint(target)}.`);
  }
  return versioned(target, label, version, binary);
}

async function probeReleaseBinary(deps: DoctorDeps, target: BinaryTarget): Promise<DoctorItem> {
  const item = await inspectBinary(deps, target);
  return needsRosetta(target, deps) ? { ...item, summary: `${item.summary} Uses the Intel build under Rosetta 2.` } : item;
}

export const probeDeepFilterNet = (deps: DoctorDeps): Promise<DoctorItem> => probeReleaseBinary(deps, "deepfilternet");
export const probeRhubarb = (deps: DoctorDeps): Promise<DoctorItem> => probeReleaseBinary(deps, "rhubarb");

async function applyReleaseBinary(
  deps: DoctorDeps, target: BinaryTarget, signal: AbortSignal | undefined, asset: Asset | undefined,
  maxBytes: number, install: (data: Buffer) => void,
): Promise<DoctorApplyAction> {
  const active = signal ?? deps.signal;
  if (active?.aborted) return skipped(target);
  if (!releaseAsset(target, deps) || !asset) {
    return { target, status: "skipped", message: unsupportedText(target, deps), errorCode: "unsupported" };
  }
  const { label, command, path } = BINARIES[target];
  try {
    const data = await downloadVerified(deps, asset, maxBytes, active);
    if (active?.aborted) return skipped(target);
    install(data);
    linkVenvCli(deps, path(deps), inDataDir(deps, "tools", target), command);
  } catch (error) {
    return active?.aborted ? skipped(target) : downloadFailure(target, error, binaryManualCommand(target, deps));
  }
  return { target, status: "installed", message: `Installed ${label} ${upstream[target].version} to ${path(deps)}.` };
}

export async function applyDeepFilterNetInstall(
  deps: DoctorDeps, signal?: AbortSignal, asset = releaseAsset("deepfilternet", deps),
): Promise<DoctorApplyAction> {
  const target = "deepfilternet" as const;
  const path = deepFilterNetBinPath(deps);
  if ((signal ?? deps.signal)?.aborted) {
    return { target, status: "skipped", message: "DeepFilterNet installation aborted.", errorCode: "aborted" };
  }
  if (asset && releaseAsset(target, deps) && isPinnedFile(path, asset)) {
    if (deps.platform !== "win32") chmodSync(path, 0o755);
    linkVenvCli(deps, path, inDataDir(deps, "tools", target), "deep-filter");
    return { target, status: "already_ok", message: `DeepFilterNet is already installed at ${path}.` };
  }
  return applyReleaseBinary(deps, target, signal, asset, 64 * 1024 * 1024, (data) => writeExecutable(deps, path, data));
}

export async function applyRhubarbInstall(
  deps: DoctorDeps, signal?: AbortSignal, asset = releaseAsset("rhubarb", deps),
): Promise<DoctorApplyAction> {
  const target = "rhubarb" as const;
  const binary = deps.platform === "win32" ? "rhubarb.exe" : "rhubarb";
  const active = signal ?? deps.signal;
  const path = rhubarbBinPath(deps);
  const rosetta = needsRosetta(target, deps);
  const probeDeps = active ? { ...deps, signal: active } : deps;
  const rosettaFailure = (): DoctorApplyAction => failedAction(target, ROSETTA_REQUIRED, "unsupported");
  if (!active?.aborted && releaseAsset(target, deps) && rhubarbOnDisk(deps)) {
    const version = await binaryVersion(probeDeps, path);
    if (active?.aborted) return skipped(target);
    // An outdated install falls through to the download so it can be upgraded.
    if (version && !isOlderVersion(version, upstream[target].version)) {
      linkVenvCli(deps, path, inDataDir(deps, "tools", target), target);
      return { target, status: "already_ok", message: `Rhubarb Lip Sync is already installed at ${path}.` };
    }
    if (!version && rosetta) return rosettaFailure();
  }
  const action = await applyReleaseBinary(deps, target, signal, asset, 128 * 1024 * 1024, (data) => {
    extractSafeZipArchive(data, rhubarbInstallDir(deps), {
      stagePrefix: ".oc-rhubarb-stage-", backupPrefix: ".oc-rhubarb-backup-", stripTopDirectory: true,
      maxEntries: 2_000, maxUncompressedBytes: 512 * 1024 * 1024,
      validateStage: (stage) => {
        const staged = joinFor(deps, stage, binary);
        if (!lstatSync(staged).isFile() || !lstatSync(joinFor(deps, stage, "res")).isDirectory()) {
          throw new Error(`Rhubarb archive lacks ${binary} or res/.`);
        }
        if (deps.platform !== "win32") chmodSync(staged, 0o755);
      },
    });
  });
  if (action.status !== "installed" || !rosetta) return action;
  const version = await binaryVersion(probeDeps, path);
  if (active?.aborted) return skipped(target);
  return version ? action : rosettaFailure();
}
