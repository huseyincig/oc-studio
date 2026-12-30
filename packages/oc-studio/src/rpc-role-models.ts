/** RPC schemas and types for switching one role's model from the Studio. */

const stringSchema = { type: "string" } as const;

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
} as const;
