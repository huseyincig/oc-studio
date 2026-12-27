import { MAX_LOADED_SKILLS, MAX_SKILL_NAME_CHARS } from "./skill-names.js";
const text = { type: "string" };
const count = { type: "number" };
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
};
const fallbackProperties = {
    active: { type: "boolean" },
    primaryModel: text,
    activeModel: text,
    reason: text,
    untilMs: count,
};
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
};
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
};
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
};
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
};
//# sourceMappingURL=rpc-telemetry.js.map