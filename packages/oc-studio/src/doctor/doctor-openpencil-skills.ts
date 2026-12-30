/** The official OpenPencil skill, downloaded file by file at the pinned release tag. */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { failedAction } from "./doctor-apply-results.js";
import { joinFor } from "./doctor-media-extensions.js";
import { notInstalledSummary, toolItem } from "./doctor-optional-tools.js";
import { pathApiFor } from "./doctor-path.js";
import { getEnvValue } from "./doctor-proc.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { downloadFailure, downloadVerified } from "./doctor-verified-download.js";
import { isPinnedFile } from "./doctor-video-download.js";
import { replaceDirAtomically } from "./doctor-video-install.js";
import { upstream } from "./upstream-manifest.js";
import { scanSkillRoots, WORKSPACE_OVERRIDE_NOTE } from "./upstream-skill-readiness.js";

const TARGET = "openpencil-skills";
const SKILL = "open-pencil";
/** Marks a copy this installer wrote; any other non-empty folder belongs to the user. */
const RECEIPT = ".oc-studio-managed.json";

const files = () => Object.entries(upstream[TARGET].assets);

export function openPencilSkillInstallDir(deps: DoctorDeps): string {
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
  return api.join(xdg || api.join(deps.homeDir, ".config"), "opencode", "skills", SKILL);
}

const fileIn = (deps: DoctorDeps, dir: string, name: string): string => joinFor(deps, dir, ...name.split("/"));

function isSymlink(candidate: string): boolean {
  try { return lstatSync(candidate).isSymbolicLink(); } catch { return false; }
}

function isComplete(deps: DoctorDeps, dir: string): boolean {
  return files().every(([name]) => {
    try { return Boolean(deps.readText(fileIn(deps, dir, name))?.trim()); } catch { return false; }
  });
}

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

interface Receipt {
  version?: string;
  /** SHA-256 of each file as installed, so later edits can be told apart from upstream content. */
  files?: Record<string, string>;
}

/** `undefined` without a receipt; an unreadable or invalid one yields no fields. */
function readReceipt(deps: DoctorDeps, dir: string): Receipt | undefined {
  const path = fileIn(deps, dir, RECEIPT);
  if (!deps.existsSync(path)) return undefined;
  try {
    const { component, version, files: recorded } = JSON.parse(deps.readText(path) ?? "") as Record<string, unknown>;
    if (component !== TARGET || typeof version !== "string") return {};
    const valid = typeof recorded === "object" && recorded !== null && Object.keys(recorded).length > 0 &&
      Object.values(recorded).every((value) => typeof value === "string");
    return { version, ...(valid ? { files: recorded as Record<string, string> } : {}) };
  } catch {
    return {};
  }
}

/** Edited or added content. Missing, empty and unreadable files are corruption, which a reinstall repairs. */
function hasUserChanges(deps: DoctorDeps, dir: string, installed: Record<string, string>): boolean {
  const walk = (folder: string, prefix: string): boolean =>
    readdirSync(folder, { withFileTypes: true }).some((entry) => {
      const name = `${prefix}${entry.name}`;
      const path = joinFor(deps, folder, entry.name);
      if (entry.isDirectory()) {
        return !Object.keys(installed).some((file) => file.startsWith(`${name}/`)) || walk(path, `${name}/`);
      }
      if (name === RECEIPT) return !entry.isFile();
      // Finder writes .DS_Store on its own.
      if (!entry.isFile() || !Object.hasOwn(installed, name)) return entry.name !== ".DS_Store";
      try {
        const data = readFileSync(path);
        return data.length > 0 && sha256(data) !== installed[name];
      } catch {
        return false;
      }
    });
  try {
    return walk(dir, "");
  } catch {
    return true;
  }
}

type CopyState = "ok" | "absent" | "outdated" | "damaged" | "modified" | "user-incomplete" | "linked";

function installTargetState(deps: DoctorDeps): CopyState {
  const dir = openPencilSkillInstallDir(deps);
  const linked = isSymlink(dir) || isSymlink(joinFor(deps, dir, ".."));
  const receipt = readReceipt(deps, dir);
  if (receipt) {
    if (linked) return "linked";
    const pins = Object.fromEntries(files().map(([name, asset]) => [name, asset.sha256]));
    if (hasUserChanges(deps, dir, receipt.files ?? pins)) return "modified";
    if (receipt.version === undefined) return "damaged";
    if (receipt.version !== upstream[TARGET].version) return "outdated";
    return files().every(([name, asset]) => isPinnedFile(fileIn(deps, dir, name), asset)) ? "ok" : "damaged";
  }
  if (isComplete(deps, dir)) return "ok";
  if (linked) return "linked";
  return deps.existsSync(dir) && deps.readDir(dir).length > 0 ? "user-incomplete" : "absent";
}

type Refused = "linked" | "user-incomplete" | "modified";

const isRefused = (state: CopyState): state is Refused =>
  state === "linked" || state === "user-incomplete" || state === "modified";

function refusal(deps: DoctorDeps, state: Refused): string {
  const dir = openPencilSkillInstallDir(deps);
  if (state === "linked") {
    return `${dir} is reached through a symlink; repair it by hand, installers never write through symlinks.`;
  }
  return state === "modified"
    ? `${dir} holds your changes, so Doctor leaves it untouched; move it aside (or delete it) to let Doctor reinstall.`
    : `${dir} is an incomplete copy oc-studio did not install; move it aside, then retry.`;
}

export async function probeOpenPencilSkills(deps: DoctorDeps): Promise<DoctorItem> {
  const copies = scanSkillRoots(deps, [SKILL]);
  const found = (status: DoctorItem["status"], summary: string, fixable = status !== "ok"): DoctorItem =>
    toolItem(TARGET, status, summary, { fixable, path: openPencilSkillInstallDir(deps) });
  const override = copies.find((copy) => copy.scope === "workspace" && !isComplete(deps, copy.dir));
  if (override) return found("warning", `${override.dir} is incomplete. ${WORKSPACE_OVERRIDE_NOTE}`, false);
  const state = installTargetState(deps);
  if (state === "ok") return found("ok", "OpenPencil upstream skill is installed.");
  if (state === "outdated") return found("outdated", "The managed OpenPencil skill is from another release.");
  if (state === "damaged") return found("error", "The managed OpenPencil skill files do not match the pinned release.");
  if (state !== "absent") return found("warning", refusal(deps, state), false);
  const healthy = copies.find((copy) => isComplete(deps, copy.dir));
  if (healthy) return toolItem(TARGET, "ok", "OpenPencil upstream skill is installed.", { path: healthy.dir });
  return found("missing", notInstalledSummary("OpenPencil upstream skill"));
}

export function openPencilSkillsManualCommand(deps: DoctorDeps): string {
  const { version } = upstream[TARGET];
  return `Copy skills/open-pencil from open-pencil/open-pencil v${version} into ${openPencilSkillInstallDir(deps)}.`;
}

export async function applyOpenPencilSkillsInstall(
  deps: DoctorDeps, signal?: AbortSignal,
): Promise<DoctorApplyAction> {
  const active = signal ?? deps.signal;
  const skipped = (): DoctorApplyAction =>
    ({ target: TARGET, status: "skipped", message: "OpenPencil skill installation aborted.", errorCode: "aborted" });
  if (active?.aborted) return skipped();
  const dest = openPencilSkillInstallDir(deps);
  const state = installTargetState(deps);
  if (state === "ok") {
    return { target: TARGET, status: "already_ok", message: `OpenPencil skill is already installed at ${dest}.` };
  }
  if (isRefused(state)) return failedAction(TARGET, refusal(deps, state), "command-failed");
  const { version } = upstream[TARGET];
  let stageRoot: string | undefined;
  try {
    const downloads: Array<[string, Buffer]> = [];
    for (const [name, asset] of files()) {
      downloads.push([name, await downloadVerified(
        deps, asset, 1024 * 1024, active, (host) => host === "raw.githubusercontent.com",
      )]);
      if (active?.aborted) return skipped();
    }
    const skillsRoot = joinFor(deps, dest, "..");
    mkdirSync(skillsRoot, { recursive: true, mode: 0o755 });
    stageRoot = mkdtempSync(joinFor(deps, skillsRoot, ".oc-open-pencil-stage-"));
    const stage = joinFor(deps, stageRoot, SKILL);
    mkdirSync(joinFor(deps, stage, "references"), { recursive: true, mode: 0o755 });
    for (const [name, data] of downloads) writeFileSync(fileIn(deps, stage, name), data, { flag: "wx", mode: 0o644 });
    const recorded = Object.fromEntries(downloads.map(([name, data]) => [name, sha256(data)]));
    const receipt = { component: TARGET, version, files: recorded };
    writeFileSync(fileIn(deps, stage, RECEIPT), `${JSON.stringify(receipt)}\n`, { flag: "wx" });
    // The folder may have changed while downloading.
    const latest = isSymlink(skillsRoot) || isSymlink(dest) ? "linked" : installTargetState(deps);
    if (isRefused(latest)) return failedAction(TARGET, refusal(deps, latest), "command-failed");
    replaceDirAtomically(stage, dest, ".oc-backup-");
  } catch (error) {
    return active?.aborted ? skipped() : downloadFailure(TARGET, error, openPencilSkillsManualCommand(deps));
  } finally {
    if (stageRoot) { try { rmSync(stageRoot, { recursive: true, force: true }); } catch { /* cleanup best effort */ } }
  }
  try { await deps.reloadSkill?.(); } catch { /* best effort */ }
  return {
    target: TARGET, status: "installed",
    message: `Installed the OpenPencil ${version} skill into ${dest}. Open a new session or restart OpenCode to load it.`,
  };
}
