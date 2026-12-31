import type { Stats } from "node:fs";
import type { DoctorDeps } from "../doctor/doctor-types.js";
import type { QaExecOptions, QaExecResult } from "./qa-exec.js";
import type { QaCheckInput, QaResult } from "./qa-types.js";
export interface QaRunnerDeps {
    workspaceRoot: string;
    signal?: AbortSignal;
    exec?: (file: string, args: string[], opts: QaExecOptions) => Promise<QaExecResult>;
    find?: (name: string) => Promise<string | undefined>;
    /** Host that the default `find` searches. */
    host?: Partial<Pick<DoctorDeps, "platform" | "env" | "homeDir" | "existsSync">>;
    now?: () => string;
    /** Budget for all probe and decode calls of one run. */
    totalTimeoutMs?: number;
    maxHashBytes?: number;
    /** Called for each file whose bytes stayed the same throughout the check. */
    onProof?: (absPath: string, stat: Stats, sha256: string) => void;
}
export interface Target {
    absPath: string;
    path: string;
}
/** Native absolute and workspace-relative POSIX forms of a contained path; throws on escapes. */
export declare function workspaceTarget(workspaceRoot: string, input: string): Target;
export declare function resolveTarget(workspaceRoot: string, input: string): Target;
/** A service daemon's PATH often omits where FFmpeg lives, so the doctor's folders are searched too. */
export declare function hostFinder({ host, signal }: Pick<QaRunnerDeps, "host" | "signal">): (name: string) => Promise<string | undefined>;
export declare function runQaCheck(input: QaCheckInput, deps: QaRunnerDeps): Promise<QaResult>;
//# sourceMappingURL=qa-runner.d.ts.map