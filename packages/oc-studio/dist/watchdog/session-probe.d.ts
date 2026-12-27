/** Reads whether a campaign child is still running, for reconciliation after a restart. */
import type { Plugin } from "@opencode/plugin";
import type { SessionProbe } from "../campaign-continuity.js";
/** The host reports a running session through `time`, and a finished one through `outcome`. */
export declare function sessionProbe(ctx: Plugin.Context): SessionProbe;
//# sourceMappingURL=session-probe.d.ts.map