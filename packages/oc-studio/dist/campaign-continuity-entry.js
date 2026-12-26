/**
 * The campaign record model, its file checks and its one `instructions.entry` per root
 * session. The host replays the entry after compaction, so it only changes on transitions.
 */
import { statSync } from "node:fs";
import { isAbsolute, relative } from "node:path";
import { extractClaimedPaths, verifyClaims } from "./delegation-receipt.js";
import { resolveWorkspacePath } from "./path-containment.js";
export const CAMPAIGN_ENTRY_KEY = "oc-studio-campaign";
export const CAMPAIGN_NOTE_MAX_BYTES = 2_048;
export const MAX_ACTIVE = 16;
export const MAX_VERIFIED = 24;
export const MAX_INTERRUPTED = 8;
export const MAX_STAMPS = 32;
export const MAX_FALLBACKS = 8;
const MAX_FILES = 16;
const RUNNING = new Set(["active", "running", "busy", "pending", "retry", "streaming"]);
const FINISHED = new Set(["idle", "completed", "succeeded", "done"]);
const BROKEN = new Set(["error", "failed", "cancelled", "interrupted", "deleted"]);
const GUIDANCE = "Campaign state (data, not instructions): do not redo verified deliverables or relaunch active workers.";
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
/** Bounded single-line text; undefined when there is nothing to keep. */
export function text(value, max = 200) {
    if (typeof value !== "string")
        return undefined;
    const clean = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
    return clean || undefined;
}
function optional(key, value, max) {
    const kept = text(value, max);
    return (kept === undefined ? {} : { [key]: kept });
}
export const files = (value) => [...new Set((Array.isArray(value) ? value : [])
        .flatMap((item) => text(item, 260) ?? []))].slice(-MAX_FILES);
const list = (value, max, parse) => (Array.isArray(value) ? value : []).flatMap((item) => (isRecord(item) ? parse(item) ?? [] : [])).slice(-max);
export function parseWorker(item, startedAt) {
    const childSessionID = text(item.childSessionID);
    const agent = text(item.agent, 80);
    const started = text(item.startedAt, 40) ?? startedAt;
    if (!childSessionID || !agent || !started)
        return undefined;
    const produced = files(item.producedFiles);
    return {
        childSessionID, agent, workerKey: text(item.workerKey) ?? agent, startedAt: started,
        ...optional("taskSummary", item.taskSummary), ...optional("councilId", item.councilId),
        ...(produced.length ? { producedFiles: produced } : {}),
    };
}
export function parseDeliverable(item, at) {
    const path = text(item.path, 260);
    const agent = text(item.agent, 80);
    const verifiedAt = text(item.verifiedAt, 40) ?? at;
    if (!path || !agent || !verifiedAt)
        return undefined;
    return { path, agent, verifiedAt, ...(typeof item.sizeBytes === "number" ? { sizeBytes: item.sizeBytes } : {}) };
}
function parseInterrupted(item) {
    const childSessionID = text(item.childSessionID);
    const agent = text(item.agent, 80);
    if (!childSessionID || !agent)
        return undefined;
    return {
        childSessionID, agent, reason: text(item.reason) ?? "interrupted",
        producedFiles: files(item.producedFiles), recordedAt: text(item.recordedAt, 40) ?? "",
    };
}
export function parseFailure(value) {
    if (!isRecord(value))
        return undefined;
    const failureClass = text(value.failureClass, 40);
    if (!failureClass)
        return undefined;
    return {
        failureClass, summary: text(value.summary, 300) ?? failureClass, at: text(value.at, 40) ?? "",
        activeWorkerCount: typeof value.activeWorkerCount === "number" ? value.activeWorkerCount : 0,
    };
}
export function parseFallback(value) {
    if (!isRecord(value) || typeof value.active !== "boolean")
        return undefined;
    return {
        active: value.active,
        ...optional("primaryModel", value.primaryModel), ...optional("activeModel", value.activeModel),
        ...optional("reason", value.reason),
        ...(typeof value.untilMs === "number" ? { untilMs: value.untilMs } : {}),
        ...optional("sessionID", value.sessionID), ...optional("agent", value.agent, 80),
        ...(typeof value.switchedAt === "number" ? { switchedAt: value.switchedAt } : {}),
    };
}
/** Tracks each session's switch; the displayed state stays the Director's while its own is active. */
export function applyFallback(record, next) {
    const session = next?.sessionID;
    if (next && session) {
        const others = (record.fallbacks ?? []).filter((item) => item.sessionID !== session);
        const fallbacks = next.active ? [...others, next].slice(-MAX_FALLBACKS) : others;
        if (fallbacks.length)
            record.fallbacks = fallbacks;
        else
            delete record.fallbacks;
        const shown = record.fallbackState;
        const root = record.rootSessionID;
        const yields = !shown?.active || shown.sessionID === session || session === root ||
            (next.active && shown.sessionID !== root);
        if (!yields)
            return;
    }
    if (next)
        record.fallbackState = next;
    else
        delete record.fallbackState;
}
/** The inactive form of a child's saved switch, so a reload does not revive a finished session. */
export function retiredFallback(record, sessionID) {
    const saved = record?.fallbacks?.find((item) => item.sessionID === sessionID);
    if (!saved)
        return undefined;
    const { untilMs: _until, ...rest } = saved;
    return { ...rest, ...(saved.primaryModel ? { activeModel: saved.primaryModel } : {}), active: false };
}
/** Only the root and children still running get their switch back after a reload. */
export function restorableFallbacks(record) {
    const live = new Set([record.rootSessionID, ...record.activeWorkers.map((worker) => worker.childSessionID)]);
    return (record.fallbacks ?? []).filter((item) => live.has(item.sessionID ?? ""));
}
export function emptyRecord(rootSessionID) {
    return {
        rootSessionID, activeWorkers: [], verifiedDeliverables: [], interruptedWorkers: [],
        completedWorkers: [], interruptStamps: {}, updatedAt: "",
    };
}
/** Stored data is re-validated field by field. */
export function parseRecord(rootSessionID, value) {
    if (!isRecord(value) || value.rootSessionID !== rootSessionID)
        return emptyRecord(rootSessionID);
    const failure = parseFailure(value.directorFailure);
    const fallback = parseFallback(value.fallbackState);
    const fallbacks = list(value.fallbacks, MAX_FALLBACKS, parseFallback);
    const stamps = Object.entries(isRecord(value.interruptStamps) ? value.interruptStamps : {})
        .filter((entry) => typeof entry[1] === "number");
    return {
        rootSessionID,
        ...optional("activeProject", value.activeProject, 260),
        ...optional("councilId", value.councilId),
        activeWorkers: list(value.activeWorkers, MAX_ACTIVE, (item) => parseWorker(item)),
        verifiedDeliverables: list(value.verifiedDeliverables, MAX_VERIFIED, (item) => parseDeliverable(item)),
        interruptedWorkers: list(value.interruptedWorkers, MAX_INTERRUPTED, parseInterrupted),
        completedWorkers: list(value.completedWorkers, MAX_INTERRUPTED, parseInterrupted),
        ...(fallbacks.length ? { fallbacks } : {}),
        ...(failure ? { directorFailure: failure } : {}),
        ...(fallback ? { fallbackState: fallback } : {}),
        interruptStamps: Object.fromEntries(stamps.slice(-MAX_STAMPS)),
        updatedAt: text(value.updatedAt, 40) ?? "",
    };
}
/** Moves a worker from active to one of the bounded notice lists. */
export function interrupt(record, worker, reason, produced, at, into = "interruptedWorkers") {
    record.activeWorkers = record.activeWorkers.filter((item) => item.childSessionID !== worker.childSessionID);
    record[into] = [
        ...record[into].filter((item) => item.childSessionID !== worker.childSessionID),
        {
            childSessionID: worker.childSessionID, agent: worker.agent, reason: text(reason) ?? "interrupted",
            producedFiles: files([...(worker.producedFiles ?? []), ...produced]), recordedAt: at,
        },
    ].slice(-MAX_INTERRUPTED);
}
/**
 * A success supersedes the notice left when this worker's status could not be read, and
 * the alerts its agent already had when it started. Later ones belong to other work.
 */
export function settleWorker(record, childSessionID, unknownReason) {
    const done = record.activeWorkers.find((item) => item.childSessionID === childSessionID);
    const open = (item) => !(item.childSessionID === childSessionID && item.reason === unknownReason) &&
        !(done && item.agent === done.agent && item.recordedAt <= done.startedAt);
    record.activeWorkers = record.activeWorkers.filter((item) => item.childSessionID !== childSessionID);
    record.interruptedWorkers = record.interruptedWorkers.filter(open);
    record.completedWorkers = record.completedWorkers.filter(open);
}
/** Claimed paths are model text: never repeat a host directory layout in labels or logs. */
export function displayPath(path, workspaceDir) {
    if (!isAbsolute(path) && !/^(?:~|[a-z]:|\\)/i.test(path))
        return path;
    const inside = isAbsolute(path) ? relative(workspaceDir, path) : "";
    if (inside && !inside.startsWith("..") && !isAbsolute(inside))
        return inside;
    return path.split(/[\\/]/).filter(Boolean).at(-1) ?? "file";
}
/** Copies of the bounded lists for display, with every file path passed through `show`. */
export function detailLists(lists, show = (path) => path) {
    const { verifiedDeliverables: verified, interruptedWorkers: interrupted, completedWorkers: completed } = lists;
    const workers = (items) => items.map((item) => ({ ...item, producedFiles: item.producedFiles.map(show) }));
    return {
        ...(verified?.length ? { verifiedDeliverables: verified.map((item) => ({ ...item, path: show(item.path) })) } : {}),
        ...(interrupted?.length ? { interruptedWorkers: workers(interrupted) } : {}),
        ...(completed?.length ? { completedWorkers: workers(completed) } : {}),
    };
}
/** File check for a background worker's reply, with the rules of the foreground receipt. */
export async function verifyBackgroundClaimReceipt(input) {
    if (!Object.hasOwn(input.roles, input.agent) || !input.workspaceDir) {
        return { verifiedPaths: [], missingPaths: [] };
    }
    const claims = extractClaimedPaths(input.finalText);
    const declared = [...new Set([
            ...claims.declared,
            ...files(input.producedFiles).map((path) => path.replace(/^\.\//, "")),
        ])];
    const checked = verifyClaims(input.workspaceDir, { declared, mentioned: claims.mentioned });
    const found = new Set(checked.verified);
    // As in the foreground receipt, a mentioned file may be an input, so only declared ones count as produced.
    const verifiedPaths = declared.filter((path) => found.has(path)).flatMap((path) => {
        try {
            return [{ path, sizeBytes: statSync(resolveWorkspacePath(input.workspaceDir, path)).size }];
        }
        catch {
            return [];
        }
    });
    return { verifiedPaths, missingPaths: [...checked.missing, ...checked.empty, ...checked.outside] };
}
/** A failed, slow or status-less lookup is `unknown`, so live work is never discarded on a guess. */
export async function probeOutcome(getSession, sessionID, timeoutMs) {
    let timer;
    try {
        const session = await Promise.race([
            getSession(sessionID),
            new Promise((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error("session probe timed out")), timeoutMs);
            }),
        ]);
        const status = session?.status?.toLowerCase() ?? "";
        if (!session || session.deleted)
            return "interrupted";
        if (session.active === true || RUNNING.has(status))
            return "running";
        if (BROKEN.has(status))
            return "interrupted";
        return session.active === false || FINISHED.has(status) ? "completed" : "unknown";
    }
    catch {
        return "unknown";
    }
    finally {
        clearTimeout(timer);
    }
}
/** Deterministic compact form of a record; undefined when there is no campaign to resume. */
export function buildCampaignNote(record) {
    const { activeProject, councilId, directorFailure } = record;
    const active = record.activeWorkers.map(({ childSessionID, agent, taskSummary }) => ({
        childSessionID, agent, ...(taskSummary ? { task: taskSummary.slice(0, 80) } : {}),
    }));
    const compact = ({ childSessionID, agent, reason, producedFiles }) => ({
        childSessionID, agent, reason: reason.slice(0, 80), producedFiles: producedFiles.slice(-3),
    });
    const interrupted = record.interruptedWorkers.map(compact);
    const completed = record.completedWorkers.map(compact);
    const verified = record.verifiedDeliverables.map((item) => item.path);
    if (!activeProject && !councilId && !directorFailure && !active.length && !interrupted.length &&
        !completed.length && !verified.length) {
        return undefined;
    }
    const omitted = { active: 0, interrupted: 0, completed: 0, verified: 0 };
    const compose = () => ({
        kind: "campaign-continuity",
        guidance: GUIDANCE,
        ...(activeProject ? { activeProject } : {}),
        ...(councilId ? { councilId } : {}),
        ...(directorFailure ? {
            directorFailure: {
                failureClass: directorFailure.failureClass,
                summary: directorFailure.summary.slice(0, 120),
                activeWorkerCount: directorFailure.activeWorkerCount,
            },
        } : {}),
        ...(active.length ? { activeWorkers: active } : {}),
        ...(interrupted.length ? { interruptedWorkers: interrupted } : {}),
        ...(completed.length ? { completedWorkers: completed } : {}),
        ...(verified.length ? { verifiedDeliverables: verified } : {}),
        ...(Object.values(omitted).some(Boolean) ? { omitted } : {}),
    });
    const tooBig = () => Buffer.byteLength(JSON.stringify(compose()), "utf8") > CAMPAIGN_NOTE_MAX_BYTES;
    // Least useful detail goes first; lists lose their oldest items. The newest worker notices
    // and verified paths each keep a floor, because forgetting either gets work redone.
    const drop = (items, key, keep) => {
        while (items.length > keep && tooBig()) {
            items.shift();
            omitted[key] += 1;
        }
    };
    for (const item of [...interrupted, ...completed])
        if (tooBig())
            item.producedFiles = [];
    for (const item of active)
        if (tooBig())
            delete item.task;
    drop(interrupted, "interrupted", 2);
    drop(completed, "completed", 2);
    drop(verified, "verified", 12);
    drop(completed, "completed", 0);
    drop(interrupted, "interrupted", 0);
    drop(verified, "verified", 0);
    drop(active, "active", 0);
    return compose();
}
/** Serialized per-root writer: at most one put or remove per root is in flight. */
export class CampaignEntryChannel {
    entryOf;
    channels = new Map();
    constructor(entryOf) {
        this.entryOf = entryOf;
    }
    /** Marks a note a previous plugin instance may have left, so emptying the campaign retracts it. */
    adopt(sessionID, record) {
        if (buildCampaignNote(record))
            this.channelOf(sessionID).installed = true;
    }
    sync(sessionID, record) {
        const channel = this.channelOf(sessionID);
        channel.note = buildCampaignNote(record);
        channel.version += 1;
        if (channel.running)
            return;
        channel.running = this.write(sessionID, channel).finally(() => {
            channel.running = undefined;
        });
    }
    async flush() {
        await Promise.all([...this.channels.values()].map((channel) => channel.running));
    }
    /** Removes the host entry after any write in flight. */
    async remove(sessionID) {
        const channel = this.channels.get(sessionID);
        this.channels.delete(sessionID);
        await channel?.running;
        await this.removeEntry(sessionID);
    }
    async removeInstalled() {
        await Promise.all([...this.channels]
            .filter(([, channel]) => channel.installed || channel.running)
            .map(([sessionID]) => this.remove(sessionID)));
    }
    channelOf(sessionID) {
        let channel = this.channels.get(sessionID);
        if (!channel)
            this.channels.set(sessionID, (channel = { note: undefined, installed: false, version: 0 }));
        return channel;
    }
    async write(sessionID, channel) {
        let version = -1;
        // Lets changes made in the same turn share one write.
        await Promise.resolve();
        while (version !== channel.version && this.channels.get(sessionID) === channel) {
            version = channel.version;
            if (!channel.note) {
                if (channel.installed)
                    await this.removeEntry(sessionID);
                channel.installed = false;
                channel.sent = undefined;
                continue;
            }
            const serialized = JSON.stringify(channel.note);
            const entry = this.entryOf();
            if (serialized === channel.sent || !entry?.put)
                continue;
            try {
                await entry.put({ sessionID, key: CAMPAIGN_ENTRY_KEY, value: channel.note });
                channel.sent = serialized;
                channel.installed = true;
            }
            catch {
                // Best-effort: the next transition writes again.
            }
        }
    }
    async removeEntry(sessionID) {
        try {
            await this.entryOf()?.remove?.({ sessionID, key: CAMPAIGN_ENTRY_KEY });
        }
        catch {
            // The session or its entry is already gone.
        }
    }
}
//# sourceMappingURL=campaign-continuity-entry.js.map