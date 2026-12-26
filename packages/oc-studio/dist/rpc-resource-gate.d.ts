/** RPC contract of the server-side resource gate. */
export declare const RESOURCE_GATE_UPDATED_EVENT = "resourceGate.updated";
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