/** Headless batch execution and GUI launch for oc-gimp (zero runtime dependencies). */
import { spawn } from "node:child_process";
import type { GimpBatchJob, GimpBinary, GimpJobResult } from "./types.js";
export interface GimpCommandInvocation {
    command: string;
    args: string[];
    cwd?: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    shell: false;
    windowsHide: true;
    platform: NodeJS.Platform;
    signal?: AbortSignal;
    stdin: string;
    input?: string;
}
export interface GimpCommandResult {
    exitCode: number | null;
    signal?: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
    timedOut?: boolean;
    truncated?: boolean;
    errorCode?: string;
    errorMessage?: string;
}
export type GimpCommandExecutor = (invocation: GimpCommandInvocation) => GimpCommandResult | Promise<GimpCommandResult>;
export interface GimpRunOptions {
    timeoutMs?: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    executor?: GimpCommandExecutor;
    signal?: AbortSignal;
    script?: string;
    rcCacheDir?: string;
}
export interface LaunchGimpGuiOptions {
    filePath?: string;
    path?: string;
    args?: string[];
    env?: NodeJS.ProcessEnv;
    spawnImpl?: typeof spawn;
}
export interface LaunchGimpGuiResult {
    ok: boolean;
    pid?: number;
    error?: string;
    command?: string;
    args?: string[];
}
export interface GimpRunnerErrorDetails {
    exitCode?: number | null;
    stdout?: string;
    stderr?: string;
    timedOut?: boolean;
    resultPath?: string;
}
export declare class GimpRunnerError extends Error {
    readonly details: GimpRunnerErrorDetails;
    constructor(message: string, details?: GimpRunnerErrorDetails);
}
export declare const SECRET_ENV_KEY: RegExp;
export declare function buildGimpEnv(platform: NodeJS.Platform, baseEnv?: NodeJS.ProcessEnv, extraEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
export declare function resolveTaskkillPath(env?: NodeJS.ProcessEnv): string;
/**
 * GIMP 3.2 HSL/LCh operations allocate about 288 MiB per GEGL thread, which gets compact hosts OOM-killed.
 * GIMP ignores GEGL_THREADS and takes the thread count from gimprc, so each batch run supplies its own.
 */
export declare function resolveGimpProcessorCount(opts?: {
    totalMemBytes?: number;
    freeMemBytes?: number;
    cpuCount?: number;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
}): number;
export declare function buildGimpBatchRcContent(numProcessors: number): string;
export declare function buildGimpBatchArgs(binary: GimpBinary, options?: {
    gimprcPath?: string;
}): string[];
export declare const buildGimpCommandArgs: typeof buildGimpBatchArgs;
export declare function verifyFreshOutput(outputPath: string, beforeMtimeMs: number | null, startedAtMs: number): Promise<number>;
export declare function parseGimpJobResult(raw: string, stdout?: string, stderr?: string): GimpJobResult;
/**
 * GIMP rewrites the -g file on exit (adding config-version, dropping defaults such as use-opencl no),
 * so only the settings that matter are compared, never the whole content.
 */
export declare function batchGimprcSatisfies(existing: string, numProcessors: number): boolean;
export declare function runGimpJob(binary: GimpBinary, job: GimpBatchJob, options?: GimpRunOptions): Promise<GimpJobResult>;
export declare function launchGimpGui(binary: GimpBinary, filePathOrOptions?: string | LaunchGimpGuiOptions, maybeOptions?: LaunchGimpGuiOptions): Promise<LaunchGimpGuiResult>;
//# sourceMappingURL=gimp-runner.d.ts.map