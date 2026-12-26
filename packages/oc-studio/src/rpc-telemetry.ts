/** RPC schemas of worker details, session usage, model fallback and campaign continuity. */
import type { DirectorFailure, FallbackState } from "./campaign-continuity.js";
import type { SessionUsage } from "./worker-watchdog.js";

export type SessionUsageSnapshot = SessionUsage;

export interface FallbackStatus {
  active: boolean;
  primaryModel?: string;
  activeModel?: string;
  reason?: string;
  untilMs?: number;
  coolingModels?: Array<{ model: string; untilMs: number; reason?: string }>;
}

export interface CampaignContinuityStatus {
  activeProject?: string;
  councilId?: string;
  verifiedCount: number;
  interruptedCount: number;
  directorFailure?: DirectorFailure;
  fallbackState?: FallbackState;
  reconciledAt?: string;
}

const text = { type: "string" } as const;
const count = { type: "number" } as const;

export const SessionUsageSchema = {
  type: "object",
  properties: {
    inputTokens: count,
    outputTokens: count,
    reasoningTokens: count,
    cacheReadTokens: count,
    cacheWriteTokens: count,
    costUsd: count,
    stepCount: count,
    lastTtftMs: count,
    avgTtftMs: count,
    lastTps: count,
    avgTps: count,
    lastModel: text,
    updatedAt: count,
  },
  required: [
    "inputTokens",
    "outputTokens",
    "reasoningTokens",
    "cacheReadTokens",
    "cacheWriteTokens",
    "costUsd",
    "stepCount",
    "updatedAt",
  ],
  additionalProperties: false,
} as const;

const fallbackProperties = {
  active: { type: "boolean" },
  primaryModel: text,
  activeModel: text,
  reason: text,
  untilMs: count,
} as const;

export const FallbackStatusSchema = {
  type: "object",
  properties: {
    ...fallbackProperties,
    coolingModels: {
      type: "array",
      items: {
        type: "object",
        properties: { model: text, untilMs: count, reason: text },
        required: ["model", "untilMs"],
        additionalProperties: false,
      },
    },
  },
  required: ["active"],
  additionalProperties: false,
} as const;

export const CampaignContinuitySchema = {
  type: "object",
  properties: {
    activeProject: text,
    councilId: text,
    verifiedCount: count,
    interruptedCount: count,
    directorFailure: {
      type: "object",
      properties: { failureClass: text, summary: text, at: text, activeWorkerCount: count },
      required: ["failureClass", "summary", "at", "activeWorkerCount"],
      additionalProperties: false,
    },
    fallbackState: {
      type: "object",
      properties: fallbackProperties,
      required: ["active"],
      additionalProperties: false,
    },
    reconciledAt: text,
  },
  required: ["verifiedCount", "interruptedCount"],
  additionalProperties: false,
} as const;

export const workerDetailSchema = {
  type: "object",
  properties: {
    id: text,
    roleId: text,
    label: text,
    status: text,
    childSessionID: text,
    startedAt: text,
    taskSummary: text,
    endedAt: text,
    durationMs: count,
    model: text,
    variant: text,
    effort: text,
    parentId: text,
    phase: text,
    health: text,
    stallReason: text,
    reasoningChars: count,
    outputChars: count,
    toolCount: count,
    lastTool: text,
    lastEventAt: text,
    failureClass: text,
    seatLabel: text,
    seatRound: text,
    seatLens: text,
    councilId: text,
    resultExcerpt: { type: "string", maxLength: 2000 },
    inputTokens: count,
    outputTokens: count,
    reasoningTokens: count,
    cacheReadTokens: count,
    costUsd: count,
    ttftMs: count,
    tps: count,
  },
  required: ["id", "roleId", "label", "status"],
  additionalProperties: false,
} as const;
