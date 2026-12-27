/** RPC schemas of worker details, session usage, model fallback and campaign continuity. */
import type { CampaignDetailLists } from "./campaign-continuity-entry.js";
import type { DirectorFailure, FallbackState } from "./campaign-continuity.js";
import { MAX_LOADED_SKILLS, MAX_SKILL_NAME_CHARS } from "./skill-names.js";
import type { SessionUsage } from "./worker-watchdog.js";

export type SessionUsageSnapshot = SessionUsage;

export interface FallbackStatus {
  active: boolean;
  primaryModel?: string;
  activeModel?: string;
  reason?: string;
  untilMs?: number;
  coolingModels?: Array<{ model: string; untilMs: number; trippedAtMs?: number; reason?: string }>;
  /** Live switches of this session and its children, one per session. */
  fallbacks?: Array<{
    sessionID: string; agent?: string; primaryModel?: string; activeModel?: string;
    reason?: string; switchedAt?: number; untilMs?: number;
  }>;
}

export interface CampaignContinuityStatus extends CampaignDetailLists {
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
        properties: { model: text, untilMs: count, trippedAtMs: count, reason: text },
        required: ["model", "untilMs"],
        additionalProperties: false,
      },
    },
    fallbacks: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        properties: {
          sessionID: text, agent: text, primaryModel: text, activeModel: text,
          reason: text, switchedAt: count, untilMs: count,
        },
        required: ["sessionID"],
        additionalProperties: false,
      },
    },
  },
  required: ["active"],
  additionalProperties: false,
} as const;

const campaignWorkerList = {
  type: "array",
  maxItems: 8,
  items: {
    type: "object",
    properties: {
      childSessionID: text, agent: text, reason: text,
      producedFiles: { type: "array", items: text }, recordedAt: text,
    },
    required: ["childSessionID", "agent", "reason", "producedFiles", "recordedAt"],
    additionalProperties: false,
  },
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
    verifiedDeliverables: {
      type: "array",
      maxItems: 24,
      items: {
        type: "object",
        properties: { path: text, agent: text, verifiedAt: text, sizeBytes: count },
        required: ["path", "agent", "verifiedAt"],
        additionalProperties: false,
      },
    },
    interruptedWorkers: campaignWorkerList,
    completedWorkers: campaignWorkerList,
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
    loadedSkills: { type: "array", maxItems: MAX_LOADED_SKILLS, items: { type: "string", maxLength: MAX_SKILL_NAME_CHARS } },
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
    cacheWriteTokens: count,
    costUsd: count,
    ttftMs: count,
    tps: count,
    retryUntil: count,
  },
  required: ["id", "roleId", "label", "status"],
  additionalProperties: false,
} as const;
