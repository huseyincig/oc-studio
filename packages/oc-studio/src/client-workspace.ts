import { lstatSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import type { Dirent, Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseProjectId } from "./asset-priority.js";
import type { CommandEditorLike } from "./commands.js";
import { canonicalizeWithExistingParents, isCanonicalPathInside, isLexicallyInside, realpathOrUndefined } from "./path-containment.js";
import { resolveSessionWorkspaceRoot } from "./session-workspace.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";
import { SKIP_DIRS, classifyAssetPath, isSkippedAssetDir, listChannelDirs } from "./workspace-assets.js";

/** Summary of one campaign project folder under `projects/<id>/`. */
export interface WorkspaceProjectSummary {
  id: string;
  /** Workspace-relative path using forward slashes, e.g. `projects/2026-01-01-launch`. */
  path: string;
  hasBrief: boolean;
  assetCount: number;
  modifiedAt?: string;
}

export interface InitClientWorkspaceOptions { clientName?: string; language?: string; }
export interface InitClientWorkspaceResult { workspaceRoot: string; created: string[]; skipped: string[]; }

const DATED_PROJECT_ID = /^\d{4}-\d{2}-\d{2}/;

function statOrUndefined(path: string): Stats | undefined {
  try { return lstatSync(path); } catch { return undefined; }
}

function hasSymlinkComponentBelow(root: string, relativePath: string): boolean {
  let current = root;
  for (const segment of relativePath.split(/[\\/]+/)) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") return true;
    current = join(current, segment);
    let stat: Stats;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return false;
      return true;
    }
    if (stat.isSymbolicLink()) return true;
  }
  return false;
}

const MAX_PROJECTS = 128;
const MAX_PROJECT_STEPS = 5000;
const MAX_SCAN_STEPS = 25_000;

/** `budget.steps` is shared by every project of one listing. */
function scanProjectAssets(
  projectReal: string, projectRoot: string, budget: { steps: number },
): { assetCount: number; latestMs?: number } {
  let assetCount = 0;
  let latestMs: number | undefined;
  let steps = 0;
  const spent = (): boolean => steps >= MAX_PROJECT_STEPS || budget.steps >= MAX_SCAN_STEPS;
  const visit = (dir: string, depth: number): void => {
    if (depth > 12 || spent()) return;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (spent()) return;
      steps += 1;
      budget.steps += 1;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (isSkippedAssetDir(join(projectRoot, relative(projectReal, absolute)))) continue;
        const real = realpathOrUndefined(absolute);
        if (real && real !== projectReal && isCanonicalPathInside(projectReal, real)) visit(real, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const real = realpathOrUndefined(absolute);
        if (!real || !isCanonicalPathInside(projectReal, real)) continue;
        const stat = statSync(absolute);
        if (!stat.isFile()) continue;
        if (latestMs === undefined || stat.mtimeMs > latestMs) latestMs = stat.mtimeMs;
        if (classifyAssetPath(entry.name) !== undefined) assetCount += 1;
      } catch { continue; }
    }
  };
  visit(projectReal, 0);
  return { assetCount, ...(latestMs !== undefined ? { latestMs } : {}) };
}

function compareProjects(a: WorkspaceProjectSummary, b: WorkspaceProjectSummary): number {
  const aSlug = a.id.slice(a.id.indexOf(":") + 1);
  const bSlug = b.id.slice(b.id.indexOf(":") + 1);
  if (DATED_PROJECT_ID.test(aSlug) && DATED_PROJECT_ID.test(bSlug) && aSlug !== bSlug) return aSlug < bSlug ? 1 : -1;
  const aTime = a.modifiedAt ?? "";
  const bTime = b.modifiedAt ?? "";
  if (aTime !== bTime) return aTime < bTime ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface ProjectCandidate {
  id: string;
  slug: string;
  /** Workspace-relative folder. */
  projectRoot: string;
  path: string;
  projectsReal: string;
  mtimeMs: number;
}

/** Dated campaigns first, newest first; the rest by folder time. */
function compareCandidates(a: ProjectCandidate, b: ProjectCandidate): number {
  const aDated = DATED_PROJECT_ID.test(a.slug);
  if (aDated !== DATED_PROJECT_ID.test(b.slug)) return aDated ? -1 : 1;
  if (aDated && a.slug !== b.slug) return a.slug < b.slug ? 1 : -1;
  if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Campaign folders of one `projects/` folder, top-level or a channel's. */
function projectsIn(root: string, rootReal: string, channel?: string): ProjectCandidate[] {
  const relativeProjects = channel === undefined ? "projects" : `${channel}/projects`;
  const projectsDir = join(root, relativeProjects);
  const projectsStat = statOrUndefined(projectsDir);
  if (!projectsStat?.isDirectory() || projectsStat.isSymbolicLink()) return [];
  const projectsReal = realpathOrUndefined(projectsDir);
  if (!projectsReal || projectsReal === rootReal || !isCanonicalPathInside(rootReal, projectsReal)) return [];
  let entries: Dirent[];
  try { entries = readdirSync(projectsDir, { withFileTypes: true }); } catch { return []; }
  const candidates: ProjectCandidate[] = [];
  for (const entry of entries) {
    const slug = entry.name;
    if (SKIP_DIRS.has(slug.toLowerCase())) continue;
    if (slug.toLowerCase() === "all" || slug === "__brand__") continue;
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const id = channel === undefined ? slug : `${channel}:${slug}`;
    // Also refuses dot entries and names that would read as another channel's project.
    const parsed = parseProjectId(id);
    if (!parsed || parsed.channel !== channel) continue;
    const projectPath = join(projectsDir, slug);
    const projectStat = statOrUndefined(projectPath);
    if (!projectStat?.isDirectory() || projectStat.isSymbolicLink()) continue;
    candidates.push({
      id, slug, projectRoot: parsed.projectRoot, path: projectPath, projectsReal, mtimeMs: projectStat.mtimeMs,
    });
  }
  return candidates;
}

function summarizeProject(candidate: ProjectCandidate, budget: { steps: number }): WorkspaceProjectSummary | undefined {
  const { id, projectRoot, path, projectsReal } = candidate;
  const projectReal = realpathOrUndefined(path);
  if (!projectReal || projectReal === projectsReal || !isCanonicalPathInside(projectsReal, projectReal)) return undefined;
  const briefPath = join(path, "brief.md");
  const briefStat = statOrUndefined(briefPath);
  const briefReal = briefStat?.isFile() && !briefStat.isSymbolicLink() ? realpathOrUndefined(briefPath) : undefined;
  const hasBrief = briefReal !== undefined && isCanonicalPathInside(projectReal, briefReal);
  const scan = scanProjectAssets(projectReal, projectRoot, budget);
  const modifiedMs = scan.latestMs ?? candidate.mtimeMs;
  return {
    id, path: projectRoot, hasBrief, assetCount: scan.assetCount,
    modifiedAt: new Date(modifiedMs).toISOString(),
  };
}

/**
 * Lists campaign folders under `projects/` and `<channel>/projects/`, counting
 * recognized assets and detecting `brief.md`. Symlinks, dot entries, and
 * {@link SKIP_DIRS} are ignored; results are sorted newest-first. At most
 * {@link MAX_PROJECTS} campaigns are listed, and once the shared scan budget is
 * spent the older ones report no assets.
 */
export function listWorkspaceProjects(workspaceDir: string): WorkspaceProjectSummary[] {
  if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) return [];
  const root = resolve(workspaceDir);
  const rootReal = realpathOrUndefined(root);
  if (!rootReal) return [];
  const channels = listChannelDirs(root, rootReal).channels.filter(({ subdirs }) => subdirs.includes("projects"));
  const candidates = [
    ...projectsIn(root, rootReal),
    ...channels.flatMap(({ name }) => projectsIn(root, rootReal, name)),
  ].sort(compareCandidates);
  const budget = { steps: 0 };
  const summaries: WorkspaceProjectSummary[] = [];
  for (const candidate of candidates) {
    if (summaries.length >= MAX_PROJECTS) break;
    const summary = summarizeProject(candidate, budget);
    if (summary) summaries.push(summary);
  }
  return summaries.sort(compareProjects);
}

/** Expands `~`, trims, and resolves a configured shared library directory. */
export function resolveSharedLibraryDir(rawDir?: string, homeDir?: string): string | undefined {
  if (typeof rawDir !== "string") return undefined;
  const trimmed = rawDir.trim();
  if (trimmed.length === 0) return undefined;
  const home = typeof homeDir === "string" && homeDir.trim().length > 0 ? homeDir.trim() : homedir();
  if (trimmed === "~") return resolve(home);
  if (/^~[\\/]/.test(trimmed)) return resolve(home, trimmed.slice(2).replace(/^[\\/]+/, ""));
  return resolve(trimmed);
}

const CLIENT_DIRS = ["brand", "assets/logos", "assets/products", "assets/images", "assets/videos", "assets/templates", "projects"] as const;

function textLabel(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : fallback;
}

function starterFiles(name: string, language: string): Array<{ path: string; content: string }> {
  const scope = "Permanent approved brand memory shared across every campaign and project.";
  const campaign = "Campaign-specific briefs, research, sources, exports, and deliverables belong under `projects/YYYY-MM-DD-slug/`; never overwrite approved brand memory for a single campaign.";
  const profile = `# ${name} - Brand Profile\n\n${scope}\n${campaign}\n\n- Client: ${name}\n- Preferred language: ${language}\n\n## Positioning\n\nDescribe the approved positioning, promise, and differentiators.\n\n## Audience\n\nRecord the approved audience segments and their needs.\n\n## Approved Brand Memory\n\nKeep only durable, approved brand facts here so every campaign starts from one source of truth.\n`;
  const safeZones = {
    still_9x16: {
      canvas: "1080x1920",
      usage: "Static 9:16 Story / Reels cover graphics (art and headlines)",
      top: 250,
      bottom: 380,
      right: 140,
      left: 54,
    },
    video_captions_9x16: {
      canvas: "1080x1920",
      usage: "Burned-in video captions (ASS/SRT on 9:16 video)",
      top: 150,
      bottom: [260, 320],
      right: [180, 240],
      leftMin: 96,
    },
  };
  const kitData = {
    client: name,
    language,
    sources: [],
    palette: {
      primary: [],
      supporting: [],
      accent: [],
      text: [],
    },
    typography: {
      display: "",
      body: "",
      caption: "",
    },
    logos: {
      primary: "",
      clearspace: "",
      minimumSize: "",
    },
    disclosures: [],
    visualConstants: {
      imageryTreatment: "",
      safeZones,
      loudness: "-14 LUFS integrated, <= -1.0 dBTP final container",
    },
  };
  const kit = `${JSON.stringify(kitData, null, 2)}\n`;
  const voice = `# ${name} - Brand Voice\n\nPermanent approved brand memory for voice shared across every campaign and project.\nCampaign-specific messaging and copy belong under \`projects/YYYY-MM-DD-slug/\`; keep this file limited to approved brand voice memory.\n\n## Voice Principles\n\nDescribe the approved tone, rhythm, and vocabulary.\n\n## Approved Terminology\n\nRecord preferred words, phrases, and claims every campaign should reuse.\n`;
  return [
    { path: "brand/profile.md", content: profile },
    { path: "brand/brand-kit.json", content: kit },
    { path: "brand/brand-voice.md", content: voice },
  ];
}

function containedTarget(root: string, rootReal: string, relativePath: string): string | undefined {
  const target = resolve(root, relativePath);
  if (!isLexicallyInside(root, target)) return undefined;
  const canonical = canonicalizeWithExistingParents(target);
  return canonical && isCanonicalPathInside(rootReal, canonical) ? target : undefined;
}

/**
 * Non-destructively initializes brand folders, asset subfolders, a projects
 * folder, and starter brand memory files inside the workspace. Existing files
 * and folders are reported in `skipped` and never overwritten.
 */
export function initClientWorkspace(workspaceDir: string, options: InitClientWorkspaceOptions = {}): InitClientWorkspaceResult {
  if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) throw new TypeError("workspaceDir must be a non-empty path.");
  const root = resolve(workspaceDir);
  mkdirSync(root, { recursive: true });
  const rootReal = realpathOrUndefined(root);
  if (!rootReal) throw new Error("Unable to resolve workspace root.");
  const created: string[] = [];
  const skipped: string[] = [];
  for (const relativeDir of CLIENT_DIRS) {
    if (hasSymlinkComponentBelow(root, relativeDir)) { skipped.push(relativeDir); continue; }
    const target = containedTarget(root, rootReal, relativeDir);
    if (!target || statOrUndefined(target) !== undefined) { skipped.push(relativeDir); continue; }
    try {
      mkdirSync(target, { recursive: true });
      const real = realpathOrUndefined(target);
      if (!real || !isCanonicalPathInside(rootReal, real)) skipped.push(relativeDir);
      else created.push(relativeDir);
    } catch { skipped.push(relativeDir); }
  }
  const name = textLabel(options?.clientName, "Client", 80);
  const language = textLabel(options?.language, "English", 40);
  for (const file of starterFiles(name, language)) {
    if (hasSymlinkComponentBelow(root, file.path)) { skipped.push(file.path); continue; }
    const target = containedTarget(root, rootReal, file.path);
    if (!target || statOrUndefined(target) !== undefined) { skipped.push(file.path); continue; }
    const parentReal = realpathOrUndefined(dirname(target));
    if (!parentReal || !isCanonicalPathInside(rootReal, parentReal)) { skipped.push(file.path); continue; }
    try { writeFileSync(target, file.content, { encoding: "utf8", flag: "wx" }); created.push(file.path); }
    catch { skipped.push(file.path); }
  }
  return { workspaceRoot: root, created, skipped };
}

const MAX_SLUG_LENGTH = 64;
const TURKISH_ASCII: Record<string, string> = { "İ": "i", I: "i", "ı": "i", "Ğ": "g", "ğ": "g", "Ş": "s", "ş": "s", "Ö": "o", "ö": "o", "Ü": "u", "ü": "u", "Ç": "c", "ç": "c" };

/** Turkish-aware ASCII folder slug; returns `""` when nothing usable remains. */
export function slugifyClientName(name: string): string {
  if (typeof name !== "string") return "";
  return name
    .normalize("NFC")
    .replace(/[İIıĞğŞşÖöÜüÇç]/g, (letter) => TURKISH_ASCII[letter]!)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/, "");
}

/** Workspace structural folders and Windows device names cannot be client folders. */
const RESERVED_CLIENT_SLUG = /^(?:brand|assets|projects|con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

export interface CreateClientSubfolderResult extends InitClientWorkspaceResult {
  targetDir: string;
  relativeDir: string;
  slug: string;
  alreadyRoot?: boolean;
}

/**
 * Creates `<workspace>/<slug>` and initializes it as a client workspace.
 * `created` and `skipped` are relative to `targetDir`. A workspace that is
 * already this client's initialized root is filled in place.
 */
export function createClientSubfolderWorkspace(
  workspaceDir: string,
  clientName: string,
  options: { language?: string } = {},
): CreateClientSubfolderResult {
  if (typeof workspaceDir !== "string" || workspaceDir.trim().length === 0) throw new TypeError("workspaceDir must be a non-empty path.");
  const slug = slugifyClientName(clientName);
  if (!slug) throw new TypeError("A client name containing letters or digits is required.");
  if (RESERVED_CLIENT_SLUG.test(slug)) throw new TypeError(`The client name "${slug}" is reserved; choose a different client name.`);
  const initOptions: InitClientWorkspaceOptions = {
    clientName,
    ...(options.language !== undefined ? { language: options.language } : {}),
  };
  const root = resolve(workspaceDir);
  mkdirSync(root, { recursive: true });
  const rootReal = realpathOrUndefined(root);
  if (!rootReal) throw new Error("Unable to resolve workspace root.");

  if (slugifyClientName(basename(rootReal)) === slug && statOrUndefined(join(rootReal, "brand"))?.isDirectory()) {
    const result = initClientWorkspace(rootReal, initOptions);
    return { ...result, workspaceRoot: root, targetDir: rootReal, relativeDir: ".", slug, alreadyRoot: true };
  }

  const targetDir = hasSymlinkComponentBelow(root, slug) ? undefined : containedTarget(root, rootReal, slug);
  if (!targetDir) throw new Error(`Refusing client folder "${slug}": it is a symlink or resolves outside the workspace.`);
  const existing = statOrUndefined(targetDir);
  if (existing && !existing.isDirectory()) throw new Error(`Cannot create client folder "${slug}": the path exists and is not a folder.`);
  mkdirSync(targetDir, { recursive: true });
  // Re-check what is on disk now: the path may have been swapped since the checks above.
  const targetReal = realpathOrUndefined(targetDir);
  if (!statOrUndefined(targetDir)?.isDirectory() || !targetReal || !isCanonicalPathInside(rootReal, targetReal)) {
    throw new Error(`Refusing client folder "${slug}": it is a symlink or resolves outside the workspace.`);
  }
  const result = initClientWorkspace(targetReal, initOptions);
  return { ...result, workspaceRoot: root, targetDir, relativeDir: slug, slug };
}

export const OC_INIT_COMMAND_NAME = "oc-init";
export const OC_INIT_COMMAND_DESCRIPTION = "Initialize the current workspace with brand, assets, and projects folders. Example: /oc-init Yuvana";
export const OC_CLIENT_COMMAND_NAME = "oc-client";
export const OC_CLIENT_COMMAND_DESCRIPTION = "Create a new client folder with brand, assets, and projects inside the workspace. Example: /oc-client Yuvana";

export interface ClientWorkspaceCommandSessionLike {
  get?(input: { sessionID: string }): Promise<unknown> | unknown;
  synthetic?(input: { sessionID: string; text: string; description?: string; resume?: boolean }): Promise<unknown> | unknown;
  prompt?(input: { sessionID: string; text: string }): Promise<unknown> | unknown;
}
export interface ClientWorkspaceCommandContextLike {
  session?: ClientWorkspaceCommandSessionLike;
  location?: { directory?: string };
}
export interface RegisterClientWorkspaceCommandsOptions {
  ctx: ClientWorkspaceCommandContextLike;
  workspaceDir: string;
  language?: string;
}

const ISOLATION_OFFER = 'Optionally offer studio isolation for this project only: it hides non-studio skills and MCP servers through .opencode/opencode.json policies. Apply it only after explicit approval with oc_doctor_apply (targets: ["studio-isolation"], confirm: true).';
const CLIENT_USAGE_TEXT = [
  "The user ran /oc-client without a usable client name, so nothing was created.",
  "Tell the user to add the client name after the command. Example: /oc-client Yuvana",
  "The name needs at least one Latin or Turkish letter or a digit.",
].join("\n");
const CLIENT_RESERVED_TEXT = [
  "The user ran /oc-client with a reserved name, so nothing was created.",
  "Workspace folder names such as brand, assets, and projects, and Windows device names, are reserved.",
  "Tell the user to choose a different client name. Example: /oc-client Yuvana",
].join("\n");

function changeLines(result: InitClientWorkspaceResult): string[] {
  const list = (entries: string[]): string => entries.length > 0 ? entries.map((entry) => `- ${entry}`).join("\n") : "- (none)";
  return [
    "Created:", list(result.created),
    "Already present or preserved:", list(result.skipped), "",
    "Existing brand profiles, kits, and voice files were never overwritten.",
  ];
}

const printablePath = (path: string): string => path.replace(/[\u0000-\u001F\u007F]+/g, " ");

/** Builds the visible confirmation turn injected after `/oc-init`. */
export function buildInitCommandText(result: InitClientWorkspaceResult): string {
  return [
    "The user ran /oc-init (non-destructive client workspace setup).",
    `Workspace: ${printablePath(result.workspaceRoot)}`, "",
    ...changeLines(result),
    "Clients and campaign projects can also be created naturally in conversation; use /oc-init only when missing folders or starter brand files are needed.",
    ISOLATION_OFFER,
  ].join("\n");
}

/** Builds the visible confirmation turn injected after `/oc-client`. */
export function buildClientSubfolderCommandText(result: CreateClientSubfolderResult): string {
  return [
    "The user ran /oc-client (non-destructive client folder setup).",
    `Workspace: ${printablePath(result.workspaceRoot)}`,
    result.alreadyRoot
      ? `This workspace is already the "${result.slug}" client folder, so it was completed in place.`
      : `Client folder: ${result.relativeDir}/`,
    "",
    ...changeLines(result),
    ...(result.alreadyRoot ? [] : [`Opening ${result.slug}/ as the OpenCode workspace focuses brand memory and project discovery on this client.`]),
    result.alreadyRoot
      ? ISOLATION_OFFER
      : `Do not apply studio isolation from this session: it is still on the parent folder. Offer it only after ${result.relativeDir}/ is opened as the workspace, then apply it on explicit approval with oc_doctor_apply (targets: ["studio-isolation"], confirm: true).`,
  ].join("\n");
}

/** Injects a visible turn through `synthetic()`, falling back to `prompt()`. */
export async function injectCommandTurn(
  ctx: ClientWorkspaceCommandContextLike,
  sessionID: string,
  text: string,
  description: string,
): Promise<void> {
  const session = ctx.session;
  if (typeof session?.synthetic === "function") {
    try {
      await session.synthetic({ sessionID, text, description, resume: true });
      return;
    } catch (error) { if (typeof session.prompt !== "function") throw error; }
  }
  if (typeof session?.prompt === "function") { await session.prompt({ sessionID, text }); return; }
  throw new Error("Host session does not expose synthetic() or prompt().");
}

/** Registers `/oc-init` and `/oc-client` against the session workspace. */
export function registerClientWorkspaceCommands(editor: CommandEditorLike, options: RegisterClientWorkspaceCommandsOptions): string[] {
  const language = options.language !== undefined ? { language: options.language } : {};
  const workspaceOf = (sessionID: string): Promise<string> =>
    resolveSessionWorkspaceRoot(options.ctx as unknown as SessionWorkspaceContextLike, sessionID, options.workspaceDir);
  editor.add({
    name: OC_INIT_COMMAND_NAME,
    description: OC_INIT_COMMAND_DESCRIPTION,
    execute: async ({ sessionID, prompt }): Promise<void> => {
      const clientName = prompt?.text?.trim();
      const result = initClientWorkspace(await workspaceOf(sessionID), { ...(clientName ? { clientName } : {}), ...language });
      await injectCommandTurn(options.ctx, sessionID, buildInitCommandText(result), OC_INIT_COMMAND_NAME);
    },
  });
  editor.add({
    name: OC_CLIENT_COMMAND_NAME,
    description: OC_CLIENT_COMMAND_DESCRIPTION,
    execute: async ({ sessionID, prompt }): Promise<void> => {
      const clientName = prompt?.text?.trim() ?? "";
      const slug = slugifyClientName(clientName);
      const text = !slug
        ? CLIENT_USAGE_TEXT
        : RESERVED_CLIENT_SLUG.test(slug)
          ? CLIENT_RESERVED_TEXT
          : buildClientSubfolderCommandText(createClientSubfolderWorkspace(await workspaceOf(sessionID), clientName, language));
      await injectCommandTurn(options.ctx, sessionID, text, OC_CLIENT_COMMAND_NAME);
    },
  });
  return [OC_INIT_COMMAND_NAME, OC_CLIENT_COMMAND_NAME];
}
