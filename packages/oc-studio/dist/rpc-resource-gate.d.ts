/** RPC contract of the server-side resource gate. */
export declare const RESOURCE_GATE_UPDATED_EVENT = "resourceGate.updated";
/** A held file write; `path` is workspace-relative, or a bare file name outside it. */
export interface ActiveWrite {
    path: string;
    sessionID: string;
    agent?: string;
    waitingCount: number;
}
export declare const MAX_ACTIVE_WRITES = 8;
/** `limit` is omitted until the hardware probe has resolved. */
export interface ResourceGateSnapshot {
    heavy: {
        active: number;
        queued: number;
        limit?: number;
    };
    krita: {
        active: number;
        queued: number;
        limit: number;
    };
    static: {
        active: number;
        limit?: number;
    };
    activeWrites?: ActiveWrite[];
}
export declare const resourceGateSnapshotSchema: {
    readonly type: "object";
    readonly properties: {
        readonly heavy: {
            readonly type: "object";
            readonly properties: {
                readonly active: {
                    readonly type: "number";
                };
                readonly queued: {
                    readonly type: "number";
                };
                readonly limit: {
                    readonly type: "number";
                };
            };
            readonly required: readonly ["active", "queued"];
            readonly additionalProperties: false;
        };
        readonly krita: {
            readonly type: "object";
            readonly properties: {
                readonly active: {
                    readonly type: "number";
                };
                readonly queued: {
                    readonly type: "number";
                };
                readonly limit: {
                    readonly type: "number";
                };
            };
            readonly required: readonly ["active", "queued"];
            readonly additionalProperties: false;
        };
        readonly static: {
            readonly type: "object";
            readonly properties: {
                readonly active: {
                    readonly type: "number";
                };
                readonly limit: {
                    readonly type: "number";
                };
            };
            readonly required: readonly ["active"];
            readonly additionalProperties: false;
        };
        readonly activeWrites: {
            readonly type: "array";
            readonly maxItems: 8;
            readonly additionalProperties: false;
            readonly items: {
                readonly type: "object";
                readonly properties: {
                    readonly path: {
                        readonly type: "string";
                    };
                    readonly sessionID: {
                        readonly type: "string";
                    };
                    readonly agent: {
                        readonly type: "string";
                    };
                    readonly waitingCount: {
                        readonly type: "number";
                    };
                };
                readonly required: readonly ["path", "sessionID", "waitingCount"];
                readonly additionalProperties: false;
            };
        };
    };
    readonly required: readonly ["heavy", "krita", "static"];
    readonly additionalProperties: false;
};
export declare const RESOURCE_GATE_RPC_EVENTS: {
    readonly "resourceGate.updated": {
        readonly schema: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["sessionID"];
            readonly additionalProperties: true;
        };
    };
};
//# sourceMappingURL=rpc-resource-gate.d.ts.map