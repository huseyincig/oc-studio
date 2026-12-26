/** Connects the resilience, continuity, fallback, lease and telemetry modules to the live server. */
import type { Plugin } from "@opencode/plugin";
import { CampaignContinuity, verifyBackgroundClaimReceipt } from "./campaign-continuity.js";
import type { CampaignWorker, FallbackState, SessionProbe } from "./campaign-continuity.js";
import {
  MAX_FALLBACKS, detailLists, displayPath, restorableFallbacks, retiredFallback, text as cleanText,
} from "./campaign-continuity-entry.js";
import type { OcStudioConfig } from "./config.js";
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
import { resolveSessionWorkspaceRoot } from "./session-workspace.js";
import { createShellEnvGuard } from "./shell-env-guard.js";
import { parseModelRef } from "./variants.js";
import type { ModelInfoLike } from "./variants.js";
import type { WorkerCompletionInfo, WorkerInterruptionInfo, WorkerWatchdog } from "./worker-watchdog.js";

const MAX_TRACKED_SESSIONS = 1_000;
const PROJECT_PATH = /\bprojects\/\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*/i;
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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const text = (value: unknown): string => (typeof value === "string" ? value : "");

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_TRACKED_SESSIONS) map.delete(map.keys().next().value!);
}

const isNotFound = (error: unknown): boolean =>
  isRecord(error) && [error._tag, error.name].some((tag) => /(?:Session\.|Session)NotFoundError/.test(text(tag)));

/** The host reports a running session through `time`, and a finished one through `outcome`. */
function sessionProbe(ctx: Plugin.Context): SessionProbe {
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

export function createStudioRuntime(options: StudioRuntimeOptions) {
  const { ctx, getConfig, effortState, cooldowns, signal, emitState } = options;
  let watchdog: WorkerWatchdog | undefined;
  let fallbacks: ModelFallbackController | undefined;
  /** Child session to the root campaign that owns it. */
  const children = new Map<string, string>();
  const startedAt = new Map<string, number>();
  const brokenMcps = new Set<string>();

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
        refresh(root);
      },
      onSettledWorker: (worker, outcome, root) => {
        const childID = worker.childSessionID;
        remember(children, childID, root);
        // Its terminal event was lost with the stream; supervision must not nudge a finished child.
        const type = outcome === "completed" ? "session.execution.succeeded" : "session.execution.interrupted";
        void watchdog?.handleEvent({ type, data: { sessionID: childID } });
        releaseBackgroundChild(effortState, childID, outcome, onWorkerChange);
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
    fallbacks.hydrateActiveFallback({
      sessionID, agent, primaryRef: primaryModel, fallbackRef: activeModel,
      switchedAt: switchedAt ?? Date.now(), reason: (reason ?? "transient") as FailureClass,
    });
    const primary = parseModelRef(primaryModel);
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
    if (detail.councilId) void continuity.setCouncil(root, detail.councilId);
    // A reused child may still be on the switch that was retired when it last finished.
    const switched = fallbacks?.getActiveFallbacks().find((item) => item.sessionID === childSessionID);
    if (switched) persistFallback(root, switched, true);
  };

  const onWorkerChange = (event: WorkerUpdatedEvent): Promise<void> => {
    if (event.status === "running") recordChild(event.sessionID, (detail) => detail.id === event.workerId);
    return options.emitWorker(event);
  };

  const onChildBoundByCall = (parentID: string, callID: string, childID: string): void => {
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
    await continuity.addVerifiedDeliverables(root, verifiedPaths.map((item) => ({ ...item, agent })));
    const project = verifiedPaths.map((item) => PROJECT_PATH.exec(item.path)?.[0]).find(Boolean);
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
      void continuity.getRecord(sessionID).then((record) =>
        record ? continuity.recordDirectorFailure(sessionID, failure) : undefined,
      );
    }
    void syncStamps(sessionID);
  };

  const onSessionDeleted = (sessionID: string): void => {
    const root = children.get(sessionID);
    children.delete(sessionID);
    startedAt.delete(sessionID);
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

  const getFallbackStatus = (sessionID: string): FallbackStatus | undefined => {
    const all = fallbacks?.getActiveFallbacks() ?? [];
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
      ...(entry ? stateOfFallback(entry, true) : { active: false }),
      ...(coolingModels.length ? { coolingModels } : {}),
      ...(switches.length ? { fallbacks: switches } : {}),
    };
  };

  const getContinuitySnapshot = async (sessionID: string): Promise<CampaignContinuityStatus | undefined> => {
    const snapshot = await continuity.getSnapshot(sessionID);
    if (!snapshot) return undefined;
    const councilId = (await continuity.getRecord(sessionID))?.councilId;
    const workspaceDir = await resolveSessionWorkspaceRoot(ctx, sessionID, options.workspaceDir);
    const lists = detailLists(snapshot, (path) => displayPath(path, workspaceDir));
    return { ...snapshot, ...lists, ...(councilId ? { councilId } : {}) };
  };

  const refreshMcps = async (): Promise<void> => {
    const mcp = (ctx as unknown as { mcp?: { list?: () => unknown } }).mcp;
    if (typeof mcp?.list !== "function") return;
    try {
      const entries = normalizeMcpEntries(await mcp.list());
      brokenMcps.clear();
      for (const { name, status } of entries) {
        if (name.startsWith("oc-") && BROKEN_MCP.test(status.trim())) brokenMcps.add(name);
      }
    } catch {
      // The warning is advisory; keep the last known state.
    }
  };

  /** Runs on a fresh delegation that is about to launch. */
  const onDelegated = (event: BeforeExecuteEventLike): void => {
    if (event.tool !== "subagent" || !isRecord(event.input)) return;
    const input = event.input;
    const project = PROJECT_PATH.exec(text(input.prompt))?.[0];
    if (project) void continuity.setActiveProject(event.sessionID, project);
    if (input.sessionID) return recordChild(event.sessionID, (d) => d.childSessionID === input.sessionID);
    const missing = (REQUIRED_MCPS[text(input.agent)] ?? []).filter((name) => brokenMcps.has(name));
    if (missing.length === 0) return;
    input.prompt = `${text(input.prompt)}\n\n[oc-studio] Warning: MCP server not connected: ${missing.join(", ")}.`;
  };

  const acquireLease = lease.wrapBefore(async () => undefined);
  const releaseSlot = gate.wrapAfter(async () => undefined);

  return {
    onWorkerChange,
    wrapBefore: (base: BeforeExecuteHook): BeforeExecuteHook => {
      const admit = gate.wrapBefore(async (event) => {
        await base(event);
        onDelegated(event);
      });
      // The lease is taken last, so it is not held while a call queues at the resource gate.
      return async (event) => {
        await admit(event);
        try {
          await acquireLease(event);
        } catch (error) {
          // A refused call never runs, so it must not keep the slot it was just given.
          await releaseSlot({ ...event, status: "error" } as Parameters<AfterExecuteHook>[0]);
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
      delegation: Omit<Parameters<typeof registerModelFallbackHooks>[1], "onFallbackChange">,
      handles: RegistrationLike[],
    ): Promise<void> {
      fallbacks = await registerModelFallbackHooks(ctx.session, { ...delegation, onFallbackChange }, handles);
      const shell = (ctx as unknown as { shell?: Plugin.Context["shell"] }).shell;
      if (shell?.hook) handles.push(await shell.hook("create.before", createShellEnvGuard()));
      try {
        handles.push(await ctx.session.hook("experimental.idle", (event) => {
          gate.reconcileIdle(event.sessionID, event.background);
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
      ready = hydrate().catch(() => undefined);
      void ready.then(reconcile).catch(() => undefined);
    },
    async dispose(): Promise<void> {
      gate.dispose();
      lease.dispose();
      await continuity.dispose({ preserveEntries: true });
    },
  };
}

export type StudioRuntime = ReturnType<typeof createStudioRuntime>;
