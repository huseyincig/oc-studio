import { registerCleanupTool } from "./cleanup/cleanup-tool.js";
import { registerClientWorkspaceTool } from "./client-workspace-tool.js";
import { referencesOf } from "./delegation-references.js";
import { registerDelegationTool } from "./delegation.js";
import { registerDoctorTools } from "./doctor/doctor-tools.js";
import { registerFontsTool } from "./fonts/fonts-tool.js";
import { registerIconsTool } from "./icons/icons-tool.js";
import { registerInfographicTool } from "./infographic/infographic-tool.js";
import { registerQaProofTool } from "./qa/proof-tool.js";
import { registerQaTool } from "./qa/qa-tool.js";
/** Adds every studio tool to the host editor. Synchronous: it runs inside `tool.transform`. */
export function registerStudioTools(editor, deps) {
    const { workspaceDir, packageRoot, ctx, config, listModels, seatSummary } = deps;
    const { effortState, onSteered } = deps;
    registerDelegationTool(editor, config, {
        seatSummary,
        ctx: ctx,
        ...(effortState ? { effortState } : {}),
        ...(onSteered ? { onSteered } : {}),
    });
    registerDoctorTools(editor, {
        workspaceDir,
        packageRoot,
        ctx: ctx,
        deps: { listModels, hardwareConfig: () => (deps.getConfig?.() ?? config).global.hardware },
        ...(deps.syncDirectorSession ? { syncDirectorSession: deps.syncDirectorSession } : {}),
    });
    registerClientWorkspaceTool(editor, {
        workspaceDir,
        ctx: ctx,
    });
    registerFontsTool(editor, {
        workspaceDir,
        config,
        ctx: ctx,
    });
    registerIconsTool(editor, {
        workspaceDir,
        config,
        ctx: ctx,
    });
    registerInfographicTool(editor, {
        workspaceDir,
        config,
        ctx: ctx,
    });
    registerQaTool(editor, {
        workspaceDir,
        ctx,
        config,
        ...(deps.getConfig ? { getConfig: deps.getConfig } : {}),
        ...(effortState ? { getSessionReferences: (sessionID) => referencesOf(effortState, sessionID) } : {}),
    });
    registerQaProofTool(editor, { workspaceDir, ctx, config });
    if (deps.cleanup) {
        registerCleanupTool(editor, {
            ctx: ctx,
            getConfig: deps.getConfig ?? (() => config),
            engine: deps.cleanup,
        });
    }
}
//# sourceMappingURL=tool-registration.js.map