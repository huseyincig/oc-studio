/** Native `oc_cleanup` tool: fail-closed and for the root Director session only. */
import type { OcStudioConfig } from "../config.js";
import type { SessionWorkspaceContextLike } from "../session-workspace.js";
import type { CleanupEngine } from "./cleanup-engine.js";
import { resolveStrictCleanupWorkspaceRoot } from "./cleanup-paths.js";
import type { CleanupHost } from "./cleanup-paths.js";
import { CLEANUP_ACTIONS, CleanupRefusal, OC_CLEANUP_INPUT_SCHEMA, OC_CLEANUP_TOOL_NAME } from "./cleanup-types.js";
import type { CleanupAction } from "./cleanup-types.js";

export interface CleanupToolEditorLike {
  add(tool: {
    name: string;
    description: string;
    input: unknown;
    options?: { codemode?: boolean };
    execute: (input: unknown, context?: CleanupCallContext) => Promise<unknown>;
  }): void;
}

export interface CleanupCallContext {
  sessionID?: string;
  agent?: string;
  codemode?: boolean;
}

export interface CleanupToolOptions {
  ctx: SessionWorkspaceContextLike;
  getConfig: () => OcStudioConfig;
  engine: CleanupEngine;
  host?: CleanupHost;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function assertRootDirector(options: CleanupToolOptions, context: CleanupCallContext | undefined): Promise<string> {
  const directorId = options.getConfig().global.directorId?.trim() || "creative-director";
  const restricted = `only the root session of "${directorId}" may use this tool.`;
  if (context?.codemode === true) throw new CleanupRefusal("it cannot run inside Code Mode.");
  const sessionID = context?.sessionID?.trim();
  if (context?.agent !== directorId || !sessionID) throw new CleanupRefusal(restricted);
  let raw: unknown;
  try {
    raw = await options.ctx.session?.get({ sessionID });
  } catch {
    throw new CleanupRefusal("the host could not read this session.");
  }
  const info = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
  if (!isRecord(info) || info.agent !== directorId || info.parentID || info.parentId
    || (info.id !== undefined && info.id !== sessionID)) {
    throw new CleanupRefusal(restricted);
  }
  return sessionID;
}

function parseInput(input: unknown): { action: CleanupAction; projectId: string; reference: string } {
  if (!isRecord(input)) throw new CleanupRefusal("input must be an object.");
  const unknown = Object.keys(input).find((key) => !Object.hasOwn(OC_CLEANUP_INPUT_SCHEMA.properties, key));
  if (unknown) throw new CleanupRefusal(`it does not accept "${unknown}".`);
  const action = input.action as CleanupAction;
  if (!CLEANUP_ACTIONS.includes(action)) throw new CleanupRefusal(`action must be one of ${CLEANUP_ACTIONS.join(", ")}.`);
  if (typeof input.projectId !== "string" || !input.projectId) throw new CleanupRefusal("projectId is required.");
  const key = action === "restore" ? "quarantineId" : action === "plan" ? undefined : "planId";
  const reference = key ? input[key] : "";
  if (typeof reference !== "string" || (key && !reference)) throw new CleanupRefusal(`${action} requires ${key}.`);
  return { action, projectId: input.projectId, reference };
}

export function registerCleanupTool(editor: CleanupToolEditorLike, options: CleanupToolOptions): void {
  editor.add({
    name: OC_CLEANUP_TOOL_NAME,
    description:
      "Tidy one project: temporary .oc-work files of finished delegations and internal .hyperframes/*.bak* backups. " +
      "plan is a dry run; apply(planId) " +
      "moves eligible files to quarantine (frees no space); restore(quarantineId) puts one back without overwriting; " +
      "purge(planId) permanently deletes quarantined files past their 7-day retention. " +
      "Everything else is only reported. Director only.",
    input: OC_CLEANUP_INPUT_SCHEMA,
    options: { codemode: false },
    execute: async (input: unknown, context?: CleanupCallContext) => {
      const sessionID = await assertRootDirector(options, context);
      const { action, projectId, reference } = parseInput(input);
      const workspace = await resolveStrictCleanupWorkspaceRoot(options.ctx, sessionID, options.host);
      const { engine } = options;
      const result = action === "plan"
        ? await engine.plan(workspace, projectId)
        : action === "apply"
          ? await engine.apply(workspace, projectId, reference)
          : action === "restore"
            ? await engine.restore(workspace, projectId, reference)
            : await engine.purge(workspace, projectId, reference);
      return { content: JSON.stringify(result), metadata: { title: `Cleanup ${action}` } };
    },
  });
}
