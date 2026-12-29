/** Connects the research access guard to session lineage and the host hooks. */
import type { AfterExecuteEventLike, BeforeExecuteEventLike, ContextHookEventLike } from "./delegation-types.js";
import { delegatingSessionOf } from "./delegation-workers.js";
import { createResearchAccessGuard } from "./research-access-guard.js";
import type { ResearchAccessGuardOptions } from "./research-access-guard.js";
import type { SessionWorkspaceContextLike } from "./session-workspace.js";

const MAX_PARENT_HOPS = 8;
const MAX_TRACKED_SESSIONS = 1_024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createResearchAccessWiring(
  options: { ctx: SessionWorkspaceContextLike; effortState: object }
    & Pick<ResearchAccessGuardOptions, "isWebSearchUnconfigured" | "isGuiAttached">,
) {
  const { ctx, effortState, ...state } = options;
  /** Session to parent; "" records a confirmed root. A session's parent never changes. */
  const parents = new Map<string, string>();

  const parentOf = (sessionID: string): string | undefined =>
    parents.get(sessionID) || delegatingSessionOf(effortState, sessionID) || parents.get(sessionID);

  const rootOf = (sessionID?: string): string | undefined => {
    let current = sessionID;
    const seen = new Set<string>();
    while (current && !seen.has(current) && seen.size < MAX_PARENT_HOPS) {
      seen.add(current);
      const parent = parentOf(current);
      if (!parent) break;
      current = parent;
    }
    return current;
  };

  const learn = async (sessionID: string | undefined): Promise<void> => {
    let current = sessionID;
    for (let hop = 0; current && hop < MAX_PARENT_HOPS; hop += 1) {
      let parent = parents.get(current);
      if (parent === undefined) {
        try {
          const raw = await ctx.session?.get({ sessionID: current });
          const info = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
          if (!isRecord(info)) return;
          const found = info.parentID ?? info.parentId;
          parent = typeof found === "string" ? found.trim() : "";
        } catch {
          return;
        }
        parents.set(current, parent);
        if (parents.size > MAX_TRACKED_SESSIONS) parents.delete(parents.keys().next().value!);
      }
      current = parent;
    }
  };

  const guard = createResearchAccessGuard({ resolveRootSessionId: rootOf, ...state });
  /** Until something is blocked there is nothing to look up. */
  let armed = false;

  return {
    async shapeContext(event: ContextHookEventLike): Promise<void> {
      if (armed) await learn(event.sessionID);
      guard.shapeContext(event);
    },
    /** Only a prompt on a confirmed root session lifts the block. */
    async onPrompt(sessionID: string): Promise<void> {
      if (!armed) return;
      await learn(sessionID);
      if (parents.get(sessionID) === "" && !delegatingSessionOf(effortState, sessionID)) guard.clearSession(sessionID);
    },
    async checkBefore(event: BeforeExecuteEventLike): Promise<void> {
      if (!guard.isWebSearchTool(event.tool)) return;
      if (armed) await learn(event.sessionID);
      guard.checkBefore(event);
    },
    async recordAfter(event: AfterExecuteEventLike): Promise<void> {
      if (!guard.isWebSearchTool(event.tool)) return;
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
