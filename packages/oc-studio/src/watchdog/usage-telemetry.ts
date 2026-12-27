/** Layer 1: bounded per-session token, cost, TTFT and TPS collector. */
import { formatModelRef } from "../variants.js";
import { isRecord, nonEmpty } from "./util.js";

export const MAX_USAGE_SESSIONS = 200;
const MIN_STREAM_MS = 50;

export interface SessionUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  stepCount: number;
  lastTtftMs?: number;
  avgTtftMs?: number;
  lastTps?: number;
  avgTps?: number;
  lastModel?: string;
  updatedAt: number;
}

type Totals = Pick<
  SessionUsage,
  "inputTokens" | "outputTokens" | "reasoningTokens" | "cacheReadTokens" | "cacheWriteTokens" | "costUsd"
>;

interface StepTiming {
  messageID: string | undefined;
  startedAt: number | undefined;
  firstTokenAt?: number;
  streamedAt?: number;
  ended?: boolean;
}

interface Entry {
  summed: Totals;
  /** Host-reported session totals; authoritative once seen. */
  cumulative?: Totals;
  step?: StepTiming;
  stepCount: number;
  ttft: { last?: number; sum: number; count: number };
  tps: { last?: number; sum: number; count: number };
  lastModel?: string;
  updatedAt: number;
}

export function isUsageEvent(type: string): boolean {
  return (
    type === "session.step.started" ||
    type === "session.step.first-token" ||
    type === "session.step.streamed" ||
    type === "session.step.ended" ||
    type === "session.step.failed" ||
    type === "session.usage.updated"
  );
}

function amount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function totalsOf(data: Record<string, unknown>): Totals {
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

function modelOf(data: Record<string, unknown>): string | undefined {
  if (!isRecord(data.model)) return undefined;
  const providerID = nonEmpty(data.model.providerID);
  const id = nonEmpty(data.model.id);
  if (!providerID || !id) return undefined;
  const ref = formatModelRef(providerID, id, nonEmpty(data.model.variant));
  return ref.replace(/[\p{Cc}\p{Cf}\s;]/gu, "").slice(0, 160);
}

function newEntry(): Entry {
  return {
    summed: totalsOf({}),
    stepCount: 0,
    ttft: { sum: 0, count: 0 },
    tps: { sum: 0, count: 0 },
    updatedAt: 0,
  };
}

function sample(metric: Entry["ttft"], value: number): void {
  metric.last = value;
  metric.sum += value;
  metric.count += 1;
}

export class UsageTelemetry {
  private readonly sessions = new Map<string, Entry>();

  ingest(type: string, sessionID: string, data: Record<string, unknown>, at: number): void {
    if (!isUsageEvent(type)) return;
    // A failed step counts only when the host billed it.
    if (type === "session.step.failed" && !isRecord(data.tokens) && !amount(data.cost)) return;
    const entry = this.sessions.get(sessionID) ?? newEntry();
    this.sessions.delete(sessionID);
    this.sessions.set(sessionID, entry);
    if (this.sessions.size > MAX_USAGE_SESSIONS) {
      this.sessions.delete(this.sessions.keys().next().value!);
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
      if (entry.step && entry.step.messageID === messageID && entry.step.startedAt === startedAt) return;
      entry.step = { messageID, startedAt };
      return;
    }
    const step = entry.step?.messageID === messageID ? entry.step : undefined;
    if (type === "session.step.first-token") {
      if (!step || step.firstTokenAt !== undefined) return;
      step.firstTokenAt = at;
      if (step.startedAt !== undefined && at >= step.startedAt) sample(entry.ttft, at - step.startedAt);
      return;
    }
    if (type === "session.step.streamed") {
      if (step) step.streamedAt ??= at;
      return;
    }
    if (step?.ended) return;
    const totals = totalsOf(data);
    for (const key of Object.keys(totals) as Array<keyof Totals>) entry.summed[key] += totals[key];
    entry.stepCount += 1;
    if (!step) {
      entry.step = { messageID, startedAt: undefined, ended: true };
      return;
    }
    step.ended = true;
    if (step.firstTokenAt === undefined || step.streamedAt === undefined) return;
    const duration = step.streamedAt - step.firstTokenAt;
    const generated = totals.outputTokens + totals.reasoningTokens;
    if (duration >= MIN_STREAM_MS && generated > 0) sample(entry.tps, generated / (duration / 1_000));
  }

  get(sessionID: string): SessionUsage | undefined {
    const entry = this.sessions.get(sessionID);
    if (!entry) return undefined;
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

  forget(sessionID: string): void {
    this.sessions.delete(sessionID);
  }

  clear(): void {
    this.sessions.clear();
  }
}
