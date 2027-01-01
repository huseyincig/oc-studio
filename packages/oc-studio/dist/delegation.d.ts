import type { LoadedConfig, OcStudioConfig } from "./config.js";
import type { AfterExecuteHook, AfterExecuteHookOptions, BeforeExecuteHook, BeforeExecuteHookOptions, ContextHook, DelegationToolOptions, ToolEditorLike } from "./delegation-types.js";
export { findModelInfo, resolveModelRefParts } from "./delegation-models.js";
export type { ModelRefParts } from "./delegation-models.js";
export type * from "./delegation-types.js";
/** Tool name registered by this module and hidden from non-director agents. */
export declare const DELEGATE_TOOL_NAME = "oc_delegate";
/** Built-in host tool that `oc_delegate` is rewritten to before execution. */
export declare const SUBAGENT_TOOL_NAME = "subagent";
/** Starts the line the runtime wiring appends to a delegated prompt for a broken required MCP server. */
export declare const MCP_WARNING_PREFIX = "[oc-studio] Warning: MCP server not connected: ";
/** Pure JSON Schema for the `oc_delegate` tool input. */
export declare const OC_DELEGATE_INPUT_SCHEMA: {
    readonly type: "object";
    readonly properties: {
        readonly agent: {
            readonly type: "string";
            readonly minLength: 1;
            readonly description: "Specialist role ID.";
        };
        readonly description: {
            readonly type: "string";
            readonly minLength: 1;
            readonly description: "Short task label.";
        };
        readonly prompt: {
            readonly type: "string";
            readonly minLength: 1;
            readonly description: "Self-contained assignment.";
        };
        readonly skills: {
            readonly type: "array";
            readonly items: {
                readonly type: "string";
                readonly minLength: 1;
            };
            readonly maxItems: 5;
            readonly description: "Optional skills to load first.";
        };
        readonly effort: {
            readonly type: "string";
            readonly enum: readonly ["low", "balanced", "deep"];
            readonly description: "Session lock or pinned role variant wins; default: role's.";
        };
        readonly sessionID: {
            readonly type: "string";
            readonly description: "Child to reuse for revision or steer while active; omit for new work or watchdog recovery.";
        };
        readonly seatModel: {
            readonly type: "string";
            readonly description: "Seat only: listed council model.";
        };
        readonly seatRound: {
            readonly type: "string";
            readonly enum: readonly ["ideation", "critique"];
            readonly description: "Seat round.";
        };
        readonly seatLens: {
            readonly type: "string";
            readonly maxLength: 120;
            readonly description: "Seat view.";
        };
        readonly seatLabel: {
            readonly type: "string";
            readonly maxLength: 40;
            readonly description: "Seat label.";
        };
    };
    readonly required: readonly ["agent", "description", "prompt"];
    readonly additionalProperties: false;
};
type ConfigLike = OcStudioConfig | LoadedConfig;
/**
 * Registers the fallback `oc_delegate` tool. The tool is excluded from Code
 * Mode (`codemode: false`) because delegation is rewritten by the
 * `execute.before` hook into a direct `subagent` call; if that hook is not
 * active the fallback `execute` fails with a clear diagnostic instead of
 * silently doing nothing. Returns true when the tool was added.
 */
export declare function registerDelegationTool(editor: ToolEditorLike, config?: ConfigLike, options?: DelegationToolOptions): boolean;
/**
 * Creates a session `context` hook that shapes tool visibility per agent:
 *
 * - `oc_delegate` is director-only.
 * - `oc_cleanup` is director-only, fail-closed: unnamed and primary agents lose it too.
 * - `oc_doctor_apply` and `oc_client_init` are hidden from studio subagents;
 *   the director and primary agents such as `build` keep them.
 * - `oc_icons`/`oc_infographic` are limited to the director and visual roles.
 * - `oc_qa_check`/`oc_qa_proof` are limited to the director and Brand Guardian.
 *
 * It also remembers studio subagent sessions for the `execute.before` guard.
 * The installed host types expose a mutable `tools` record on the context
 * event, so hiding is a plain delete; when the record is absent nothing is
 * hidden.
 */
export declare function createContextHook(config?: ConfigLike | (() => ConfigLike | undefined)): ContextHook;
/** The fields of the host's permission evaluation that the guard reads and writes. */
export interface PermissionEvaluationLike {
    readonly sessionID: string;
    readonly agent?: string;
    readonly action: string;
    effect: "allow" | "ask" | "deny";
    message?: string;
}
/**
 * Creates the `permission` `evaluate` hook that denies `opencode_api` (Code Mode
 * `fetch("opencode:///api/...")`) and the `opencode_session_*` actions to studio
 * subagents and Creative Lab seats. Creating and prompting sessions would get
 * around the director-only tool guards. Role permissions are not used for this
 * because they would replace the host defaults.
 */
export declare function createPermissionHook(options: Pick<BeforeExecuteHookOptions, "ctx" | "config" | "getConfig" | "effortState">): (event: PermissionEvaluationLike) => Promise<void>;
/**
 * Creates the tool `execute.before` hook implementing effort-aware
 * delegation:
 *
 * - `oc_delegate` is director-only. Native `subagent` calls are rejected for
 *   the other agency roles and left untouched for any non-studio agent.
 * - `oc_delegate` calls are rewritten to `subagent` with a model reference
 *   whose `#variant` is verified against the live model catalog. Precedence is
 *   an explicit session lock, then a user-pinned role `#variant`, then the
 *   caller's `effort`, then the target role's `defaultEffort`, then the
 *   configured fallback default (fallback `balanced`).
 * - Every direct `subagent` call is tracked. Those that omit `model` also get
 *   the catalog-verified model for an explicit per-session tier lock injected.
 *   The configured global default effort is only a fallback for delegated
 *   calls, never a hard lock overriding role defaults. Model references are
 *   only emitted when a provider ID is available.
 */
export declare function createBeforeExecuteHook(options: BeforeExecuteHookOptions & {
    packageRoot?: string;
}): BeforeExecuteHook;
/**
 * Creates the tool `execute.after` hook that removes the active worker
 * recorded for a completed or failed delegated call. Background launches keep
 * the worker and bind it to the child session.
 */
export declare function createAfterExecuteHook(options: AfterExecuteHookOptions): AfterExecuteHook;
//# sourceMappingURL=delegation.d.ts.map