/** HyperFrames surface states, stop/crash tracking and context summaries. */
import { HYPERFRAMES_NO_COMPOSITION_DETAIL, isSessionDirInScope } from "./hyperframes-locator.js";
import type { createCompositionLocator } from "./hyperframes-locator.js";
import { HYPERFRAMES_CAPABILITIES, HYPERFRAMES_TITLE, isRecord } from "./rpc-tool-surfaces.js";
import type { ToolSurfaceInfo } from "./rpc-tool-surfaces.js";

const MAX_STOPPED_DIRS = 16;
const MISSES_UNTIL_GONE = 2;

export function hyperframesSurface(status: ToolSurfaceInfo["status"], fields: Partial<ToolSurfaceInfo> = {}): ToolSurfaceInfo {
  return { id: "hyperframes", title: HYPERFRAMES_TITLE, status, capabilities: [...HYPERFRAMES_CAPABILITIES], ...fields };
}

/** The snapshot is per workspace, so its running preview may belong to a sibling project. */
export function isForeignPreview(surface: ToolSurfaceInfo, targetDir: string | undefined): boolean {
  return Boolean(
    surface.status === "running" && surface.projectDir && targetDir &&
    !isSessionDirInScope(surface.projectDir, targetDir));
}

export function createHyperframesLifecycle(compositions: ReturnType<typeof createCompositionLocator>) {
  const stoppedDirs = new Map<string, Set<string>>();
  const misses = new Map<string, { dir: string; count: number; after: number }>();
  let probes = 0;

  const stopped = (workspace: string, dir: string): void => {
    const dirs = stoppedDirs.get(workspace) ?? new Set<string>();
    dirs.delete(dir);
    dirs.add(dir);
    if (dirs.size > MAX_STOPPED_DIRS) dirs.delete(dirs.values().next().value!);
    stoppedDirs.set(workspace, dirs);
    misses.delete(workspace);
  };
  const running = (workspace: string, dir: string | undefined): void => {
    misses.delete(workspace);
    for (const past of stoppedDirs.get(workspace) ?? []) {
      if (!dir || isSessionDirInScope(past, dir) || isSessionDirInScope(dir, past)) stoppedDirs.get(workspace)!.delete(past);
    }
  };
  /**
   * Whether a running preview survives a probe that did not list it. Only two
   * successive successful empty probes, not overlapping ones, mean it exited.
   */
  const survives = (workspace: string, dir: string, answered: boolean, probe: number): boolean => {
    if (!answered) {
      misses.delete(workspace);
      return true;
    }
    const last = misses.get(workspace);
    const same = last?.dir === dir ? last : undefined;
    if (same && probe <= same.after) return true;
    const count = (same?.count ?? 0) + 1;
    if (count < MISSES_UNTIL_GONE) {
      misses.set(workspace, { dir, count, after: probes });
      return true;
    }
    stopped(workspace, dir);
    return false;
  };
  /** A local fs check only, so it is safe on every read. */
  const idle = (workspace: string, targetDir: string | undefined, fresh = false): ToolSurfaceInfo => {
    const locate = fresh ? compositions.find : compositions.findCached;
    const compDir = targetDir ? locate(targetDir) : undefined;
    const halted = Boolean(targetDir) &&
      [...(stoppedDirs.get(workspace) ?? [])].some((dir) => isSessionDirInScope(dir, targetDir!));
    const projectDir = compDir ?? targetDir;
    return hyperframesSurface(compDir && !halted ? "available" : "stopped", {
      ...(projectDir ? { projectDir } : {}),
      launchable: Boolean(compDir),
      ...(compDir ? {} : { detail: HYPERFRAMES_NO_COMPOSITION_DETAIL }),
    });
  };

  return { beginProbe: (): number => ++probes, running, stopped, survives, idle };
}

function summarizeValue(value: unknown, limit = 120): string {
  if (value === null) return "null";
  if (typeof value === "string") return value.trim().slice(0, limit);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "empty";
    const first = value[0];
    const label = isRecord(first) && typeof first.label === "string"
      ? first.label
      : isRecord(first) && typeof first.name === "string" ? first.name : undefined;
    return label ? `${value.length} item(s), first: ${label}` : `${value.length} item(s)`;
  }
  if (!isRecord(value)) return String(value);
  const keys = ["label", "name", "title", "text", "selector", "id", "project", "composition", "file", "path", "width", "height", "fps", "duration"];
  const parts = keys
    .filter((key) => ["string", "number", "boolean"].includes(typeof value[key]))
    .slice(0, 4)
    .map((key) => `${key}=${String(value[key]).slice(0, 40)}`);
  if (parts.length > 0) return parts.join(", ");
  const keysList = Object.keys(value);
  return keysList.length > 0 ? `keys: ${keysList.slice(0, 6).join(", ")}` : "object";
}

export function buildContextSummary(selection: unknown, context: unknown): string {
  const parts: string[] = [];
  if (selection !== undefined) parts.push(`Selection: ${summarizeValue(selection)}`);
  if (context !== undefined) parts.push(`Context: ${summarizeValue(context)}`);
  return parts.join(" | ").slice(0, 280) || "No HyperFrames selection or context available.";
}
