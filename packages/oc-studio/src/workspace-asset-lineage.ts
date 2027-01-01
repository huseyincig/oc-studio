import { isChannelSegment, isWorkPath, parseProjectId, parseProjectPath } from "./asset-priority.js";
import type { WorkspaceAsset } from "./workspace-assets.js";

/** OpenPencil design files that are opened and saved on as `.fig`. */
const OPENPENCIL_INPUT_EXTENSIONS: ReadonlySet<string> = new Set(["pen", "sketch", "deck"]);
const OPENPENCIL_MASTER_EXTENSIONS: ReadonlySet<string> = new Set(["fig", ...OPENPENCIL_INPUT_EXTENSIONS]);
/** Fonts, HDRIs and textures are inputs to a render, never its master, even under `sources/`. */
const NON_MASTER_EXTENSIONS: ReadonlySet<string> = new Set(["ttf", "otf", "woff", "woff2", "hdr", "exr", "ktx2"]);
/** Masters whose renders carry slide/page numbers and may be exported as SVG pages. */
const NUMBERED_RENDER_MASTER_EXTENSIONS: ReadonlySet<string> = new Set([...OPENPENCIL_MASTER_EXTENSIONS, "typ"]);
const IMAGE_MASTER_EXTENSIONS: ReadonlySet<string> = new Set(["svg", "xcf", "kra", "typ", ...OPENPENCIL_MASTER_EXTENSIONS]);
const TIMELINE_MASTER_EXTENSIONS: ReadonlySet<string> = new Set([
  "fcpxml",
  "xml",
  "aep",
  "prproj",
  "kdenlive",
  "mlt",
  "veg",
  "drp",
  "edl",
  "otio",
]);
const IMAGE_EXPORT_PRIORITY: Readonly<Record<string, number>> = { png: 0, webp: 1, pdf: 2, jpg: 3, jpeg: 3 };
/** An SVG is normally a master itself; only numbered-render masters also export to it. */
const SVG_EXPORT_PRIORITY: Readonly<Record<string, number>> = { ...IMAGE_EXPORT_PRIORITY, svg: 4 };
const VIDEO_EXPORT_PRIORITY: Readonly<Record<string, number>> = { mp4: 0, webm: 1, mov: 2 };
const IMAGE_DERIVATIVE_EXTENSIONS: ReadonlySet<string> = new Set([
  "png",
  "webp",
  "pdf",
  "jpg",
  "jpeg",
  "gif",
  "avif",
  "tif",
  "tiff",
]);
const VARIANT_SUFFIX = /(?:-\d+x\d+|@[23]x|-web|-print|-page-\d+|-p\d+|-\d{1,2})$/;
/** Slide/page numbers may exceed two digits; longer suffixes are trusted only for numbered-render masters. */
const SLIDE_SUFFIX = /-\d+$/;
/** Exports written by the same save as their master are not stale. */
const STALE_TOLERANCE_MS = 2000;

function baseNameOf(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  return slash >= 0 ? relativePath.slice(slash + 1) : relativePath;
}

function extensionOf(relativePath: string): string {
  const base = baseNameOf(relativePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function stemOf(relativePath: string): string {
  const base = baseNameOf(relativePath);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

function directoryOf(relativePath: string): string {
  const slash = relativePath.lastIndexOf("/");
  return slash >= 0 && slash > 0 ? relativePath.slice(0, slash) : ".";
}

/** Returns the project id for files under `projects/<id>/` or `<channel>/projects/<id>/`. */
export function projectOf(relativePath: string): string | undefined {
  const parsed = parseProjectPath(relativePath);
  return parsed && relativePath.split("/").length > parsed.prefixSegments ? parsed.id : undefined;
}

function projectRootOf(project: string): string {
  return parseProjectId(project)!.projectRoot;
}

function inProjectSources(relativePath: string, project: string): boolean {
  return relativePath.startsWith(`${projectRootOf(project)}/sources/`);
}

function inProjectOutput(relativePath: string, project: string): boolean {
  const root = projectRootOf(project);
  return relativePath.startsWith(`${root}/exports/`) || relativePath.startsWith(`${root}/deliverables/`);
}

function isBrandPath(relativePath: string): boolean {
  const segments = relativePath.split("/");
  const area = segments.length > 2 && isChannelSegment(segments[0]!) ? segments[1]! : segments[0]!;
  return segments.length > 1 && area.toLowerCase() === "brand";
}

function exportSearchDirs(directory: string, project?: string): string[] {
  const dirs = [directory];
  if (directory !== ".") {
    const slash = directory.lastIndexOf("/");
    const parent = slash >= 0 ? directory.slice(0, slash) : "";
    if (project === undefined) {
      dirs.push(
        parent ? `${parent}/exports` : "exports",
        parent ? `${parent}/deliverables` : "deliverables",
        parent ? `${parent}/assets` : "assets",
      );
    } else if (parent) {
      dirs.push(`${parent}/exports`, `${parent}/deliverables`, `${parent}/assets`);
    }
  }
  if (project !== undefined) {
    const root = projectRootOf(project);
    dirs.push(`${root}/exports`, `${root}/deliverables`, `${root}/assets`);
  } else {
    dirs.push("exports", "deliverables", "assets");
  }
  return [...new Set(dirs)];
}

function isVideoMaster(master: WorkspaceAsset): boolean {
  return master.kind === "video" || TIMELINE_MASTER_EXTENSIONS.has(extensionOf(master.path));
}

/** Whether a file is a native design or timeline format that derivatives can be traced to. */
export function isLineageMasterPath(filePath: string): boolean {
  const extension = extensionOf(filePath);
  return IMAGE_MASTER_EXTENSIONS.has(extension) || TIMELINE_MASTER_EXTENSIONS.has(extension);
}

/**
 * OpenPencil input masters superseded by a same-project, same-stem `.fig`
 * master. A final (non-work) input is only superseded by a final `.fig`, so a
 * work copy of the `.fig` never displaces the final input.
 */
function supersededInputMasters(masters: readonly WorkspaceAsset[]): Set<WorkspaceAsset> {
  const figByKey = new Map<string, { final: boolean; work: boolean }>();
  for (const master of masters) {
    if (extensionOf(master.path) !== "fig") continue;
    const key = `${master.project ?? ""}\0${stemOf(master.path)}`;
    const entry = figByKey.get(key) ?? { final: false, work: false };
    if (isWorkPath(master.path)) entry.work = true;
    else entry.final = true;
    figByKey.set(key, entry);
  }
  const superseded = new Set<WorkspaceAsset>();
  for (const master of masters) {
    if (!OPENPENCIL_INPUT_EXTENSIONS.has(extensionOf(master.path))) continue;
    const entry = figByKey.get(`${master.project ?? ""}\0${stemOf(master.path)}`);
    if (!entry) continue;
    if (isWorkPath(master.path) ? entry.final || entry.work : entry.final) superseded.add(master);
  }
  return superseded;
}

function pairMastersWithExports(
  assets: WorkspaceAsset[],
  bySlot: Map<string, WorkspaceAsset[]>,
): void {
  const masters = assets
    .filter((asset) => asset.assetRole === "master" && asset.kind !== "audio")
    .sort((a, b) => Number(isWorkPath(a.path)) - Number(isWorkPath(b.path)) || a.path.localeCompare(b.path));
  const claimed = new Set<string>();
  const supersededInputs = supersededInputMasters(masters);
  for (const master of masters) {
    if (supersededInputs.has(master)) continue;
    const stem = stemOf(master.path);
    const exportPriority = isVideoMaster(master) ? VIDEO_EXPORT_PRIORITY
      : NUMBERED_RENDER_MASTER_EXTENSIONS.has(extensionOf(master.path)) ? SVG_EXPORT_PRIORITY : IMAGE_EXPORT_PRIORITY;
    const candidates: WorkspaceAsset[] = [];
    for (const dir of exportSearchDirs(master.directory ?? ".", master.project)) {
      for (const candidate of bySlot.get(`${dir}\0${stem}`) ?? []) {
        const ext = extensionOf(candidate.path);
        if (candidate.assetRole !== undefined || claimed.has(candidate.path)) continue;
        if (isWorkPath(candidate.path)) continue;
        if (typeof exportPriority[ext] !== "number") continue;
        if (master.project !== undefined) {
          if (candidate.project !== master.project) continue;
        } else if (candidate.project !== undefined) {
          continue;
        }
        candidates.push(candidate);
      }
    }
    candidates.sort((a, b) => {
      const sameA = a.project === master.project ? 0 : 1;
      const sameB = b.project === master.project ? 0 : 1;
      if (sameA !== sameB) return sameA - sameB;
      const extDiff =
        (exportPriority[extensionOf(a.path)] ?? 99) -
        (exportPriority[extensionOf(b.path)] ?? 99);
      if (extDiff !== 0) return extDiff;
      const timeDiff = (b.modifiedAt ?? "").localeCompare(a.modifiedAt ?? "");
      return timeDiff !== 0 ? timeDiff : a.path.localeCompare(b.path);
    });
    const chosen = candidates[0];
    if (!chosen) continue;
    claimed.add(chosen.path);
    chosen.assetRole = "export";
    chosen.companionPreview = master.path;
    master.companionPreview = chosen.path;
  }
}

/** Sets directory, project, and the brand or master role implied by the path. */
function describeAsset(asset: WorkspaceAsset): void {
  asset.directory = directoryOf(asset.path);
  const project = projectOf(asset.path);
  if (project !== undefined) asset.project = project;
  if (isBrandPath(asset.path)) {
    asset.assetRole = "brand";
  } else if (isWorkPath(asset.path)) {
    if (isLineageMasterPath(asset.path)) asset.assetRole = "master";
  } else if (
    project !== undefined &&
    inProjectSources(asset.path, project) &&
    !NON_MASTER_EXTENSIONS.has(extensionOf(asset.path))
  ) {
    asset.assetRole = "master";
  } else if (
    isLineageMasterPath(asset.path) &&
    !(project !== undefined && inProjectOutput(asset.path, project))
  ) {
    asset.assetRole = "master";
  }
}

/**
 * Sets `sourceMaster` (and `sourceNewer`) on every derivative that exactly one
 * master of the same project can have produced. Ambiguous matches stay unset.
 */
function linkDerivatives(assets: WorkspaceAsset[], masters: WorkspaceAsset[]): void {
  const byStem = new Map<string, { master: WorkspaceAsset; dirs: ReadonlySet<string> }[]>();
  const eligibleMasters = masters.filter(
    (master) => master.assetRole === "master" && isLineageMasterPath(master.path),
  );
  const supersededInputs = supersededInputMasters(eligibleMasters);
  for (const master of eligibleMasters) {
    if (supersededInputs.has(master)) continue;
    const key = `${master.project ?? ""}\0${stemOf(master.path)}`;
    const list = byStem.get(key) ?? [];
    list.push({ master, dirs: new Set(exportSearchDirs(master.directory ?? ".", master.project)) });
    byStem.set(key, list);
  }
  for (const asset of assets) {
    if (asset.assetRole === "master" || asset.assetRole === "brand" || isWorkPath(asset.path)) continue;
    const extension = extensionOf(asset.path);
    const video = typeof VIDEO_EXPORT_PRIORITY[extension] === "number";
    const svg = extension === "svg";
    if (!video && !svg && !IMAGE_DERIVATIVE_EXTENSIONS.has(extension)) continue;
    const stem = stemOf(asset.path);
    const variantStem = stem.replace(VARIANT_SUFFIX, "");
    const slideStem = stem.replace(SLIDE_SUFFIX, "");
    const candidates: { stem: string; longNumericOnly: boolean }[] = [{ stem, longNumericOnly: false }];
    if (variantStem !== stem) candidates.push({ stem: variantStem, longNumericOnly: false });
    if (slideStem !== stem && slideStem !== variantStem) candidates.push({ stem: slideStem, longNumericOnly: true });
    const reachable = candidates
      .flatMap(({ stem: candidate, longNumericOnly }) =>
        (byStem.get(`${asset.project ?? ""}\0${candidate}`) ?? []).map((entry) => ({ ...entry, longNumericOnly })))
      .filter(({ master, dirs, longNumericOnly }) =>
        isVideoMaster(master) === video &&
        dirs.has(asset.directory ?? ".") &&
        (!longNumericOnly || NUMBERED_RENDER_MASTER_EXTENSIONS.has(extensionOf(master.path))))
      .filter(({ master }) => !svg || NUMBERED_RENDER_MASTER_EXTENSIONS.has(extensionOf(master.path)));
    // A work copy of a master must not make the final one ambiguous.
    const final = reachable.filter(({ master }) => !isWorkPath(master.path));
    const matches = final.length > 0 ? final : reachable;
    if (matches.length !== 1) continue;
    const { master } = matches[0]!;
    asset.sourceMaster = master.path;
    if (Date.parse(master.modifiedAt ?? "") - Date.parse(asset.modifiedAt ?? "") > STALE_TOLERANCE_MS) {
      asset.sourceNewer = true;
    }
  }
}

/**
 * Marks brand files, pairs source masters with exports, sets directories, and
 * traces derivatives to their masters. `hiddenMasters` are masters excluded from
 * the listing (by a kind filter); they take part in lineage only.
 */
export function enrichAssets(assets: WorkspaceAsset[], hiddenMasters: WorkspaceAsset[] = []): void {
  const bySlot = new Map<string, WorkspaceAsset[]>();
  for (const asset of assets) {
    describeAsset(asset);
    const slot = `${asset.directory}\0${stemOf(asset.path)}`;
    const list = bySlot.get(slot) ?? [];
    list.push(asset);
    bySlot.set(slot, list);
  }
  pairMastersWithExports(assets, bySlot);
  hiddenMasters.forEach(describeAsset);
  linkDerivatives(assets, [...assets, ...hiddenMasters]);
}
