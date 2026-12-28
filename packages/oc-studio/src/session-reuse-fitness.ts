/** Pure decision on whether a child session may be reused for a new delegation. */
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";

/** What the watchdog and tracker currently know about a child session. */
export interface ChildReuseState {
  interrupted: boolean;
  deleted: boolean;
  active: boolean;
  /** Skills the child has activated; absent when that history is unknown. */
  loadedSkills?: readonly string[];
}

export type ReuseBlock =
  | "child-deleted"
  | "child-interrupted"
  | "agent-mismatch"
  | "root-mismatch";

export interface ReuseFacts extends Partial<ChildReuseState> {
  childID: string;
  requestedAgent: string;
  childAgent?: string;
  /** Role the local worker tracker holds for this child. */
  trackedAgent?: string;
  childRootID?: string;
  callerRootID?: string;
}

export type SteerBlock = "creative-lab-seat" | "unverified-identity";

export type ReuseDecision =
  | { action: "reuse" }
  | { action: "steer"; childID: string; note: string }
  | { action: "block"; reason: SteerBlock; message: string }
  | { action: "fresh"; reason: ReuseBlock; note: string; promptNote: string };

/** Placeholder role name that says nothing about the real agent. */
const GENERIC_AGENT = "subagent";

const REASONS: Record<ReuseBlock, string> = {
  "child-deleted": "it was deleted",
  "child-interrupted": "the watchdog interrupted it",
  "agent-mismatch": "it belongs to a different specialist",
  "root-mismatch": "it belongs to a different conversation",
};

function known(value: string | undefined): value is string {
  return !!value && value !== GENERIC_AGENT;
}

function blockOf(facts: ReuseFacts, childAgent: string | undefined): ReuseBlock | undefined {
  if (facts.deleted) return "child-deleted";
  if (facts.interrupted) return "child-interrupted";
  const { requestedAgent, childRootID, callerRootID } = facts;
  if (known(requestedAgent) && known(childAgent) && requestedAgent !== childAgent) {
    return "agent-mismatch";
  }
  if (childRootID && callerRootID && childRootID !== callerRootID) return "root-mismatch";
  return undefined;
}

function sanitizeId(value: string): string {
  const cleaned = value.replace(/[\r\n\t\x00-\x1f\x7f]+/g, " ").trim();
  return cleaned.length > 64 ? `${cleaned.slice(0, 61)}...` : cleaned || "unknown";
}

/** A running child is steered only on positive identity, and never replaced by a duplicate. */
function assessActive(facts: ReuseFacts, childAgent: string | undefined): ReuseDecision {
  const child = sanitizeId(facts.childID);
  if ([facts.requestedAgent, facts.childAgent, facts.trackedAgent].includes(CREATIVE_LAB_SEAT_ID)) {
    return {
      action: "block",
      reason: "creative-lab-seat",
      message:
        `Session ${child} is an active Creative Lab seat and cannot be steered; wait for it to finish. ` +
        `No duplicate worker was started.`,
    };
  }
  const { requestedAgent, childRootID, callerRootID } = facts;
  const sameAgent = known(requestedAgent) && known(childAgent) && requestedAgent === childAgent;
  if (!sameAgent || !childRootID || childRootID !== callerRootID) {
    return {
      action: "block",
      reason: "unverified-identity",
      message:
        `Session ${child} is still active but its role or conversation could not be verified; ` +
        `it was not steered and no duplicate worker was started. Wait for it to finish, then delegate again.`,
    };
  }
  const note = `Steered active ${sanitizeId(requestedAgent)} (${child})`;
  return { action: "steer", childID: facts.childID, note };
}

/** Unknown facts never block reuse of an idle child. */
export function assessSessionReuse(facts: ReuseFacts): ReuseDecision {
  const childAgent = known(facts.childAgent) ? facts.childAgent : facts.trackedAgent;
  const reason = blockOf(facts, childAgent);
  if (!reason) return facts.active ? assessActive(facts, childAgent) : { action: "reuse" };
  const agent = sanitizeId(facts.requestedAgent);
  const child = sanitizeId(facts.childID);
  const plain = REASONS[reason];
  return {
    action: "fresh",
    reason,
    note: `Fresh session for ${agent}: ${plain} (${child})`,
    promptNote:
      `[OC-Studio] The previous child session could not be reused (${plain}). ` +
      `Treat this as a new assignment and inspect existing outputs before editing.`,
  };
}
