/** Layer 4: active work whose end event may have been lost while the stream was disconnected. */
import { shellIdOf, toolCallIdOf } from "./payload.js";
import { phaseAfterWork } from "./turns.js";
import type { WatchdogRuntime, WatchdogState } from "./types.js";
import { nonEmpty } from "./util.js";

const MIN_UNCONFIRMED_GRACE_MS = 600_000;

/** Only the model's next turn produces these, after its tools have settled. */
const NEXT_TURN_EVENTS: ReadonlySet<string> = new Set([
  "session.step.started",
  "session.reasoning.started",
  "session.reasoning.delta",
  "session.text.started",
  "session.text.delta",
  "session.tool.input.started",
  "session.tool.input.delta",
  "session.tool.called",
]);

/** The work keeps counting as active; only later evidence or a long quiet spell drops it. */
export function markUnconfirmed(state: WatchdogState, now: number): void {
  if (!state.activeToolIds.size && !state.activeShellIds.size && !state.compacting) return;
  state.unconfirmed = {
    since: now,
    tools: new Set(state.activeToolIds),
    shells: new Set(state.activeShellIds),
    compacting: state.compacting,
  };
}

function dropUnconfirmed(state: WatchdogState): void {
  const lost = state.unconfirmed;
  if (!lost) return;
  state.unconfirmed = undefined;
  // `pendingTools` stays, so a late success still records its output path.
  for (const id of lost.tools) state.activeToolIds.delete(id);
  for (const id of lost.shells) state.activeShellIds.delete(id);
  if (lost.compacting) state.compacting = false;
}

/** Applied to every in-turn event before it is handled. */
export function settleUnconfirmed(state: WatchdogState, type: string, data: Record<string, unknown>): void {
  const lost = state.unconfirmed;
  if (!lost) return;
  const callID = toolCallIdOf(data);
  if (callID && lost.tools.has(callID) && type.startsWith("session.tool.")) {
    lost.tools.delete(callID);
    return;
  }
  if (type.startsWith("session.shell.")) lost.shells.delete(shellIdOf(data));
  if (type.startsWith("session.compaction.")) lost.compacting = false;
  if (!NEXT_TURN_EVENTS.has(type)) return;
  // Tools run while their own step is still streaming, so that step proves nothing.
  const step = nonEmpty(data.assistantMessageID);
  if (step && [...lost.tools].some((id) => state.pendingTools.get(id)?.step === step)) return;
  dropUnconfirmed(state);
}

export function expireUnconfirmed(rt: WatchdogRuntime, state: WatchdogState, now: number): void {
  if (!state.unconfirmed) return;
  const grace = Math.max(rt.config.activeToolMultiplier * rt.config.silentWarnMs, MIN_UNCONFIRMED_GRACE_MS);
  if (now - Math.max(state.unconfirmed.since, state.lastEventAt) < grace) return;
  dropUnconfirmed(state);
  state.phase = phaseAfterWork(state);
}
