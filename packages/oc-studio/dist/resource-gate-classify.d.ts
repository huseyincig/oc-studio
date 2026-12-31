export type ResourcePool = "heavy" | "krita" | "static";
export interface ClassifiableCall {
    tool: string;
    input?: unknown;
    info?: {
        options?: {
            namespace?: string;
        };
    };
}
/** The program in command position and its arguments, with wrappers removed. */
export declare function unwrap(words: string[]): {
    name: string;
    args: string[];
};
/** True when a command position in `command` starts a CPU/GPU heavy job. */
export declare function classifyShellCommand(command: string, depth?: number): boolean;
export declare function shellCommandOf(input: unknown): string | undefined;
/** Present when a shell call returned while its process keeps running. */
export declare function runningShell(result: unknown): {
    shellID?: string;
} | undefined;
/** Child session of a `subagent` call that returned while the child keeps running. */
export declare function runningChild(result: unknown): string | undefined;
/**
 * Present when a `session.tool.success` payload says its work keeps running.
 * The payload's own `sessionID` is the parent's, so only the result parts are read.
 */
export declare function runningSuccess(data: Record<string, unknown>): {
    shellID?: string;
    childSessionID?: string;
} | undefined;
/** The pool a tool call must wait for; `null` runs immediately. Code Mode's outer `execute` is never gated. */
export declare function classifyToolCall(call: ClassifiableCall): ResourcePool | null;
//# sourceMappingURL=resource-gate-classify.d.ts.map