/** Reads whether a campaign child is still running, for reconciliation after a restart. */
import type { Plugin } from "@opencode/plugin";
import type { SessionProbe } from "../campaign-continuity.js";
import { isRecord } from "./util.js";

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const isNotFound = (error: unknown): boolean =>
  isRecord(error) && [error._tag, error.name].some((tag) => /(?:Session\.|Session)NotFoundError/.test(text(tag)));

/** The host reports a running session through `time`, and a finished one through `outcome`. */
export function sessionProbe(ctx: Plugin.Context): SessionProbe {
  return async (sessionID) => {
    let raw: unknown;
    try {
      raw = await ctx.session.get({ sessionID } as Parameters<typeof ctx.session.get>[0]);
    } catch (error) {
      if (isNotFound(error)) return undefined;
      throw error;
    }
    const info = isRecord(raw) && isRecord(raw.data) ? raw.data : raw;
    if (!isRecord(info)) return undefined;
    const time = isRecord(info.time) ? info.time : {};
    const busy = Number(time.busy ?? Number.NaN);
    const running = busy > 0 && !(Number(time.idle ?? Number.NaN) >= busy);
    const outcome = text(info.outcome);
    const status = outcome === "succeeded" ? "completed" : outcome || text(info.status);
    return {
      ...(running ? { active: true } : typeof info.active === "boolean" ? { active: info.active } : {}),
      ...(running || !status ? {} : { status }),
      ...(info.deleted === true ? { deleted: true } : {}),
    };
  };
}
