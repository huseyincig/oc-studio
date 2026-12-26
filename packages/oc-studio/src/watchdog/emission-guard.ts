/** Layer 0: decides whether one more watchdog steer is worth sending to a worker. */
export type SteerKind = "silent" | "repetition" | "tool_loop" | "interrupt";

export const STEER_IMMUNE_MS = 10_000;

const SEVERITY: Record<SteerKind, number> = {
  silent: 1,
  repetition: 2,
  tool_loop: 2,
  interrupt: 3,
};
const DUPLICATE_OVERLAP = 0.6;
const MAX_REMEMBERED_ALERTS = 16;

export interface SteerRequest {
  kind: SteerKind;
  /** Discriminating text of the alert, without message boilerplate. */
  key: string;
  /** Alerts from different episodes are never duplicates of each other. */
  episode?: number;
  now: number;
  budget: number;
  active: boolean;
  phase: string;
  /** A reminder: budgeted apart, so it never uses up or delays a real nudge. */
  soft?: boolean;
}

interface SentAlert {
  soft: boolean;
  tokens: Set<string>;
  rank: number;
  episode: number | undefined;
}

function tokensOf(key: string): Set<string> {
  const normalized = key.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, "");
  return new Set(normalized.split(/\s+/).filter(Boolean));
}

function overlap(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  const union = a.size + b.size - shared;
  return union === 0 ? 1 : shared / union;
}

export class EmissionGuard {
  private sent: SentAlert[] = [];
  private count = 0;
  private softCount = 0;
  private lastAt: number | undefined;
  private lastRank = 0;

  /** True when the steer may be sent; an allowed steer is recorded. */
  allow(request: SteerRequest): boolean {
    if (!request.active || request.phase === "idle") return false;
    const soft = request.soft === true;
    if ((soft ? this.softCount : this.count) >= request.budget) return false;
    const rank = SEVERITY[request.kind];
    const immune = this.lastAt !== undefined && request.now - this.lastAt < STEER_IMMUNE_MS;
    if (immune && rank <= this.lastRank) return false;
    const tokens = tokensOf(request.key);
    const duplicate = this.sent.some(
      (alert) =>
        (soft || !alert.soft) &&
        alert.rank >= rank &&
        alert.episode === request.episode &&
        overlap(alert.tokens, tokens) >= DUPLICATE_OVERLAP,
    );
    if (duplicate) return false;
    this.sent.push({ soft, tokens, rank, episode: request.episode });
    if (this.sent.length > MAX_REMEMBERED_ALERTS) this.sent.shift();
    if (soft) {
      this.softCount += 1;
      return true;
    }
    this.count += 1;
    this.lastAt = request.now;
    this.lastRank = rank;
    return true;
  }

  noteInterrupt(now: number): void {
    this.lastAt = now;
    this.lastRank = SEVERITY.interrupt;
  }

  /** Restores the budget; only the post-interrupt immune window outlives a turn. */
  resetTurn(): void {
    this.sent = [];
    this.count = 0;
    this.softCount = 0;
    if (this.lastRank < SEVERITY.interrupt) {
      this.lastAt = undefined;
      this.lastRank = 0;
    }
  }
}
