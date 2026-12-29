/** The hidden read-only council seat: agent registration, tool guard and `oc_delegate` rules. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OcStudioConfig, VariantsByEffort } from "./config.js";
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";
import { assignCouncil, hydrateCouncils } from "./creative-lab-council.js";
import { refreshCouncilDecisions } from "./creative-lab-meetings.js";
import { bareModelKey, buildCouncilPool, usableCouncilPool } from "./creative-lab-models.js";
import type {
  AfterExecuteEventLike,
  BeforeExecuteEventLike,
  BeforeExecuteHookOptions,
  ContextHookEventLike,
} from "./delegation.js";
import { loadCatalogSafe, resolveModelRefParts, resolveTargetBase } from "./delegation-models.js";
import type { ModelRefParts } from "./delegation-models.js";
import { resultTextOf } from "./delegation-receipt.js";
import { callIDOf, trackers } from "./delegation-workers-model.js";
import {
  delegatingSessionOf,
  isTrackedChildOf,
  pendingUnboundSeatRound,
  runningSeatModels,
} from "./delegation-workers.js";
import { registerRoles } from "./roles.js";
import { readSkillIds } from "./skill-scope.js";
import type { AgentEditorLike, ResolvedPrompts } from "./roles.js";
import { formatModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";
import type { WorkerDetail } from "./worker-activity.js";

// No grep: searching a directory would return lines of the chair record inside it.
const SEAT_TOOLS: ReadonlySet<string> = new Set(["read", "glob", "list", "skill"]);
const SEAT_FIELDS = ["seatModel", "seatRound", "seatLens", "seatLabel"] as const;
const SEARCH_TOOLS: ReadonlySet<string> = new Set(["read", "glob", "list"]);
const PATH_ARGS = ["path", "filePath", "pattern", "file", "dir", "directory", "include"] as const;
/** The chair's record, which holds rankings and peer syntheses. */
const CHAIR_RECORD = "concepts.md";
/** `concepts.md` and its `concepts-*.md` archives. */
const CHAIR_FILE = /^concepts(?:-.*)?\.md$/;
/** A wildcard segment aimed at those files. */
const CHAIR_WILDCARD = /^[*?]*concept[^/]*[*?[][^/]*(?:\.md)?$|^[*?]+concepts?[^/]*\.md$/;
/** Names a glob is tried against. */
const CHAIR_SAMPLES = [
  CHAIR_RECORD,
  "concepts-2026-01-01-0000.md",
  "concepts-2026-01-01-000000.md",
  "concepts-2026-01-01-000000-2.md",
];
/** A file the seat guard protects, by name, by aimed wildcard and by glob trial. */
interface GuardedFile {
  file: RegExp;
  wildcard: RegExp;
  samples: readonly string[];
}
const CHAIR_GUARD: GuardedFile = { file: CHAIR_FILE, wildcard: CHAIR_WILDCARD, samples: CHAIR_SAMPLES };
/** `storyboard.md` carries the chosen concept, so only critique seats may open it. */
const STORYBOARD_GUARD: GuardedFile = {
  file: /^storyboard(?:-.*)?\.md$/,
  wildcard: /^[*?]*storyboard[^/]*[*?[][^/]*(?:\.md)?$|^[*?]+storyboards?[^/]*\.md$/,
  samples: ["storyboard.md", "storyboard-2026-01-01-000000.md"],
};
const MAX_ALTERNATIVES = 64;
const MAX_SEAT_SESSIONS = 500;
/** Child sessions the context hook saw running as a seat. */
const seatSessions = new Set<string>();
/** Round of each seat session seen on a tracked worker; outlives the worker's release. */
const seatRounds = new Map<string, SeatRound>();
const FALLBACK_PROMPT =
  "You are an independent council seat. Work only from the assignment, load the skill it names, " +
  "do not modify anything, and return your result as text.";

export type SeatRound = "ideation" | "critique";

export interface SeatRequest {
  round: SeatRound;
  model?: string;
  lens?: string;
  label?: string;
}

function isSeat(agent: unknown): boolean {
  return typeof agent === "string" && agent.trim().toLowerCase() === CREATIVE_LAB_SEAT_ID;
}

function loadSeatPrompt(packageRoot: string): string {
  try {
    const text = readFileSync(join(packageRoot, "prompts", `${CREATIVE_LAB_SEAT_ID}.md`), "utf8").trim();
    return text || FALLBACK_PROMPT;
  } catch {
    return FALLBACK_PROMPT;
  }
}

/** Registers the agency roles and the hidden seat; a pre-existing user agent wins. */
export function registerStudioAgents(
  editor: AgentEditorLike,
  config: OcStudioConfig,
  prompts: ResolvedPrompts,
  packageRoot: string,
  ownedRoleIds: Set<string>,
): void {
  registerRoles(editor, config, prompts, { ownedRoleIds });
  if (editor.get(CREATIVE_LAB_SEAT_ID) !== undefined && !ownedRoleIds.has(CREATIVE_LAB_SEAT_ID)) return;
  const instructions = loadSeatPrompt(packageRoot);
  editor.update(CREATIVE_LAB_SEAT_ID, (agent) => {
    agent.id = CREATIVE_LAB_SEAT_ID;
    agent.name = "Creative Lab Seat";
    agent.mode = "subagent";
    agent.hidden = true;
    agent.description = "Independent read-only council seat; launched only through oc_delegate.";
    agent.instructions = {
      selected: instructions,
      unselected: "You are no longer acting as a council seat.",
    };
  });
  ownedRoleIds.add(CREATIVE_LAB_SEAT_ID);
}

/** Re-inserts a looked up entry, so the cap drops the least recently used one. */
function touchSeatSession(sessionID: string): boolean {
  if (!seatSessions.delete(sessionID)) return false;
  seatSessions.add(sessionID);
  return true;
}

function rememberRound(sessionID: string, round: SeatRound): SeatRound {
  seatRounds.delete(sessionID);
  seatRounds.set(sessionID, round);
  if (seatRounds.size > MAX_SEAT_SESSIONS) seatRounds.delete(seatRounds.keys().next().value!);
  return round;
}

export function forgetSeatSession(sessionID: string): void {
  seatSessions.delete(sessionID);
  seatRounds.delete(sessionID);
}

/** Leaves the seat only its read-only tools; returns false for every other agent. */
export function filterSeatTools(event: ContextHookEventLike): boolean {
  if (!isSeat(event?.agent)) return false;
  if (event.sessionID && !touchSeatSession(event.sessionID)) {
    seatSessions.add(event.sessionID);
    if (seatSessions.size > MAX_SEAT_SESSIONS) seatSessions.delete(seatSessions.values().next().value!);
  }
  for (const name of Object.keys(event.tools ?? {})) {
    if (!SEAT_TOOLS.has(name)) delete event.tools[name];
  }
  return true;
}

/** Without an agent on the event, the session decides, so the guard cannot be skipped. */
export function isSeatCaller(
  event: Pick<BeforeExecuteEventLike, "agent" | "sessionID">,
  effortState: object,
): boolean {
  if (typeof event.agent === "string" && event.agent.trim()) return isSeat(event.agent);
  return (
    touchSeatSession(event.sessionID) ||
    isTrackedChildOf(effortState, event.sessionID, CREATIVE_LAB_SEAT_ID)
  );
}

function seatRoundOf(sessionID: string, effortState: object): SeatRound | undefined {
  const state = effortState as {
    getWorkerDetails?(sessionID: string): WorkerDetail[];
    getWorkerHistory?(sessionID: string): WorkerDetail[];
  };
  const parent = delegatingSessionOf(effortState, sessionID);
  const rows = parent ? [...(state.getWorkerDetails?.(parent) ?? []), ...(state.getWorkerHistory?.(parent) ?? [])] : [];
  const round = rows.find((row) => row.childSessionID === sessionID && row.seatRound)?.seatRound;
  if (round !== "ideation" && round !== "critique") {
    // A just launched seat is not bound to its child yet; this guess is never cached.
    const cached = seatRounds.get(sessionID);
    if (cached) return rememberRound(sessionID, cached);
    return pendingUnboundSeatRound(effortState, CREATIVE_LAB_SEAT_ID) as SeatRound | undefined;
  }
  return rememberRound(sessionID, round);
}

/** Every alternative of a brace pattern, or undefined when there are too many to check. */
function expandBraces(value: string): string[] | undefined {
  let values = [value];
  for (;;) {
    const at = values.findIndex((entry) => /\{[^{}]*\}/.test(entry));
    if (at < 0) return values;
    const [group, body] = /\{([^{}]*)\}/.exec(values[at]!)!;
    values.splice(at, 1, ...body!.split(",").map((option) => values[at]!.replace(group, () => option)));
    if (values.length > MAX_ALTERNATIVES) return undefined;
  }
}

/** Whether a glob file name with literal stem text matches a sample; `*.md` has none. */
function globsSample(name: string, samples: readonly string[]): boolean {
  const segment = name.replace(/\[([^\]!^])\]/g, "$1");
  const stem = segment.replace(/\.[^.]*$/, "").replace(/\[[^\]]*\]/g, "");
  if (!/[*?[]/.test(name) || !/[a-z0-9]/.test(stem)) return false;
  const source = segment.replace(/\[!?[^\]]*\]|[*?]|[.+^${}()|[\]\\]/g, (token) => {
    if (token === "*") return ".*";
    if (token === "?") return ".";
    return token.length > 1 ? token.replace("[!", "[^") : `\\${token}`;
  });
  try {
    const glob = new RegExp(`^${source}$`);
    return samples.some((sample) => glob.test(sample));
  } catch {
    return true;
  }
}

function targetsFile(input: unknown, guard: GuardedFile): boolean {
  if (typeof input !== "object" || input === null) return false;
  return PATH_ARGS.some((argument) => {
    const value = (input as Record<string, unknown>)[argument];
    if (typeof value !== "string") return false;
    const alternatives = expandBraces(value.toLowerCase());
    if (!alternatives) return true;
    return alternatives
      .flatMap((entry) => entry.split(","))
      .some((entry) => {
        const segments = entry.split(/[\\/]/).map((segment) => segment.trim());
        const named = segments.some((segment) => guard.file.test(segment) || guard.wildcard.test(segment));
        return named || globsSample(segments.at(-1)!, guard.samples);
      });
  });
}

/** Execution-time half of the allowlist, for tools that reach the seat anyway. */
export function assertSeatTool(event: BeforeExecuteEventLike, effortState: object): void {
  if (!isSeatCaller(event, effortState)) return;
  if (!SEAT_TOOLS.has(event.tool)) {
    throw new Error(`The council seat is read-only; "${event.tool}" is not available to it.`);
  }
  if (event.tool === "skill") {
    const round = seatRoundOf(event.sessionID, effortState);
    if (!round) {
      throw new Error("The council seat round is not yet identified; no council skill can be loaded.");
    }
    const skill = `oc-creative-${round}`;
    if (!readSkillIds(event.input)?.every((id) => id === skill)) {
      throw new Error(`The council seat may load only its round skill: ${skill}.`);
    }
  }
  if (!SEARCH_TOOLS.has(event.tool)) return;
  if (targetsFile(event.input, CHAIR_GUARD)) {
    throw new Error(
      `Council seats work blind: ${CHAIR_RECORD} holds chair records and peer syntheses and cannot be accessed.`,
    );
  }
  // An unidentified round may be an ideation seat, so it is refused as well.
  if (targetsFile(event.input, STORYBOARD_GUARD) && seatRoundOf(event.sessionID, effortState) !== "critique") {
    throw new Error("Council ideation seats work blind: storyboard.md carries a chosen concept and cannot be accessed.");
  }
}

export function assertNotDirectSeatCall(agent: unknown): void {
  if (isSeat(agent)) {
    throw new Error(`Launch ${CREATIVE_LAB_SEAT_ID} through oc_delegate, not the native subagent tool.`);
  }
}

function oneLine(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, max) || undefined;
}

/** Validates the seat fields of an `oc_delegate` input; undefined for every other agent. */
export function readSeatRequest(input: Record<string, unknown>): SeatRequest | undefined {
  const present = (value: unknown): boolean => value !== undefined && value !== null && value !== "";
  if (!isSeat(input.agent)) {
    const field = SEAT_FIELDS.find((name) => present(input[name]));
    if (field) throw new Error(`${field} is only valid for agent "${CREATIVE_LAB_SEAT_ID}".`);
    return undefined;
  }
  // Tracking and the seat guard match the id exactly, so a respelled one must not launch.
  if (String(input.agent).trim() !== CREATIVE_LAB_SEAT_ID) {
    throw new Error(`Use the exact agent id "${CREATIVE_LAB_SEAT_ID}".`);
  }
  if (Array.isArray(input.skills) && input.skills.length > 0) {
    throw new Error(`skills is not valid for ${CREATIVE_LAB_SEAT_ID}; council seats load only their round skill.`);
  }
  const round = input.seatRound;
  if (round !== "ideation" && round !== "critique") {
    throw new Error('A council seat requires seatRound "ideation" or "critique".');
  }
  if (present(input.sessionID)) {
    throw new Error("Every council seat starts a fresh session; omit sessionID.");
  }
  const model = oneLine(input.seatModel, 200);
  const lens = oneLine(input.seatLens, 120);
  const label = oneLine(input.seatLabel, 40);
  return { round, ...(model ? { model } : {}), ...(lens ? { lens } : {}), ...(label ? { label } : {}) };
}

/**
 * Picks the seat's base model. A listed model always comes from the usable
 * pool; a critique without one uses the session model. The returned catalog is
 * limited to that provider so variant resolution can never switch providers.
 */
export async function resolveSeatTarget(
  seat: SeatRequest,
  options: Pick<BeforeExecuteHookOptions, "ctx" | "getCouncilModels" | "getModelCatalog"> &
    Partial<Pick<BeforeExecuteHookOptions, "effortState">> & {
      config: OcStudioConfig | undefined;
      sessionID: string;
    },
): Promise<{
  base: ModelRefParts | undefined;
  catalog: ModelInfoLike[];
  variantsByEffort: VariantsByEffort | undefined;
}> {
  const { config } = options;
  // Before assignment, so a seat launched after a restart can join its stored council.
  if (options.effortState) {
    await hydrateCouncils(options.effortState, options.sessionID);
    try {
      await refreshCouncilDecisions(options.ctx, options.effortState, options.sessionID);
    } catch {
      // Best-effort: the launch goes on with the decisions already known.
    }
  }
  const pool = options.getCouncilModels?.() ?? (config ? buildCouncilPool(config, new Map()) : []);
  const all = await loadCatalogSafe(options.getModelCatalog);
  const usable = usableCouncilPool(pool, all);
  if (seat.round === "ideation" && (!seat.model || usable.length < 2)) {
    throw new Error(
      "Council ideation needs seatModel and at least 2 usable council models; " +
        `usable: ${usable.join("; ") || "none"}. Otherwise use single-model ideation.`,
    );
  }
  let base: ModelRefParts | undefined;
  if (seat.model) {
    const wanted = bareModelKey(seat.model);
    const match = usable.find((ref) => bareModelKey(ref) === wanted);
    if (!match) {
      throw new Error(`seatModel is not a usable council model. Valid: ${usable.join("; ") || "none"}.`);
    }
    base = resolveModelRefParts(match);
  } else {
    base = await resolveTargetBase(options.ctx, options.config, CREATIVE_LAB_SEAT_ID, options.sessionID);
  }
  const catalog = all.filter((entry) => entry.providerID === base?.providerID);
  const key = base ? bareModelKey(formatModelRef(base.providerID, base.modelID)) : "";
  return { base, catalog, variantsByEffort: config?.global.creativeLab?.variantsByModel?.[key] };
}

/** Must run in the same synchronous block as tracking, so parallel calls see each other. */
export function assertIdeationModelFree(
  seat: SeatRequest,
  effortState: object,
  sessionID: string,
  modelRef: string | undefined,
): void {
  if (seat.round !== "ideation" || !modelRef) return;
  if (runningSeatModels(effortState, sessionID, "ideation").some((model) => bareModelKey(model) === bareModelKey(modelRef))) {
    throw new Error("An ideation seat with this model is already running; choose another council model.");
  }
}

/** Prefixes the assignment. The header never names a model or another seat. */
export function seatPrompt(seat: SeatRequest, prompt: string): string {
  const lens = seat.lens ? ` Lens: ${seat.lens}` : "";
  return `[Council ${seat.round} seat] Load skill oc-creative-${seat.round}.${lens}\n\n${prompt}`;
}

/** Council of a seat call; read it before the worker is released. */
export function councilIdOfCall(effortState: object, event: AfterExecuteEventLike): string | undefined {
  const callID = callIDOf(event);
  return callID ? trackers.get(effortState)?.byCall.get(`${event.sessionID}:${callID}`)?.councilId : undefined;
}

/** Tells the chair which council id to stamp on its decision document. */
export function attachCouncilIdNotice(event: AfterExecuteEventLike, councilId: string | undefined): void {
  const result = event.result as Record<string, unknown> | null | undefined;
  if (!councilId || event.status === "error" || typeof result !== "object" || result === null) return;
  const line = `Council ID: ${councilId} (when writing this council's decision, stamp <!-- oc-council: ${councilId} --> on line 1 of concepts.md).`;
  const content = Array.isArray(result.content)
    ? [...result.content, { type: "text", text: line }]
    : [resultTextOf(result), line].filter(Boolean).join("\n\n");
  const metadata = result.metadata as Record<string, unknown> | undefined;
  event.result = { ...result, content, metadata: { ...metadata, ocCouncilId: councilId } };
}

/** Worker telemetry fields for a seat; assigns its council, so call it where the seat is tracked. */
export function seatTracking(
  seat: SeatRequest | undefined,
  effortState: object,
  sessionID: string,
  modelRef: string | undefined,
  prompt: string,
) {
  if (!seat) return {};
  return {
    councilId: assignCouncil(effortState, sessionID, seat, modelRef, prompt),
    seatRound: seat.round,
    ...(seat.label ? { seatLabel: seat.label } : {}),
    ...(seat.lens ? { seatLens: seat.lens } : {}),
  };
}
