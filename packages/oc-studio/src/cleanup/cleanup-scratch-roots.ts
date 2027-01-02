/** Creates one plugin-owned `.oc-work/<callId>/` folder and its provenance record. */
import { randomBytes } from "node:crypto";
import { mkdirSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { realpathOrUndefined } from "../path-containment.js";
import { ensureDirChain, lstatBig, resolveProjectTarget } from "./cleanup-paths.js";
import type { ProvenanceStore } from "./cleanup-provenance.js";
import { BACKUP_RECORD_ID, CLEANUP_LIMITS, CleanupRefusal, WORK_DIR } from "./cleanup-types.js";
import type { CreatedScratch, ProjectTarget, ScratchPlan, ScratchRoot } from "./cleanup-types.js";

export function planScratchRoot(project: ProjectTarget): ScratchPlan {
  const callId = `call-${randomBytes(8).toString("hex")}`;
  return {
    project,
    callId,
    line: `[oc-studio] Temporary and intermediate files (never deliverables) go only in ${project.relative}/${WORK_DIR}/${callId}/.`,
  };
}

export const rootPath = (scratch: ScratchPlan): string => join(scratch.project.root, WORK_DIR, scratch.callId);

/** Removes what a launch that never ran leaves behind. Never recursive, so anything in use survives. */
export function removeEmptyParents({ project, createdDirs = [] }: CreatedScratch): void {
  try {
    rmdirSync(join(project.root, WORK_DIR));
    for (const directory of [...createdDirs].reverse()) rmdirSync(directory);
  } catch {
    // The first folder still holding something keeps everything above it.
  }
}

/** Creates a project that was planned before it existed, and records which folder it is. */
function materialize(project: ProjectTarget, createdDirs: string[]): ProjectTarget {
  if (project.ino) return project;
  const directory = ensureDirChain(project.workspaceRoot, project.relative.split("/"), createdDirs);
  if (realpathOrUndefined(directory) !== directory) throw new CleanupRefusal("the project folder is not real.");
  const stat = lstatBig(directory)!;
  return { ...project, dev: String(stat.dev), ino: String(stat.ino) };
}

export function createScratchFolder(plan: ScratchPlan): CreatedScratch | undefined {
  try {
    const createdDirs: string[] = [];
    const project = materialize(plan.project, createdDirs);
    ensureDirChain(project.root, [WORK_DIR]);
    mkdirSync(rootPath(plan));
    const stat = lstatBig(rootPath(plan))!;
    return { ...plan, project, createdDirs, rootDev: String(stat.dev), rootIno: String(stat.ino) };
  } catch {
    return undefined;
  }
}

/** Drops finished roots that hold nothing, so the record stays bounded. */
function prune(roots: ScratchRoot[], projectRoot: string): ScratchRoot[] {
  return roots.filter((root) => {
    if (root.state === "active" || root.quarantineEntries.length > 0 || root.pendingIntent) return true;
    if (root.callId === BACKUP_RECORD_ID) return false;
    const path = join(projectRoot, WORK_DIR, root.callId);
    try {
      if (lstatBig(path)) rmdirSync(path);
      return false;
    } catch {
      return true;
    }
  });
}

export async function commitScratchRoot(
  store: ProvenanceStore,
  created: CreatedScratch,
  childSessionId?: string,
  parentSessionId?: string,
): Promise<boolean> {
  const { project, callId, rootDev, rootIno } = created;
  let recorded = false;
  try {
    await store.update(project.root, (record) => {
      if (record.roots.length >= CLEANUP_LIMITS.maxRootsPerProject) record.roots = prune(record.roots, project.root);
      if (record.roots.length >= CLEANUP_LIMITS.maxRootsPerProject) return;
      record.roots.push({
        callId, projectId: project.projectId, canonicalProjectRoot: project.root, rootDev, rootIno,
        ...(childSessionId ? { childSessionId } : {}),
        ...(parentSessionId ? { parentSessionId } : {}),
        createdAt: Date.now(), state: "active", quarantineEntries: [],
      });
      recorded = true;
    });
    if (recorded && childSessionId) await store.bindChild(childSessionId, project.root);
  } catch {
    // Without a record the folder has no provenance, so cleanup only ever reports it.
  }
  if (!recorded) {
    try {
      rmdirSync(rootPath(created));
      removeEmptyParents(created);
    } catch {
      // Already in use; it stays, unrecorded.
    }
  }
  return recorded;
}

/** Creates and records one scratch root in an existing project. */
export async function registerScratchRoot(
  store: ProvenanceStore,
  input: { workspaceRoot: string; projectId: string; childSessionId?: string },
): Promise<CreatedScratch | undefined> {
  const created = createScratchFolder(planScratchRoot(resolveProjectTarget(input.workspaceRoot, input.projectId)));
  return created && (await commitScratchRoot(store, created, input.childSessionId)) ? created : undefined;
}
