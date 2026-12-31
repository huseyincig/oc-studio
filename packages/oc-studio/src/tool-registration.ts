import type { CleanupEngine } from "./cleanup/cleanup-engine.js";
import { registerCleanupTool } from "./cleanup/cleanup-tool.js";
import type { CleanupToolEditorLike } from "./cleanup/cleanup-tool.js";
import { registerClientWorkspaceTool } from "./client-workspace-tool.js";
import type { ClientWorkspaceToolEditorLike } from "./client-workspace-tool.js";
import type { OcStudioConfig } from "./config.js";
import { referencesOf } from "./delegation-references.js";
import { registerDelegationTool } from "./delegation.js";
import type { DelegationContextLike, ToolEditorLike } from "./delegation.js";
import { registerDoctorTools } from "./doctor/doctor-tools.js";
import type { DoctorToolEditorLike, DoctorToolHostContextLike } from "./doctor/doctor-tools.js";
import { registerFontsTool } from "./fonts/fonts-tool.js";
import type { FontsToolEditorLike } from "./fonts/fonts-tool.js";
import { registerIconsTool } from "./icons/icons-tool.js";
import type { IconsToolEditorLike } from "./icons/icons-tool.js";
import { registerInfographicTool } from "./infographic/infographic-tool.js";
import type { InfographicToolEditorLike } from "./infographic/infographic-tool.js";
import { registerQaProofTool } from "./qa/proof-tool.js";
import { registerQaTool } from "./qa/qa-tool.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";

export interface StudioToolDeps {
  workspaceDir: string;
  packageRoot: string;
  ctx: unknown;
  config: OcStudioConfig;
  /** Current config, for settings that are applied per call rather than at registration. */
  getConfig?: () => OcStudioConfig;
  listModels: () => Promise<unknown> | unknown;
  seatSummary: string;
  /** The delegation hooks' state, so `oc_delegate` can deliver their pending steers. */
  effortState?: object;
  onSteered?: (sessionID: string) => void;
  /** Moves the calling director session onto its configured model after a preset apply. */
  syncDirectorSession?: (sessionID: string) => Promise<string | undefined>;
  /** Without an engine `oc_cleanup` is not offered. */
  cleanup?: CleanupEngine;
}

/** Adds every studio tool to the host editor. Synchronous: it runs inside `tool.transform`. */
export function registerStudioTools(editor: unknown, deps: StudioToolDeps): void {
  const { workspaceDir, packageRoot, ctx, config, listModels, seatSummary } = deps;
  const { effortState, onSteered } = deps;
  registerDelegationTool(editor as ToolEditorLike, config, {
    seatSummary,
    ctx: ctx as DelegationContextLike,
    ...(effortState ? { effortState } : {}),
    ...(onSteered ? { onSteered } : {}),
  });
  registerDoctorTools(editor as DoctorToolEditorLike, {
    workspaceDir,
    packageRoot,
    ctx: ctx as DoctorToolHostContextLike,
    deps: { listModels, hardwareConfig: () => (deps.getConfig?.() ?? config).global.hardware },
    ...(deps.syncDirectorSession ? { syncDirectorSession: deps.syncDirectorSession } : {}),
  });
  registerClientWorkspaceTool(editor as ClientWorkspaceToolEditorLike, {
    workspaceDir,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerFontsTool(editor as FontsToolEditorLike, {
    workspaceDir,
    config,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerIconsTool(editor as IconsToolEditorLike, {
    workspaceDir,
    config,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerInfographicTool(editor as InfographicToolEditorLike, {
    workspaceDir,
    config,
    ctx: ctx as SessionWorkspaceContextLike,
  });
  registerQaTool(editor, {
    workspaceDir,
    ctx,
    config,
    ...(deps.getConfig ? { getConfig: deps.getConfig } : {}),
    ...(effortState ? { getSessionReferences: (sessionID: string) => referencesOf(effortState, sessionID) } : {}),
  });
  registerQaProofTool(editor, { workspaceDir, ctx, config });
  if (deps.cleanup) {
    registerCleanupTool(editor as CleanupToolEditorLike, {
      ctx: ctx as SessionWorkspaceContextLike,
      getConfig: deps.getConfig ?? (() => config),
      engine: deps.cleanup,
    });
  }
}
