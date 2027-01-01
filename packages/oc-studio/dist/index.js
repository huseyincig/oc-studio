import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { loadConfig, toolSurfaceOptions } from "./config.js";
import { WorkerWatchdog } from "./worker-watchdog.js";
import { registerClientWorkspaceCommands } from "./client-workspace.js";
import { EffortStateManager } from "./effort-state.js";
import { loadRolePrompts } from "./roles.js";
import { registerStudioAgents } from "./creative-lab-seat.js";
import { registerBundledMedia } from "./bundled-media.js";
import { createAfterExecuteHook, createBeforeExecuteHook, createContextHook, createPermissionHook, } from "./delegation.js";
import { createSeatModelSource } from "./seat-models.js";
import { ModelCooldownStore, coolRolePrimary } from "./model-fallback.js";
import { createStudioRuntime } from "./studio-runtime-wiring.js";
import { registerStudioTools } from "./tool-registration.js";
import { watchSessionLifecycle } from "./lifecycle.js";
import { registerCommands } from "./commands.js";
import { OcStudioRpc } from "./rpc.js";
import { createServerHandlers } from "./server-handlers.js";
import { createPluginUpdateManager } from "./plugin-update.js";
import { resolveDirectorVariant } from "./server-state.js";
import { DirectorModelAlignment } from "./director-model-sync.js";
import { createToolSurfaceManager } from "./tool-surfaces.js";
import { loadModelCatalog } from "./variants.js";
import { registerDoctorCommand } from "./doctor/doctor-command.js";
import { createDoctorDeps } from "./doctor/doctor-types.js";
import { createHardwareBudget } from "./hardware-budget.js";
import { withSharedLibraryHint } from "./shared-library-hint.js";
import { activeWorkerCount, hasTrackedWorkers } from "./delegation-workers.js";
import { createCleanupEngine } from "./cleanup/cleanup-engine.js";
import { createProvenanceStore } from "./cleanup/cleanup-provenance.js";
import { createScratchTracker } from "./cleanup/cleanup-scratch.js";
import { createResearchAccessWiring } from "./research-access-wiring.js";
import { createAutoCloser } from "./cleanup/cleanup-auto-closer.js";
import { createPreviewSurfaceGuard } from "./preview-surface-guard.js";
import { sessionProbe } from "./watchdog/session-probe.js";
import { RESOURCE_GATE_UPDATED_EVENT } from "./rpc-resource-gate.js";
export { OcStudioRpc, OcStudioRpcId } from "./rpc.js";
export { BUILT_IN_ROLES, DEFAULT_ASSET_DIRS, DEFAULT_CONFIG, DEFAULT_ROLES, DEFAULT_WATCHDOG_CONFIG, createDefaultConfig, getGlobalConfigPath, getProjectConfigPath, isEffortMode, isEffortTier, loadConfig, resolveWatchdogConfig, } from "./config.js";
export { OC_CLIENT_COMMAND_DESCRIPTION, OC_CLIENT_COMMAND_NAME, OC_INIT_COMMAND_DESCRIPTION, OC_INIT_COMMAND_NAME, buildClientSubfolderCommandText, buildInitCommandText, createClientSubfolderWorkspace, initClientWorkspace, listWorkspaceProjects, registerClientWorkspaceCommands, resolveSharedLibraryDir, slugifyClientName, } from "./client-workspace.js";
export { OC_CLIENT_INIT_INPUT_SCHEMA, OC_CLIENT_INIT_TOOL_NAME, registerClientWorkspaceTool } from "./client-workspace-tool.js";
export { formatModelRef, getAvailableVariantIds, isPersistentVariant, loadModelCatalog, parseModelRef, resolveVariantForModel, } from "./variants.js";
export { EffortStateManager, MAX_RECENT_PREVIEWS, createEffortState, effortStorageKey } from "./effort-state.js";
export { MAX_ACTIVITY_ENTRIES, MAX_WORKER_HISTORY_ENTRIES, WorkerActivityTracker } from "./worker-activity.js";
export { appendBoundedTail, createToolCallHistory, detectRepetitionLoop, recordToolCall, updateToolCallOutcome, } from "./worker-watchdog-detectors.js";
export { WATCHDOG_RECOVERY_INSTRUCTION_KEY, WORKER_DETAIL_EMIT_INTERVAL_MS, WorkerWatchdog, createWorkerWatchdog, } from "./worker-watchdog.js";
export { HYPERFRAMES_CAPABILITIES, HYPERFRAMES_TITLE, MAKEMYCLIP_CAPABILITIES, MAKEMYCLIP_TITLE, MAX_MANAGED_CLIP_PROCESSES, TOOL_SURFACE_LAUNCH_TIMEOUT_MS, createToolSurfaceManager, isLoopbackUrl, normalizeLoopbackUrl, } from "./tool-surfaces.js";
export { humanizeRoleId, loadRolePrompts, registerRoles, toAgentPermissions } from "./roles.js";
export { loadBundledSkills, parseSkillFrontmatter, registerBundledSkills } from "./skills.js";
export { ASSET_EXTENSIONS, MAX_ASSET_LIST_LIMIT, SKIP_DIRS, classifyAssetPath, escapesRelativePath, listWorkspaceAssets, listWorkspaceAssetsListing, resolveWorkspacePath, } from "./workspace-assets.js";
export { DELEGATE_TOOL_NAME, OC_DELEGATE_INPUT_SCHEMA, SUBAGENT_TOOL_NAME, createAfterExecuteHook, createBeforeExecuteHook, createContextHook, findModelInfo, registerDelegationTool, resolveModelRefParts, } from "./delegation.js";
export { clearDelegationWorkerTracking, createWorkerKey, releaseDelegatedWorker, trackDelegatedWorker, } from "./delegation-workers.js";
export { OC_EFFORT_COMMAND_DESCRIPTION, OC_EFFORT_COMMAND_NAME, applyEffortMode, parseEffortCommandArg, registerCommands } from "./commands.js";
export { DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_SCOPES, DOCTOR_TARGET_IDS, createDoctorDeps, doctorTargetTitle, } from "./doctor/doctor-types.js";
export { buildWindowsShimInvocation, findOnPath, getEnvValue, refreshWindowsPathDirs, resolveCommandOnPathSync, runCapture, runStream, scrubSecretEnv, } from "./doctor/doctor-proc.js";
export { OPENCODE_MCP_SERVERS, applyOpenCodeConfigPatch, defaultMcpCommand, existingMcpSkillDirs, isOcStudioPluginReference, isUsableMcpEntry, parseJsonc, patchOpenCodeConfigText, repoRootOf, stripJsonc, writeFileAtomicSync, } from "./doctor/doctor-config-patch.js";
export { OC_FONTS_INPUT_SCHEMA, OC_FONTS_TOOL_NAME, registerFontsTool } from "./fonts/fonts-tool.js";
export { OC_ICONS_INPUT_SCHEMA, OC_ICONS_OUTPUT_SCHEMA, OC_ICONS_TOOL_NAME, registerIconsTool } from "./icons/icons-tool.js";
export { ICON_CDN_HOST, LUCIDE_STATIC_VERSION, MAX_ICON_CATALOG_BYTES, MAX_ICON_SVG_BYTES, assertAllowedIconUrl, clearIconCatalogCache, lucideIconUrl, sanitizeLucideSvg, searchIconCatalog, } from "./icons/icons-catalog.js";
export { MAX_ICONS_PER_INSTALL, installIcons, listLocalIcons } from "./icons/icons-install.js";
export { OC_INFOGRAPHIC_INPUT_SCHEMA, OC_INFOGRAPHIC_OUTPUT_SCHEMA, OC_INFOGRAPHIC_TOOL_NAME, registerInfographicTool, } from "./infographic/infographic-tool.js";
export { ANTV_INFOGRAPHIC_VERSION, antvInfographicModulePath, planAntvInfographicInstall, probeAntvInfographic, probeTesseract, tessdataUserDir, } from "./doctor/doctor-optional-tools.js";
export { checkTextGlyphs, detectRequiredSubsets, inspectFontBuffer, } from "./fonts/fonts-cmap.js";
export { ALLOWED_FONT_HOSTS, DEFAULT_INSTALL_WEIGHTS, MAX_CATALOG_BYTES, MAX_CSS_BYTES, MAX_WEIGHTS_PER_INSTALL, assertAllowedFontUrl, clearFontCatalogCache, normalizeInstallWeights, resolveGoogleFontTtfUrls, searchFontCatalog, } from "./fonts/fonts-catalog.js";
export { installGoogleFont, listLocalFonts, resolveUserFontsDir, } from "./fonts/fonts-install.js";
export { OC_DOCTOR_APPLY_INPUT_SCHEMA, OC_DOCTOR_APPLY_OUTPUT_SCHEMA, OC_DOCTOR_APPLY_TOOL_NAME, OC_DOCTOR_INPUT_SCHEMA, OC_DOCTOR_OUTPUT_SCHEMA, OC_DOCTOR_TOOL_NAME, formatDoctorApplyResult, formatDoctorReport, registerDoctorTools, } from "./doctor/doctor-tools.js";
export { OC_DOCTOR_COMMAND_DESCRIPTION, OC_DOCTOR_COMMAND_NAME, buildDoctorCommandText, registerDoctorCommand, } from "./doctor/doctor-command.js";
export { applyDoctor, planInstallTarget } from "./doctor/doctor-installers.js";
export { MODEL_PROFILE_IDS, applyOcStudioModels, loadOcStudioModelProfile, loadOcStudioModelsPreset, probeOcStudioModels, } from "./doctor/doctor-models.js";
export { detectMakeMyClipConfig, distNeedsRebuild, inspectOpenCodeConfig, isProjectConfigPath, normalizeMcpEntries, probeEnvironment, probeOcStudioConfig, probeOpenCodeConfig, probeOpenCodeMcp, probeRepoUpdate, runDoctor, staleWorkspacePackages, } from "./doctor/doctor-probes-env.js";
export { applyRealesrganInstall, planRembgInstall, planUvPipxToolInstall, realesrganInstallDir, rembgVenvDir, } from "./doctor/doctor-local-tools.js";
export { installPiperTts, isPiperVoicesOnlyPending, PIPER_VOICES_CACHED, piperTtsBinPath, piperTtsVenvDir, piperVoicesDir, planPiperTtsInstall, probePiperTts, } from "./doctor/doctor-piper-tts.js";
export { MAX_WHISPER_CPP_DOWNLOAD_BYTES, MAX_WHISPER_MODEL_DOWNLOAD_BYTES, MAKEMYCLIP_MIN_NODE_MAJOR, WHISPER_CPP_RELEASE_SHA256, WHISPER_CPP_RELEASE_TAG, WHISPER_CPP_RELEASE_URLS, WHISPER_MODEL_MIN_BYTES, WHISPER_MODEL_OVERRIDE_MIN_BYTES, WHISPER_SMALL_MODEL_BYTES, WHISPER_SMALL_MODEL_SHA256, WHISPER_SMALL_MODEL_URL, probeMakeMyClip, probeMakeMyClipSkills, probeScenedetect, probeWhisperCpp, probeWhisperModel, scenedetectVenvDir, whisperCppReleaseSha256, whisperCppReleaseUrl, whisperInstallDir, whisperModelDir, whisperModelPath, } from "./doctor/doctor-video-tools.js";
export { applyWhisperCppInstall, applyWhisperModelInstall, planMakeMyClipInstall, planMakeMyClipSkillsInstall, planScenedetectInstall, } from "./doctor/doctor-video-install.js";
export { HYPERFRAMES_ALLOWED_SKILLS, HYPERFRAMES_CORE_SKILLS, hyperframesSkillRoots, probeApps, probeFfmpeg, probeGimp, probeHyperframes, probeHyperframesSkills, probeInkscape, probeKrita, probeNode, probeRealesrgan, probeRembg, probeYtDlp, } from "./doctor/doctor-probes-apps.js";
export { installKritaBridge, probeKritaBridge, resolveBundledPykritaDir, resolveKritaBridgePaths, } from "./doctor/doctor-krita-bridge.js";
async function disposeReverse(handles) {
    for (let index = handles.length - 1; index >= 0; index -= 1) {
        try {
            await handles[index]?.dispose();
        }
        catch {
            // Continue disposing the remaining handles; one failure must not
            // strand the rest during rollback or cleanup.
        }
    }
}
function packageRootOf() {
    // Works for both `src/index.ts` (tests) and `dist/index.js` (built hosts):
    // the package root is always the parent of the containing directory.
    return join(dirname(fileURLToPath(import.meta.url)), "..");
}
/**
 * The oc-studio server plugin: registers the six agency roles, bundled
 * methodology skills, the `oc_delegate` delegation tool, effort slash
 * commands, the RPC contract, and effort-aware delegation hooks. Partial
 * registrations are rolled back in reverse order on setup failure, and the
 * returned cleanup disposes every handle in reverse order while aborting
 * the execution-event stream.
 */
/** A Desktop seen this recently can still answer a host form; a long-lived server outlives it. */
const GUI_ACTIVITY_TTL_MS = 15 * 60_000;
/** Each of the two waits dispose gives an open scratch close. */
const CLOSE_GRACE_MS = 1_500;
export default Plugin.define({
    id: "oc-studio",
    async setup(ctx) {
        const handles = [];
        const ownedRoleIds = new Set();
        const controller = new AbortController();
        let rpcEmit;
        let streamDone;
        let toolSurfaces;
        let watchdog;
        let runtime;
        let autoCloser;
        try {
            const workspaceDir = String(ctx.location.directory ?? process.cwd());
            const packageRoot = packageRootOf();
            const loaded = loadConfig({
                workspaceDir,
                packageRoot,
                pluginOptions: ctx.options,
            });
            const config = loaded.config;
            // Single mutable owner, refreshed on every agent.transform replay.
            let currentLoaded = loaded;
            const getConfig = () => currentLoaded.config;
            const seats = createSeatModelSource(ctx, getConfig, controller.signal);
            for (const warning of loaded.warnings) {
                console.warn(`[oc-studio] ${warning}`);
            }
            const storageAdapter = {
                get: async (key) => ctx.storage.get(key),
                set: async (key, value) => {
                    await ctx.storage.set(key, value);
                },
                remove: async (key) => ctx.storage.remove(key),
            };
            const effortState = new EffortStateManager(storageAdapter, config.global.defaultEffort);
            const cleanupStore = createProvenanceStore(storageAdapter);
            const scratch = createScratchTracker({ store: cleanupStore, ctx, probe: sessionProbe(ctx) });
            const cleanup = createCleanupEngine({
                store: cleanupStore,
                settleStale: (projectRoot) => scratch.settleStale(projectRoot),
                getActivity: (projectRoot) => {
                    if (hasTrackedWorkers(effortState))
                        return "a delegated worker is still active.";
                    if (!runtime)
                        return "the activity state is unknown.";
                    return runtime.leaseTouches(projectRoot) ? "a file write is held or waiting in this project." : undefined;
                },
            });
            autoCloser = createAutoCloser({ scratch, engine: cleanup, isBusy: () => hasTrackedWorkers(effortState) });
            const previewGuard = createPreviewSurfaceGuard();
            let lastGuiActivityAt;
            const noteGuiActivity = () => void (lastGuiActivityAt = Date.now());
            let websearchObserved = false;
            let websearchDefault;
            const research = createResearchAccessWiring({
                ctx, effortState,
                isWebSearchUnconfigured: () => websearchObserved && (websearchDefault === undefined || websearchDefault === false),
                isGuiAttached: () => lastGuiActivityAt !== undefined && Date.now() - lastGuiActivityAt < GUI_ACTIVITY_TTL_MS,
            });
            const getModelCatalog = async (refresh) => loadModelCatalog(ctx, { refresh });
            const commandCtx = ctx;
            const doctorModelHost = ctx;
            const listDoctorModels = () => typeof doctorModelHost.model?.list === "function" ? doctorModelHost.model.list() : [];
            const emitState = async (sessionID) => {
                if (!rpcEmit)
                    return;
                try {
                    const config = getConfig();
                    const variant = await resolveDirectorVariant(ctx, config, effortState, getModelCatalog, sessionID);
                    await rpcEmit("state.updated", {
                        sessionID,
                        effortMode: await effortState.getEffort(sessionID),
                        directorId: config.global.directorId,
                        ...(variant ? { resolvedDirectorVariant: variant } : {}),
                    });
                }
                catch {
                    // RPC emission is best-effort; state itself is already persisted.
                }
            };
            const emitPreview = async (data) => {
                if (!rpcEmit)
                    return;
                try {
                    await rpcEmit("preview.requested", data);
                }
                catch {
                    // Preview recording already succeeded; emission is best-effort.
                }
            };
            const emitAuxEvent = async (name, data) => {
                if (!rpcEmit)
                    return;
                try {
                    await rpcEmit(name, data);
                }
                catch {
                    // Auxiliary RPC events are best-effort observability only.
                }
            };
            const cooldowns = new ModelCooldownStore();
            const directorModel = new DirectorModelAlignment({
                ctx: commandCtx, getConfig, effortState, getModelCatalog, emitState, storage: storageAdapter,
            });
            // The manager reports every surface change, including crashes, so the
            // handlers are not given a second emitter.
            toolSurfaces = createToolSurfaceManager({
                workspaceDir, ...toolSurfaceOptions(config.global.toolSurfaces),
                onSurfaceChange: (event) => emitAuxEvent("toolSurface.updated", { ...event }),
            });
            handles.push(await ctx.agent.transform((editor) => {
                // Re-read config and prompts on every replay so role model updates
                // from oc-studio.json (including oc_doctor_apply) apply immediately
                // after ctx.agent.reload() without restarting the host.
                currentLoaded = loadConfig({ workspaceDir, packageRoot, pluginOptions: ctx.options });
                const freshConfig = currentLoaded.config;
                const freshPrompts = loadRolePrompts(freshConfig, { workspaceDir, packageRoot });
                // The host editor uses branded ids; the structural editor type from
                // roles.ts is the injection seam used for those branded strings.
                registerStudioAgents(editor, freshConfig, freshPrompts, packageRoot, ownedRoleIds);
                seats.scheduleRefresh();
            }));
            await seats.refresh();
            await registerBundledMedia(ctx, packageRoot, handles);
            handles.push(await ctx.tool.transform((editor) => {
                registerStudioTools(editor, {
                    workspaceDir,
                    packageRoot,
                    ctx,
                    config: getConfig(), getConfig, effortState, onSteered: (sessionID) => void emitState(sessionID),
                    listModels: listDoctorModels,
                    seatSummary: seats.summary(),
                    syncDirectorSession: (sessionID) => directorModel.resync(sessionID),
                    cleanup,
                });
            }));
            handles.push(await ctx.command.transform((editor) => {
                registerCommands(editor, {
                    ctx: commandCtx,
                    config: getConfig(),
                    getConfig,
                    effortState,
                    getModelCatalog,
                    onStateChange: (sessionID) => emitState(sessionID),
                });
                registerDoctorCommand(editor, {
                    ctx: ctx,
                    workspaceDir,
                    packageRoot,
                    deps: { listModels: listDoctorModels, hardwareConfig: () => getConfig().global.hardware, pluginOptions: ctx.options },
                });
                registerClientWorkspaceCommands(editor, {
                    ctx: ctx,
                    workspaceDir,
                });
            }));
            const hardware = createHardwareBudget({ deps: createDoctorDeps({ workspaceDir, packageRoot }), getConfig, signal: controller.signal });
            runtime = createStudioRuntime({
                ctx, getConfig, effortState, storage: storageAdapter, workspaceDir, cooldowns, hardware, getModelCatalog,
                signal: controller.signal, emitState, emitWorker: (event) => {
                    if (event.status !== "running")
                        autoCloser?.onWorkersIdle();
                    return emitAuxEvent("worker.updated", { ...event });
                },
                getStaticActive: () => activeWorkerCount(effortState, "art-director"),
                onGateChange: () => void emitAuxEvent(RESOURCE_GATE_UPDATED_EVENT, { sessionID: "" }),
                onChildSettled: (sessionID, outcome) => {
                    void scratch.childEnded(sessionID, outcome);
                    autoCloser?.onWorkersIdle();
                },
                onChildBound: (parentID, callID, childID) => void scratch.bindCall(parentID, callID, childID),
                onLaunchRefused: (event) => void scratch.abandonRefused(event.input),
                onIdle: async (sessionID) => autoCloser?.closeNow(sessionID),
            });
            const onWorkerChange = runtime.onWorkerChange;
            const delegationOptions = {
                ctx, config, getConfig, effortState, getModelCatalog, cooldowns, hardware, onWorkerChange, packageRoot,
                getChildReuseState: (id) => watchdog?.getChildReuseState(id),
                getCouncilModels: seats.councilModels,
                scratch,
            };
            const contextHook = withSharedLibraryHint(hardware.withDirectorHint(createContextHook(getConfig)), getConfig, { workspaceDir, packageRoot });
            if (typeof ctx.websearch?.transform === "function") {
                // Read-only: the user's provider choice is observed, never set.
                handles.push(await ctx.websearch.transform((editor) => {
                    websearchDefault = editor.default.get();
                    websearchObserved = true;
                }));
            }
            handles.push(await ctx.session.hook("context", async (event) => {
                await contextHook(event);
                if (event.tools && "oc_studio_preview" in event.tools)
                    noteGuiActivity();
                previewGuard.shapeContext(event);
                await research.shapeContext(event);
            }));
            try {
                handles.push(await ctx.session.hook("prompt", async (event) => {
                    await research.onPrompt(event.sessionID);
                    await directorModel.alignOnce(event.sessionID);
                }));
            }
            catch {
                console.warn("[oc-studio] The host does not support the prompt hook; director model recovery is off.");
            }
            const beforeExecute = runtime.wrapBefore(createBeforeExecuteHook(delegationOptions));
            handles.push(await ctx.tool.hook("execute.before", async (event) => {
                await research.checkBefore(event);
                previewGuard.recordBefore(event);
                await beforeExecute(event);
            }));
            const afterExecute = runtime.wrapAfter(createAfterExecuteHook(delegationOptions));
            handles.push(await ctx.tool.hook("execute.after", async (event) => {
                await research.recordAfter(event);
                if (event.tool === "oc_studio_preview" && event.status === "completed")
                    noteGuiActivity();
                previewGuard.recordAfter(event);
                await afterExecute(event);
            }));
            // A host that has the domain must accept the guard; a refusal fails setup.
            if (ctx.permission) {
                handles.push(await ctx.permission.hook("evaluate", createPermissionHook(delegationOptions)));
            }
            await runtime.registerHooks(delegationOptions, handles);
            let invalidateToolHealth;
            const pluginUpdate = createPluginUpdateManager({
                packageRoot, workspaceDir, signal: controller.signal, onUpdateAvailable: () => void emitState(""),
                listPlugins: async () => ctx.plugin?.list?.(),
            });
            const handlers = createServerHandlers({
                ctx, config, loaded, getConfig, getLoaded: () => currentLoaded, pluginUpdate,
                effortState, getModelCatalog, workspaceDir, emitState, emitPreview, toolSurfaces, signal: controller.signal,
                onRegisterToolHealthInvalidator: (fn) => { invalidateToolHealth = fn; },
                packageRoot, pluginOptions: ctx.options,
                reloadConfig: () => { currentLoaded = loadConfig({ workspaceDir, packageRoot, pluginOptions: ctx.options }); },
                syncDirectorSession: (sessionID) => directorModel.resync(sessionID),
                ...runtime.handlerOptions,
                onGuiActivity: () => {
                    noteGuiActivity();
                    previewGuard.markAvailable();
                },
            });
            const rpcRegistration = await ctx.rpc.register(OcStudioRpc, handlers);
            handles.push(rpcRegistration);
            const emit = rpcRegistration.events.emit;
            rpcEmit = async (name, data) => { await emit(name, data); };
            watchdog = new WorkerWatchdog({
                ctx: ctx,
                getConfig: () => getConfig().global.watchdog, getRoleHasFallback: (id) => !!getConfig().roles[id]?.fallback,
                onPrimaryFailure: (info) => coolRolePrimary(getConfig(), cooldowns, info),
                effortState, signal: controller.signal,
                onWorkerChange,
                emitState,
                ...runtime.watchdogOptions,
            });
            runtime.start(watchdog);
            streamDone = watchSessionLifecycle(ctx, {
                signal: controller.signal,
                effortState,
                emitState,
                watchdog,
                onWorkerChange,
                ...runtime.lifecycleOptions,
                onExecutionStarted: (sessionID) => {
                    runtime?.lifecycleOptions.onExecutionStarted(sessionID);
                    void scratch.childStarted(sessionID);
                    autoCloser?.onStarted(sessionID);
                },
                onTerminalSession: (sessionID, status, event) => {
                    runtime?.lifecycleOptions.onTerminalSession(sessionID, status, event);
                    void scratch.childEnded(sessionID, status);
                    autoCloser?.onTerminal(sessionID, status);
                    autoCloser?.onWorkersIdle();
                },
                onSessionDeleted: (sessionID) => {
                    directorModel.forget(sessionID);
                    void scratch.childDeleted(sessionID);
                    scratch.forgetSession(sessionID);
                    runtime?.lifecycleOptions.onSessionDeleted(sessionID);
                },
                onMcpStatusChanged: () => { previewGuard.markAvailable(); invalidateToolHealth?.(); void runtime?.refreshMcps(); return emitState(""); },
                reconnect: true,
            });
            // Starts the release check without delaying setup; source checkouts stay offline.
            void pluginUpdate.getStatus().catch(() => undefined);
        }
        catch (error) {
            controller.abort();
            autoCloser?.abort();
            watchdog?.dispose();
            await runtime?.dispose();
            if (streamDone)
                await streamDone.catch(() => undefined);
            if (toolSurfaces)
                await toolSurfaces.dispose().catch(() => undefined);
            await disposeReverse(handles);
            throw error;
        }
        return async () => {
            watchdog?.dispose({ preserveEntries: true });
            controller.abort();
            // Before the lease trackers go away: finished scratch gets a short grace, then the abort
            // stops a close that is still open after its current file.
            await autoCloser?.drain(CLOSE_GRACE_MS);
            autoCloser?.abort();
            await autoCloser?.drain(CLOSE_GRACE_MS);
            await runtime?.dispose();
            if (streamDone)
                await streamDone.catch(() => undefined);
            if (toolSurfaces)
                await toolSurfaces.dispose().catch(() => undefined);
            await disposeReverse(handles);
        };
    },
});
//# sourceMappingURL=index.js.map