/** RPC schemas and types for switching one role's model from the Studio. */
export interface ListModelsInput {
    sessionID?: string;
    refresh?: boolean;
}
export interface ModelOption {
    /** `providerID/modelID`, the value `setRoleModel` accepts. */
    id: string;
    providerID: string;
    modelID: string;
    name?: string;
}
export interface ListModelsOutput {
    models: ModelOption[];
    /** Set with `truncated` when the list was capped. */
    totalCount?: number;
    truncated?: boolean;
    error?: string;
}
export interface SetRoleModelInput {
    sessionID: string;
    roleId: string;
    /** Required unless `revert` is true. */
    model?: string;
    /** Restores the role's state from before the last save. */
    revert?: boolean;
}
export interface SetRoleModelOutput {
    ok: boolean;
    roleId: string;
    /** Empty after a revert to the session default. */
    model?: string;
    /** The target file's earlier value; empty when it set no model for the role. */
    previousModel?: string;
    canRevert?: boolean;
    reverted?: boolean;
    writtenPath?: string;
    scope?: "global" | "project";
    restartRequired?: boolean;
    warning?: string;
    error?: string;
}
export declare const ROLE_MODEL_RPC_METHODS: {
    readonly listModels: {
        readonly input: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                };
                readonly refresh: {
                    readonly type: "boolean";
                };
            };
            readonly additionalProperties: false;
        };
        readonly output: {
            readonly type: "object";
            readonly properties: {
                readonly models: {
                    readonly type: "array";
                    readonly items: {
                        readonly type: "object";
                        readonly properties: {
                            readonly id: {
                                readonly type: "string";
                            };
                            readonly providerID: {
                                readonly type: "string";
                            };
                            readonly modelID: {
                                readonly type: "string";
                            };
                            readonly name: {
                                readonly type: "string";
                            };
                        };
                        readonly required: readonly ["id", "providerID", "modelID"];
                        readonly additionalProperties: false;
                    };
                };
                readonly totalCount: {
                    readonly type: "number";
                };
                readonly truncated: {
                    readonly type: "boolean";
                };
                readonly error: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["models"];
            readonly additionalProperties: false;
        };
    };
    readonly setRoleModel: {
        readonly input: {
            readonly type: "object";
            readonly properties: {
                readonly sessionID: {
                    readonly type: "string";
                    readonly minLength: 1;
                };
                readonly roleId: {
                    readonly type: "string";
                    readonly minLength: 1;
                    readonly maxLength: 128;
                };
                readonly model: {
                    readonly type: "string";
                    readonly minLength: 1;
                    readonly maxLength: 256;
                };
                readonly revert: {
                    readonly type: "boolean";
                };
            };
            readonly required: readonly ["sessionID", "roleId"];
            readonly anyOf: readonly [{
                readonly required: readonly ["revert"];
                readonly properties: {
                    readonly revert: {
                        readonly const: true;
                    };
                };
            }, {
                readonly required: readonly ["model"];
            }];
            readonly additionalProperties: false;
        };
        readonly output: {
            readonly type: "object";
            readonly properties: {
                readonly ok: {
                    readonly type: "boolean";
                };
                readonly roleId: {
                    readonly type: "string";
                };
                readonly model: {
                    readonly type: "string";
                };
                readonly previousModel: {
                    readonly type: "string";
                };
                readonly canRevert: {
                    readonly type: "boolean";
                };
                readonly reverted: {
                    readonly type: "boolean";
                };
                readonly writtenPath: {
                    readonly type: "string";
                };
                readonly scope: {
                    readonly type: "string";
                    readonly enum: readonly ["global", "project"];
                };
                readonly restartRequired: {
                    readonly type: "boolean";
                };
                readonly warning: {
                    readonly type: "string";
                };
                readonly error: {
                    readonly type: "string";
                };
            };
            readonly required: readonly ["ok", "roleId"];
            readonly additionalProperties: false;
        };
    };
};
//# sourceMappingURL=rpc-role-models.d.ts.map