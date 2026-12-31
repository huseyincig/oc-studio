/** Connects the resilience, continuity, fallback, lease and telemetry modules to the live server. */
import type { Plugin } from "@opencode/plugin";
import { parseProjectPath } from "./asset-priority.js";
import { CampaignContinuity, verifyBackgroundClaimReceipt } from "./campaign-continuity.js";
import type { CampaignWorker, FallbackState } from "./campaign-continuity.js";
import {
  MAX_FALLBACKS, detailLists, displayPath, restorableFallbacks, retiredFallback, text as cleanText,
} from "./campaign-continuity-entry.js";
import type { OcStudioConfig } from "./config.js";
import { DELEGATE_TOOL_NAME, MCP_WARNING_PREFIX } from "./delegation.js";
import { findProjectReferences } from "./delegation-receipt.js";
import type { AfterExecuteHook, BeforeExecuteEventLike, BeforeExecuteHook } from "./delegation-types.js";
import { adoptBackgroundWorker, bindChildToCall } from "./delegation-workers-model.js";
import { releaseBackgroundChild } from "./delegation-workers.js";
import { normalizeMcpEntries } from "./doctor/doctor-probes-env.js";
import type { EffortStateManager, StorageLike } from "./effort-state.js";
import { classifyFailure } from "./failure-classifier.js";
import type { FailureClass } from "./failure-classifier.js";
import { coalesced, createFileWriteLease } from "./file-write-lease.js";
import type { HardwareBudget } from "./hardware-budget.js";
import { registerModelFallbackHooks } from "./model-fallback-hooks.js";
import type { ActiveFallback, FallbackChange, ModelFallbackController } from "./model-fallback-hooks.js";
import { modelKey } from "./model-fallback.js";
import type { ModelCooldownStore } from "./model-fallback.js";
import { createResourceGate } from "./resource-gate.js";
import type { CampaignContinuityStatus, FallbackStatus } from "./rpc-telemetry.js";
import type { WorkerUpdatedEvent } from "./rpc-tool-surfaces.js";
import { resolveRootSessionId, resolveSessionWorkspaceRoot } from "./session-workspace.js";
import { createShellEnvGuard } from "./shell-env-guard.js";
import { parseModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";
import { sessionProbe } from "./watchdog/session-probe.js";
import type { WorkerCompletionInfo, WorkerInterruptionInfo, WorkerWatchdog } from "./worker-watchdog.js";

const MAX_TRACKED_SESSIONS = 1_000;
const CAMPAIGN_SLUG = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*/i;
const BROKEN_MCP = /^(?:failed|disconnected|error|needs[_-]auth|needs[_-]client[_-]registration)$/i;
/** The authoring servers a role cannot do its own work without. */
const REQUIRED_MCPS: Record<string, readonly string[]> = {
  "art-director": ["oc-inkscape", "oc-gimp", "oc-krita"],
  "motion-designer": ["oc-krita"],
};

interface RegistrationLike {
  dispose: () => Promise<void> | void;
}

export interface StudioRuntimeOptions {
  ctx: Plugin.Context;
  getConfig: () => OcStudioConfig;
  effortState: EffortStateManager;
  storage: StorageLike;
  workspaceDir: string;
  cooldowns: ModelCooldownStore;
  hardware: HardwareBudget;
  getModelCatalog: () => Promise<ModelInfoLike[]>;
  getStaticActive: () => number;
  signal: AbortSignal;
  emitState: (sessionID: string) => Promise<void>;
  emitWorker: (event: WorkerUpdatedEvent) => Promise<void>;
  onGateChange: () => void;
  /** A child whose terminal event was lost, confirmed finished by reconciliation. */
  onChildSettled?: (childSessionID: string, outcome: "completed" | "interrupted") => void;
  onChildBound?: (parentID: string, callID: string, childID: string) => void;
  /** A launch refused after the delegation hook ran, which gets no `execute.after`. */
  onLaunchRefused?: (event: BeforeExecuteEventLike) => void;
  /** A session is about to go idle with no background work left; awaited, so it must be bounded. */
  onIdle?: (sessionID: string) => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** The first dated campaign folder a delegation names, as a workspace-relative path. */
function campaignInPrompt(prompt: string, workspaceDir: string): string | undefined {
  const root = `${workspaceDir.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  for (const { channel, slug } of findProjectReferences(prompt.replace(/\\/g, "/").replaceAll(root, ""))) {
    const campaign = CAMPAIGN_SLUG.exec(slug)?.[0];
    if (campaign) return parseProjectPath(`${channel ? `${channel}/` : ""}projects/${campaign}`)?.projectRoot;
  }
  return undefined;
}

/** The campaign folder holding a produced file. */
function campaignOfFile(path: string, workspaceDir: string): string | undefined {
  const segments = displayPath(path, workspaceDir).replace(/\\/g, "/").split("/");
  const parsed = parseProjectPath(segments.join("/"));
  return parsed && segments.length > parsed.prefixSegments ? parsed.projectRoot : undefined;
}

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_TRACKED_SESSIONS) map.delete(map.keys().next().value!);
}

export function createStudioRuntime(options: StudioRuntimeOptions) {
  const { ctx, getConfig, effortState, cooldowns, signal, emitState } = options;
  let watchdog: WorkerWatchdog | undefined;
  let fallbacks: ModelFallbackController | undefined;
  /** Child session to the root campaign that owns it. */
  const children = new Map<string, string>();
  const startedAt = new Map<string, number>();
  const brokenMcps = new Set<string>();
  /** Same-provider swaps, kept apart from the controller's so they are never switched back. */
  const swapped = new Map<string, { entry: ActiveFallback; root: string }>();

  const gate = createResourceGate({
    hardware: options.hardware,
    signal,
    getStaticActive: options.getStaticActive,
    onWaitChange: (sessionID, waiting) => watchdog?.setResourceWait(sessionID, waiting),
    onChange: options.onGateChange,
  });
  const lease = createFileWriteLease({
    workspaceDir: options.workspaceDir,
    resolveWorkspaceDir: (sessionID) => resolveSessionWorkspaceRoot(ctx, sessionID, options.workspaceDir),
    onChange: coalesced(options.onGateChange),
  });
  const sessionDomain = ctx.session as unknown as { instructions?: { entry?: object } };
  const continuity = new CampaignContinuity({
    storage: options.storage,
    entry: () => sessionDomain.instructions?.entry,
  });
  const probe = sessionProbe(ctx);
  const rootOf = (sessionID: string): string => children.get(sessionID) ?? sessionID;
  const refresh = (sessionID: string): void => void emitState(sessionID).catch(() => undefined);
  /** A finished child keeps its switch in memory for reuse, but a reload must not revive it. */
  const retireFallback = (root: string, sessionID: string): void => {
    void continuity.getRecord(root).then((record) => {
      const retired = retiredFallback(record, sessionID);
      return retired && continuity.setFallbackState(root, retired);
    });
  };

  const reconcile = async (): Promise<void> => {
    await continuity.reconcileActiveWorkers(probe, {
      onReadoptedWorker: (worker: CampaignWorker, root) => {
        adoptBackgroundWorker(effortState, root, worker);
        gate.renewStaticChild(worker.childSessionID);
        // A reloaded worker in a silent phase sends no event that would enroll it.
        const data = { sessionID: worker.childSessionID, parentID: root, agent: worker.agent };
        void watchdog?.handleEvent({ type: "session.execution.started", data });
        refresh(root);
      },
      onSettledWorker: (worker, outcome, root) => {
        const childID = worker.childSessionID;
        remember(children, childID, root);
        // Its terminal event was lost with the stream; supervision must not nudge a finished child.
        const type = outcome === "completed" ? "session.execution.succeeded" : "session.execution.interrupted";
        void watchdog?.handleEvent({ type, data: { sessionID: childID } });
        gate.releaseStaticChild(childID);
        releaseBackgroundChild(effortState, childID, outcome, onWorkerChange);
        options.onChildSettled?.(childID, outcome);
        retireFallback(root, childID);
        children.delete(childID);
        refresh(root);
      },
    });
  };

  const restoreFallback = (root: string, saved: FallbackState): void => {
    const { sessionID, agent, primaryModel, activeModel, reason, switchedAt, untilMs } = saved;
    if (!fallbacks || !sessionID || !agent || !primaryModel || !activeModel) return;
    if (sessionID !== root) remember(children, sessionID, root);
    const entry: ActiveFallback = {
      sessionID, agent, primaryRef: primaryModel, fallbackRef: activeModel,
      switchedAt: switchedAt ?? Date.now(), reason: (reason ?? "transient") as FailureClass,
    };
    const primary = parseModelRef(primaryModel);
    // Only a cross-provider fallback was switched by the plugin and may be switched back.
    if (primary?.providerID.toLowerCase() === parseModelRef(activeModel)?.providerID.toLowerCase()) {
      remember(swapped, sessionID, { entry, root });
    } else fallbacks.hydrateActiveFallback(entry);
    const remaining = (untilMs ?? 0) - Date.now();
    // Without this the reload would send the session straight back to a cooling primary.
    if (primary && remaining > 0) cooldowns.mark(modelKey(primary.providerID, primary.modelID), remaining, reason as FailureClass | undefined);
  };

  /** Restores retry budgets and known children before anything may overwrite them. */
  const hydrate = async (): Promise<void> => {
    const roots: Array<{ rootSessionID: string; installed: boolean; interrupted: Array<[string, number]> }> = [];
    let sequence = 0;
    for (const rootSessionID of await continuity.activeRoots()) {
      const record = await continuity.getRecord(rootSessionID);
      if (!record) continue;
      for (const worker of record.activeWorkers) remember(children, worker.childSessionID, rootSessionID);
      const restorable = restorableFallbacks(record);
      for (const saved of restorable) restoreFallback(rootSessionID, saved);
      for (const { sessionID } of record.fallbacks ?? []) {
        if (sessionID && !restorable.some((item) => item.sessionID === sessionID)) retireFallback(rootSessionID, sessionID);
      }
      const interrupted = Object.entries(record.interruptStamps);
      sequence = Math.max(sequence, ...interrupted.map(([, stamp]) => stamp));
      roots.push({ rootSessionID, installed: true, interrupted });
    }
    watchdog?.hydrateRecovery({ sequence, roots });
  };
  let ready: Promise<void> = Promise.resolve();

  const syncStamps = async (root: string): Promise<void> => {
    await ready;
    if (!watchdog || signal.aborted) return;
    const saved = watchdog.snapshotRecovery().roots.find((item) => item.rootSessionID === root);
    const next = new Map(saved?.interrupted ?? []);
    const record = await continuity.getRecord(root);
    for (const key of Object.keys(record?.interruptStamps ?? {})) {
      if (!next.has(key)) await continuity.setInterruptStamp(root, key, undefined);
    }
    for (const [key, stamp] of next) await continuity.setInterruptStamp(root, key, stamp);
  };

  /** Records a running child once the worker detail names it. */
  const recordChild = (root: string, match: (detail: { id: string; childSessionID?: string }) => boolean): void => {
    const detail = effortState.getWorkerDetails(root).find(match);
    const childSessionID = detail?.childSessionID;
    if (!detail || !childSessionID || detail.status !== "running" || children.has(childSessionID)) return;
    remember(children, childSessionID, root);
    void continuity.workerStarted(root, {
      childSessionID,
      agent: detail.roleId,
      workerKey: detail.id,
      ...(detail.taskSummary ? { taskSummary: detail.taskSummary } : {}),
      ...(detail.startedAt ? { startedAt: detail.startedAt } : {}),
      ...(detail.councilId ? { councilId: detail.councilId } : {}),
    });
    // A review critiques a campaign's council; it must not replace it.
    if (detail.councilId && detail.seatRound !== "critique") void continuity.setCouncil(root, detail.councilId);
    // A reused child may still be on the switch that was retired when it last finished.
    const switched = activeFallbacks().find((item) => item.sessionID === childSessionID);
    if (switched) persistFallback(root, switched, true);
  };

  const onWorkerChange = (event: WorkerUpdatedEvent): Promise<void> => {
    if (event.status === "running") recordChild(event.sessionID, (detail) => detail.id === event.workerId);
    return options.emitWorker(event);
  };

  const onChildBoundByCall = (parentID: string, callID: string, childID: string): void => {
    options.onChildBound?.(parentID, callID, childID);
    if (!bindChildToCall(effortState, parentID, callID, childID)) return;
    recordChild(parentID, (detail) => detail.childSessionID === childID);
  };

  const onWorkerCompleted = async (info: WorkerCompletionInfo): Promise<void> => {
    const { rootSessionID: root, childSessionID, agent, finalText, producedFiles, workerKey } = info;
    void syncStamps(root);
    const workspaceDir = await resolveSessionWorkspaceRoot(ctx, root, options.workspaceDir);
    const receipt = await verifyBackgroundClaimReceipt({
      finalText, workspaceDir, agent, producedFiles, roles: getConfig().roles,
    });
    const { verifiedPaths, missingPaths } = receipt;
    if (signal.aborted || (verifiedPaths.length === 0 && missingPaths.length === 0)) return;
    const base = { roleId: agent, ...(workerKey ? { workerId: workerKey } : {}) };
    for (const { path } of verifiedPaths) {
      const name = path.slice(path.lastIndexOf("/") + 1) || path;
      effortState.recordActivity(root, { ...base, kind: "export", label: `Produced ${name}`, path, status: "completed" });
    }
    if (missingPaths.length > 0) {
      const shown = missingPaths.map((path) => displayPath(path, workspaceDir)).join(", ");
      const label = `Claimed files missing from ${agent} (${childSessionID}): ${shown}`;
      console.warn(`[oc-studio] ${label}`);
      effortState.recordActivity(root, { ...base, kind: "qa", label, status: "warning" });
    }
    // Advisory only: nothing is delegated for it.
    const reviewed = (await continuity.getRecord(root))?.verifiedDeliverables ?? [];
    const unchecked = agent === "brand-guardian" ? [] : verifiedPaths.filter((item) => !reviewed.some((done) =>
      done.agent === "brand-guardian" && done.path === item.path && done.sizeBytes === item.sizeBytes));
    if (unchecked.length > 0) {
      const label = `No brand-guardian QA yet for ${unchecked.length} file(s) from ${agent}`;
      effortState.recordActivity(root, { ...base, kind: "qa", label, status: "pending" });
    }
    await continuity.addVerifiedDeliverables(root, verifiedPaths.map((item) => ({ ...item, agent })));
    const project = verifiedPaths.map((item) => campaignOfFile(item.path, workspaceDir)).find(Boolean);
    if (project) await continuity.setActiveProject(root, project);
    refresh(root);
  };

  const onWorkerInterrupted = (info: WorkerInterruptionInfo): void => {
    const { rootSessionID: root, childSessionID, agent, reason, producedFiles, workerKey } = info;
    if (!children.has(childSessionID)) {
      remember(children, childSessionID, root);
      void continuity.workerStarted(root, { childSessionID, agent, workerKey: workerKey ?? agent });
    }
    void continuity.workerInterrupted(root, childSessionID, reason, producedFiles);
    void syncStamps(root);
  };

  const onTerminalSession = (
    sessionID: string,
    status: "completed" | "failed" | "interrupted",
    event: { data?: unknown },
  ): void => {
    const began = startedAt.get(sessionID);
    startedAt.delete(sessionID);
    const model = watchdog?.getSessionUsage(sessionID)?.lastModel;
    // Without the start time an old success could clear a newer cooldown.
    if (status === "completed" && model && began !== undefined) {
      fallbacks?.onSessionModelSuccess(sessionID, model, began);
    }
    const root = children.get(sessionID);
    if (root !== undefined) {
      children.delete(sessionID);
      retireFallback(root, sessionID);
      void (status === "completed"
        ? continuity.workerSettled(root, sessionID)
        : continuity.workerInterrupted(root, sessionID, status));
      void syncStamps(root);
      return;
    }
    if (status === "completed") {
      void continuity.clearDirectorFailure(sessionID, began);
    } else if (status === "failed") {
      const failure = classifyFailure(isRecord(event.data) ? event.data.error : undefined);
      // An untracked child is not the Director; a turn started meanwhile supersedes the failure.
      void resolveRootSessionId(ctx, sessionID).then((owner) =>
        owner === sessionID && !startedAt.has(sessionID)
          ? continuity.recordDirectorFailure(sessionID, failure)
          : undefined,
      );
    }
    void syncStamps(sessionID);
  };

  const onSessionDeleted = (sessionID: string): void => {
    const root = children.get(sessionID);
    children.delete(sessionID);
    startedAt.delete(sessionID);
    swapped.delete(sessionID);
    if (root !== undefined) {
      retireFallback(root, sessionID);
      void continuity.workerInterrupted(root, sessionID, "session deleted");
    }
    void continuity.forgetSession(sessionID);
  };

  const untilOf = (entry: ActiveFallback): number | undefined => {
    const primary = parseModelRef(entry.primaryRef);
    const key = primary && modelKey(primary.providerID, primary.modelID);
    return cooldowns.snapshot().find((item) => item.model === key)?.untilMs;
  };
  const stateOfFallback = (entry: ActiveFallback, active: boolean) => {
    const untilMs = active ? untilOf(entry) : undefined;
    return {
      active,
      primaryModel: entry.primaryRef,
      activeModel: active ? entry.fallbackRef : entry.primaryRef,
      reason: entry.reason,
      ...(untilMs !== undefined ? { untilMs } : {}),
    };
  };
  const persistFallback = (root: string, entry: ActiveFallback, active: boolean): void => {
    const { sessionID, agent, switchedAt } = entry;
    void continuity.setFallbackState(root, { ...stateOfFallback(entry, active), sessionID, agent, switchedAt });
  };
  const onFallbackChange = (change: FallbackChange): void => {
    const root = rootOf(change.sessionID);
    const { agent } = change;
    persistFallback(root, change, change.active);
    if (change.active) {
      const label = cleanText(`${agent}: ${change.primaryRef} -> ${change.fallbackRef}`)!;
      effortState.recordActivity(root, { kind: "fallback", label, roleId: agent, status: "fallback" });
    }
    refresh(root);
  };

  const onSameProviderFallback = (entry: ActiveFallback): void => {
    remember(swapped, entry.sessionID, { entry, root: rootOf(entry.sessionID) });
    onFallbackChange({ ...entry, active: true });
  };

  /** The session moved to another role or model, so its recorded swap no longer describes it. */
  const onPrimaryRequest = (sessionID: string, agent: string, primaryKey: string): boolean => {
    const tracked = swapped.get(sessionID);
    if (!tracked) return false;
    const primary = parseModelRef(tracked.entry.primaryRef);
    if (tracked.entry.agent === agent && primary && modelKey(primary.providerID, primary.modelID) === primaryKey) {
      return false;
    }
    swapped.delete(sessionID);
    // The stored root, because a finished child is no longer filed under it.
    persistFallback(tracked.root, tracked.entry, false);
    refresh(tracked.root);
    return true;
  };

  /** A same-provider swap ends by itself once its primary stops cooling. */
  const activeFallbacks = (): ActiveFallback[] => {
    const switched = fallbacks?.getActiveFallbacks() ?? [];
    const all = [...switched];
    for (const { entry, root } of [...swapped.values()]) {
      if (untilOf(entry) !== undefined) {
        if (!switched.some((item) => item.sessionID === entry.sessionID)) all.push(entry);
        continue;
      }
      swapped.delete(entry.sessionID);
      // A finished child's switch is already retired, and it is no longer filed under its root.
      if (root === entry.sessionID || children.has(entry.sessionID)) onFallbackChange({ ...entry, active: false });
    }
    return all;
  };

  const getFallbackStatus = (sessionID: string): FallbackStatus | undefined => {
    const all = activeFallbacks();
    const entry =
      all.find((item) => item.sessionID === sessionID) ?? all.find((item) => rootOf(item.sessionID) === sessionID);
    const now = Date.now();
    const coolingModels = cooldowns.snapshot().filter((item) => item.untilMs > now);
    if (!entry && coolingModels.length === 0) return undefined;
    // The session's own switch comes first, then its newest children, so the cap never hides it.
    const own = (item: ActiveFallback): number => Number(item.sessionID === sessionID);
    const switches = all
      .filter((item) => rootOf(item.sessionID) === sessionID || own(item))
      .sort((a, b) => own(b) - own(a) || b.switchedAt - a.switchedAt)
      .slice(0, MAX_FALLBACKS)
      .map((item) => {
        const { active: _active, ...shown } = stateOfFallback(item, true);
        return { sessionID: item.sessionID, agent: item.agent, ...shown, switchedAt: item.switchedAt };
      });
    return {
      // Once the primary has cooled down, the next request goes back to it.
      ...(entry ? stateOfFallback(entry, untilOf(entry) !== undefined) : { active: false }),
      ...(coolingModels.length ? { coolingModels } : {}),
      ...(switches.length ? { fallbacks: switches } : {}),
    };
  };

  const getContinuitySnapshot = async (
    sessionID: string,
    resolvedDir?: string,
  ): Promise<CampaignContinuityStatus | undefined> => {
    const snapshot = await continuity.getSnapshot(sessionID);
    if (!snapshot) return undefined;
    const councilId = (await continuity.getRecord(sessionID))?.councilId;
    const workspaceDir = resolvedDir ?? (await resolveSessionWorkspaceRoot(ctx, sessionID, options.workspaceDir));
    const lists = detailLists(snapshot, (path) => displayPath(path, workspaceDir));
    return { ...snapshot, ...lists, ...(councilId ? { councilId } : {}) };
  };

  let mcpRead = 0;
  const refreshMcps = async (): Promise<void> => {
    const mcp = (ctx as unknown as { mcp?: { list?: () => unknown } }).mcp;
    if (typeof mcp?.list !== "function") return;
    const read = ++mcpRead;
    try {
      const entries = normalizeMcpEntries(await mcp.list());
      if (read !== mcpRead) return;
      brokenMcps.clear();
      for (const { name, status } of entries) {
        if (name.startsWith("oc-") && BROKEN_MCP.test(status.trim())) brokenMcps.add(name);
      }
    } catch {
      // The warning is advisory; keep the last known state.
    }
  };

  const warnBrokenMcps = (input: Record<string, unknown>): void => {
    const missing = (REQUIRED_MCPS[text(input.agent).trim()] ?? []).filter((name) => brokenMcps.has(name));
    if (missing.length === 0) return;
    input.prompt = `${text(input.prompt)}\n\n${MCP_WARNING_PREFIX}${missing.join(", ")}.`;
  };

  /** Runs on a delegation that is about to launch or steer a child. */
  const onDelegated = async (event: BeforeExecuteEventLike): Promise<void> => {
    if (!isRecord(event.input)) return;
    const input = event.input;
    // An `oc_delegate` call that kept its name and names a child is a steer.
    if (event.tool === DELEGATE_TOOL_NAME && input.sessionID) return warnBrokenMcps(input);
    if (event.tool !== "subagent") return;
    const prompt = text(input.prompt);
    if (/projects[\\/]/.test(prompt)) {
      const workspaceDir = await resolveSessionWorkspaceRoot(ctx, event.sessionID, options.workspaceDir);
      const project = campaignInPrompt(prompt, workspaceDir);
      if (project) void continuity.setActiveProject(event.sessionID, project);
    }
    if (input.sessionID) recordChild(event.sessionID, (d) => d.childSessionID === input.sessionID);
    warnBrokenMcps(input);
  };

  const acquireLease = lease.wrapBefore(async () => undefined);
  const releaseSlot = gate.wrapAfter(async () => undefined);

  return {
    onWorkerChange,
    leaseTouches: (directory: string): boolean => lease.touches(directory),
    wrapBefore: (base: BeforeExecuteHook): BeforeExecuteHook => {
      const admit = gate.wrapBefore(async (event) => {
        await base(event);
        await onDelegated(event);
      });
      // The lease is taken last, so it is not held while a call queues at the resource gate.
      return async (event) => {
        try {
          await admit(event);
          try {
            await acquireLease(event);
          } catch (error) {
            // A refused call never runs, so it must not keep the slot it was just given.
            await releaseSlot({ ...event, status: "error" } as Parameters<AfterExecuteHook>[0]);
            throw error;
          }
        } catch (error) {
          options.onLaunchRefused?.(event);
          throw error;
        }
      };
    },
    wrapAfter: (base: AfterExecuteHook): AfterExecuteHook =>
      lease.wrapAfter(gate.wrapAfter(async (event) => {
        await base(event);
        for (const detail of effortState.getWorkerDetails(event.sessionID)) {
          recordChild(event.sessionID, (item) => item.id === detail.id);
        }
      })),
    async registerHooks(
      delegation: Omit<
        Parameters<typeof registerModelFallbackHooks>[1],
        "onFallbackChange" | "onSameProviderFallback" | "onPrimaryRequest"
      >,
      handles: RegistrationLike[],
    ): Promise<void> {
      fallbacks = await registerModelFallbackHooks(ctx.session, {
        ...delegation,
        onSameProviderFallback,
        onPrimaryRequest,
        onFallbackChange: (change) => {
          if (change.active) swapped.delete(change.sessionID);
          onFallbackChange(change);
        },
      }, handles);
      const shell = (ctx as unknown as { shell?: Plugin.Context["shell"] }).shell;
      if (shell?.hook) handles.push(await shell.hook("create.before", createShellEnvGuard()));
      try {
        handles.push(await ctx.session.hook("experimental.idle", async (event) => {
          gate.reconcileIdle(event.sessionID, event.background);
          if (event.background.length > 0) return;
          // Housekeeping only: it must never fail the host's execution.
          await options.onIdle?.(event.sessionID).catch(() => undefined);
        }));
      } catch {
        // Older hosts lack the hook; leases still expire on their own.
      }
    },
    handlerOptions: {
      getResourceGateSnapshot: () => {
        const activeWrites = lease.snapshot();
        return { ...gate.snapshot(), ...(activeWrites.length ? { activeWrites } : {}) };
      },
      getSessionUsage: (sessionID: string) => watchdog?.getSessionUsage(sessionID),
      getSessionLoadedSkills: (sessionID: string) => watchdog?.getSessionLoadedSkills(sessionID),
      getFallbackStatus,
      getContinuitySnapshot,
    },
    watchdogOptions: {
      onChildBoundByCall,
      onWorkerCompleted: (info: WorkerCompletionInfo) => void onWorkerCompleted(info).catch(() => undefined),
      onWorkerInterrupted,
      preserveRecoveryEntries: true,
    },
    lifecycleOptions: {
      onEvent: (event: { type: string; data?: unknown }): void => {
        gate.handleEvent(event);
        lease.handleEvent(event);
      },
      onReconnect: (): void => {
        gate.onReconnect();
        // Status changes sent while the stream was down are lost.
        void refreshMcps();
        void reconcile().catch(() => undefined);
      },
      onChildBoundByCall,
      onExecutionStarted: (sessionID: string): void => {
        remember(startedAt, sessionID, Date.now());
        if (!children.has(sessionID)) void continuity.clearDirectorFailure(sessionID);
      },
      onTerminalSession,
      onSessionDeleted,
    },
    refreshMcps,
    /** Startup recovery; runs in the background so setup never waits on it. */
    start(supervisor: WorkerWatchdog): void {
      watchdog = supervisor;
      // A server that failed before the subscription never sends a status change.
      void refreshMcps();
      ready = hydrate().catch(() => undefined);
      void ready.then(reconcile).catch(() => undefined);
    },
    async dispose(): Promise<void> {
      gate.dispose();
      lease.dispose();
      await effortState.flushActivity();
      await continuity.dispose({ preserveEntries: true });
    },
  };
}

export type StudioRuntime = ReturnType<typeof createStudioRuntime>;
