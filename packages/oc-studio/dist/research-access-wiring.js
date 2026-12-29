import { delegatingSessionOf } from "./delegation-workers.js";
import { createResearchAccessGuard } from "./research-access-guard.js";
const MAX_PARENT_HOPS = 8;
const MAX_TRACKED_SESSIONS = 1_024;
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function createResearchAccessWiring(options) {
    const { ctx, effortState, ...state } = options;
    /** Session to parent; "" records a confirmed root. A session's parent never changes. */
    const parents = new Map();
    const parentOf = (sessionID) => parents.get(sessionID) || delegatingSessionOf(effortState, sessionID) || parents.get(sessionID);
    const rootOf = (sessionID) => {
        let current = sessionID;
        const seen = new Set();
        while (current && !seen.has(current) && seen.size < MAX_PARENT_HOPS) {
            seen.add(current);
            const parent = parentOf(current);
            if (!parent)
                break;
            current = parent;
        }
        return current;
    };
    const learn = async (sessionID) => {
        let current = sessionID;
        for (let hop = 0; current && hop < MAX_PARENT_HOPS; hop += 1) {
            let parent = parents.get(current);
            if (parent === undefined) {
                try {
                    const raw = await ctx.session?.get({ sessionID: current });
                    const info = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
                    if (!isRecord(info))
                        return;
                    const found = info.parentID ?? info.parentId;
                    parent = typeof found === "string" ? found.trim() : "";
                }
                catch {
                    return;
                }
                parents.set(current, parent);
                if (parents.size > MAX_TRACKED_SESSIONS)
                    parents.delete(parents.keys().next().value);
            }
            current = parent;
        }
    };
    const guard = createResearchAccessGuard({ resolveRootSessionId: rootOf, ...state });
    /** Until something is blocked there is nothing to look up. */
    let armed = false;
    return {
        async shapeContext(event) {
            if (armed)
                await learn(event.sessionID);
            guard.shapeContext(event);
        },
        /** Only a prompt on a confirmed root session lifts the block. */
        async onPrompt(sessionID) {
            if (!armed)
                return;
            await learn(sessionID);
            if (parents.get(sessionID) === "" && !delegatingSessionOf(effortState, sessionID))
                guard.clearSession(sessionID);
        },
        async checkBefore(event) {
            if (!guard.isWebSearchTool(event.tool))
                return;
            if (armed)
                await learn(event.sessionID);
            guard.checkBefore(event);
        },
        async recordAfter(event) {
            if (!guard.isWebSearchTool(event.tool))
                return;
            await learn(event.sessionID);
            armed = guard.recordAfter({
                tool: event.tool,
                sessionID: event.sessionID,
                ...(event.status ? { status: event.status } : {}),
                error: event.error,
                output: isRecord(event.result) ? event.result.output : undefined,
            }) || armed;
        },
    };
}
//# sourceMappingURL=research-access-wiring.js.map