import { isEffortTier } from "./config.js";
import type { EffortTier, LoadedConfig, OcStudioConfig } from "./config.js";
import type {
  AfterExecuteEventLike, AfterExecuteHook, AfterExecuteHookOptions, BeforeExecuteEventLike, BeforeExecuteHook,
  BeforeExecuteHookOptions, ContextHook, ContextHookEventLike, DelegatedToolResult, DelegationToolOptions,
  ToolEditorLike,
} from "./delegation-types.js";
import { coolRolePrimary, isProviderTransportError, selectRoleModel } from "./model-fallback.js";
import {
  assertIdeationModelFree,
  assertNotDirectSeatCall,
  assertSeatTool,
  attachCouncilIdNotice,
  councilIdOfCall,
  filterSeatTools,
  isSeatCaller,
  readSeatRequest,
  resolveSeatTarget,
  seatPrompt,
  seatTracking,
} from "./creative-lab-seat.js";
import { formatModelRef } from "./variants.js";
import {
  activeWorkerCount,
  attachDelegatedChild,
  callerRoleOf,
  isChildTracked,
  onTrackedCallRollback,
  releaseDelegatedWorker,
  trackDelegatedWorker,
} from "./delegation-workers.js";
import { classifyFailure } from "./failure-classifier.js";
import type { FailureClass } from "./failure-classifier.js";
import { applyReuseDecision, consumeSteeredAfterCall, executePendingSteer, prepareReuseGate, queueSteer, sessionAgentOf } from "./session-reuse-gate.js";
import type { SteerCallContext } from "./session-reuse-gate.js";
import { OC_DOCTOR_APPLY_TOOL_NAME } from "./doctor/doctor-tools.js";
import { OC_CLIENT_INIT_TOOL_NAME } from "./client-workspace-tool.js";
import { OC_CLEANUP_TOOL_NAME } from "./cleanup/cleanup-types.js";
import { OC_ICONS_TOOL_NAME } from "./icons/icons-tool.js";
import { OC_INFOGRAPHIC_TOOL_NAME } from "./infographic/infographic-tool.js";
import { OC_QA_PROOF_TOOL_NAME } from "./qa/proof-tool.js";
import { OC_QA_CHECK_TOOL_NAME } from "./qa/qa-tool.js";
import {
  effectiveTierForDelegate, loadCatalogSafe, modelMetadata, parentIdOf, pinnedVariantOf,
  readSessionState, resolveDelegatedModelRef, resolveModelRefParts, resolveTargetBase, withoutVariant,
} from "./delegation-models.js";
import type { ModelRefParts } from "./delegation-models.js";
import { attachClaimReceipt, isUnfinished, resultTextOf } from "./delegation-receipt.js";
import { resultExcerptOf } from "./result-excerpt.js";
import { DEFAULT_ROLES } from "./default-roles.js";
import { assertSkillScope } from "./skill-scope.js";
import { hyperframesRefusal } from "./hyperframes-shell-guard.js";
import { shellCommandOf } from "./resource-gate-classify.js";
import { readTaskSkills, taskReferenceLine, taskSkillLine } from "./delegation-skills.js";
import { prepareReferences, recordReferences, referencesOf } from "./delegation-references.js";

export { findModelInfo, resolveModelRefParts } from "./delegation-models.js";
export type { ModelRefParts } from "./delegation-models.js";
export type * from "./delegation-types.js";

/** Tool name registered by this module and hidden from non-director agents. */
export const DELEGATE_TOOL_NAME = "oc_delegate";

/** Built-in host tool that `oc_delegate` is rewritten to before execution. */
export const SUBAGENT_TOOL_NAME = "subagent";

/** Starts the line the runtime wiring appends to a delegated prompt for a broken required MCP server. */
export const MCP_WARNING_PREFIX = "[oc-studio] Warning: MCP server not connected: ";

/** A steer's text is queued before the warning is added, so it is carried over at delivery. */
async function deliverSteer(options: DelegationToolOptions | undefined, input: unknown, context?: SteerCallContext) {
  const last = isRecord(input) ? stringValue(input.prompt)?.split("\n\n").at(-1) : undefined;
  const warning = last?.startsWith(MCP_WARNING_PREFIX) ? last : undefined;
  const session = options?.ctx?.session;
  const ctx: DelegationToolOptions["ctx"] =
    warning && typeof session?.prompt === "function"
      ? {
          ...options!.ctx,
          session: {
            ...session,
            prompt: (message, requestOptions) =>
              session.prompt!({ ...message, text: `${message.text}\n\n${warning}` }, requestOptions),
          },
        }
      : options?.ctx;
  const steered = await executePendingSteer(options?.effortState, ctx, input, context, options?.onSteered);
  return steered && warning ? { ...steered, content: `${steered.content}\n\n${warning}` } : steered;
}

/** Pure JSON Schema for the `oc_delegate` tool input. */
export const OC_DELEGATE_INPUT_SCHEMA = {
  type: "object",
  properties: {
    agent: { type: "string", minLength: 1, description: "Specialist role ID." },
    description: { type: "string", minLength: 1, description: "Short task label." },
    prompt: { type: "string", minLength: 1, description: "Self-contained assignment." },
    skills: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 5, description: "Optional skills to load first." },
    effort: { type: "string", enum: ["low", "balanced", "deep"], description: "Session lock or pinned role variant wins; default: role's." },
    sessionID: { type: "string", description: "Child to reuse for revision or steer while active; omit for new work or watchdog recovery." },
    seatModel: { type: "string", description: "Seat only: listed council model." },
    seatRound: { type: "string", enum: ["ideation", "critique"], description: "Seat round." },
    seatLens: { type: "string", maxLength: 120, description: "Seat view." },
    seatLabel: { type: "string", maxLength: 40, description: "Seat label." },
  },
  required: ["agent", "description", "prompt"],
  additionalProperties: false,
} as const;

type ConfigLike = OcStudioConfig | LoadedConfig;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function unwrapConfig(config: ConfigLike | undefined): OcStudioConfig | undefined {
  if (!config) return undefined;
  const maybe = config as { config?: unknown };
  if (isRecord(maybe.config) && !("roles" in config)) {
    return maybe.config as unknown as OcStudioConfig;
  }
  return config as OcStudioConfig;
}

function directorIdOf(config: OcStudioConfig | undefined): string {
  return config?.global?.directorId?.trim() ? config.global.directorId.trim() : "creative-director";
}

/**
 * Registers the fallback `oc_delegate` tool. The tool is excluded from Code
 * Mode (`codemode: false`) because delegation is rewritten by the
 * `execute.before` hook into a direct `subagent` call; if that hook is not
 * active the fallback `execute` fails with a clear diagnostic instead of
 * silently doing nothing. Returns true when the tool was added.
 */
export function registerDelegationTool(
  editor: ToolEditorLike,
  config?: ConfigLike,
  options?: DelegationToolOptions,
): boolean {
  if (typeof editor.get === "function") {
    try {
      const existing: unknown = editor.get(DELEGATE_TOOL_NAME);
      if (existing !== undefined && existing !== null) return false;
    } catch {
      // A failing lookup must not prevent registration.
    }
  }
  const directorId = directorIdOf(unwrapConfig(config));
  const description =
    `Delegate a focused task to an agency specialist subagent. ` +
    `Available to the Creative Director (${directorId}); the call is rewritten ` +
    `to the built-in subagent tool with a catalog-verified model variant ` +
    `before execution.` +
    (options?.seatSummary ? ` ${options.seatSummary}` : "");
  editor.add({
    name: DELEGATE_TOOL_NAME,
    description,
    input: OC_DELEGATE_INPUT_SCHEMA,
    options: { codemode: false },
    execute: async (input: unknown, context?: SteerCallContext): Promise<DelegatedToolResult> => {
      const steered = await deliverSteer(options, input, context);
      if (steered) return steered;
      const agent = isRecord(input) && typeof input.agent === "string" ? input.agent : "unknown";
      throw new Error(
        `oc_delegate for agent "${agent}" was not rewritten to the subagent tool: ` +
          `the execute.before delegation hook is not active. ` +
          `Register createBeforeExecuteHook on ctx.tool.hook("execute.before") so ` +
          `oc_delegate calls are rewritten before execution.`,
      );
    },
  });
  return true;
}

/** Roles besides the director that may see `oc_icons` and `oc_infographic`. */
const ICON_ROLE_IDS = new Set(["art-director", "motion-designer"]);

/** Every studio role except the director; build, plan and custom agents are not one. */
function isStudioSubagent(config: OcStudioConfig | undefined, agent: string): boolean {
  if (agent === directorIdOf(config)) return false;
  return Object.hasOwn(config?.roles ?? {}, agent) || Object.hasOwn(DEFAULT_ROLES, agent);
}

const MAX_STUDIO_SUBAGENT_SESSIONS = 512;
/** Sessions last seen running a studio subagent, for tool events that omit the agent. */
const studioSubagentSessions = new Map<string, string>();

function rememberSessionAgent(config: OcStudioConfig | undefined, sessionID: unknown, agent: string): void {
  if (typeof sessionID !== "string" || !sessionID || !agent) return;
  studioSubagentSessions.delete(sessionID);
  if (!isStudioSubagent(config, agent)) return;
  studioSubagentSessions.set(sessionID, agent);
  if (studioSubagentSessions.size > MAX_STUDIO_SUBAGENT_SESSIONS) {
    studioSubagentSessions.delete(studioSubagentSessions.keys().next().value!);
  }
}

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
export function createContextHook(
  config?: ConfigLike | (() => ConfigLike | undefined),
): ContextHook {
  return (event: ContextHookEventLike): void => {
    try {
      if (filterSeatTools(event)) return;
      const directorId = directorIdOf(
        unwrapConfig(typeof config === "function" ? config() : config),
      );
      if (!event || typeof event !== "object") return;
      rememberSessionAgent(
        unwrapConfig(typeof config === "function" ? config() : config),
        event.sessionID,
        String(event.agent ?? ""),
      );
      const tools: unknown = (event as ContextHookEventLike).tools;
      if (!tools || typeof tools !== "object" || Array.isArray(tools)) return;
      if (String(event.agent ?? "") !== directorId) {
        const record = tools as Record<string, unknown>;
        delete record[DELEGATE_TOOL_NAME];
        delete record[OC_CLEANUP_TOOL_NAME];
        // Only studio subagents lose these writers; build, plan and custom agents keep them.
        const agent = String(event.agent ?? "");
        if (!agent || isStudioSubagent(unwrapConfig(typeof config === "function" ? config() : config), agent)) {
          delete record[OC_DOCTOR_APPLY_TOOL_NAME];
          delete record[OC_CLIENT_INIT_TOOL_NAME];
        }
        if (!ICON_ROLE_IDS.has(String(event.agent ?? ""))) {
          delete record[OC_ICONS_TOOL_NAME];
          delete record[OC_INFOGRAPHIC_TOOL_NAME];
        }
        if (String(event.agent ?? "") !== "brand-guardian") {
          delete record[OC_QA_CHECK_TOOL_NAME];
          delete record[OC_QA_PROOF_TOOL_NAME];
        }
      }
    } catch {
      // Hiding is best-effort visibility shaping only.
    }
  };
}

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
export function createPermissionHook(
  options: Pick<BeforeExecuteHookOptions, "ctx" | "config" | "getConfig" | "effortState">,
): (event: PermissionEvaluationLike) => Promise<void> {
  const { ctx, effortState } = options;
  return async (event) => {
    const action = event.action.trim().toLowerCase();
    if (action !== "opencode_api" && !action.startsWith("opencode_session_")) return;
    const config = unwrapConfig(options.getConfig?.() ?? options.config);
    const { sessionID } = event;
    const agent =
      callerRoleOf(event, effortState) ??
      studioSubagentSessions.get(sessionID) ??
      (await sessionAgentOf(ctx, sessionID));
    const restricted =
      isSeatCaller({ sessionID, agent }, effortState) ||
      (agent ? isStudioSubagent(config, agent) : isChildTracked(effortState, sessionID));
    if (!restricted) return;
    event.effect = "deny";
    event.message =
      `${action} is restricted for delegated studio subagents and Creative Lab seats; ` +
      "report what you need to the coordinator.";
  };
}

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
export function createBeforeExecuteHook(
  options: BeforeExecuteHookOptions & { /** Enables `[Skill references]`. */ packageRoot?: string },
): BeforeExecuteHook {
  const { ctx, effortState, getModelCatalog } = options;
  const reuseGate = (childID: string | undefined, requestedAgent: string, callerSessionID: string) =>
    childID
      ? prepareReuseGate({
          ctx,
          effortState,
          childID,
          requestedAgent,
          callerSessionID,
          getChildReuseState: options.getChildReuseState,
        })
      : undefined;
  return async (event: BeforeExecuteEventLike): Promise<void> => {
    if (!event || typeof event !== "object") return;
    // Before the tool-name filter: the seat is limited to its allowlist for every tool.
    assertSeatTool(event, effortState);
    const config = unwrapConfig(options.getConfig?.() ?? options.config);
    const callerRole = callerRoleOf(event, effortState);
    const effectiveRole = callerRole ?? studioSubagentSessions.get(event.sessionID);
    assertSkillScope(event, config, effectiveRole);
    if (event.tool === "shell" || event.tool === "bash") {
      const refusal = hyperframesRefusal(shellCommandOf(event.input) ?? "");
      if (!refusal) return;
      const caller = effectiveRole ?? stringValue(event.agent) ?? (await sessionAgentOf(ctx, event.sessionID));
      const studio = caller
        ? caller === directorIdOf(config) || isStudioSubagent(config, caller)
        : isChildTracked(effortState, event.sessionID);
      if (studio) throw new Error(refusal);
      return;
    }
    // Hiding the tool is only visibility shaping; refuse the write here too.
    if (event.tool === OC_DOCTOR_APPLY_TOOL_NAME || event.tool === OC_CLIENT_INIT_TOOL_NAME) {
      const caller = effectiveRole ?? stringValue(event.agent) ?? (await sessionAgentOf(ctx, event.sessionID));
      if (caller && isStudioSubagent(config, caller)) {
        throw new Error(`${event.tool} is not available to the studio subagent "${caller}".`);
      }
    }
    // The tool's own check sees only `context.agent`; a tracked subagent session is known here without it.
    if (event.tool === OC_QA_CHECK_TOOL_NAME || event.tool === OC_QA_PROOF_TOOL_NAME) {
      const caller = effectiveRole ?? stringValue(event.agent);
      if (caller && caller !== "brand-guardian" && isStudioSubagent(config, caller)) {
        throw new Error(`${event.tool} is not available to the studio subagent "${caller}".`);
      }
    }
    if (event.tool === OC_CLEANUP_TOOL_NAME) {
      const director = directorIdOf(config);
      const caller = effectiveRole ?? stringValue(event.agent) ?? (await sessionAgentOf(ctx, event.sessionID));
      if (caller !== director || event.codemode === true) {
        throw new Error(`${event.tool} is restricted to direct calls by the director agent "${director}".`);
      }
      return;
    }
    if (event.tool !== DELEGATE_TOOL_NAME && event.tool !== SUBAGENT_TOOL_NAME) return;
    const directorId = directorIdOf(config);
    // Before the non-studio early return: no caller may launch a seat natively.
    if (event.tool === SUBAGENT_TOOL_NAME && isRecord(event.input)) assertNotDirectSeatCall(event.input.agent);
    // An unnamed caller is looked up; `oc_delegate` fails closed when the host cannot name it either.
    const callerAgent = (effectiveRole ?? stringValue(event.agent)) || (await sessionAgentOf(ctx, event.sessionID));
    if (callerAgent !== directorId && (callerAgent || event.tool === DELEGATE_TOOL_NAME)) {
      if (event.tool === SUBAGENT_TOOL_NAME && !Object.hasOwn(config?.roles ?? {}, callerAgent)) return;
      throw new Error(
        `${event.tool} is restricted to the configured director agent "${directorId}" (got "${callerAgent || "unknown"}").`,
      );
    }
    if (!isRecord(event.input)) return;
    const input = event.input;
    const sessionID = typeof event.sessionID === "string" ? event.sessionID : "";

    if (event.tool === DELEGATE_TOOL_NAME) {
      const agent = stringValue(input.agent);
      if (!agent) return;
      const seat = readSeatRequest(input);
      const skills = readTaskSkills(input.skills, OC_DELEGATE_INPUT_SCHEMA.properties.skills.maxItems);
      const role = config?.roles?.[agent];
      const sessionState = await readSessionState(effortState, sessionID);
      const tier = effectiveTierForDelegate(
        sessionState.explicit,
        input.effort,
        role,
        sessionState.mode,
      );
      const seatTarget = seat && (await resolveSeatTarget(seat, { ...options, config, sessionID }));
      const catalog = seatTarget?.catalog ?? (await loadCatalogSafe(getModelCatalog));
      // Seats never fall back: their model is an explicit council choice.
      const selected = seatTarget ? undefined : selectRoleModel(role, catalog, options.cooldowns);
      const base = seatTarget
        ? seatTarget.base
        : (selected?.base ?? (await resolveTargetBase(ctx, config, agent, sessionID)));
      // Precedence: session lock > user-pinned role variant > director effort > role default.
      const locked = isEffortTier(sessionState.explicit);
      const pinWins = !locked && !!pinnedVariantOf(base?.variant);
      let resolvedModelRef: string | undefined;
      if (base) {
        resolvedModelRef = resolveDelegatedModelRef(
          locked ? withoutVariant(base) : base,
          catalog,
          tier,
          seatTarget ? seatTarget.variantsByEffort : selected ? selected.variantsByEffort : role?.variantsByEffort,
        );
      }
      const requestedChild = stringValue(input.sessionID);
      // Primes the synchronous `workerLine` below; a failed probe only drops the advice.
      if (agent === "motion-designer" || agent === "art-director") {
        await options.hardware?.limits().catch(() => undefined);
      }
      const scratchPlan = seat ? undefined : await options.scratch?.prepare(sessionID, stringValue(input.prompt) ?? "");
      const prepared = seat ? undefined : await prepareReferences(options, sessionID, agent, input);
      const references = prepared?.note ? `\n\n${prepared.note}` : "";
      const gate = await reuseGate(requestedChild, agent, sessionID);
      // No await from here to tracking: parallel calls must see each other.
      const decision = gate?.();
      const prompt = stringValue(input.prompt) ?? "";
      const childPrompt = seat ? seatPrompt(seat, prompt) : `${prompt}${references}`;
      const loaded = requestedChild ? options.getChildReuseState?.(requestedChild)?.loadedSkills : undefined;
      const skillRequest = { config, agent, explicit: skills, loaded };
      // A steer keeps `oc_delegate`: its execute delivers into the running child and no worker starts.
      if (decision?.action === "block") throw new Error(decision.message);
      if (decision?.action === "steer") {
        const text = `${taskSkillLine({ ...skillRequest, session: "steer" })}${childPrompt}`;
        queueSteer(options, event, decision, { agent, sessionID, prompt, text });
        prepared?.record?.(decision.childID);
        return;
      }
      if (seat) assertIdeationModelFree(seat, effortState, sessionID, resolvedModelRef);
      event.tool = SUBAGENT_TOOL_NAME;
      const rewritten: Record<string, unknown> = {
        agent,
        description: stringValue(input.description) ?? "",
        prompt: childPrompt,
        ...(resolvedModelRef ? { model: resolvedModelRef } : {}),
        ...(requestedChild ? { sessionID: requestedChild } : {}),
      };
      event.input = rewritten;
      if (decision) applyReuseDecision(decision, rewritten, effortState, sessionID, agent);
      const childSessionID = stringValue(rewritten.sessionID);
      if (!childSessionID) {
        const active = activeWorkerCount(effortState, "motion-designer") + (agent === "motion-designer" ? 1 : 0);
        const hardwareLine = options.hardware?.workerLine(agent, active);
        if (hardwareLine) rewritten.prompt = `${hardwareLine}\n\n${String(rewritten.prompt)}`;
      }
      // Seats load only their round skill.
      if (!seat) {
        const skillLine = taskSkillLine({ ...skillRequest, session: childSessionID ? "reuse" : "fresh" });
        const referenceLine =
          !childSessionID && options.packageRoot
            ? taskReferenceLine({
                config, agent, explicitSkills: skills, packageRoot: options.packageRoot, existingPrompt: prompt,
              })
            : "";
        rewritten.prompt = `${skillLine}${referenceLine}${String(rewritten.prompt)}`;
      }
      const scratch = scratchPlan && options.scratch?.create(scratchPlan);
      if (scratch) rewritten.prompt = `${String(rewritten.prompt)}\n\n${scratch.line}`;
      trackDelegatedWorker(effortState, event, agent, childSessionID, {
        ...(options.onWorkerChange ? { onWorkerChange: options.onWorkerChange } : {}),
        ...modelMetadata(resolvedModelRef, base, pinWins ? undefined : tier, parentIdOf(input)),
        ...seatTracking(seat, effortState, sessionID, resolvedModelRef, prompt),
      });
      const forget = prepared?.record?.(childSessionID);
      if (forget) onTrackedCallRollback(event, forget);
      if (childSessionID) await options.scratch?.sealChild(childSessionID);
      if (scratch) await options.scratch?.commit(scratch, sessionID, callIdOf(event), childSessionID);
      return;
    }

    // Direct `subagent` call: always tracked; a model is only injected when the
    // caller omitted one and the session has an explicit tier lock.
    const agent = stringValue(input.agent) ?? "";
    const explicitModel = resolveModelRefParts(input.model);
    let base: ModelRefParts | undefined;
    let modelRef = explicitModel
      ? formatModelRef(explicitModel.providerID, explicitModel.modelID, explicitModel.variant)
      : undefined;
    let effort: EffortTier | undefined;
    if (!explicitModel && !isRecord(input.model)) {
      const sessionState = await readSessionState(effortState, sessionID);
      if (isEffortTier(sessionState.explicit)) {
        effort = sessionState.explicit;
        const catalog = await loadCatalogSafe(getModelCatalog);
        const role = config?.roles?.[agent];
        const selected = selectRoleModel(role, catalog, options.cooldowns);
        base = selected?.base ?? (await resolveTargetBase(ctx, config, agent, sessionID));
        if (base) {
          modelRef = resolveDelegatedModelRef(
            withoutVariant(base),
            catalog,
            effort,
            selected ? selected.variantsByEffort : role?.variantsByEffort,
          );
          if (modelRef) input.model = modelRef;
        }
      }
    }
    const role = agent || "subagent";
    const gate = await reuseGate(stringValue(input.sessionID), role, sessionID);
    const decision = gate?.();
    if (decision?.action === "block") throw new Error(decision.message);
    if (decision?.action === "steer") {
      const text = stringValue(input.prompt) ?? "";
      queueSteer(options, event, decision, { agent: role, sessionID, prompt: text, text });
      event.tool = DELEGATE_TOOL_NAME;
      const description = stringValue(input.description) ?? "Steer active worker";
      event.input = { agent: role, description, prompt: text, sessionID: decision.childID };
      return;
    }
    if (decision) applyReuseDecision(decision, input, effortState, sessionID, role);
    // Only a positively identified director's fresh launch; an unnamed caller is not one.
    if (callerAgent === directorId && !stringValue(input.sessionID) && typeof input.prompt === "string") {
      input.prompt = `${taskSkillLine({ config, agent, explicit: [], session: "fresh" })}${input.prompt}`;
    }
    trackDelegatedWorker(effortState, event, role, stringValue(input.sessionID), {
      ...(options.onWorkerChange ? { onWorkerChange: options.onWorkerChange } : {}),
      ...modelMetadata(modelRef, base, modelRef ? effort : undefined, parentIdOf(input)),
    });
    const reused = stringValue(input.sessionID);
    if (reused) await options.scratch?.sealChild(reused);
  };
}

const callIdOf = (event: { id?: string; callID?: string }): string => event.id ?? event.callID ?? "";

/** Child session id of a `subagent` call that returned while the child is still running. */
function backgroundChildOf(event: AfterExecuteEventLike): string | undefined {
  if (event.status === "error" || !isRecord(event.result)) return undefined;
  for (const candidate of [event.result, event.result.output, event.result.metadata]) {
    if (!isRecord(candidate) || candidate.status !== "running") continue;
    const sessionID = stringValue(candidate.sessionID);
    if (sessionID) return sessionID;
  }
  return undefined;
}

/** Remembers a failing primary so the next delegation takes the role fallback. */
function coolFailedPrimary(
  options: AfterExecuteHookOptions,
  event: AfterExecuteEventLike,
  failureClass: FailureClass,
): void {
  const config = unwrapConfig(options.getConfig?.() ?? options.config);
  const input = isRecord(event.input) ? event.input : {};
  const agent = stringValue(input.agent) ?? "";
  const explicit = resolveModelRefParts(input.model);
  const ran =
    input.model === undefined
      ? (config?.roles?.[agent]?.model ?? undefined)
      : explicit && formatModelRef(explicit.providerID, explicit.modelID);
  const providerExhausted = isProviderTransportError(event.error ?? event.result);
  coolRolePrimary(config, options.cooldowns, { agent, ran, failureClass, providerExhausted });
}

/**
 * Creates the tool `execute.after` hook that removes the active worker
 * recorded for a completed or failed delegated call. Background launches keep
 * the worker and bind it to the child session.
 */
export function createAfterExecuteHook(
  options: AfterExecuteHookOptions,
): AfterExecuteHook {
  const { effortState } = options;
  return async (event: AfterExecuteEventLike): Promise<void> => {
    if (!event || typeof event !== "object") return;
    if (consumeSteeredAfterCall(effortState, event)) return;
    if (event.tool !== DELEGATE_TOOL_NAME && event.tool !== SUBAGENT_TOOL_NAME) return;
    const backgroundChild = backgroundChildOf(event);
    const input = isRecord(event.input) ? event.input : {};
    const reported = isRecord(event.result) && isRecord(event.result.metadata) ? event.result.metadata : {};
    const child = backgroundChild ?? stringValue(input.sessionID) ?? stringValue(reported.sessionID);
    // A fresh Brand Guardian's session is only known once the host reports it.
    if (child && input.agent === "brand-guardian") {
      recordReferences(effortState, child, referencesOf(effortState, event.sessionID));
    }
    await options.scratch?.settle(event.sessionID, callIdOf(event), {
      prompt: stringValue(input.prompt) ?? "",
      running: backgroundChild !== undefined,
      ...(child ? { childSessionId: child } : {}),
      ...(event.status === "error" || (isRecord(event.result) && isUnfinished(event.result))
        ? { outcome: "failed" as const }
        : {}),
    });
    const councilId = councilIdOfCall(effortState, event);
    if (backgroundChild) {
      attachDelegatedChild(effortState, event, backgroundChild, options.onWorkerChange);
      attachCouncilIdNotice(event, councilId);
      return;
    }
    const failure =
      event.status === "error" ? classifyFailure(event.error ?? event.result) : undefined;
    if (failure) coolFailedPrimary(options, event, failure.failureClass);
    // Read before the receipt is appended to the reply.
    const resultExcerpt =
      !failure && isRecord(event.result) && !isUnfinished(event.result)
        ? resultExcerptOf(resultTextOf(event.result))
        : undefined;
    attachCouncilIdNotice(event, councilId);
    const workerId = releaseDelegatedWorker(effortState, event, {
      ...(resultExcerpt ? { resultExcerpt } : {}),
      ...(options.onWorkerChange ? { onWorkerChange: options.onWorkerChange } : {}),
      ...(failure
        ? { failureClass: failure.failureClass, errorSummary: failure.summary }
        : {}),
    });
    try {
      const config = unwrapConfig(options.getConfig?.() ?? options.config);
      await attachClaimReceipt(event, { ctx: options.ctx, roles: config?.roles ?? {}, effortState, ...(workerId ? { workerId } : {}) });
    } catch {
      // The receipt is informational; the worker slot is already released.
    }
  };
}
