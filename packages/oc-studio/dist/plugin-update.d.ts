import type { DoctorDeps } from "./doctor/doctor-types.js";
export interface PluginUpdateStatus {
    current: string;
    latest?: string;
    updateAvailable: boolean;
    installKind: "npm" | "source";
    pinnedSpec?: string;
    restartRequired?: boolean;
    checkedAt?: string;
}
export interface UpdatePluginOutput {
    ok: boolean;
    status: "updated" | "up_to_date" | "pinned" | "unsupported" | "in_progress" | "failed";
    current?: string;
    latest?: string;
    restartRequired?: boolean;
    command?: string;
    message: string;
}
export interface PluginUpdateManagerOptions extends Partial<Pick<DoctorDeps, "platform" | "homeDir" | "env" | "fetchImpl" | "exec" | "existsSync" | "readText" | "readDir" | "signal">> {
    packageRoot: string;
    workspaceDir: string;
    /** The running host executable; defaults to `process.execPath`. */
    execPath?: string;
    now?: () => number;
    onUpdateAvailable?: () => void;
    /** The host's plugin list, which carries the specifier OC-Studio was actually loaded from. */
    listPlugins?: () => Promise<unknown>;
}
export interface PluginUpdateManager {
    /** Returns the cached status; `refresh` waits briefly for a new registry answer. */
    getStatus(input?: {
        refresh?: boolean;
    }): Promise<PluginUpdateStatus>;
    checkNow(): Promise<PluginUpdateStatus>;
    applyUpdate(input: {
        confirm: boolean;
    }): Promise<UpdatePluginOutput>;
}
export declare function createPluginUpdateManager(options: PluginUpdateManagerOptions): PluginUpdateManager;
//# sourceMappingURL=plugin-update.d.ts.map