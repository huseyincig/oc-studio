/**
 * In-memory guard against two sessions writing the same file at once. It is not
 * a permission layer: only a concurrent write to the identical path ever waits,
 * and everything it cannot read a concrete path from runs untouched.
 */
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { isAutomationSessionID } from "./automation-session.js";
import type { AfterExecuteHook, BeforeExecuteEventLike, BeforeExecuteHook } from "./delegation-types.js";
import { canonicalizeWithExistingParents } from "./path-containment.js";
import { MAX_ACTIVE_WRITES } from "./rpc-resource-gate.js";
import type { ActiveWrite } from "./rpc-resource-gate.js";

const GRACE_MS = 5_000;
const TTL_MS = 120_000;
const MAX_LEASES = 256;

const HOST_PATH_TOOLS = new Set(["write", "edit"]);
const PATCH_TOOLS = new Set(["patch", "apply_patch"]);
const MEDIA_TOOL = /^(?:mcp_+)?oc[-_](?:inkscape|gimp|krita)(?:_+|[.:/])([a-z_]+)$/;
const MEDIA_NAMESPACE = /^oc[-_](?:inkscape|gimp|krita)$/;
/** Tools whose `path` names a file they write; elsewhere (`doc_open`) it is an input. */
const PATH_IS_OUTPUT = new Set(["doc_save", "doc_export", "doc_render_preview", "doc_render_export", "doc_animation_ops"]);
const OUTPUT_KEYS = ["outputPath", "output", "dest", "destination"];
const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

export interface FileWriteLeaseOptions {
  workspaceDir: string;
  /** The directory a session's relative paths are written under. */
  resolveWorkspaceDir?: (sessionID: string) => Promise<string> | string;
  graceMs?: number | undefined;
  ttlMs?: number;
  maxLeases?: number;
  platform?: NodeJS.Platform;
  /** A lease or a waiter was added or removed. */
  onChange?: () => void;
}

/** Folds a burst of calls in one turn into a single `notify`. */
export function coalesced(notify: () => void): () => void {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      notify();
    });
  };
}

export interface FileWriteLease {
  wrapBefore(baseHook: BeforeExecuteHook): BeforeExecuteHook;
  wrapAfter(baseHook: AfterExecuteHook): AfterExecuteHook;
  handleEvent(event: unknown): void;
  /** Held writes, the most contended first; never exposes host paths. */
  snapshot(): ActiveWrite[];
  dispose(): void;
}

interface Call {
  sessionID: string;
  callID: string;
  agent?: string;
  codemode: boolean;
  /** The targets as the tool named them, to recognise the call again. */
  targets: string;
  /** Canonical keys, fixed at admission. */
  paths: string[];
  /** Human-readable resolved paths preserving original casing on case-insensitive OSes. */
  displayPaths: string[];
  /** Workspace-relative posix paths for the snapshot. */
  shownPaths: string[];
  requestedAt: number;
}

interface Held extends Call {
  timer: ReturnType<typeof setTimeout>;
}

interface Waiter {
  call: Call;
  retry(): void;
  cancel(error?: Error): void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function mediaOperation(tool: string, namespace: string | undefined): string | undefined {
  return MEDIA_TOOL.exec(tool)?.[1] ?? (namespace && MEDIA_NAMESPACE.test(namespace) ? tool : undefined);
}

/** The files a tool call is about to write, as given; empty when it names none. */
export function writeTargetsOf(call: Pick<BeforeExecuteEventLike, "tool" | "input" | "info">): string[] {
  const { tool, input } = call;
  if (!isRecord(input)) return [];
  const paths = [text(input.path), text(input.filePath)];
  if (HOST_PATH_TOOLS.has(tool)) return paths.filter(Boolean).slice(0, 1);
  if (PATCH_TOOLS.has(tool)) {
    const patch = text(input.patchText) || text(input.patch);
    const files = [...patch.matchAll(PATCH_FILE)].map((match) => match[1]!.trim());
    return files.length > 0 ? files : paths.filter(Boolean).slice(0, 1);
  }
  const operation = mediaOperation(tool, call.info?.options?.namespace);
  if (!operation) return [];
  const targets = OUTPUT_KEYS.map((key) => text(input[key]));
  if (PATH_IS_OUTPUT.has(operation)) {
    targets.push(...paths);
    const directory = text(input.outputDir);
    const filename = text(input.filename);
    if (directory && filename) targets.push(`${directory}/${filename}`);
  }
  return [...new Set(targets.filter(Boolean))];
}

export function createFileWriteLease(options: FileWriteLeaseOptions): FileWriteLease {
  const { workspaceDir, ttlMs = TTL_MS, maxLeases = MAX_LEASES } = options;
  const graceMs = options.graceMs ?? GRACE_MS;
  const platform = options.platform ?? process.platform;
  const foldCase = platform === "win32" || platform === "darwin";
  const held = new Set<Held>();
  const waiters = new Set<Waiter>();
  let disposed = false;

  const directoryOf = async (sessionID: string): Promise<string> => {
    try {
      return (await options.resolveWorkspaceDir?.(sessionID)) || workspaceDir;
    } catch {
      return workspaceDir;
    }
  };

  /** Symlinked and real spellings of one file share a key; display preserves original casing. */
  const resolveTarget = (directory: string, target: string): { key: string; display: string; shown: string } => {
    const full = resolve(directory, target);
    const real = canonicalizeWithExistingParents(full) ?? full;
    const inside = relative(canonicalizeWithExistingParents(directory) ?? directory, real);
    const outside = !inside || isAbsolute(inside) || inside === ".." || inside.startsWith(`..${sep}`);
    const shown = outside ? basename(real) : inside.split(sep).join("/");
    return { key: foldCase ? real.toLowerCase() : real, display: real, shown };
  };

  const snapshot = (): ActiveWrite[] => {
    const writes = new Map<string, ActiveWrite>();
    for (const { sessionID, agent, paths, shownPaths } of held) {
      paths.forEach((key, index) => {
        if (writes.has(key)) return;
        const waitingCount = [...waiters].filter(({ call }) => call.paths.includes(key)).length;
        writes.set(key, { path: shownPaths[index]!, sessionID, ...(agent ? { agent } : {}), waitingCount });
      });
    }
    return [...writes.values()].sort((a, b) => b.waitingCount - a.waitingCount).slice(0, MAX_ACTIVE_WRITES);
  };

  const conflictOf = (call: Call): { holder: Held; path: string } | undefined => {
    for (const holder of held) {
      if (holder.sessionID === call.sessionID) continue;
      const index = call.paths.findIndex((candidate) => holder.paths.includes(candidate));
      if (index >= 0) return { holder, path: call.displayPaths[index] ?? call.paths[index]! };
    }
    return undefined;
  };

  const changed = (): void => {
    if (disposed) return;
    try {
      options.onChange?.();
    } catch {
      // Status reporting must not affect the lease.
    }
  };

  const release = (lease: Held): void => {
    if (!held.delete(lease)) return;
    clearTimeout(lease.timer);
    changed();
    for (const waiter of [...waiters]) waiter.retry();
  };

  const releaseWhere = (matches: (lease: Held) => boolean): void => {
    for (const lease of [...held]) if (matches(lease)) release(lease);
  };

  /** All paths are taken together, so a waiting call never holds one of them. */
  const take = (call: Call): void => {
    // A full table stops tracking new writes instead of delaying them.
    if (held.size >= maxLeases) return;
    const lease: Held = { ...call, timer: setTimeout(() => release(lease), ttlMs) };
    lease.timer.unref?.();
    held.add(lease);
    changed();
  };

  const acquire = (call: Call): Promise<void> | void => {
    if (!conflictOf(call)) return take(call);
    return new Promise((done, fail) => {
      const finish = (): void => {
        clearTimeout(timer);
        if (waiters.delete(waiter)) changed();
      };
      const waiter: Waiter = {
        call,
        retry: () => {
          if (conflictOf(call)) return;
          finish();
          take(call);
          done();
        },
        cancel: (error) => {
          finish();
          if (error) fail(error);
          else done();
        },
      };
      const timer = setTimeout(() => {
        const { holder, path } = conflictOf(call)!;
        const role = holder.agent ? ` (${holder.agent})` : "";
        waiter.cancel(new Error(
          `[oc-studio] File write conflict: "${path}" is being written by session ${holder.sessionID}${role}; ` +
            "retry after that write finishes.",
        ));
      }, graceMs);
      timer.unref?.();
      waiters.add(waiter);
      changed();
    });
  };

  const handleEvent = (event: unknown): void => {
    if (disposed || !isRecord(event) || !isRecord(event.data)) return;
    const { type, data } = event;
    const sessionID = text(data.sessionID);
    if (!sessionID) return;
    const at = typeof event.created === "number" ? event.created : Number.POSITIVE_INFINITY;
    const own = (call: Call): boolean => call.sessionID === sessionID && call.requestedAt <= at;
    let ended: (call: Call) => boolean;
    switch (type) {
      case "session.tool.success":
      case "session.tool.failed": {
        const callID = text(data.id ?? data.callID);
        // Code Mode's inner calls outlive the outer call's event.
        ended = (call) => own(call) && !call.codemode && call.callID === callID;
        break;
      }
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted":
        ended = own;
        break;
      case "session.deleted":
        ended = (call) => call.sessionID === sessionID;
        break;
      default:
        return;
    }
    // Waiters go first, so a freed path cannot be handed to a dead call.
    for (const waiter of [...waiters]) {
      if (ended(waiter.call)) waiter.cancel(new Error("[oc-studio] File write cancelled: the session ended."));
    }
    releaseWhere(ended);
  };

  return {
    wrapBefore: (baseHook) => async (event) => {
      await baseHook(event);
      if (disposed || isAutomationSessionID(event.sessionID)) return;
      const targets = writeTargetsOf(event);
      if (targets.length === 0) return;
      const requestedAt = Date.now();
      const directory = options.resolveWorkspaceDir ? await directoryOf(event.sessionID) : workspaceDir;
      if (disposed) return;
      const resolved = targets.map((target) => resolveTarget(directory, target));
      await acquire({
        sessionID: event.sessionID,
        callID: text(event.id ?? event.callID),
        ...(event.agent ? { agent: event.agent } : {}),
        codemode: event.codemode === true,
        targets: targets.join("\0"),
        paths: resolved.map((entry) => entry.key),
        displayPaths: resolved.map((entry) => entry.display),
        shownPaths: resolved.map((entry) => entry.shown),
        requestedAt,
      });
    },
    wrapAfter: (baseHook) => async (event) => {
      const callID = text(event.id ?? event.callID);
      const matches = [...held].filter((lease) => lease.sessionID === event.sessionID && lease.callID === callID);
      if (matches.length > 0) {
        // Parallel Code Mode calls can share a call ID; the paths tell them apart.
        const targets = writeTargetsOf({ ...event, input: event.input }).join("\0");
        release(matches.find((lease) => lease.targets === targets) ?? matches[0]!);
      }
      await baseHook(event);
    },
    handleEvent,
    snapshot,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const waiter of [...waiters]) waiter.cancel();
      for (const lease of held) clearTimeout(lease.timer);
      held.clear();
    },
  };
}
