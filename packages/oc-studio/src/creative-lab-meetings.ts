/** Joins council seats with their decision documents into the latest meetings. */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getCouncils, rememberCouncilDecision } from "./creative-lab-council.js";
import type { Council } from "./creative-lab-council.js";
import { readDecisionFile } from "./creative-lab-record.js";
import { realpathOrUndefined } from "./path-containment.js";
import type { CreativeLabDecision, CreativeLabMeeting } from "./rpc-creative-lab.js";
import type { WorkerDetail } from "./worker-activity.js";

const MAX_MEETINGS = 3;
const MAX_ARCHIVES = 3;
const MAX_ARCHIVE_CANDIDATES = 16;
const MAX_SEATS = 24;
const ARCHIVE = /^concepts-.+\.md$/i;

interface Scope {
  current: CreativeLabDecision | undefined;
  archives: CreativeLabDecision[];
}

interface Meeting {
  council: Council;
  rows: WorkerDetail[];
  projectId: string | undefined;
  decision?: CreativeLabDecision;
  replaced?: boolean;
}

const sameContent = (a: CreativeLabDecision, b: CreativeLabDecision) => a.title === b.title && a.excerpt === b.excerpt;
const newestFirst = (a: { updatedAt?: string }, b: { updatedAt?: string }): number =>
  (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");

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

function readScope(rootReal: string, projectId?: string): Scope {
  const scope = projectId ? `projects/${projectId}` : "";
  const read = (name: string) => readDecisionFile(rootReal, scope, scope ? `${scope}/${name}` : name, projectId);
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

export function buildCreativeLabMeetings(input: {
  root: string;
  projects: ReadonlyArray<{ id: string }>;
  projectSlug?: string;
  effortState: object;
  sessionID: string;
  workers: readonly WorkerDetail[];
}): CreativeLabMeeting[] {
  const { effortState, sessionID, projects } = input;
  const rootReal = realpathOrUndefined(input.root);
  if (!rootReal) return [];
  const scopes = projects.length > 0 ? projects.map(({ id }) => readScope(rootReal, id)) : [readScope(rootReal)];
  const current = scopes.flatMap((scope) => scope.current ?? []);
  const archives = scopes.flatMap((scope) => scope.archives).sort(newestFirst);
  const documents = [...current, ...archives];
  const meetings: Meeting[] = getCouncils(effortState, sessionID)
    .reverse()
    .map((council) => ({
      council,
      rows: input.workers.filter((row) => row.councilId === council.id && row.status !== "superseded"),
      projectId: council.projectId,
    }))
    .filter((meeting) => meeting.rows.length > 0);

  const used = new Set<CreativeLabDecision>();
  /** Consumes a document together with its identical copies. */
  const consume = (document: CreativeLabDecision): void => {
    for (const other of documents) {
      if (other.projectId === document.projectId && sameContent(other, document)) used.add(other);
    }
  };
  const claim = (meeting: Meeting, document: CreativeLabDecision, updatedAt = document.updatedAt): void => {
    meeting.decision = { ...document, updatedAt };
    meeting.projectId = document.projectId;
    consume(document);
  };

  for (const meeting of meetings) {
    const snapshot = meeting.council.decision;
    if (!snapshot) continue;
    const match = documents.find(
      (document) => document.projectId === snapshot.projectId && sameContent(document, snapshot),
    );
    if (match) claim(meeting, match, snapshot.updatedAt);
  }
  // A rewritten `concepts.md` may revise a snapshot; archives only fill empty meetings.
  for (const document of [...current, ...archives]) {
    if (used.has(document)) continue;
    const isCurrent = current.includes(document);
    const owner = ownerOf(document, meetings, documents, ({ council, decision }) => {
      if (!council.decision) return !decision;
      return isCurrent && document.updatedAt > council.decision.updatedAt;
    });
    if (!owner) continue;
    claim(owner, document);
    rememberCouncilDecision(effortState, sessionID, owner.council.id, owner.decision!);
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
    result.push({
      id: `doc:${document.path}`,
      ...(document.projectId ? { projectId: document.projectId } : {}),
      updatedAt: document.updatedAt,
      decision: document,
      seatIds: [],
    });
  }
  // Scoped like the GUI, and before the cap so other projects cannot use it up.
  const slug = input.projectSlug;
  const scoped =
    !slug || slug === "all" ? result : result.filter(({ projectId }) => !projectId || projectId === slug);
  return scoped.sort(newestFirst).slice(0, MAX_MEETINGS);
}
