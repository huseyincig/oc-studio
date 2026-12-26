export type ResourcePool = "heavy" | "krita";
export interface ClassifiableCall {
    tool: string;
    input?: unknown;
    info?: {
        options?: {
            namespace?: string;
        };
    };
}
/** True when a command position in `command` starts a CPU/GPU heavy job. */
export declare function classifyShellCommand(command: string, depth?: number): boolean;
export declare function shellCommandOf(input: unknown): string | undefined;
/** The pool a tool call must wait for; `null` runs immediately. Code Mode's outer `execute` is never gated. */
export declare function classifyToolCall(call: ClassifiableCall): ResourcePool | null;
//# sourceMappingURL=resource-gate-classify.d.ts.map