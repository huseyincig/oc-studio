/** Latest Creative Lab synthesis read from the project's `concepts.md`. */
export interface CreativeLabDecision {
    projectId?: string;
    path: string;
    title?: string;
    updatedAt: string;
    excerpt: string;
    hasRecommendation: boolean;
    /** True when the document or the excerpt source was cut. */
    truncated?: boolean;
    mediaPaths?: string[];
}
export declare const creativeLabDecisionSchema: {
    readonly type: "object";
    readonly properties: {
        readonly projectId: {
            readonly type: "string";
        };
        readonly path: {
            readonly type: "string";
            readonly maxLength: 1024;
        };
        readonly title: {
            readonly type: "string";
            readonly maxLength: 160;
        };
        readonly updatedAt: {
            readonly type: "string";
        };
        readonly excerpt: {
            readonly type: "string";
            readonly maxLength: 4000;
        };
        readonly hasRecommendation: {
            readonly type: "boolean";
        };
        readonly truncated: {
            readonly type: "boolean";
        };
        readonly mediaPaths: {
            readonly type: "array";
            readonly maxItems: 6;
            readonly items: {
                readonly type: "string";
            };
        };
    };
    readonly required: readonly ["path", "updatedAt", "excerpt", "hasRecommendation"];
    readonly additionalProperties: false;
};
/** One council meeting; `seatIds` refer to rows in `councilSeats` or live `workerHistory`. */
export interface CreativeLabMeeting {
    id: string;
    projectId?: string;
    startedAt?: string;
    updatedAt?: string;
    decision?: CreativeLabDecision;
    /** True when the document no longer holds this meeting's decision. */
    documentReplaced?: boolean;
    seatIds: string[];
}
export declare const creativeLabMeetingsSchema: {
    readonly type: "array";
    readonly maxItems: 3;
    readonly items: {
        readonly type: "object";
        readonly properties: {
            readonly id: {
                readonly type: "string";
            };
            readonly projectId: {
                readonly type: "string";
            };
            readonly startedAt: {
                readonly type: "string";
            };
            readonly updatedAt: {
                readonly type: "string";
            };
            readonly decision: {
                readonly type: "object";
                readonly properties: {
                    readonly projectId: {
                        readonly type: "string";
                    };
                    readonly path: {
                        readonly type: "string";
                        readonly maxLength: 1024;
                    };
                    readonly title: {
                        readonly type: "string";
                        readonly maxLength: 160;
                    };
                    readonly updatedAt: {
                        readonly type: "string";
                    };
                    readonly excerpt: {
                        readonly type: "string";
                        readonly maxLength: 4000;
                    };
                    readonly hasRecommendation: {
                        readonly type: "boolean";
                    };
                    readonly truncated: {
                        readonly type: "boolean";
                    };
                    readonly mediaPaths: {
                        readonly type: "array";
                        readonly maxItems: 6;
                        readonly items: {
                            readonly type: "string";
                        };
                    };
                };
                readonly required: readonly ["path", "updatedAt", "excerpt", "hasRecommendation"];
                readonly additionalProperties: false;
            };
            readonly documentReplaced: {
                readonly type: "boolean";
            };
            readonly seatIds: {
                readonly type: "array";
                readonly maxItems: 24;
                readonly items: {
                    readonly type: "string";
                };
            };
        };
        readonly required: readonly ["id", "seatIds"];
        readonly additionalProperties: false;
    };
};
//# sourceMappingURL=rpc-creative-lab.d.ts.map