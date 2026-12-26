/** RPC contract of the server-side resource gate. */

export const RESOURCE_GATE_UPDATED_EVENT = "resourceGate.updated";

/** A held file write; `path` is workspace-relative, or a bare file name outside it. */
export interface ActiveWrite {
  path: string;
  sessionID: string;
  agent?: string;
  waitingCount: number;
}

export const MAX_ACTIVE_WRITES = 8;

/** `limit` is omitted until the hardware probe has resolved. */
export interface ResourceGateSnapshot {
  heavy: { active: number; queued: number; limit?: number };
  krita: { active: number; queued: number; limit: number };
  static: { active: number; limit?: number };
  activeWrites?: ActiveWrite[];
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
    activeWrites: {
      type: "array",
      maxItems: MAX_ACTIVE_WRITES,
      // No effect on an array; every snapshot member is declared closed.
      additionalProperties: false,
      items: {
        type: "object",
        properties: { path: { type: "string" }, sessionID: { type: "string" }, agent: { type: "string" }, waitingCount: count },
        required: ["path", "sessionID", "waitingCount"],
        additionalProperties: false,
      },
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
