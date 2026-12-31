import { existsSync, statSync } from "node:fs";
import type { Plugin } from "@opencode/plugin";
import { createAssetListingCache, toAssetRows } from "./asset-rows.js";
import { brandSummaryFor } from "./brand-summary.js";
import { getCouncilSeatRows, hydrateCouncils } from "./creative-lab-council.js";
import { buildCreativeLabMeetings } from "./creative-lab-meetings.js";
import { readCreativeLabDecision } from "./creative-lab-record.js";
import { applyEffortMode } from "./commands.js";
import type { CommandContextLike } from "./commands.js";
import { listWorkspaceProjects, resolveSharedLibraryDir } from "./client-workspace.js";
import { CREATIVE_LAB_SEAT_ID } from "./creative-lab-config.js";
import { isEffortMode } from "./config.js";
import type { LoadedConfig, OcStudioConfig } from "./config.js";
import { normalizeMcpEntries } from "./doctor/doctor-probes-env.js";
import type { EffortStateManager } from "./effort-state.js";
import { ASSET_FILTER_VALUES, PREVIEW_MODE_VALUES } from "./rpc.js";
import type { PluginUpdateManager, UpdatePluginOutput } from "./plugin-update.js";
import { MAX_LISTED_MODELS, createRoleModelState, setSingleRoleModel, toModelOptions } from "./role-model-writer.js";
import type { RoleModelTimeouts } from "./role-model-writer.js";
import type { ListModelsOutput } from "./rpc-role-models.js";
import type { ResourceGateSnapshot, ToolHealthSummary, ToolSurfaceUpdatedEvent } from "./rpc.js";
import type { CampaignContinuityStatus, FallbackStatus, SessionUsageSnapshot } from "./rpc-telemetry.js";
import { isHttpUrl, resolveRootSessionId, resolveSessionWorkspaceRoot } from "./session-workspace.js";
import { resolveDirectorVariant, roleSummaries } from "./server-state.js";
import { normalizeSkillNames } from "./skill-names.js";
import { createToolSurfaceManager } from "./tool-surfaces.js";
import type { ToolSurfaceManager } from "./tool-surfaces.js";
import type { ModelInfoLike } from "./variants.js";
import { listWorkspaceAssetsListing, resolveWorkspacePath } from "./workspace-assets.js";
import type { AssetKind } from "./workspace-assets.js";

type HostContext = Plugin.Context;

export interface ServerHandlerOptions {
  ctx: HostContext;
  config: OcStudioConfig;
  loaded: LoadedConfig;
  /** Live config sources; take precedence over `config` and `loaded`. */
  getConfig?: () => OcStudioConfig;
  getLoaded?: () => LoadedConfig;
  effortState: EffortStateManager;
  getModelCatalog: (refresh?: boolean) => Promise<ModelInfoLike[]>;
  workspaceDir: string;
  packageRoot?: string;
  pluginOptions?: unknown;
  /** Re-reads the config files so `getConfig` reflects a write. */
  reloadConfig?: () => void;
  syncDirectorSession?: (sessionID: string) => Promise<unknown>;
  roleModelTimeouts?: RoleModelTimeouts;
  emitState: (sessionID: string) => Promise<void>;
  emitPreview: (data: Record<string, unknown>) => Promise<void>;
  toolSurfaces?: ToolSurfaceManager;
  emitToolSurfaceUpdated?: (data: ToolSurfaceUpdatedEvent) => Promise<void>;
  onRegisterToolHealthInvalidator?: (invalidate: () => void) => void;
  getResourceGateSnapshot?: () => ResourceGateSnapshot;
  getSessionUsage?: (sessionID: string) => SessionUsageSnapshot | undefined;
  getSessionLoadedSkills?: (sessionID: string) => string[] | undefined;
  getFallbackStatus?: (sessionID: string) => FallbackStatus | undefined;
  getContinuitySnapshot?: (sessionID: string, workspaceDir?: string) => Promise<CampaignContinuityStatus | undefined>;
  pluginUpdate?: PluginUpdateManager;
  /** Plugin lifecycle; aborts in-flight asset scans on disposal. */
  signal?: AbortSignal;
  /** Every RPC call comes from an attached Desktop GUI. */
  onGuiActivity?: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
/** A stored row can outlive its retry wait when the worker stays silent. */
function withoutExpiredWait<T extends object>(row: T): T {
  const { retryUntil, ...rest } = row as T & { retryUntil?: number };
  return retryUntil === undefined || retryUntil > Date.now() ? row : (rest as T);
}
function previewFileError(filePath: string): string | undefined {
  try {
    if (!existsSync(filePath)) return "Preview file does not exist.";
    if (!statSync(filePath).isFile()) return "Preview path is not a file.";
  } catch {
    return "Preview file could not be inspected.";
  }
  return undefined;
}

const TOOL_HEALTH_TTL_MS = 300_000;
const TOOL_HEALTH_TRANSIENT_TTL_MS = 3_000;
const CONNECTED_MCP_STATUS = /^(connected|ready|ok|active|online|running|healthy)$/i;
const WORKSPACE_SCAN_TTL_MS = 1_500;
const MCP_LIST_TIMEOUT_MS = 1_500;
const MAX_BRAND_CACHE_ENTRIES = 64;
const toolHealthTtlMs = (v: ToolHealthSummary): number =>
  !v.mcpServers || v.mcpServers.length === 0 || v.mcpServers.some((s) => !CONNECTED_MCP_STATUS.test(s.status.trim()))
    ? TOOL_HEALTH_TRANSIENT_TTL_MS : TOOL_HEALTH_TTL_MS;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Tool health check timed out.")), ms);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** One poll walks the same parent chain several times, so each session is read once. */
function memoSessions(ctx: HostContext): HostContext {
  if (typeof ctx.session?.get !== "function") return ctx;
  const seen = new Map<string, unknown>();
  const get = (input: Parameters<HostContext["session"]["get"]>[0]): unknown => {
    if (!seen.has(input.sessionID)) seen.set(input.sessionID, ctx.session.get(input));
    return seen.get(input.sessionID);
  };
  return { session: { get }, agent: ctx.agent, location: ctx.location } as unknown as HostContext;
}

/**
 * Builds the RPC handler surface for the oc-studio contract. Handlers are
 * session-scoped, validate input before mutating persisted state, and record
 * recent previews only after workspace containment checks succeed.
 */
export function createServerHandlers(options: ServerHandlerOptions) {
  const { ctx, effortState, getModelCatalog, workspaceDir, emitState } = options;
  const getConfig = options.getConfig ?? (() => options.config);
  const getLoaded = options.getLoaded ?? (() => options.loaded);
  const commandCtx: CommandContextLike = ctx;
  const roleModelState = createRoleModelState();
  const toolSurfaces = options.toolSurfaces ?? createToolSurfaceManager({ workspaceDir });
  let toolHealthCache: { value: ToolHealthSummary; expiresAt: number } | undefined;
  let toolHealthInFlight: Promise<ToolHealthSummary> | undefined;
  let toolHealthGen = 0;
  options.onRegisterToolHealthInvalidator?.(() => { toolHealthGen += 1; toolHealthCache = undefined; toolHealthInFlight = undefined; });
  const projectCache = new Map<string, { value: ReturnType<typeof listWorkspaceProjects>; expiresAt: number }>();
  const assetCache = createAssetListingCache(WORKSPACE_SCAN_TTL_MS, options.signal);
  const cachedProjects = (root: string, refresh: boolean) => {
    if (refresh) projectCache.delete(root);
    const cached = projectCache.get(root);
    if (!refresh && cached && Date.now() < cached.expiresAt) return cached.value;
    const value = listWorkspaceProjects(root);
    projectCache.set(root, { value, expiresAt: Date.now() + WORKSPACE_SCAN_TTL_MS });
    return value;
  };

  const brandCache = new Map<string, { value: ReturnType<typeof brandSummaryFor>; expiresAt: number }>();
  const dropBrand = (root: string): void => {
    for (const key of brandCache.keys()) if (key.startsWith(`${root}\0`)) brandCache.delete(key);
  };
  const cachedBrand = (root: string, projectSlug: string) => {
    const key = `${root}\0${projectSlug}`;
    const cached = brandCache.get(key);
    if (cached && Date.now() < cached.expiresAt) return cached.value;
    const value = brandSummaryFor(root, projectSlug ? { projectSlug } : {});
    brandCache.delete(key);
    brandCache.set(key, { value, expiresAt: Date.now() + WORKSPACE_SCAN_TTL_MS });
    if (brandCache.size > MAX_BRAND_CACHE_ENTRIES) brandCache.delete(brandCache.keys().next().value!);
    return value;
  };

  const emitToolSurface = async (data: ToolSurfaceUpdatedEvent): Promise<void> => {
    try {
      await options.emitToolSurfaceUpdated?.(data);
    } catch {
      // Tool-surface emission is observability only and must not fail RPC calls.
    }
  };

  const computeToolHealth = async (): Promise<ToolHealthSummary> => {
    let mcpServers: Array<{ name: string; status: string }> | undefined;
    const mcpDomain = (ctx as unknown as { mcp?: { list?: () => unknown | Promise<unknown> } }).mcp;
    if (mcpDomain && typeof mcpDomain.list === "function") {
      try {
        const raw = await withTimeout(Promise.resolve().then(() => mcpDomain.list!()), MCP_LIST_TIMEOUT_MS);
        mcpServers = normalizeMcpEntries(raw).map(({ name, status }) => ({ name, status }));
      } catch {
        // Live MCP status is optional; omit it on failure or timeout.
      }
    }
    const config = getConfig();
    const loaded = getLoaded();
    const configLoaded = Array.isArray(loaded.configPaths?.loaded)
      ? loaded.configPaths.loaded.length
      : Array.isArray(loaded.loadedPaths) ? loaded.loadedPaths.length : 0;
    const assetDirCount = Array.isArray(config.global?.assetDirs) ? config.global.assetDirs.length : 0;
    return {
      checkedAt: new Date().toISOString(),
      configLoaded,
      assetDirCount,
      ...(mcpServers !== undefined ? { mcpServers } : {}),
    };
  };

  const getToolHealth = async (forceRefresh = false): Promise<ToolHealthSummary> => {
    if (forceRefresh) { toolHealthGen += 1; toolHealthCache = undefined; toolHealthInFlight = undefined; }
    if (toolHealthCache && Date.now() < toolHealthCache.expiresAt) return toolHealthCache.value;
    if (toolHealthInFlight) return toolHealthInFlight;
    const previous = toolHealthCache?.value;
    const gen = toolHealthGen;
    const pending = (async () => {
      try {
        const value = await computeToolHealth();
        if (gen === toolHealthGen) toolHealthCache = { value, expiresAt: Date.now() + toolHealthTtlMs(value) };
        return value;
      } catch {
        return previous ? { ...previous, stale: true } : { checkedAt: new Date().toISOString(), stale: true, configLoaded: 0, assetDirCount: 0 };
      } finally {
        if (gen === toolHealthGen) toolHealthInFlight = undefined;
      }
    })();
    toolHealthInFlight = pending;
    return pending;
  };

  const getState = async (input: unknown) => {
    const rawSessionID = isRecord(input) ? textOf(input.sessionID) : "";
    const host = memoSessions(ctx);
    const sessionID = await resolveRootSessionId(host, rawSessionID);
    const refresh = isRecord(input) && input.refresh === true;
    const toolHealthPromise = getToolHealth(refresh);
    const pluginUpdatePromise = options.pluginUpdate?.getStatus({ refresh }).catch(() => undefined);
    await effortState.hydrateActivity?.(sessionID);
    const effortMode = await effortState.getEffort(sessionID);
    const config = getConfig();
    const loaded = getLoaded();
    const variant = await resolveDirectorVariant(host, config, effortState, getModelCatalog, sessionID);
    const activeWorkers = effortState.getActiveWorkers(sessionID);
    const recentPreviews = effortState.getRecentPreviews(sessionID);
    const storedDetails = typeof effortState.getWorkerDetails === "function"
      ? effortState.getWorkerDetails(sessionID) : [];
    const storedActivity = typeof effortState.getActivity === "function"
      ? effortState.getActivity(sessionID) : [];
    const rawWorkerHistory = typeof effortState.getWorkerHistory === "function"
      ? effortState.getWorkerHistory(sessionID) : [];
    // Seats never read as production history, including those the activity store restores.
    const productionHistory = rawWorkerHistory.filter((row) => row.roleId !== CREATIVE_LAB_SEAT_ID);
    const seatHistory = rawWorkerHistory.filter((row) => row.roleId === CREATIVE_LAB_SEAT_ID);
    const workerDetails = storedDetails.length > 0
      ? storedDetails
      : activeWorkers.map((id) => ({
          id, roleId: id.split(":")[0] || id, label: id.split(":")[0] || id, status: "running",
        }));
    const activity = storedActivity.length > 0
      ? storedActivity
      : recentPreviews.map((preview, index) => ({
          id: `preview-${index}-${preview.requestedAt}`,
          kind: "preview" as const,
          label: `Preview requested: ${preview.path}`,
          path: preview.path,
          ...(preview.mode ? { status: preview.mode } : {}),
          timestamp: preview.requestedAt,
        }));
    const sessionWorkspace = await resolveSessionWorkspaceRoot(host, rawSessionID || sessionID, workspaceDir);
    if (refresh) {
      assetCache.clear(sessionWorkspace);
      dropBrand(sessionWorkspace);
    }
    const projectSlug = isRecord(input) ? textOf(input.projectSlug) : "";
    const brandSummary = cachedBrand(sessionWorkspace, projectSlug);
    const toolHealth = await toolHealthPromise;
    let surfaceList: Awaited<ReturnType<ToolSurfaceManager["getCachedSurfaces"]>> = [];
    try {
      surfaceList = await toolSurfaces.getCachedSurfaces({ sessionID, workspaceDir: sessionWorkspace });
    } catch {
      surfaceList = [];
    }
    const projects = cachedProjects(sessionWorkspace, refresh);
    const sharedLibraryDir = resolveSharedLibraryDir(config.global.sharedLibraryDir);
    const creativeLabDecision = readCreativeLabDecision(sessionWorkspace, projects, projectSlug || undefined);
    await hydrateCouncils(effortState, sessionID);
    const historyIds = new Set(rawWorkerHistory.map((row) => row.id));
    const storedSeats = getCouncilSeatRows(effortState, sessionID).filter((row) => !historyIds.has(row.id));
    const creativeLabMeetings = buildCreativeLabMeetings({
      root: sessionWorkspace, projects, projectSlug, effortState, sessionID,
      workers: [...productionHistory, ...seatHistory, ...storedSeats],
    });
    const meetingSeatIds = new Set(creativeLabMeetings.flatMap((meeting) => meeting.seatIds));
    const councilSeats = [...seatHistory, ...storedSeats.filter((row) => meetingSeatIds.has(row.id))].map(withoutExpiredWait);
    const usage = options.getSessionUsage?.(sessionID);
    const rootLoadedSkills = normalizeSkillNames(options.getSessionLoadedSkills?.(sessionID));
    const fallback = options.getFallbackStatus?.(sessionID);
    const continuity = await options.getContinuitySnapshot?.(sessionID, sessionWorkspace).catch(() => undefined);
    const pluginUpdate = await pluginUpdatePromise;
    return {
      effortMode,
      ...(variant ? { resolvedDirectorVariant: variant } : {}),
      directorId: config.global.directorId,
      configPaths: {
        global: loaded.configPaths.global,
        ...(loaded.configPaths.project ? { project: loaded.configPaths.project } : {}),
        loaded: [...loaded.configPaths.loaded],
      },
      roles: roleSummaries(config),
      activeWorkers,
      recentPreviews: recentPreviews.map((preview) => ({
        path: preview.path,
        ...(preview.mode ? { mode: preview.mode } : {}),
        ...(preview.compareWith ? { compareWith: preview.compareWith } : {}),
        requestedAt: preview.requestedAt,
      })),
      workerDetails: workerDetails.map(withoutExpiredWait),
      workerHistory: productionHistory.map(withoutExpiredWait),
      ...(councilSeats.length > 0 ? { councilSeats } : {}),
      activity,
      brandSummary,
      toolHealth,
      toolSurfaces: surfaceList,
      projects,
      ...(sharedLibraryDir !== undefined ? { sharedLibraryDir } : {}),
      ...(creativeLabDecision ? { creativeLabDecision } : {}),
      ...(creativeLabMeetings.length > 0 ? { creativeLabMeetings } : {}),
      ...(options.getResourceGateSnapshot ? { resourceGate: options.getResourceGateSnapshot() } : {}),
      ...(usage ? { usage } : {}),
      ...(fallback ? { fallback } : {}),
      ...(continuity ? { continuity } : {}),
      ...(pluginUpdate ? { pluginUpdate } : {}),
      ...(rootLoadedSkills.length > 0 ? { rootLoadedSkills } : {}),
    };
  };

  const updatePlugin = async (input: unknown): Promise<UpdatePluginOutput> => {
    const record = isRecord(input) ? input : {};
    if (!options.pluginUpdate) {
      return { ok: false, status: "unsupported", message: "Plugin updates are not available on this host." };
    }
    const result = await options.pluginUpdate.applyUpdate({ confirm: record.confirm === true });
    if (result.ok) await emitState(await resolveRootSessionId(ctx, textOf(record.sessionID)));
    return result;
  };

  const setEffort = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const sessionID = await resolveRootSessionId(ctx, textOf(record.sessionID));
    const rawMode = textOf(record.mode);
    if (!isEffortMode(rawMode)) throw new TypeError(`Invalid effort mode: ${rawMode || "(empty)"}`);
    const config = getConfig();
    const result = await applyEffortMode({ ctx: commandCtx, config, effortState, getModelCatalog }, sessionID, rawMode);
    await emitState(sessionID);
    const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
    return {
      effortMode: result.effortMode,
      ...(variant ? { resolvedDirectorVariant: variant } : {}),
      ...(result.appliedModel ? { appliedModel: result.appliedModel } : {}),
      ...(result.warning ? { warning: result.warning } : {}),
    };
  };

  const listModels = async (input: unknown): Promise<ListModelsOutput> => {
    try {
      const refresh = isRecord(input) && input.refresh === true;
      const all = toModelOptions(await getModelCatalog(refresh));
      const models = all.slice(0, MAX_LISTED_MODELS);
      if (all.length > models.length) return { models, totalCount: all.length, truncated: true };
      return models.length > 0 ? { models } : { models, error: "The OpenCode model catalog returned no models." };
    } catch (error) {
      return { models: [], error: errorText(error) };
    }
  };

  const setRoleModel = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const rawSessionID = textOf(record.sessionID);
    const sessionID = await resolveRootSessionId(ctx, rawSessionID);
    const agent = ctx.agent as { reload?: () => Promise<void> } | undefined;
    return setSingleRoleModel(
      { sessionID, roleId: textOf(record.roleId), model: textOf(record.model), revert: record.revert === true },
      {
        state: roleModelState,
        timeouts: options.roleModelTimeouts,
        workspaceDir,
        sessionWorkspace: await resolveSessionWorkspaceRoot(ctx, rawSessionID, workspaceDir),
        packageRoot: options.packageRoot,
        pluginOptions: options.pluginOptions,
        getConfig,
        getModelCatalog: () => getModelCatalog(),
        reloadConfig: options.reloadConfig,
        ...(typeof agent?.reload === "function" ? { reloadAgent: () => agent.reload!() } : {}),
        syncDirectorSession: options.syncDirectorSession,
        emitState,
      },
    );
  };

  const listAssets = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const sessionID = textOf(record.sessionID);
    const refresh = record.refresh === true;
    const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
    const rawKind = textOf(record.kind);
    const kind: AssetKind | "other" | undefined = (ASSET_FILTER_VALUES as readonly string[]).includes(rawKind)
      ? (rawKind as AssetKind | "other") : undefined;
    const rawLimit = record.limit;
    const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? Math.max(0, Math.min(100, Math.floor(rawLimit))) : 100;
    const project = typeof record.project === "string" ? record.project : undefined;
    if (refresh) {
      assetCache.clear(sessionWorkspace);
      projectCache.delete(sessionWorkspace);
      dropBrand(sessionWorkspace);
    }
    const cacheKey = JSON.stringify([sessionWorkspace, kind ?? "", limit, project ?? ""]);
    const cached = refresh ? undefined : assetCache.get(cacheKey);
    if (cached) return cached;
    return assetCache.load(sessionWorkspace, cacheKey, refresh, async (signal) => {
      const listing = listWorkspaceAssetsListing(sessionWorkspace, getConfig().global.assetDirs, kind, limit, project);
      return {
        workspaceRoot: sessionWorkspace,
        assets: await toAssetRows(listing.assets, sessionWorkspace, signal),
        totalCount: listing.totalCount,
        truncated: listing.truncated,
      };
    });
  };

  const requestPreview = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const rawSessionID = textOf(record.sessionID);
    const sessionID = await resolveRootSessionId(ctx, rawSessionID);
    const rawPath = textOf(record.path);
    const rawMode = textOf(record.mode);
    const mode = (PREVIEW_MODE_VALUES as readonly string[]).includes(rawMode) ? rawMode : undefined;
    if (!mode) return { ok: false, normalizedPath: rawPath, error: "Unsupported preview mode." };
    const rawCompare = typeof record.compareWith === "string" ? record.compareWith : undefined;
    const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, rawSessionID || sessionID, workspaceDir);
    const normalizedPath = isHttpUrl(rawPath) ? rawPath : resolveWorkspacePath(sessionWorkspace, rawPath);
    if (normalizedPath === undefined) {
      return { ok: false, normalizedPath: rawPath, error: "Path is outside the workspace." };
    }
    if (!isHttpUrl(normalizedPath)) {
      const error = previewFileError(normalizedPath);
      if (error) return { ok: false, normalizedPath, error };
    }
    let compareWithPath: string | undefined;
    if (rawCompare !== undefined && rawCompare.trim().length > 0) {
      compareWithPath = isHttpUrl(rawCompare) ? rawCompare : resolveWorkspacePath(sessionWorkspace, rawCompare);
      if (compareWithPath === undefined) {
        return { ok: false, normalizedPath, error: "compareWith path is outside the workspace." };
      }
      if (!isHttpUrl(compareWithPath)) {
        const error = previewFileError(compareWithPath);
        if (error) return { ok: false, normalizedPath, error: `compareWith: ${error}` };
      }
    }
    effortState.addRecentPreview(sessionID, {
      path: normalizedPath,
      mode,
      ...(compareWithPath ? { compareWith: compareWithPath } : {}),
    });
    try {
      await options.emitPreview({
        sessionID,
        path: normalizedPath,
        mode,
        ...(compareWithPath ? { compareWith: compareWithPath } : {}),
      });
    } catch {
      // Preview recording already succeeded; emission is best-effort.
    }
    return { ok: true, normalizedPath, ...(compareWithPath ? { compareWithPath } : {}) };
  };

  const listToolSurfaces = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const sessionID = textOf(record.sessionID);
    const project = typeof record.project === "string" ? record.project : undefined;
    const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
    try {
      const surfaces = await toolSurfaces.list({
        sessionID,
        workspaceDir: sessionWorkspace,
        ...(project !== undefined ? { project } : {}),
      });
      return { surfaces };
    } catch {
      return { surfaces: [] };
    }
  };

  const launchToolSurface = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const sessionID = textOf(record.sessionID);
    const toolId = textOf(record.toolId);
    const project = typeof record.project === "string" ? record.project : undefined;
    const path = typeof record.path === "string" ? record.path : undefined;
    if (toolId !== "hyperframes" && toolId !== "makemyclip") {
      return { ok: false, error: `Unsupported tool surface: ${toolId || "(empty)"}.` };
    }
    const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
    try {
      const result = await toolSurfaces.launch({
        sessionID,
        toolId,
        workspaceDir: sessionWorkspace,
        ...(project !== undefined ? { project } : {}),
        ...(path !== undefined ? { path } : {}),
      });
      if (result.surface) {
        await emitToolSurface({
          sessionID,
          toolId: result.surface.id,
          status: result.surface.status,
          ...(result.surface.url ? { url: result.surface.url } : {}),
        });
      }
      return result;
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  };

  const stopToolSurface = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const sessionID = textOf(record.sessionID);
    const toolId = textOf(record.toolId);
    const project = typeof record.project === "string" ? record.project : undefined;
    if (toolId !== "hyperframes" && toolId !== "makemyclip") {
      return { ok: false, stopped: false, error: `Unsupported tool surface: ${toolId || "(empty)"}.` };
    }
    const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
    try {
      const result = await toolSurfaces.stop({
        sessionID,
        toolId,
        workspaceDir: sessionWorkspace,
        ...(project !== undefined ? { project } : {}),
      });
      if (result.stopped) await emitToolSurface({ sessionID, toolId, status: "stopped" });
      return result;
    } catch (error) {
      return { ok: false, stopped: false, error: errorText(error) };
    }
  };

  const readToolContext = async (input: unknown) => {
    const record = isRecord(input) ? input : {};
    const sessionID = textOf(record.sessionID);
    const toolId = textOf(record.toolId);
    const project = typeof record.project === "string" ? record.project : undefined;
    if (toolId !== "hyperframes") return { ok: false, error: "Only HyperFrames supports context reading." };
    const sessionWorkspace = await resolveSessionWorkspaceRoot(ctx, sessionID, workspaceDir);
    try {
      return await toolSurfaces.readContext({
        sessionID,
        toolId: "hyperframes",
        workspaceDir: sessionWorkspace,
        ...(project !== undefined ? { project } : {}),
      });
    } catch (error) {
      return { ok: false, error: errorText(error) };
    }
  };

  const fromGui = <T>(handler: (input: unknown) => T) => (input: unknown): T => {
    options.onGuiActivity?.();
    return handler(input);
  };
  return {
    getState: fromGui(getState),
    setEffort: fromGui(setEffort),
    listAssets: fromGui(listAssets),
    requestPreview: fromGui(requestPreview),
    listToolSurfaces: fromGui(listToolSurfaces),
    launchToolSurface: fromGui(launchToolSurface),
    stopToolSurface: fromGui(stopToolSurface),
    readToolContext: fromGui(readToolContext),
    updatePlugin: fromGui(updatePlugin),
    listModels: fromGui(listModels),
    setRoleModel: fromGui(setRoleModel),
  };
}
