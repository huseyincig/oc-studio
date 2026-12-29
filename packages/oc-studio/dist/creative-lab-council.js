/** Groups council seats into meetings per delegating session, persisted best-effort in host storage. */
import { randomUUID } from "node:crypto";
import { bareModelKey } from "./creative-lab-models.js";
import { findProjectReferences } from "./delegation-receipt.js";
import { normalizeSkillNames } from "./skill-names.js";
const MAX_PROJECT_COUNCILS = 3;
const MAX_COUNCILS = 12;
const MAX_SEATS = 24;
const MAX_TEXT_CHARS = 500;
/** The `resultExcerpt` limit of the RPC schema. */
const MAX_RESULT_CHARS = 2_000;
const MAX_SESSIONS = 200;
const IDLE_MS = 10 * 60_000;
const ROW_TEXT = [
    "childSessionID", "startedAt", "taskSummary", "endedAt", "model", "variant", "effort", "parentId",
    "failureClass", "seatLabel", "seatRound", "seatLens", "resultExcerpt",
];
const stores = new WeakMap();
const syncs = new WeakMap();
export function councilStorageKey(sessionID) {
    return `oc-studio:councils:${sessionID}`;
}
/** Councils of a session, oldest first. */
export function getCouncils(effortState, sessionID) {
    return [...(stores.get(effortState)?.get(sessionID) ?? [])];
}
/** Stored seat rows of a session, for joining with the live worker history. */
export function getCouncilSeatRows(effortState, sessionID) {
    return getCouncils(effortState, sessionID).flatMap((council) => (council.seatSnapshots ?? []).map((row) => ({ ...row })));
}
/** The session's council list, moved to the most recently used position. */
function councilsOf(effortState, sessionID) {
    let sessions = stores.get(effortState);
    if (!sessions)
        stores.set(effortState, (sessions = new Map()));
    const councils = sessions.get(sessionID) ?? [];
    sessions.delete(sessionID);
    sessions.set(sessionID, councils);
    if (sessions.size > MAX_SESSIONS) {
        const oldest = sessions.keys().next().value;
        sessions.delete(oldest);
        syncs.get(effortState)?.delete(oldest);
    }
    return councils;
}
function syncOf(effortState, sessionID) {
    let sessions = syncs.get(effortState);
    if (!sessions)
        syncs.set(effortState, (sessions = new Map()));
    let sync = sessions.get(sessionID);
    if (!sync) {
        sessions.set(sessionID, (sync = { loaded: false, queued: false, tail: Promise.resolve() }));
        if (sessions.size > MAX_SESSIONS)
            sessions.delete(sessions.keys().next().value);
    }
    return sync;
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function capText(text, max = MAX_TEXT_CHARS) {
    return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}
const ROW_FIGURES = [
    "inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens",
    "costUsd", "ttftMs", "tps",
];
/** Copies only known, correctly typed row fields; volatile telemetry is kept once a seat ends. */
function seatRow(value) {
    if (!isRecord(value))
        return undefined;
    const { id, roleId, label, status, councilId, durationMs, outputChars, endedAt } = value;
    if (typeof id !== "string" || typeof roleId !== "string" || typeof label !== "string" ||
        typeof status !== "string" || typeof councilId !== "string") {
        return undefined;
    }
    const row = {
        id: capText(id),
        roleId: capText(roleId),
        label: capText(label),
        status: capText(status),
        councilId: capText(councilId),
    };
    for (const key of ROW_TEXT) {
        const text = value[key];
        if (typeof text === "string")
            row[key] = capText(text, key === "resultExcerpt" ? MAX_RESULT_CHARS : undefined);
    }
    if (typeof durationMs === "number")
        row.durationMs = durationMs;
    const skills = normalizeSkillNames(value.loadedSkills);
    if (skills.length > 0)
        row.loadedSkills = skills;
    // Streaming counts change constantly; only the final one matters.
    if (typeof endedAt === "string") {
        if (typeof outputChars === "number")
            row.outputChars = outputChars;
        for (const key of ROW_FIGURES) {
            const figure = value[key];
            if (typeof figure === "number" && Number.isFinite(figure) && figure >= 0)
                row[key] = figure;
        }
    }
    return row;
}
/** Stored data is re-validated: the result is served through a closed output schema. */
function storedDecision(value) {
    if (!isRecord(value))
        return undefined;
    const { projectId, path, title, updatedAt, excerpt, hasRecommendation, truncated, mediaPaths } = value;
    if (typeof path !== "string" || typeof updatedAt !== "string" || typeof excerpt !== "string")
        return undefined;
    const media = Array.isArray(mediaPaths) ? mediaPaths.filter((item) => typeof item === "string").slice(0, 6) : [];
    return {
        ...(typeof projectId === "string" ? { projectId } : {}),
        path: path.slice(0, 1024),
        ...(typeof title === "string" ? { title: title.slice(0, 160) } : {}),
        updatedAt,
        excerpt: excerpt.slice(0, 4000),
        hasRecommendation: hasRecommendation === true,
        ...(truncated === true ? { truncated: true } : {}),
        ...(media.length > 0 ? { mediaPaths: media } : {}),
    };
}
function storedCouncil(value) {
    if (!isRecord(value))
        return undefined;
    const { id, projectId, startedAt, assignedAt, critiqued, decisionHash, seatSnapshots } = value;
    if (typeof id !== "string" || typeof startedAt !== "string" || !Number.isFinite(assignedAt))
        return undefined;
    const decision = storedDecision(value.decision);
    const rows = (Array.isArray(seatSnapshots) ? seatSnapshots : []).slice(0, MAX_SEATS).flatMap((entry) => {
        const row = seatRow(entry);
        if (!row || row.councilId !== id)
            return [];
        // A seat cannot be observed across a restart, so an open one is closed as interrupted.
        return row.endedAt ? [row] : [{ ...row, status: "interrupted", endedAt: row.startedAt ?? startedAt }];
    });
    return {
        id,
        ...(typeof projectId === "string" ? { projectId } : {}),
        startedAt,
        assignedAt: assignedAt,
        critiqued: critiqued === true,
        ...(decision ? { decision } : {}),
        ...(decision && typeof decisionHash === "string" ? { decisionHash } : {}),
        seatIds: rows.map((row) => row.id),
        seatSnapshots: rows,
    };
}
/** Puts stored councils before the live ones; a live council wins over its stored copy. */
function mergeStored(councils, value) {
    const live = new Set(councils.map((council) => council.id));
    const stored = (Array.isArray(value) ? value.slice(-MAX_COUNCILS) : []).flatMap((entry) => {
        const council = storedCouncil(entry);
        return council && !live.has(council.id) ? [council] : [];
    });
    councils.unshift(...stored);
    for (const projectId of new Set(councils.map((council) => council.projectId)))
        trimCouncils(councils, projectId);
}
/** Loads a session's stored councils once; a failed read is retried by the next call. */
export function hydrateCouncils(effortState, sessionID) {
    const state = effortState;
    if (!sessionID || !state.readStorage)
        return Promise.resolve();
    const sync = syncOf(effortState, sessionID);
    sync.hydration ??= state.readStorage(councilStorageKey(sessionID)).then((read) => {
        // The session was cleared or evicted while reading.
        if (syncs.get(effortState)?.get(sessionID) !== sync)
            return;
        if (!read) {
            sync.hydration = undefined;
            return;
        }
        if (read.value !== undefined)
            mergeStored(councilsOf(effortState, sessionID), read.value);
        sync.loaded = true;
    });
    return sync.hydration;
}
/** Queues one write; changes made before it runs share it. */
function persist(effortState, sessionID) {
    const state = effortState;
    if (!state.writeStorage)
        return;
    const sync = syncOf(effortState, sessionID);
    if (sync.queued)
        return;
    sync.queued = true;
    sync.tail = sync.tail
        .then(async () => {
        await hydrateCouncils(effortState, sessionID);
        sync.queued = false;
        const councils = getCouncils(effortState, sessionID);
        if (!sync.loaded || syncs.get(effortState)?.get(sessionID) !== sync || councils.length === 0)
            return;
        const serialized = JSON.stringify(councils);
        if (serialized === sync.written)
            return;
        await state.writeStorage(councilStorageKey(sessionID), JSON.parse(serialized));
        sync.written = serialized;
    })
        .catch(() => {
        // Persistence is best-effort; the next change writes again.
        sync.queued = false;
    });
}
/** Resolves once the queued writes of a session have finished. */
export function flushCouncils(effortState, sessionID) {
    return syncs.get(effortState)?.get(sessionID)?.tail ?? Promise.resolve();
}
/** Forgets a session in memory; await the result before removing its storage key. */
export function clearCouncils(effortState, sessionID) {
    const pending = flushCouncils(effortState, sessionID);
    syncs.get(effortState)?.delete(sessionID);
    stores.get(effortState)?.delete(sessionID);
    return pending;
}
/** Keeps the stored copy of a seat row current. */
export function noteSeatRow(effortState, sessionID, detail) {
    const council = stores.get(effortState)?.get(sessionID)?.find((entry) => entry.id === detail.councilId);
    const row = council && seatRow(detail);
    if (!row)
        return;
    const rows = [...(council.seatSnapshots ?? [])];
    const at = rows.findIndex((entry) => entry.id === row.id);
    if (at < 0)
        rows.unshift(row);
    else
        rows[at] = row;
    council.seatSnapshots = rows.slice(0, MAX_SEATS);
    council.seatIds = council.seatSnapshots.map((entry) => entry.id);
    persist(effortState, sessionID);
}
export function rememberCouncilDecision(effortState, sessionID, councilId, decision, decisionHash) {
    const council = stores.get(effortState)?.get(sessionID)?.find((entry) => entry.id === councilId);
    if (!council)
        return;
    council.decision = decision;
    council.decisionHash = decisionHash;
    persist(effortState, sessionID);
}
/** The one project the assignment names; undefined when it names none or several. */
function projectIdOf(prompt) {
    const refs = findProjectReferences(prompt);
    // An absolute spelling of a campaign also named by its channel is not a second campaign.
    const qualified = new Set(refs.filter((ref) => ref.channel !== undefined).map((ref) => ref.slug));
    const ids = new Set(refs.filter((ref) => !ref.unanchored || !qualified.has(ref.slug)).map((ref) => ref.id));
    return ids.size === 1 ? [...ids][0] : undefined;
}
function seatRows(effortState, sessionID, council) {
    const state = effortState;
    const live = (state.getWorkerHistory?.(sessionID) ?? []).filter((row) => row.councilId === council.id);
    const seen = new Set(live.map((row) => row.id));
    return [...live, ...(council.seatSnapshots ?? []).filter((row) => !seen.has(row.id))];
}
/** Background seats have no excerpt, only their output size. */
function hasResult(row) {
    return row.status === "completed" && Boolean(row.resultExcerpt || (row.outputChars ?? 0) > 0);
}
function isIdle(council, rows, now) {
    if (rows.some((row) => !row.endedAt))
        return false;
    const ends = rows.map((row) => Date.parse(row.endedAt)).filter(Number.isFinite);
    return now - (ends.length > 0 ? Math.max(...ends) : council.assignedAt) > IDLE_MS;
}
/** Whether a seat begins another meeting instead of joining `council`. */
function startsNewCouncil(council, rows, round, modelRef, now) {
    if (round === "critique") {
        // A draft decision still gets its critique; a later review of a settled one does not reopen it.
        return (rows.some((row) => row.seatRound === "critique" && hasResult(row)) ||
            (council.decision !== undefined && isIdle(council, rows, now)));
    }
    if (council.critiqued)
        return true;
    const key = modelRef ? bareModelKey(modelRef) : undefined;
    const own = rows.filter((row) => row.model !== undefined && bareModelKey(row.model) === key);
    const delivered = own.some(hasResult);
    const idle = isIdle(council, rows, now);
    // A draft decision must not split a meeting still in progress: a late sibling or a retry joins it.
    if (!delivered && (rows.some((row) => !row.endedAt) || (own.length > 0 && !idle)))
        return false;
    return council.decision !== undefined || delivered || idle;
}
/** Returns the council a new seat belongs to. Synchronous, so parallel seats share it. */
export function assignCouncil(effortState, sessionID, seat, modelRef, prompt, now = Date.now()) {
    const councils = councilsOf(effortState, sessionID);
    const projectId = projectIdOf(prompt);
    let council = projectId
        ? councils.findLast((entry) => entry.projectId === undefined || entry.projectId === projectId)
        : councils.at(-1);
    if (!council || startsNewCouncil(council, seatRows(effortState, sessionID, council), seat.round, modelRef, now)) {
        council = { id: `council-${randomUUID()}`, startedAt: new Date(now).toISOString(), assignedAt: now, critiqued: false };
        councils.push(council);
    }
    council.assignedAt = now;
    if (seat.round === "critique")
        council.critiqued = true;
    if (projectId)
        council.projectId = projectId;
    trimCouncils(councils, council.projectId);
    persist(effortState, sessionID);
    return council.id;
}
/** Drops the oldest councils: per project first, so one busy project cannot evict the others. */
function trimCouncils(councils, projectId) {
    const own = councils.filter((entry) => entry.projectId === projectId);
    for (const extra of own.slice(0, Math.max(0, own.length - MAX_PROJECT_COUNCILS))) {
        councils.splice(councils.indexOf(extra), 1);
    }
    councils.splice(0, Math.max(0, councils.length - MAX_COUNCILS));
}
//# sourceMappingURL=creative-lab-council.js.map