/**
 * In-memory memory of a cancelled or denied `websearch`, per root session, so a
 * headless campaign stops retrying it. It only ever narrows what is callable:
 * permissions and config are never read or written.
 */
const MAX_BLOCKED_ROOTS = 512;
const MAX_ERROR_DEPTH = 4;
const WEB_SEARCH_TOOL = /^web_?search$/i;
const EXPLICIT_DENIAL = /web ?search (?:was )?cancell?ed|denied|permission|cannot answer|request for input/i;
const TRANSIENT = /etimedout|timed out|timeout|econnreset|econnrefused|\b50[234]\b|service unavailable/i;
/** Ambiguous on their own: a timed-out request is often reported as cancelled too. */
const GENERIC_CANCELLATION = /cancell?ed|rejected/i;
const ERROR_FIELDS = ["message", "error", "reason", "code", "type", "_tag", "name", "cause"];
const UNAVAILABLE_MESSAGE = "oc-studio-research-surface-unavailable: websearch was cancelled or denied in this session; stop websearch calls and finish the report from already-verified evidence with explicit missing coverage.";
function errorText(value, depth) {
    if (typeof value === "string")
        return value;
    if (depth >= MAX_ERROR_DEPTH || typeof value !== "object" || value === null)
        return "";
    return ERROR_FIELDS.map((field) => errorText(value[field], depth + 1))
        .filter(Boolean).join("\n");
}
function isDenialText(text) {
    return EXPLICIT_DENIAL.test(text) || (!TRANSIENT.test(text) && GENERIC_CANCELLATION.test(text));
}
export function createResearchAccessGuard(options = {}) {
    const blocked = new Map();
    const rootOf = (sessionID) => {
        const own = sessionID?.trim();
        if (!own)
            return undefined;
        try {
            return options.resolveRootSessionId?.(own)?.trim() || own;
        }
        catch {
            return own;
        }
    };
    const isWebSearchTool = (toolName) => typeof toolName === "string" && WEB_SEARCH_TOOL.test(toolName.trim());
    const isCancellationOrDenialError = (error) => isDenialText(errorText(error, 0));
    const isBlocked = (sessionID) => {
        const root = rootOf(sessionID);
        return root !== undefined && blocked.has(root);
    };
    return {
        isWebSearchTool,
        isCancellationOrDenialError,
        isBlocked,
        recordAfter(event) {
            // Completed search results may quote words such as "denied"; transient failures stay retryable.
            if (!isWebSearchTool(event.tool ?? "") || event.status === "completed")
                return false;
            if (!isDenialText(`${errorText(event.error, 0)}\n${errorText(event.output, 0)}`))
                return false;
            const root = rootOf(event.sessionID);
            if (root === undefined || blocked.has(root))
                return false;
            blocked.set(root, { reason: "cancelled-or-denied", at: Date.now() });
            if (blocked.size > MAX_BLOCKED_ROOTS)
                blocked.delete(blocked.keys().next().value);
            return true;
        },
        checkBefore(event) {
            if (isWebSearchTool(event.tool ?? "") && isBlocked(event.sessionID))
                throw new Error(UNAVAILABLE_MESSAGE);
        },
        shapeContext(event) {
            const { tools } = event;
            if (typeof tools !== "object" || tools === null || !isBlocked(event.sessionID))
                return;
            for (const name of Object.keys(tools)) {
                if (isWebSearchTool(name))
                    delete tools[name];
            }
        },
        clearSession(sessionID) {
            const root = rootOf(sessionID);
            if (root !== undefined)
                blocked.delete(root);
        },
    };
}
//# sourceMappingURL=research-access-guard.js.map