/** In-memory grouping of council seats into meetings, per delegating session. */
import { randomUUID } from "node:crypto";
import { bareModelKey } from "./creative-lab-models.js";
import type { CreativeLabDecision } from "./rpc-creative-lab.js";
import type { WorkerDetail } from "./worker-activity.js";

export interface Council {
  id: string;
  projectId?: string;
  startedAt: string;
  /** Time of the latest seat assignment, used when its rows are gone. */
  assignedAt: number;
  critiqued: boolean;
  decision?: CreativeLabDecision;
}

const MAX_PROJECT_COUNCILS = 3;
const MAX_COUNCILS = 12;
const MAX_SESSIONS = 200;
const IDLE_MS = 10 * 60_000;
const PROJECT_REF = /(?<![\p{L}\p{N}_-])projects[\\/]([^\\/\s"'`()[\]{}<>,;:*?!|]+)/gu;
const stores = new WeakMap<object, Map<string, Council[]>>();

/** Councils of a session, oldest first. */
export function getCouncils(effortState: object, sessionID: string): Council[] {
  return [...(stores.get(effortState)?.get(sessionID) ?? [])];
}

export function rememberCouncilDecision(
  effortState: object,
  sessionID: string,
  councilId: string,
  decision: CreativeLabDecision,
): void {
  const council = stores.get(effortState)?.get(sessionID)?.find((entry) => entry.id === councilId);
  if (council) council.decision = decision;
}

/** The one project the assignment names; undefined when it names none or several. */
function projectIdOf(prompt: string): string | undefined {
  const ids = new Set([...prompt.matchAll(PROJECT_REF)].map((match) => match[1]!.replace(/\.+$/, "")));
  ids.delete("");
  return ids.size === 1 ? [...ids][0] : undefined;
}

function seatRows(effortState: object, sessionID: string, councilId: string): WorkerDetail[] {
  const state = effortState as { getWorkerHistory?(sessionID: string): WorkerDetail[] };
  return (state.getWorkerHistory?.(sessionID) ?? []).filter((row) => row.councilId === councilId);
}

/** Whether an ideation seat begins another meeting instead of joining `council`. */
function startsNewCouncil(council: Council, rows: WorkerDetail[], modelRef: string | undefined, now: number): boolean {
  if (council.critiqued) return true;
  const key = modelRef ? bareModelKey(modelRef) : undefined;
  // A failed or empty seat is retried within the same meeting; background seats have no excerpt.
  const delivered = rows.some(
    (row) =>
      row.status === "completed" &&
      (row.resultExcerpt || (row.outputChars ?? 0) > 0) &&
      row.model !== undefined &&
      bareModelKey(row.model) === key,
  );
  if (delivered) return true;
  if (rows.some((row) => !row.endedAt)) return false;
  const ends = rows.map((row) => Date.parse(row.endedAt!)).filter(Number.isFinite);
  return now - (ends.length > 0 ? Math.max(...ends) : council.assignedAt) > IDLE_MS;
}

/** Returns the council a new seat belongs to. Synchronous, so parallel seats share it. */
export function assignCouncil(
  effortState: object,
  sessionID: string,
  seat: { round: "ideation" | "critique" },
  modelRef: string | undefined,
  prompt: string,
  now: number = Date.now(),
): string {
  let sessions = stores.get(effortState);
  if (!sessions) stores.set(effortState, (sessions = new Map()));
  const councils = sessions.get(sessionID) ?? [];
  sessions.delete(sessionID);
  sessions.set(sessionID, councils);
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);

  const projectId = projectIdOf(prompt);
  let council = projectId
    ? councils.findLast((entry) => entry.projectId === undefined || entry.projectId === projectId)
    : councils.at(-1);
  if (
    !council ||
    (seat.round === "ideation" &&
      startsNewCouncil(council, seatRows(effortState, sessionID, council.id), modelRef, now))
  ) {
    council = { id: `council-${randomUUID()}`, startedAt: new Date(now).toISOString(), assignedAt: now, critiqued: false };
    councils.push(council);
  }
  council.assignedAt = now;
  if (seat.round === "critique") council.critiqued = true;
  if (projectId) council.projectId = projectId;
  trimCouncils(councils, council.projectId);
  return council.id;
}

/** Drops the oldest councils: per project first, so one busy project cannot evict the others. */
function trimCouncils(councils: Council[], projectId: string | undefined): void {
  const own = councils.filter((entry) => entry.projectId === projectId);
  if (own.length > MAX_PROJECT_COUNCILS) councils.splice(councils.indexOf(own[0]!), 1);
  if (councils.length > MAX_COUNCILS) councils.shift();
}
