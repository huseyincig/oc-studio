import type { OcStudioConfig } from "./config.js";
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
}
/** Adds every studio tool to the host editor. Synchronous: it runs inside `tool.transform`. */
export declare function registerStudioTools(editor: unknown, deps: StudioToolDeps): void;
//# sourceMappingURL=tool-registration.d.ts.map