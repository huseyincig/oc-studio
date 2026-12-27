/** Layer 1: bounded per-session token, cost, TTFT and TPS collector. */
import { formatModelRef } from "../variants.js";
import { isRecord, nonEmpty } from "./util.js";
export const MAX_USAGE_SESSIONS = 200;
const MIN_STREAM_MS = 50;
export function isUsageEvent(type) {
    return (type === "session.step.started" ||
        type === "session.step.first-token" ||
        type === "session.step.streamed" ||
        type === "session.step.ended" ||
        type === "session.step.failed" ||
        type === "session.usage.updated");
}
function amount(value) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}
function totalsOf(data) {
    const tokens = isRecord(data.tokens) ? data.tokens : {};
    const cache = isRecord(tokens.cache) ? tokens.cache : {};
    return {
        inputTokens: amount(tokens.input),
        outputTokens: amount(tokens.output),
        reasoningTokens: amount(tokens.reasoning),
        cacheReadTokens: amount(cache.read),
        cacheWriteTokens: amount(cache.write),
        costUsd: amount(data.cost),
    };
}
function modelOf(data) {
    if (!isRecord(data.model))
        return undefined;
    const providerID = nonEmpty(data.model.providerID);
    const id = nonEmpty(data.model.id);
    if (!providerID || !id)
        return undefined;
    const ref = formatModelRef(providerID, id, nonEmpty(data.model.variant));
    return ref.replace(/[\p{Cc}\p{Cf}\s;]/gu, "").slice(0, 160);
}
function newEntry() {
    return {
        summed: totalsOf({}),
        stepCount: 0,
        ttft: { sum: 0, count: 0 },
        tps: { sum: 0, count: 0 },
        updatedAt: 0,
    };
}
function sample(metric, value) {
    metric.last = value;
    metric.sum += value;
    metric.count += 1;
}
export class UsageTelemetry {
    sessions = new Map();
    ingest(type, sessionID, data, at) {
        if (!isUsageEvent(type))
            return;
        // A failed step counts only when the host billed it.
        if (type === "session.step.failed" && !isRecord(data.tokens) && !amount(data.cost))
            return;
        const entry = this.sessions.get(sessionID) ?? newEntry();
        this.sessions.delete(sessionID);
        this.sessions.set(sessionID, entry);
        if (this.sessions.size > MAX_USAGE_SESSIONS) {
            this.sessions.delete(this.sessions.keys().next().value);
        }
        entry.updatedAt = at;
        if (type === "session.usage.updated") {
            entry.cumulative = totalsOf(data);
            return;
        }
        const messageID = nonEmpty(data.assistantMessageID);
        if (type === "session.step.started") {
            entry.lastModel = modelOf(data) ?? entry.lastModel;
            const startedAt = amount(data.started) || undefined;
            // A replayed start must not erase timings; a retried one has a new timestamp.
            if (entry.step && entry.step.messageID === messageID && entry.step.startedAt === startedAt)
                return;
            entry.step = { messageID, startedAt };
            return;
        }
        const step = entry.step?.messageID === messageID ? entry.step : undefined;
        if (type === "session.step.first-token") {
            if (!step || step.firstTokenAt !== undefined)
                return;
            step.firstTokenAt = at;
            if (step.startedAt !== undefined && at >= step.startedAt)
                sample(entry.ttft, at - step.startedAt);
            return;
        }
        if (type === "session.step.streamed") {
            if (step)
                step.streamedAt ??= at;
            return;
        }
        if (step?.ended)
            return;
        const totals = totalsOf(data);
        for (const key of Object.keys(totals))
            entry.summed[key] += totals[key];
        entry.stepCount += 1;
        if (!step) {
            entry.step = { messageID, startedAt: undefined, ended: true };
            return;
        }
        step.ended = true;
        if (step.firstTokenAt === undefined || step.streamedAt === undefined)
            return;
        const duration = step.streamedAt - step.firstTokenAt;
        const generated = totals.outputTokens + totals.reasoningTokens;
        if (duration >= MIN_STREAM_MS && generated > 0)
            sample(entry.tps, generated / (duration / 1_000));
    }
    get(sessionID) {
        const entry = this.sessions.get(sessionID);
        if (!entry)
            return undefined;
        const { ttft, tps } = entry;
        return {
            ...(entry.cumulative ?? entry.summed),
            stepCount: entry.stepCount,
            ...(ttft.count ? { lastTtftMs: ttft.last, avgTtftMs: ttft.sum / ttft.count } : {}),
            ...(tps.count ? { lastTps: tps.last, avgTps: tps.sum / tps.count } : {}),
            ...(entry.lastModel ? { lastModel: entry.lastModel } : {}),
            updatedAt: entry.updatedAt,
        };
    }
    forget(sessionID) {
        this.sessions.delete(sessionID);
    }
    clear() {
        this.sessions.clear();
    }
}
//# sourceMappingURL=usage-telemetry.js.map