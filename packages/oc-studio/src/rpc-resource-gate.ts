/** RPC contract of the server-side resource gate. */

export const RESOURCE_GATE_UPDATED_EVENT = "resourceGate.updated";

/** `limit` is omitted until the hardware probe has resolved. */
export interface ResourceGateSnapshot {
  heavy: { active: number; queued: number; limit?: number };
  krita: { active: number; queued: number; limit: number };
  static: { active: number; limit?: number };
}

const count = { type: "number" } as const;

const queuedPoolSchema = {
  type: "object",
  properties: { active: count, queued: count, limit: count },
  required: ["active", "queued"],
  additionalProperties: false,
} as const;

export const resourceGateSnapshotSchema = {
  type: "object",
  properties: {
    heavy: queuedPoolSchema,
    krita: queuedPoolSchema,
    static: {
      type: "object",
      properties: { active: count, limit: count },
      required: ["active"],
      additionalProperties: false,
    },
  },
  required: ["heavy", "krita", "static"],
  additionalProperties: false,
} as const;

export const RESOURCE_GATE_RPC_EVENTS = {
  [RESOURCE_GATE_UPDATED_EVENT]: {
    schema: {
      type: "object",
      properties: { sessionID: { type: "string" } },
      required: ["sessionID"],
      additionalProperties: true,
    },
  },
} as const;
