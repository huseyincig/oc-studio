/** RPC schemas and types for switching one role's model from the Studio. */
const stringSchema = { type: "string" };
export const ROLE_MODEL_RPC_METHODS = {
    listModels: {
        input: {
            type: "object",
            properties: { sessionID: stringSchema, refresh: { type: "boolean" } },
            additionalProperties: false,
        },
        output: {
            type: "object",
            properties: {
                models: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: { id: stringSchema, providerID: stringSchema, modelID: stringSchema, name: stringSchema },
                        required: ["id", "providerID", "modelID"],
                        additionalProperties: false,
                    },
                },
                totalCount: { type: "number" },
                truncated: { type: "boolean" },
                error: stringSchema,
            },
            required: ["models"],
            additionalProperties: false,
        },
    },
    setRoleModel: {
        input: {
            type: "object",
            properties: {
                sessionID: { type: "string", minLength: 1 },
                roleId: { type: "string", minLength: 1, maxLength: 128 },
                model: { type: "string", minLength: 1, maxLength: 256 },
                revert: { type: "boolean" },
            },
            required: ["sessionID", "roleId"],
            anyOf: [
                { required: ["revert"], properties: { revert: { const: true } } },
                { required: ["model"] },
            ],
            additionalProperties: false,
        },
        output: {
            type: "object",
            properties: {
                ok: { type: "boolean" },
                roleId: stringSchema,
                model: stringSchema,
                previousModel: stringSchema,
                canRevert: { type: "boolean" },
                reverted: { type: "boolean" },
                writtenPath: stringSchema,
                scope: { type: "string", enum: ["global", "project"] },
                restartRequired: { type: "boolean" },
                warning: stringSchema,
                error: stringSchema,
            },
            required: ["ok", "roleId"],
            additionalProperties: false,
        },
    },
};
//# sourceMappingURL=rpc-role-models.js.map