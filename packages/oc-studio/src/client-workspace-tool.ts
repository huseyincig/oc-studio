/** Native OpenCode V2 `oc_client_init` tool: non-destructive client workspace setup. */
import { createClientSubfolderWorkspace, initClientWorkspace } from "./client-workspace.js";
import { resolveSessionWorkspaceRoot } from "./session-workspace.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";

export const OC_CLIENT_INIT_TOOL_NAME = "oc_client_init";

export interface ClientWorkspaceToolEditorLike {
  add(tool: {
    name: string;
    description: string;
    input: Record<string, unknown>;
    output?: Record<string, unknown>;
    options?: Record<string, unknown>;
    execute: (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => Promise<unknown>;
  }): void;
}

export interface RegisterClientWorkspaceToolOptions {
  workspaceDir: string;
  ctx?: SessionWorkspaceContextLike;
}

export const OC_CLIENT_INIT_INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["mode"],
  properties: {
    mode: { type: "string", enum: ["current", "subfolder"], description: "current: set up this workspace; subfolder: create a new client folder inside it." },
    clientName: { type: "string", minLength: 1, maxLength: 80, description: "Client display name; required for subfolder." },
    language: { type: "string", maxLength: 40, description: "Preferred language recorded in new brand files." },
  },
};

export const OC_CLIENT_INIT_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: ["ok", "mode", "workspaceRoot", "targetDir", "relativeDir", "created", "skipped", "nextStep"],
  additionalProperties: false,
  properties: {
    ok: { type: "boolean" },
    mode: { type: "string", enum: ["current", "subfolder"] },
    workspaceRoot: { type: "string" },
    targetDir: { type: "string" },
    relativeDir: { type: "string" },
    slug: { type: "string" },
    alreadyRoot: { type: "boolean" },
    created: { type: "array", items: { type: "string" } },
    skipped: { type: "array", items: { type: "string" } },
    nextStep: { type: "string" },
  },
};

function textOf(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

/** Registers the `oc_client_init` tool with the OpenCode V2 tool editor. */
export function registerClientWorkspaceTool(editor: ClientWorkspaceToolEditorLike, options: RegisterClientWorkspaceToolOptions): string {
  editor.add({
    name: OC_CLIENT_INIT_TOOL_NAME,
    description:
      "Non-destructively set up client brand, assets, and projects folders with starter brand memory, in the current workspace or a new client subfolder. Never overwrites existing files.",
    input: OC_CLIENT_INIT_INPUT_SCHEMA,
    output: OC_CLIENT_INIT_OUTPUT_SCHEMA,
    options: { codemode: false },
    execute: async (input: unknown, context?: { signal?: AbortSignal; sessionID?: string }) => {
      const record = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
      const mode = record.mode;
      if (mode !== "current" && mode !== "subfolder") throw new Error('oc_client_init requires mode: "current" or "subfolder".');
      const clientName = textOf(record.clientName);
      if (mode === "subfolder" && !clientName) throw new Error('oc_client_init mode "subfolder" requires a client name in "clientName".');
      const language = textOf(record.language);
      context?.signal?.throwIfAborted();
      const workspaceDir = options.ctx && context?.sessionID
        ? await resolveSessionWorkspaceRoot(options.ctx, context.sessionID, options.workspaceDir)
        : options.workspaceDir;
      context?.signal?.throwIfAborted();

      const languageOption = language ? { language } : {};
      const result = mode === "subfolder"
        ? createClientSubfolderWorkspace(workspaceDir, clientName!, languageOption)
        : {
            ...initClientWorkspace(workspaceDir, { ...(clientName ? { clientName } : {}), ...languageOption }),
            targetDir: undefined,
            relativeDir: ".",
          };
      const targetDir = result.targetDir ?? result.workspaceRoot;
      const nextStep = result.relativeDir === "."
        ? "Fill brand/ with approved facts; campaigns go under projects/YYYY-MM-DD-slug/."
        : `Open ${result.relativeDir}/ as the OpenCode workspace to focus brand memory and projects on this client.`;
      return {
        content: `Client workspace ready at ${targetDir}: ${result.created.length} created, ${result.skipped.length} preserved or skipped. ${nextStep}`,
        output: { ok: true, mode, ...result, targetDir, nextStep },
      };
    },
  });
  return OC_CLIENT_INIT_TOOL_NAME;
}
