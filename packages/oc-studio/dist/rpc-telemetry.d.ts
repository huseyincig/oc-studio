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
    coolingModels?: Array<{
        model: string;
        untilMs: number;
        reason?: string;
    }>;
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
export declare const SessionUsageSchema: {
    readonly type: "object";
    readonly properties: {
        readonly inputTokens: {
            readonly type: "number";
        };
        readonly outputTokens: {
            readonly type: "number";
        };
        readonly reasoningTokens: {
            readonly type: "number";
        };
        readonly cacheReadTokens: {
            readonly type: "number";
        };
        readonly cacheWriteTokens: {
            readonly type: "number";
        };
        readonly costUsd: {
            readonly type: "number";
        };
        readonly stepCount: {
            readonly type: "number";
        };
        readonly lastTtftMs: {
            readonly type: "number";
        };
        readonly avgTtftMs: {
            readonly type: "number";
        };
        readonly lastTps: {
            readonly type: "number";
        };
        readonly avgTps: {
            readonly type: "number";
        };
        readonly lastModel: {
            readonly type: "string";
        };
        readonly updatedAt: {
            readonly type: "number";
        };
    };
    readonly required: readonly ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd", "stepCount", "updatedAt"];
    readonly additionalProperties: false;
};
export declare const FallbackStatusSchema: {
    readonly type: "object";
    readonly properties: {
        readonly active: {
            readonly type: "boolean";
        };
        readonly primaryModel: {
            readonly type: "string";
        };
        readonly activeModel: {
            readonly type: "string";
        };
        readonly reason: {
            readonly type: "string";
        };
        readonly untilMs: {
            readonly type: "number";
        };
        readonly coolingModels: {
            readonly type: "array";
            readonly items: {
                readonly type: "object";
                readonly properties: {
                    readonly model: {
                        readonly type: "string";
                    };
                    readonly untilMs: {
                        readonly type: "number";
                    };
                    readonly reason: {
                        readonly type: "string";
                    };
                };
                readonly required: readonly ["model", "untilMs"];
                readonly additionalProperties: false;
            };
        };
    };
    readonly required: readonly ["active"];
    readonly additionalProperties: false;
};
export declare const CampaignContinuitySchema: {
    readonly type: "object";
    readonly properties: {
        readonly activeProject: {
            readonly type: "string";
        };
        readonly councilId: {
            readonly type: "string";
        };
        readonly verifiedCount: {
            readonly type: "number";
        };
        readonly interruptedCount: {
            readonly type: "number";
        };
        readonly directorFailure: {
            readonly type: "object";
            readonly properties: {
                readonly failureClass: {
                    readonly type: "string";
                };
                readonly summary: {
                    readonly type: "string";
                };
                readonly at: {
                    readonly type: "string";
                };
                readonly activeWorkerCount: {
                    readonly type: "number";
                };
            };
            readonly required: readonly ["failureClass", "summary", "at", "activeWorkerCount"];
            readonly additionalProperties: false;
        };
        readonly fallbackState: {
            readonly type: "object";
            readonly properties: {
                readonly active: {
                    readonly type: "boolean";
                };
                readonly primaryModel: {
                    readonly type: "string";
                };
                readonly activeModel: {
                    readonly type: "string";
                };
                readonly reason: {
                    readonly type: "string";
                };
                readonly untilMs: {
                    readonly type: "number";
                };
            };
            readonly required: readonly ["active"];
            readonly additionalProperties: false;
        };
        readonly reconciledAt: {
            readonly type: "string";
        };
    };
    readonly required: readonly ["verifiedCount", "interruptedCount"];
    readonly additionalProperties: false;
};
export declare const workerDetailSchema: {
    readonly type: "object";
    readonly properties: {
        readonly id: {
            readonly type: "string";
        };
        readonly roleId: {
            readonly type: "string";
        };
        readonly label: {
            readonly type: "string";
        };
        readonly status: {
            readonly type: "string";
        };
        readonly childSessionID: {
            readonly type: "string";
        };
        readonly startedAt: {
            readonly type: "string";
        };
        readonly taskSummary: {
            readonly type: "string";
        };
        readonly endedAt: {
            readonly type: "string";
        };
        readonly durationMs: {
            readonly type: "number";
        };
        readonly model: {
            readonly type: "string";
        };
        readonly variant: {
            readonly type: "string";
        };
        readonly effort: {
            readonly type: "string";
        };
        readonly parentId: {
            readonly type: "string";
        };
        readonly phase: {
            readonly type: "string";
        };
        readonly health: {
            readonly type: "string";
        };
        readonly stallReason: {
            readonly type: "string";
        };
        readonly reasoningChars: {
            readonly type: "number";
        };
        readonly outputChars: {
            readonly type: "number";
        };
        readonly toolCount: {
            readonly type: "number";
        };
        readonly lastTool: {
            readonly type: "string";
        };
        readonly lastEventAt: {
            readonly type: "string";
        };
        readonly failureClass: {
            readonly type: "string";
        };
        readonly seatLabel: {
            readonly type: "string";
        };
        readonly seatRound: {
            readonly type: "string";
        };
        readonly seatLens: {
            readonly type: "string";
        };
        readonly councilId: {
            readonly type: "string";
        };
        readonly resultExcerpt: {
            readonly type: "string";
            readonly maxLength: 2000;
        };
        readonly inputTokens: {
            readonly type: "number";
        };
        readonly outputTokens: {
            readonly type: "number";
        };
        readonly reasoningTokens: {
            readonly type: "number";
        };
        readonly cacheReadTokens: {
            readonly type: "number";
        };
        readonly costUsd: {
            readonly type: "number";
        };
        readonly ttftMs: {
            readonly type: "number";
        };
        readonly tps: {
            readonly type: "number";
        };
    };
    readonly required: readonly ["id", "roleId", "label", "status"];
    readonly additionalProperties: false;
};
//# sourceMappingURL=rpc-telemetry.d.ts.map