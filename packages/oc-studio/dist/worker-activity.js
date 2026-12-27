import { randomUUID } from "node:crypto";
import { collapseShadowRows } from "./delegation-workers-model.js";
import { normalizeSkillNames } from "./skill-names.js";
const USAGE_FIELDS = [
    "inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens",
    "costUsd", "ttftMs", "tps",
];
/** Costs and rates are fractional, so these are not rounded like the counts. */
function usageFields(input) {
    const kept = {};
    for (const key of USAGE_FIELDS) {
        const value = input[key];
        if (typeof value === "number" && Number.isFinite(value) && value >= 0)
            kept[key] = value;
    }
    return kept;
}
/** Maximum activity entries retained per session (newest first). */
export const MAX_ACTIVITY_ENTRIES = 100;
/** Maximum worker history records retained per session (newest first). */
export const MAX_WORKER_HISTORY_ENTRIES = 30;
const PROTECTED_COUNCILS = 3;
const MAX_EXTRA_SEAT_ENTRIES = 24;
const ACTIVITY_KINDS = new Set([
    "delegation",
    "preview",
    "export",
    "effort",
    "tool",
    "qa",
    "fallback",
    "compaction",
    "retry",
]);
const MAX_FIELD_CHARS = 200;
const MAX_EXCERPT_CHARS = 2_000;
/** Host and storage strings reach the GUI, so they are stripped of control characters and capped. */
function nonEmpty(value, max = MAX_FIELD_CHARS, multiline = false) {
    if (typeof value !== "string")
        return undefined;
    const clean = value
        .slice(0, max * 2)
        .replace(/[\p{Cc}\p{Cf}]/gu, (char) => multiline && (char === "\n" || char === "\t") ? char : /\p{Cf}/u.test(char) ? "" : " ")
        .trim()
        .slice(0, max);
    return clean.length > 0 ? clean : undefined;
}
function normalizeDuration(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : undefined;
}
function normalizeCount(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? Math.round(value)
        : undefined;
}
function durationBetween(startedAt, endedAt) {
    if (!startedAt || !endedAt)
        return undefined;
    const start = Date.parse(startedAt);
    const end = Date.parse(endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end))
        return undefined;
    return Math.max(0, Math.round(end - start));
}
function normalizeWorkerDetail(input) {
    if (!input || typeof input !== "object")
        return undefined;
    const id = nonEmpty(input.id);
    if (!id)
        return undefined;
    const roleId = nonEmpty(input.roleId) ?? id;
    const childSessionID = nonEmpty(input.childSessionID);
    const startedAt = nonEmpty(input.startedAt);
    const taskSummary = nonEmpty(input.taskSummary);
    const endedAt = nonEmpty(input.endedAt);
    const durationMs = normalizeDuration(input.durationMs);
    const model = nonEmpty(input.model);
    const variant = nonEmpty(input.variant);
    const effort = nonEmpty(input.effort);
    const parentId = nonEmpty(input.parentId);
    const phase = nonEmpty(input.phase);
    const health = nonEmpty(input.health);
    const stallReason = nonEmpty(input.stallReason);
    const reasoningChars = normalizeCount(input.reasoningChars);
    const outputChars = normalizeCount(input.outputChars);
    const toolCount = normalizeCount(input.toolCount);
    const lastTool = nonEmpty(input.lastTool);
    const lastEventAt = nonEmpty(input.lastEventAt);
    const loadedSkills = normalizeSkillNames(input.loadedSkills);
    const failureClass = nonEmpty(input.failureClass);
    const seatLabel = nonEmpty(input.seatLabel);
    const seatRound = nonEmpty(input.seatRound);
    const seatLens = nonEmpty(input.seatLens);
    const councilId = nonEmpty(input.councilId);
    const status = nonEmpty(input.status) ?? "running";
    const resultExcerpt = status === "completed" ? nonEmpty(input.resultExcerpt, MAX_EXCERPT_CHARS, true) : undefined;
    const waits = status === "running" || status === "stalled";
    const retryUntil = waits ? normalizeCount(input.retryUntil) : undefined;
    return {
        id,
        roleId,
        label: nonEmpty(input.label) ?? roleId,
        status,
        ...(childSessionID ? { childSessionID } : {}),
        ...(startedAt ? { startedAt } : {}),
        ...(taskSummary ? { taskSummary } : {}),
        ...(endedAt ? { endedAt } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(model ? { model } : {}),
        ...(variant ? { variant } : {}),
        ...(effort ? { effort } : {}),
        ...(parentId ? { parentId } : {}),
        ...(phase ? { phase } : {}),
        ...(health ? { health } : {}),
        ...(stallReason ? { stallReason } : {}),
        ...(reasoningChars !== undefined ? { reasoningChars } : {}),
        ...(outputChars !== undefined ? { outputChars } : {}),
        ...(toolCount !== undefined ? { toolCount } : {}),
        ...(lastTool ? { lastTool } : {}),
        ...(loadedSkills.length > 0 ? { loadedSkills } : {}),
        ...(lastEventAt ? { lastEventAt } : {}),
        ...(failureClass ? { failureClass } : {}),
        ...(seatLabel ? { seatLabel } : {}),
        ...(seatRound ? { seatRound } : {}),
        ...(seatLens ? { seatLens } : {}),
        ...(councilId ? { councilId } : {}),
        ...(resultExcerpt ? { resultExcerpt } : {}),
        ...usageFields(input),
        ...(retryUntil !== undefined ? { retryUntil } : {}),
    };
}
function normalizeActivity(input) {
    if (!input || typeof input !== "object")
        return undefined;
    const kind = nonEmpty(input.kind);
    if (!kind || !ACTIVITY_KINDS.has(kind))
        return undefined;
    const path = nonEmpty(input.path);
    const roleId = nonEmpty(input.roleId);
    const workerId = nonEmpty(input.workerId);
    const status = nonEmpty(input.status);
    const failureClass = nonEmpty(input.failureClass);
    return {
        id: nonEmpty(input.id) ?? randomUUID(),
        kind: kind,
        label: nonEmpty(input.label) ?? kind,
        ...(path ? { path } : {}),
        ...(roleId ? { roleId } : {}),
        ...(workerId ? { workerId } : {}),
        ...(status ? { status } : {}),
        ...(failureClass ? { failureClass } : {}),
        timestamp: nonEmpty(input.timestamp) ?? new Date().toISOString(),
    };
}
function mergePatch(base, patch) {
    const merged = { ...base };
    if (patch && typeof patch === "object") {
        for (const [key, value] of Object.entries(patch)) {
            if (value !== undefined)
                merged[key] = value;
        }
    }
    return merged;
}
/** The newest entries, plus older seats of the latest councils so their meetings stay whole. */
function capHistory(rows) {
    const entries = collapseShadowRows(rows);
    if (entries.length <= MAX_WORKER_HISTORY_ENTRIES)
        return entries;
    const latestSeat = new Map();
    for (const { councilId, startedAt = "" } of entries) {
        if (councilId && startedAt >= (latestSeat.get(councilId) ?? ""))
            latestSeat.set(councilId, startedAt);
    }
    const protectedIds = new Set([...latestSeat]
        .sort((a, b) => b[1].localeCompare(a[1]))
        .slice(0, PROTECTED_COUNCILS)
        .map(([id]) => id));
    let extra = 0;
    return entries.filter((entry, index) => {
        if (index < MAX_WORKER_HISTORY_ENTRIES)
            return true;
        if (!entry.councilId || !protectedIds.has(entry.councilId) || extra >= MAX_EXTRA_SEAT_ENTRIES)
            return false;
        extra += 1;
        return true;
    });
}
/** The foreground receipt and the watchdog both report a produced file. */
function sameExport(a, b) {
    return a.kind === "export" && !!a.path && b.kind === "export" && b.path === a.path && b.roleId === a.roleId;
}
/** One run can be reported twice; a new run of the role or a brand-guardian pass separates advisories. */
function withoutRepeatedAdvisories(entries) {
    let kept = [];
    /** A provisional `role:child` key names no particular call. */
    const callOf = ({ workerId }) => (/^[^:]+:ses_[^:]+$/.test(workerId ?? "") ? undefined : workerId);
    return entries.filter((entry) => {
        if (entry.kind !== "qa") {
            const runStarted = entry.kind === "delegation" && entry.status === "running";
            kept = kept.filter((qa) => entry.roleId !== "brand-guardian" && !(runStarted && entry.roleId === qa.roleId));
            return true;
        }
        if (entry.status !== "pending")
            return true;
        const repeated = kept.some((qa) => qa.roleId === entry.roleId && qa.label === entry.label &&
            (!callOf(qa) || !callOf(entry) || callOf(qa) === callOf(entry)));
        if (!repeated)
            kept.push(entry);
        return !repeated;
    });
}
/** Stored rows count as older; one still open there lost its worker, so it is closed. */
export function mergeSessionRecords(current, stored) {
    const saved = (stored && typeof stored === "object" ? stored : {});
    // Cut before normalizing, so an oversized record is never materialized.
    const rows = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
    const known = new Set(current.history.map((row) => row.id));
    const maxHistory = MAX_WORKER_HISTORY_ENTRIES + MAX_EXTRA_SEAT_ENTRIES;
    const history = rows(saved.history, maxHistory).flatMap((row) => {
        const detail = normalizeWorkerDetail(row);
        if (!detail || known.has(detail.id))
            return [];
        const open = detail.status === "running" || detail.status === "stalled";
        return [open ? normalizeWorkerDetail({ ...detail, status: "cancelled" }) : detail];
    });
    const activity = rows(saved.activity, MAX_ACTIVITY_ENTRIES).flatMap((row) => {
        const entry = normalizeActivity(row);
        return entry && !current.activity.some((old) => old.id === entry.id || sameExport(entry, old)) ? [entry] : [];
    });
    return {
        history: capHistory([...current.history, ...history]),
        activity: withoutRepeatedAdvisories([...current.activity, ...activity]).slice(0, MAX_ACTIVITY_ENTRIES),
    };
}
/**
 * Bounded per-session worker detail, history and activity tracking. Worker
 * details are keyed by worker id; activity and worker history are newest first
 * and capped per session.
 */
export class WorkerActivityTracker {
    details = new Map();
    activity = new Map();
    history = new Map();
    recordHistory(sessionID, detail) {
        const current = this.history.get(sessionID) ?? [];
        const next = capHistory([detail, ...current.filter((entry) => entry.id !== detail.id)]);
        this.history.set(sessionID, next.map((entry) => ({ ...entry })));
    }
    upsertDetail(sessionID, input) {
        const detail = normalizeWorkerDetail(input);
        if (!detail)
            return this.getDetails(sessionID);
        let session = this.details.get(sessionID);
        if (!session) {
            session = new Map();
            this.details.set(sessionID, session);
        }
        session.set(detail.id, detail);
        this.recordHistory(sessionID, detail);
        return this.getDetails(sessionID);
    }
    removeDetail(sessionID, workerID, patch) {
        const id = nonEmpty(workerID);
        const session = this.details.get(sessionID);
        const existing = id ? session?.get(id) : undefined;
        if (id && session) {
            session.delete(id);
            if (session.size === 0)
                this.details.delete(sessionID);
        }
        if (id) {
            const past = this.history.get(sessionID)?.find((entry) => entry.id === id);
            if (existing || past) {
                const base = existing ??
                    past ?? {
                    id,
                    roleId: id,
                    label: id,
                    status: "running",
                };
                const merged = mergePatch(base, patch);
                const endedAt = nonEmpty(patch?.endedAt) ?? nonEmpty(base.endedAt) ?? new Date().toISOString();
                const status = nonEmpty(patch?.status) ??
                    (base.status && base.status !== "running" ? base.status : "completed");
                const durationMs = normalizeDuration(patch?.durationMs) ??
                    base.durationMs ??
                    durationBetween(base.startedAt, endedAt);
                const completed = normalizeWorkerDetail({
                    ...merged,
                    id,
                    status,
                    endedAt,
                    ...(durationMs !== undefined ? { durationMs } : {}),
                });
                if (completed)
                    this.recordHistory(sessionID, completed);
            }
        }
        return this.getDetails(sessionID);
    }
    getDetails(sessionID) {
        const session = this.details.get(sessionID);
        return session ? [...session.values()].map((detail) => ({ ...detail })) : [];
    }
    detailSessionIDs() {
        return [...this.details.keys()];
    }
    getWorkerHistory(sessionID) {
        return [...(this.history.get(sessionID) ?? [])].map((detail) => ({ ...detail }));
    }
    record(sessionID, input) {
        const entry = normalizeActivity(input);
        if (!entry)
            return this.getActivity(sessionID);
        const older = (this.activity.get(sessionID) ?? []).filter((old) => !sameExport(entry, old));
        const next = withoutRepeatedAdvisories([entry, ...older]).slice(0, MAX_ACTIVITY_ENTRIES);
        this.activity.set(sessionID, next);
        return [...next];
    }
    getActivity(sessionID) {
        return [...(this.activity.get(sessionID) ?? [])];
    }
    records(sessionID) {
        const history = this.getWorkerHistory(sessionID);
        const activity = this.getActivity(sessionID);
        return history.length || activity.length ? { history, activity } : undefined;
    }
    restore(sessionID, stored) {
        const merged = mergeSessionRecords(this.records(sessionID) ?? { history: [], activity: [] }, stored);
        if (merged.history.length)
            this.history.set(sessionID, merged.history);
        if (merged.activity.length)
            this.activity.set(sessionID, merged.activity);
    }
    clearDetails(sessionID) {
        this.details.delete(sessionID);
    }
    clearSession(sessionID) {
        this.details.delete(sessionID);
        this.activity.delete(sessionID);
        this.history.delete(sessionID);
    }
}
//# sourceMappingURL=worker-activity.js.map