/**
 * Layer 3: live worker status for the root session, as one replaceable
 * `instructions.entry` per root. Nothing is queued in the inbox or starts a turn.
 */
import type { WatchdogRuntime, WatchdogState, WorkerWatchdogInstructionsEntryLike } from "./types.js";

export const WATCHDOG_PROGRESS_INSTRUCTION_KEY = "oc-studio-worker-progress";
const MAX_LISTED_WORKERS = 8;
const MAX_LISTED_SKILLS = 6;
const MAX_LABEL_CHARS = 80;
const NOTE = "Status only: no reply or action is needed. A worker leaves this list when it finishes.";

interface RootProgress {
  workers: Map<string, string>;
  queued: boolean;
  tail: Promise<void>;
  /** Last accepted value; an unchanged board is not rewritten, to keep the root prompt cache. */
  written?: string;
}

export class ProgressBoard {
  private readonly roots = new Map<string, RootProgress>();

  constructor(private readonly entry: () => WorkerWatchdogInstructionsEntryLike | undefined) {}

  report(rootSessionID: string, childID: string, status: string): void {
    this.drop(childID, rootSessionID);
    const board = this.roots.get(rootSessionID) ?? { workers: new Map(), queued: false, tail: Promise.resolve() };
    this.roots.set(rootSessionID, board);
    board.workers.set(childID, status);
    this.schedule(rootSessionID, board);
  }

  drop(childID: string, keepRoot?: string): void {
    for (const [rootSessionID, board] of this.roots) {
      if (rootSessionID !== keepRoot && board.workers.delete(childID)) this.schedule(rootSessionID, board);
    }
  }

  clear(): void {
    for (const [rootSessionID, board] of this.roots) {
      board.workers.clear();
      // At once, because the host may be unloading; again after any write still in flight.
      void this.write(rootSessionID, board).catch(() => {});
      this.schedule(rootSessionID, board);
    }
  }

  /** Writes run one at a time per root and always send the latest list. */
  private schedule(rootSessionID: string, board: RootProgress): void {
    if (board.queued) return;
    board.queued = true;
    board.tail = board.tail
      .then(() => {
        board.queued = false;
        return this.write(rootSessionID, board);
      })
      .catch(() => {})
      .then(() => {
        if (!board.queued && board.workers.size === 0 && this.roots.get(rootSessionID) === board) {
          this.roots.delete(rootSessionID);
        }
      });
  }

  private async write(sessionID: string, board: RootProgress): Promise<void> {
    const entry = this.entry();
    const key = WATCHDOG_PROGRESS_INSTRUCTION_KEY;
    if (board.workers.size === 0) {
      board.written = undefined;
      await entry?.remove?.({ sessionID, key });
      return;
    }
    const workers = [...board.workers].map(([childSessionID, status]) => ({ childSessionID, status }));
    const omitted = workers.length - MAX_LISTED_WORKERS;
    const value = {
      kind: "worker-progress",
      note: NOTE,
      workers: workers.slice(0, MAX_LISTED_WORKERS),
      ...(omitted > 0 ? { omitted } : {}),
    };
    const serialized = JSON.stringify(value);
    if (!entry?.put || serialized === board.written) return;
    await entry.put({ sessionID, key, value });
    board.written = serialized;
  }
}

/** Host-reported names reach the root's instructions, so keep them to one short plain line. */
function label(value: string): string {
  return value.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, MAX_LABEL_CHARS);
}

/** No clocks or counters: the text changes only when the worker's situation does. */
function progressText(rt: WatchdogRuntime, state: WatchdogState): string {
  const phase = rt.resourceWaiting.has(state.childID) ? "waiting for resource slot" : state.phase;
  const lastTool = state.lastTool ? ` (last: ${label(state.lastTool)})` : "";
  const skills = state.loadedSkills.slice(0, MAX_LISTED_SKILLS).map(label).join(", ");
  const hidden = state.loadedSkills.length - MAX_LISTED_SKILLS;
  const skillsPart = skills ? ` · skills: ${skills}${hidden > 0 ? ` +${hidden}` : ""}` : "";
  return `[OC-Studio] ${label(state.agent)} still running · phase: ${phase}${lastTool}${skillsPart}.`;
}

export function reportProgress(rt: WatchdogRuntime, state: WatchdogState, now: number): void {
  const interval = rt.config.progressReportIntervalMs;
  if (interval <= 0) {
    rt.progress.drop(state.childID);
    return;
  }
  if (now - state.lastProgressReportAt < interval) return;
  if (state.rootSessionID.startsWith("ses_aut_")) return;
  state.lastProgressReportAt = now;
  rt.progress.report(state.rootSessionID, state.childID, progressText(rt, state));
}
