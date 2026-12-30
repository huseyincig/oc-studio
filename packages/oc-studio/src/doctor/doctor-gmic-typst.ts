/** Typst CLI (pinned release archives) and G'MIC (pinned Windows archive, package managers elsewhere). */
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { failedAction } from "./doctor-apply-results.js";
import { joinFor } from "./doctor-media-extensions.js";
import { inDataDir, linkVenvCli, notInstalledSummary, run, toolItem } from "./doctor-optional-tools.js";
import { parseVersionParts, probeBinary, windowsLocations } from "./doctor-probe-helper.js";
import type { VersionParts } from "./doctor-probe-helper.js";
import { findOnPath, scrubInstallerEnv } from "./doctor-proc.js";
import { assertNoSymlinkAncestors, extractSafeZipArchive } from "./doctor-realesrgan-zip.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { downloadFailure, downloadVerified } from "./doctor-verified-download.js";
import { replaceDirAtomically } from "./doctor-video-install.js";
import { isAllowedGithubReleaseHost } from "./doctor-video-download.js";
import { isOlderVersion, newerThanTestedNote, upstream } from "./upstream-manifest.js";
import type { UpstreamAsset } from "./upstream-manifest.js";

type Tool = "typst" | "gmic";

const TOOLS = {
  typst: {
    label: "Typst", versionArgs: ["--version"], parse: parseVersionParts,
    allowedHost: isAllowedGithubReleaseHost,
  },
  gmic: {
    label: "G'MIC", versionArgs: ["-version"],
    parse: (output: string): VersionParts | undefined => {
      const match = output.match(/Version\s+(\d+\.\d+\.\d+)/i);
      return match ? parseVersionParts(match[1]!) : undefined;
    },
    allowedHost: (host: string): boolean => host === "gmic.eu",
  },
} as const;

const platformKey = (deps: DoctorDeps): string => `${deps.platform}-${deps.arch ?? process.arch}`;
const exeName = (deps: DoctorDeps, target: Tool): string => deps.platform === "win32" ? `${target}.exe` : target;
const installDir = (deps: DoctorDeps, target: Tool): string => inDataDir(deps, "tools", target);
const binPath = (deps: DoctorDeps, target: Tool): string =>
  joinFor(deps, installDir(deps, target), exeName(deps, target));

export const typstBinPath = (deps: DoctorDeps): string => binPath(deps, "typst");
export const gmicBinPath = (deps: DoctorDeps): string => binPath(deps, "gmic");

function releaseAsset(deps: DoctorDeps, target: Tool): Required<UpstreamAsset> | undefined {
  const assets: Partial<Record<string, Required<UpstreamAsset>>> = upstream[target].assets;
  return assets[platformKey(deps)];
}

const unsupportedText = (deps: DoctorDeps, target: Tool): string =>
  `${TOOLS[target].label} has no verified prebuilt binary for ${platformKey(deps)}.`;

export function gmicTypstManualCommand(deps: DoctorDeps, target: Tool): string {
  const asset = releaseAsset(deps, target);
  if (!asset) return unsupportedText(deps, target);
  return `Download ${asset.url}, verify SHA-256 ${asset.sha256}, and extract it into ${installDir(deps, target)}.`;
}

function knownPaths(deps: DoctorDeps, target: Tool): string[] {
  const home = deps.homeDir;
  if (deps.platform === "win32") {
    return [
      joinFor(deps, home, "scoop", "shims", `${target}.exe`),
      joinFor(deps, windowsLocations(deps).programFiles, target, `${target}.exe`),
    ];
  }
  return [
    `/opt/homebrew/bin/${target}`, `/usr/local/bin/${target}`, `/usr/bin/${target}`,
    ...(target === "typst" ? [joinFor(deps, home, ".cargo", "bin", target)] : []),
  ];
}

async function probeTool(deps: DoctorDeps, target: Tool, installable: boolean): Promise<DoctorItem> {
  const { label, versionArgs, parse } = TOOLS[target];
  const managed = binPath(deps, target);
  const found = await probeBinary(deps, [target], knownPaths(deps, target), parse, {
    preferredPaths: [managed], versionArgs, timeoutMs: 15_000,
  });
  if (found?.version) {
    const { version } = found.version;
    const tested = upstream[target].version;
    // Typst is held to the pin wherever it can be installed; G'MIC is rolling outside the managed copy.
    const held = releaseAsset(deps, target) !== undefined && (target === "typst" || found.path === managed);
    const outdated = held && isOlderVersion(version, tested);
    const note = held && !outdated ? newerThanTestedNote(version, tested) : undefined;
    return toolItem(target, outdated ? "outdated" : "ok",
      outdated ? `${label} ${version} is older than the tested ${tested}.`
        : `${label} ${version} is installed${note ? ` (${note})` : ""}.`,
      { version, path: found.path });
  }
  if (deps.existsSync(managed)) return toolItem(target, "error", `The managed ${label} install is broken; reinstall it.`);
  return installable
    ? toolItem(target, "missing", notInstalledSummary(label))
    : toolItem(target, "unsupported", unsupportedText(deps, target));
}

export const probeTypst = (deps: DoctorDeps): Promise<DoctorItem> =>
  probeTool(deps, "typst", releaseAsset(deps, "typst") !== undefined);

export const probeGmic = (deps: DoctorDeps): Promise<DoctorItem> =>
  probeTool(deps, "gmic", deps.platform !== "win32" || releaseAsset(deps, "gmic") !== undefined);

/** Lists the archive before extracting, and extracts only the one `typst` binary. */
async function unpackTypstTarXz(deps: DoctorDeps, data: Buffer, stage: string): Promise<string> {
  const archive = joinFor(deps, stage, "typst.tar.xz");
  writeFileSync(archive, data, { flag: "wx", mode: 0o600 });
  const tar = async (args: string[]): Promise<string[]> => {
    const result = await deps.exec("tar", args, {
      timeoutMs: 300_000, cwd: stage, maxCaptureChars: 65_536,
      env: { ...scrubInstallerEnv(deps.env), LC_ALL: "C" },
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    if (!result.ok || result.truncated) {
      throw new Error(`tar could not read the Typst archive: ${result.stderr.trim() || result.error || "output truncated"}.`);
    }
    return result.stdout.split("\n").filter((line) => line.length > 0);
  };
  const names = await tar(["-tJf", archive]);
  const listing = await tar(["-tvJf", archive]);
  // Only plain files and directories; glob characters would turn a member name into a pattern.
  const safe = (name: string, index: number): boolean => /^[-d]/.test(listing[index] ?? "") &&
    !name.startsWith("/") && !/[\\*?[]/.test(name) && !name.split("/").includes("..");
  if (names.length !== listing.length || !names.every(safe)) {
    throw new Error("Refusing an unsafe entry in the Typst archive.");
  }
  const members = names.filter((name, index) => listing[index]!.startsWith("-") && name.split("/").pop() === "typst");
  if (members.length !== 1) throw new Error("The Typst archive must contain exactly one typst binary.");
  const extracted = joinFor(deps, stage, "extract");
  const publish = joinFor(deps, stage, "publish");
  mkdirSync(extracted);
  mkdirSync(publish);
  await tar(["-xJf", archive, "-C", extracted, "--", members[0]!]);
  const binary = joinFor(deps, extracted, ...members[0]!.split("/"));
  if (!lstatSync(binary).isFile()) throw new Error("The extracted typst binary is not a regular file.");
  renameSync(binary, joinFor(deps, publish, "typst"));
  return publish;
}

function unpackZip(deps: DoctorDeps, target: Tool, data: Buffer, stage: string): string {
  const out = joinFor(deps, stage, "out");
  extractSafeZipArchive(data, out, {
    stripTopDirectory: target === "typst", maxEntries: 5_000, maxUncompressedBytes: 512 * 1024 * 1024,
  });
  if (target === "typst") return out;
  // G'MIC's DLLs sit beside gmic.exe, so its folder is published as a whole.
  const exe = exeName(deps, target);
  const entries = readdirSync(out, { withFileTypes: true });
  if (entries.some((entry) => entry.isFile() && entry.name === exe)) return out;
  const only = entries.length === 1 && entries[0]!.isDirectory() ? joinFor(deps, out, entries[0]!.name) : undefined;
  if (only && readdirSync(only).includes(exe)) return only;
  throw new Error(`The ${TOOLS[target].label} archive lacks ${exe}.`);
}

async function applyArchive(deps: DoctorDeps, target: Tool, signal?: AbortSignal): Promise<DoctorApplyAction> {
  const active = signal ?? deps.signal;
  const skipped = (): DoctorApplyAction =>
    ({ target, status: "skipped", message: "Installation aborted.", errorCode: "aborted" });
  if (active?.aborted) return skipped();
  const asset = releaseAsset(deps, target);
  if (!asset) return { target, status: "skipped", message: unsupportedText(deps, target), errorCode: "unsupported" };
  const { label, versionArgs, parse, allowedHost } = TOOLS[target];
  const activeDeps = active ? { ...deps, signal: active } : deps;
  const dest = installDir(deps, target);
  let stage: string | undefined;
  try {
    assertNoSymlinkAncestors(dest, `${label} install`);
    // GNU tar shells out to `xz`, so check the PATH it will see before a large download.
    if (deps.platform === "linux" && asset.url.endsWith(".tar.xz") && !await findOnPath("xz", {
      platform: deps.platform, env: deps.env, existsSync: deps.existsSync, exec: deps.exec,
      ...(active ? { signal: active } : {}),
    })) {
      return failedAction(target,
        `${label} needs \`xz\` to unpack its archive. Install \`xz-utils\` (Debian/Ubuntu) or \`xz\` (Fedora/Arch), then retry.`,
        "not-found");
    }
    const data = await downloadVerified(deps, asset, 64 * 1024 * 1024, active, allowedHost);
    if (active?.aborted) return skipped();
    const parent = joinFor(deps, dest, "..");
    mkdirSync(parent, { recursive: true });
    stage = mkdtempSync(joinFor(deps, parent, `.oc-${target}-stage-`));
    const publish = asset.url.endsWith(".tar.xz")
      ? await unpackTypstTarXz(activeDeps, data, stage)
      : unpackZip(deps, target, data, stage);
    const binary = joinFor(deps, publish, exeName(deps, target));
    if (!lstatSync(binary).isFile()) throw new Error(`${label} binary is not a regular file.`);
    if (deps.platform !== "win32") chmodSync(binary, 0o755);
    const result = await run(activeDeps, binary, [...versionArgs], 30_000, tmpdir());
    if (active?.aborted) return skipped();
    if (!result?.ok || !parse(`${result.stdout}\n${result.stderr}`)) {
      return failedAction(target,
        `Installation failed: the downloaded binary did not answer \`${target} ${versionArgs[0]}\`. ` +
          `Manual action: ${gmicTypstManualCommand(deps, target)}`, "command-failed");
    }
    assertNoSymlinkAncestors(dest, `${label} install`);
    replaceDirAtomically(publish, dest, ".oc-backup-");
    if (target === "typst") linkVenvCli(deps, binPath(deps, target), dest, target);
  } catch (error) {
    return active?.aborted ? skipped() : downloadFailure(target, error, gmicTypstManualCommand(deps, target));
  } finally {
    if (stage) { try { rmSync(stage, { recursive: true, force: true }); } catch { /* cleanup best effort */ } }
  }
  return { target, status: "installed", message: `Installed ${label} ${upstream[target].version} to ${binPath(deps, target)}.` };
}

export const applyTypstInstall = (deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction> =>
  applyArchive(deps, "typst", signal);

export const applyGmicInstall = (deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction> =>
  applyArchive(deps, "gmic", signal);
