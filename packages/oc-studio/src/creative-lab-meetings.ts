/** Joins council seats with their decision documents into the latest meetings. */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { listWorkspaceProjects } from "./client-workspace.js";
import { getCouncilSeatRows, getCouncils, rememberCouncilDecision } from "./creative-lab-council.js";
import type { Council } from "./creative-lab-council.js";
import { readDecisionRecord } from "./creative-lab-record.js";
import type { DecisionRecord } from "./creative-lab-record.js";
import { realpathOrUndefined } from "./path-containment.js";
import type { CreativeLabDecision, CreativeLabMeeting } from "./rpc-creative-lab.js";
import { resolveSessionWorkspaceRoot } from "./session-workspace.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";
import type { WorkerDetail } from "./worker-activity.js";

const MAX_MEETINGS = 3;
const MAX_ARCHIVES = 3;
const MAX_ARCHIVE_CANDIDATES = 16;
const MAX_SEATS = 24;
const ARCHIVE = /^concepts-.+\.md$/i;

interface Scope {
  current: DecisionRecord | undefined;
  archives: DecisionRecord[];
}

interface Meeting {
  council: Council;
  rows: WorkerDetail[];
  projectId: string | undefined;
  decision?: CreativeLabDecision;
  replaced?: boolean;
  /** The decision document named this council itself. */
  named?: boolean;
}

const sameContent = (a: DecisionRecord, b: DecisionRecord) =>
  a.contentHash === b.contentHash && a.councilId === b.councilId;
const newestFirst = (a: { updatedAt?: string }, b: { updatedAt?: string }): number =>
  (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");

const isRunningSeat = (row: WorkerDetail): boolean =>
  !row.endedAt && /running|active|working/i.test(String(row.status ?? ""));

function archiveNames(directory: string): string[] {
  try {
    return readdirSync(directory)
      .filter((name) => ARCHIVE.test(name))
      .sort((a, b) => b.localeCompare(a))
      // Every poll runs this, so only a bounded number of names is statted.
      .slice(0, MAX_ARCHIVE_CANDIDATES)
      .flatMap((name) => {
        const stats = lstatSync(join(directory, name), { throwIfNoEntry: false });
        return stats?.isFile() ? { name, time: stats.mtimeMs } : [];
      })
      .sort((a, b) => b.time - a.time)
      .slice(0, MAX_ARCHIVES)
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** A prompt path yields only the slug, so a channel project is matched when it is the sole bearer. */
function listedProjectId(projects: ReadonlyArray<{ id: string }>, named: string | undefined): string | undefined {
  if (named === undefined || projects.some(({ id }) => id === named)) return named;
  const matches = projects.filter(({ id }) => id.endsWith(`:${named}`));
  return matches.length === 1 ? matches[0]!.id : named;
}

function readScope(rootReal: string, project?: { id: string; path?: string }): Scope {
  const projectId = project?.id;
  const scope = project ? project.path || `projects/${project.id}` : "";
  const read = (name: string) => readDecisionRecord(rootReal, scope, scope ? `${scope}/${name}` : name, projectId);
  const archives = archiveNames(join(rootReal, scope)).flatMap((name) => read(name) ?? []);
  return { current: read("concepts.md"), archives };
}

/** Time the last ideation seat ended, or undefined while any seat still runs. */
function settledAt(rows: WorkerDetail[]): string | undefined {
  if (rows.some((row) => !row.endedAt)) return undefined;
  const ideation = rows.filter((row) => row.seatRound === "ideation");
  return (ideation.length > 0 ? ideation : rows).map((row) => row.endedAt!).sort().at(-1);
}

/** The newest meeting a document can belong to without guessing its project. */
function ownerOf(
  document: CreativeLabDecision,
  meetings: Meeting[],
  documents: CreativeLabDecision[],
  accepts: (meeting: Meeting) => boolean,
): Meeting | undefined {
  return meetings.find((meeting) => {
    const ended = settledAt(meeting.rows);
    if (!ended || document.updatedAt < ended || !accepts(meeting)) return false;
    if (meeting.projectId !== undefined) return meeting.projectId === document.projectId;
    return documents.every((other) => other.updatedAt < ended || other.projectId === document.projectId);
  });
}

/** Reads decision documents into the session's councils, so headless runs need no `getState` poll. */
export async function refreshCouncilDecisions(
  ctx: SessionWorkspaceContextLike,
  effortState: object,
  sessionID: string,
): Promise<void> {
  if (getCouncils(effortState, sessionID).length === 0) return;
  const root = await resolveSessionWorkspaceRoot(ctx, sessionID, ctx.location?.directory ?? "");
  if (!root) return;
  const state = effortState as { getWorkerHistory?(sessionID: string): WorkerDetail[] };
  const history = state.getWorkerHistory?.(sessionID) ?? [];
  const live = new Set(history.map((row) => row.id));
  const stored = getCouncilSeatRows(effortState, sessionID).filter((row) => !live.has(row.id));
  buildCreativeLabMeetings({
    root, projects: listWorkspaceProjects(root), effortState, sessionID, workers: [...history, ...stored],
  });
}

export function buildCreativeLabMeetings(input: {
  root: string;
  projects: ReadonlyArray<{ id: string; path?: string }>;
  projectSlug?: string;
  effortState: object;
  sessionID: string;
  workers: readonly WorkerDetail[];
}): CreativeLabMeeting[] {
  const { effortState, sessionID, projects } = input;
  const rootReal = realpathOrUndefined(input.root);
  if (!rootReal) return [];
  const scopes = projects.length > 0 ? projects.map((project) => readScope(rootReal, project)) : [readScope(rootReal)];
  const current = scopes.flatMap((scope) => scope.current ?? []);
  const archives = scopes
    .flatMap((scope) => scope.archives)
    .sort((a, b) => newestFirst(a.decision, b.decision));
  const documents = [...current, ...archives];
  const decisions = documents.map((document) => document.decision);
  const meetings: Meeting[] = getCouncils(effortState, sessionID)
    .reverse()
    .map((council) => ({
      council,
      rows: input.workers.filter((row) => row.councilId === council.id && row.status !== "superseded"),
      projectId: listedProjectId(projects, council.projectId),
    }))
    .filter((meeting) => meeting.rows.length > 0);

  const used = new Set<DecisionRecord>();
  /** Consumes a document together with its identical copies. */
  const consume = (document: DecisionRecord): void => {
    for (const other of documents) {
      if (other.decision.projectId === document.decision.projectId && sameContent(other, document)) used.add(other);
    }
  };
  const claim = (meeting: Meeting, document: DecisionRecord, updatedAt = document.decision.updatedAt): void => {
    meeting.decision = { ...document.decision, updatedAt };
    meeting.projectId = document.decision.projectId;
    consume(document);
  };
  const remember = ({ council, decision }: Meeting, document: DecisionRecord): void =>
    rememberCouncilDecision(effortState, sessionID, council.id, decision!, document.contentHash);

  /** The meeting a document names, if that council exists and could have written it. */
  const namedOwner = ({ councilId, decision }: DecisionRecord): Meeting | undefined =>
    meetings.find(
      ({ council }) =>
        council.id === councilId &&
        (council.projectId === undefined || listedProjectId(projects, council.projectId) === decision.projectId) &&
        decision.updatedAt >= council.startedAt,
    );
  // A document naming its council goes there; `concepts.md` outranks older archived revisions.
  for (const document of documents) {
    const { updatedAt } = document.decision;
    const owner = namedOwner(document);
    if (!owner) continue;
    if (owner.decision) {
      consume(document);
      continue;
    }
    const unchanged = owner.council.decisionHash === document.contentHash;
    claim(owner, document, unchanged ? owner.council.decision!.updatedAt : updatedAt);
    owner.named = true;
    remember(owner, document);
  }
  for (const meeting of meetings) {
    const { decision: snapshot, decisionHash } = meeting.council;
    if (meeting.decision || !snapshot) continue;
    const match = documents.find(
      (document) =>
        !used.has(document) &&
        document.decision.projectId === snapshot.projectId &&
        document.contentHash === decisionHash &&
        (!document.councilId || document.councilId === meeting.council.id),
    );
    if (match) claim(meeting, match, snapshot.updatedAt);
  }
  // A rewritten `concepts.md` may revise a snapshot; archives only fill empty meetings.
  for (const document of documents) {
    // A document naming a council, even an unknown or foreign one, is never paired by time.
    if (used.has(document) || document.councilId) continue;
    const isCurrent = current.includes(document);
    const owner = ownerOf(document.decision, meetings, decisions, ({ council, decision, named }) => {
      if (named) return false;
      if (!council.decision) return !decision;
      return isCurrent && document.decision.updatedAt > council.decision.updatedAt;
    });
    if (!owner) continue;
    claim(owner, document);
    remember(owner, document);
  }
  for (const meeting of meetings) {
    if (meeting.decision || !meeting.council.decision) continue;
    meeting.decision = meeting.council.decision;
    meeting.projectId = meeting.decision.projectId;
    meeting.replaced = true;
  }

  const result: CreativeLabMeeting[] = meetings.map(({ council, rows, projectId, decision, replaced }) => ({
    id: council.id,
    ...(projectId ? { projectId } : {}),
    startedAt: council.startedAt,
    updatedAt: decision?.updatedAt ?? rows.map((row) => row.endedAt ?? row.startedAt ?? "").sort().at(-1) ?? "",
    ...(decision ? { decision } : {}),
    ...(replaced ? { documentReplaced: true } : {}),
    seatIds: rows.slice(0, MAX_SEATS).map((row) => row.id),
  }));
  for (const document of documents) {
    if (used.has(document)) continue;
    consume(document);
    const { decision } = document;
    result.push({
      id: `doc:${decision.path}`,
      ...(decision.projectId ? { projectId: decision.projectId } : {}),
      updatedAt: decision.updatedAt,
      decision,
      seatIds: [],
    });
  }
  // Scoped like the GUI, and before the cap so other projects cannot use it up.
  const slug = input.projectSlug;
  const scoped =
    !slug || slug === "all" ? result : result.filter(({ projectId }) => !projectId || projectId === slug);
  const running = new Set(
    meetings.filter(({ rows }) => rows.some(isRunningSeat)).map(({ council }) => council.id),
  );
  // A live meeting must not lose its slot to one that finished or was written later.
  return scoped
    .sort((a, b) => {
      const live = Number(running.has(b.id)) - Number(running.has(a.id));
      if (live !== 0 || !running.has(a.id)) return live || newestFirst(a, b);
      return (b.startedAt || b.updatedAt || "").localeCompare(a.startedAt || a.updatedAt || "");
    })
    .slice(0, MAX_MEETINGS);
}
