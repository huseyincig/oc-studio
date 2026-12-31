import type { Plugin } from "@opencode/plugin";
import type { LoadedConfig, OcStudioConfig } from "./config.js";
import type { EffortStateManager } from "./effort-state.js";
import type { PluginUpdateManager, UpdatePluginOutput } from "./plugin-update.js";
import type { RoleModelTimeouts } from "./role-model-writer.js";
import type { ListModelsOutput } from "./rpc-role-models.js";
import type { ResourceGateSnapshot, ToolHealthSummary, ToolSurfaceUpdatedEvent } from "./rpc.js";
import type { CampaignContinuityStatus, FallbackStatus, SessionUsageSnapshot } from "./rpc-telemetry.js";
import type { ToolSurfaceManager } from "./tool-surfaces.js";
import type { ModelInfoLike } from "./variants.js";
type HostContext = Plugin.Context;
export interface ServerHandlerOptions {
    ctx: HostContext;
    config: OcStudioConfig;
    loaded: LoadedConfig;
    /** Live config sources; take precedence over `config` and `loaded`. */
    getConfig?: () => OcStudioConfig;
    getLoaded?: () => LoadedConfig;
    effortState: EffortStateManager;
    getModelCatalog: (refresh?: boolean) => Promise<ModelInfoLike[]>;
    workspaceDir: string;
    packageRoot?: string;
    pluginOptions?: unknown;
    /** Re-reads the config files so `getConfig` reflects a write. */
    reloadConfig?: () => void;
    syncDirectorSession?: (sessionID: string) => Promise<unknown>;
    roleModelTimeouts?: RoleModelTimeouts;
    emitState: (sessionID: string) => Promise<void>;
    emitPreview: (data: Record<string, unknown>) => Promise<void>;
    toolSurfaces?: ToolSurfaceManager;
    emitToolSurfaceUpdated?: (data: ToolSurfaceUpdatedEvent) => Promise<void>;
    onRegisterToolHealthInvalidator?: (invalidate: () => void) => void;
    getResourceGateSnapshot?: () => ResourceGateSnapshot;
    getSessionUsage?: (sessionID: string) => SessionUsageSnapshot | undefined;
    getSessionLoadedSkills?: (sessionID: string) => string[] | undefined;
    getFallbackStatus?: (sessionID: string) => FallbackStatus | undefined;
    getContinuitySnapshot?: (sessionID: string, workspaceDir?: string) => Promise<CampaignContinuityStatus | undefined>;
    pluginUpdate?: PluginUpdateManager;
    /** Plugin lifecycle; aborts in-flight asset scans on disposal. */
    signal?: AbortSignal;
    /** Every RPC call comes from an attached Desktop GUI. */
    onGuiActivity?: () => void;
}
/**
 * Builds the RPC handler surface for the oc-studio contract. Handlers are
 * session-scoped, validate input before mutating persisted state, and record
 * recent previews only after workspace containment checks succeed.
 */
export declare function createServerHandlers(options: ServerHandlerOptions): {
    getState: (input: unknown) => Promise<{
        effortMode: import("./config.js").EffortMode;
        resolvedDirectorVariant?: string | undefined;
        directorId: string;
        configPaths: {
            global: string;
            project?: string | undefined;
            loaded: string[];
        };
        roles: Record<string, unknown>[];
        activeWorkers: string[];
        recentPreviews: {
            path: string;
            mode?: string | undefined;
            compareWith?: string | undefined;
            requestedAt: string;
        }[];
        workerDetails: {
            id: string;
            roleId: string;
            label: string;
            status: string;
        }[];
        workerHistory: import("./worker-activity.js").WorkerDetail[];
        councilSeats?: import("./worker-activity.js").WorkerDetail[] | undefined;
        activity: import("./worker-activity.js").ActivityEntry[] | {
            id: string;
            kind: "preview";
            label: string;
            path: string;
            status?: string | undefined;
            timestamp: string;
        }[];
        brandSummary: import("./rpc.js").BrandSummary;
        toolHealth: ToolHealthSummary;
        toolSurfaces: import("./rpc-tool-surfaces.js").ToolSurfaceInfo[];
        projects: import("./client-workspace.js").WorkspaceProjectSummary[];
        sharedLibraryDir?: string | undefined;
        creativeLabDecision?: import("./rpc-creative-lab.js").CreativeLabDecision | undefined;
        creativeLabMeetings?: import("./rpc-creative-lab.js").CreativeLabMeeting[] | undefined;
        resourceGate?: ResourceGateSnapshot | undefined;
        usage?: import("./worker-watchdog.js").SessionUsage | undefined;
        fallback?: FallbackStatus | undefined;
        continuity?: CampaignContinuityStatus | undefined;
        pluginUpdate?: import("./plugin-update.js").PluginUpdateStatus | undefined;
        rootLoadedSkills?: string[] | undefined;
    }>;
    setEffort: (input: unknown) => Promise<{
        effortMode: import("./config.js").EffortMode;
        resolvedDirectorVariant?: string | undefined;
        appliedModel?: string | undefined;
        warning?: string | undefined;
    }>;
    listAssets: (input: unknown) => Promise<import("./asset-rows.js").AssetListing>;
    requestPreview: (input: unknown) => Promise<{
        ok: boolean;
        normalizedPath: string;
        error: string;
    } | {
        error?: undefined;
        ok: boolean;
        normalizedPath: string;
        compareWithPath?: string | undefined;
    }>;
    listToolSurfaces: (input: unknown) => Promise<{
        surfaces: import("./rpc-tool-surfaces.js").ToolSurfaceInfo[];
    }>;
    launchToolSurface: (input: unknown) => Promise<import("./rpc-tool-surfaces.js").LaunchToolSurfaceOutput>;
    stopToolSurface: (input: unknown) => Promise<import("./rpc-tool-surfaces.js").StopToolSurfaceOutput>;
    readToolContext: (input: unknown) => Promise<import("./rpc-tool-surfaces.js").ReadToolContextOutput>;
    updatePlugin: (input: unknown) => Promise<UpdatePluginOutput>;
    listModels: (input: unknown) => Promise<ListModelsOutput>;
    setRoleModel: (input: unknown) => Promise<import("./rpc-role-models.js").SetRoleModelOutput>;
};
export {};
//# sourceMappingURL=server-handlers.d.ts.map