import type { OcStudioConfig } from "../config.js";
import type { QaRunnerDeps } from "./qa-runner.js";
export declare const OC_QA_CHECK_TOOL_NAME = "oc_qa_check";
export declare const OC_QA_CHECK_INPUT_SCHEMA: Record<string, unknown>;
export declare const OC_QA_CHECK_OUTPUT_SCHEMA: Record<string, unknown>;
export interface QaToolDeps {
    workspaceDir: string;
    ctx: unknown;
    config: OcStudioConfig;
    /** Current config, for settings read on every call. */
    getConfig?: () => OcStudioConfig;
    runner?: Pick<QaRunnerDeps, "exec" | "find">;
    /** Reference images tracked for a session; recorded in the report's `references[]`. */
    getSessionReferences?: (sessionID: string) => string[];
}
/** Matches the context hook's visibility: the director, Brand Guardian, or a direct host call. */
export declare function assertQaCaller(config: OcStudioConfig, agent: string, toolName: string): void;
export declare function registerQaTool(editor: unknown, deps: QaToolDeps): void;
//# sourceMappingURL=qa-tool.d.ts.map