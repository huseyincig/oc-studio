"use strict";

// Stateful studio host: binds the shared state (rpc-helpers.js) to ctx
// services and implements every action the tabs and init.js need. The host
// exposes a clean facade plus the studio extension registry.

var helpers = require("./rpc-helpers.js");
var mediaActionsModule = require("./media-actions.js");
var mediaCache = require("./media-cache.js");
var refreshModule = require("./studio-refresh.js");
var registryModule = require("./studio-registry.js");
var embedSurfaceModule = require("./embed-surface.js");
var sessionReset = require("./studio-session-reset.js");
var toolSurfaces = require("./studio-registry-redact.js");
var tasks = require("./studio-task.js");
var sessionResolve = require("./session-resolve.js");
var workspacePath = require("./workspace-path.js");
var teamUi = require("./team-ui-state.js");
var teamData = require("../modules/team-data.js");
var roleModelModule = require("./role-model-actions.js");
var EFFORT_MODES = helpers.EFFORT_MODES;
var classifyPath = helpers.classifyPath;
var errorText = helpers.errorText;

/**
 * @param {any} ctx WindowContext from plugin.defineWindow
 * @returns {any} studio host shared by init.js and the panel tabs
 */
function createHost(ctx) {
  var changed = ctx.CreateSignal();
  var state = helpers.createInitialState();
  teamUi.resetTeamUiState(state);
  var teamHot = teamUi.createHotTeamState(state, showRestoredPaths);
  /** @type {any} */
  var refresher = null;
  var editors = {
    search: ctx.CreateEditor(""),
    path: ctx.CreateEditor(""),
    compareA: ctx.CreateEditor(""),
    compareB: ctx.CreateEditor("")
  };

  /** @param {string} name @returns {any} */
  function svc(name) {
    return ctx.GetService(name);
  }

  /** @param {string} key @param {any} [args] @returns {string} */
  function t(key, args) {
    return svc("I18n").T(key, args);
  }

  /** Redraw every surface that read changed.Version() in its render. */
  function fire() {
    changed.Fire();
  }

  /** @param {string} message @param {any} error */
  function logError(message, error) {
    try {
      var consoleSvc = svc("Console");
      if (consoleSvc && typeof consoleSvc.Error === "function") {
        consoleSvc.Error(String(message || "OC-Studio error"), error);
      }
    } catch (ignored) { /* Console service is best-effort. */ }
  }

  var registry = registryModule.createStudioRegistry(function () {
    try { changed.Fire(); } catch (ignored) { /* disposed host */ }
  });

  /** @param {string} [sid] */
  function rpcOptions(sid) { return helpers.resolveRpcOptions(svc, state, sid); }
  var rpc = helpers.createRpc(ctx.GetService("Server"), rpcOptions, t);
  rpc.updatePlugin = helpers.createBaseRpc(ctx.GetService("Server"), rpcOptions, t).updatePlugin;

  /**
   * @param {string} title
   * @param {string} [description]
   */
  function toastError(title, description) {
    try {
      svc("Toast").Error(title, description);
    } catch (ignored) { /* Toast is best-effort chrome. */ }
  }

  /**
   * @param {string} title
   * @param {string} [description]
   */
  function toastInfo(title, description) {
    try {
      svc("Toast").Info(title, description);
    } catch (ignored) { /* Toast is best-effort chrome. */ }
  }

  /** Free the handle without a redraw, for callers that are mid-update. @returns {boolean} a live handle was released */
  function dropVideo() {
    state.videoSurface = "";
    if (!state.videoId) return false;
    try { svc("Video").Release(state.videoId); } catch (ignored) { /* already gone */ }
    state.videoId = null;
    state.videoSrc = "";
    return true;
  }

  /** Release only the hardware video handle and redraw any viewer that showed it. */
  function releaseVideo() {
    if (dropVideo()) fire();
  }

  /** Release the clipboard image handle, if one is stored. */
  function releaseClipboardImage() {
    if (state.clipboardImage && state.clipboardImage.image) {
      try { svc("Images").Release(state.clipboardImage.image); } catch (ignored) { /* freed */ }
    }
    state.clipboardImage = null;
  }

  /** Release every memoized preview, compare and thumbnail image handle. */
  function releaseImages() {
    mediaCache.releaseAll(svc);
    try { require("../modules/compare-curtain.js").releaseSafeZoneCache(svc); } catch (ignored) { /* headless host or already freed */ }
  }

  /** @returns {string} */
  function mediaScope() { return helpers.workspaceScopeKey(state); }

  /** @param {string} path @returns {any} */
  function imageFor(path) {
    return mediaCache.imageFor(svc, path, "full", mediaScope());
  }

  /** @param {string} path @returns {any} */
  function thumbFor(path) {
    return mediaCache.thumbFor(svc, path, mediaScope());
  }

  /** @param {string} path @returns {any} */
  function progressiveImage(path) {
    return mediaCache.progressiveImage(svc, path, mediaScope());
  }

  /** Release video, stop audio, close embed, free clipboard and cached images. */
  function cleanupMedia() {
    dropVideo();
    if (media && typeof media.stopAudio === "function") {
      media.stopAudio();
    } else {
      try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
      if (state.audioTimer !== null && state.audioTimer !== undefined) {
        try { tasks.cancel(state.audioTimer); } catch (ignored) { /* already cancelled */ }
        state.audioTimer = null;
      }
      state.audioPlaying = false;
      state.audioPath = "";
    }
    if (state.embedId) {
      try { svc("Embeds").Close(state.embedId); } catch (ignored) { /* already closed */ }
      state.embedId = null;
      state.embedUrl = "";
    }
    releaseClipboardImage();
    releaseImages();
    embedSurfaceModule.closeAllToolEmbeds(host);
    host.__videoEnsureAttempted = {};
    host.__inspectVideoEnsure = {};
  }

  /** Reset every per-session field so stale data never leaks between sessions. */
  function resetSessionState() {
    cleanupMedia();
    sessionReset.resetSessionFields(state, editors);
    roleModels.reset();
  }

  /**
   * Key the session on sessionId + workspace directory + server so switching
   * workspaces resets per-session media handles and cached preview data.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   */
  function ensureSession(sessionId, directory, serverId) {
    var next = String(sessionId || "");
    if (!next) return;
    var agency = sessionResolve.resolveAgencySession(svc, next);
    if (agency && agency.id !== next) {
      // A subagent panel/call must keep the root campaign identity, not the child's.
      next = agency.id;
      var root = sessionResolve.resolveAgencySession(svc, next) || agency;
      var loaded = next === state.sessionId;
      directory = loaded && state.sessionDirectory ? "" : (root.directory || directory);
      serverId = loaded && state.sessionServer ? "" : (root.serverId || serverId);
    }
    var sameSession = next === state.sessionId;
    var nextDirectory = directory ? String(directory) : (sameSession ? state.sessionDirectory : "");
    var nextServer = serverId ? String(serverId) : (sameSession ? state.sessionServer : "");
    // A directory or server reported late completes the identity; only a changed one is a switch.
    if (!sameSession || (state.sessionDirectory && nextDirectory !== state.sessionDirectory) ||
        (state.sessionServer && nextServer !== state.sessionServer)) {
      if (refresher) refresher.reset();
      resetSessionState();
      state.sessionId = next;
    }
    state.sessionDirectory = nextDirectory;
    state.sessionServer = nextServer;
    teamHot.apply();
  }

  /** Bring the editors and video handle in line with hot-restored paths. */
  function showRestoredPaths() {
    if (state.previewPath) editors.path.SetText(state.previewPath);
    if (state.compareA) editors.compareA.SetText(state.compareA);
    if (state.compareB) editors.compareB.SetText(state.compareB);
    ensureVideo(state.previewPath);
    fire();
  }

  /** Clear the routed session and every per-session field (draft/home route). */
  function clearSession() {
    if (refresher) refresher.reset();
    resetSessionState();
    state.sessionId = "";
  }

  /** Server paths arrive absolute; playback state is keyed by the workspace-relative form. @param {string} path @returns {string} */
  function canonicalPath(path) {
    return helpers.relativizeWorkspacePath(path, [state.workspaceRoot, state.sessionDirectory]);
  }

  /**
   * Open (or reuse) a hardware-accelerated Video handle for a video path.
   * @param {string} source
   * @param {string} [surface] "preview" (default) | "inspect" | "fileViewer": who owns the shared handle
   * @returns {any}
   */
  function ensureVideo(source, surface) {
    var path = canonicalPath(source);
    if (!helpers.isPlayableVideoPath(path)) return null;
    if (state.videoId && canonicalPath(state.videoSrc) === path) {
      state.videoSurface = surface || "preview";
      return state.videoId;
    }
    dropVideo();
    var id = null;
    try {
      id = svc("Video").Open(path, { playing: false, muted: state.videoMuted, loop: false });
    } catch (ignored) {
      id = null;
    }
    state.videoId = id;
    state.videoSrc = id ? path : "";
    state.videoSurface = id ? surface || "preview" : "";
    state.videoRate = 1;
    return id;
  }

  /**
   * @param {string} path
   */
  function setPreviewPath(path) {
    var next = canonicalPath(String(path || ""));
    if (next !== state.previewPath) {
      if (media && typeof media.stopAudio === "function") {
        media.stopAudio();
      } else {
        try { svc("Audio").Stop(); } catch (ignored) { /* nothing playing */ }
        state.audioPlaying = false;
        state.audioPath = "";
      }
      var previewOwned = !state.videoSurface || state.videoSurface === "preview";
      if (previewOwned && state.videoSrc && canonicalPath(state.videoSrc) !== next) dropVideo();
      // The browser-fallback embed only belongs to the URL it was opened for.
      if (state.embedId && state.embedUrl !== next) {
        try { svc("Embeds").Close(state.embedId); } catch (ignored) { /* already closed */ }
        state.embedId = null;
        state.embedUrl = "";
      }
      state.previewPath = next;
      if (next) editors.path.SetText(next);
      if (helpers.isPlayableVideoPath(next)) ensureVideo(next);
    } else if (next && helpers.isPlayableVideoPath(next)) {
      ensureVideo(next);
    }
    fire();
  }

  /** @type {any} */
  var prunedRows = null;
  function fireRefreshed() {
    // Only a successful getState assigns new worker rows, so a vanished item is really gone.
    if (state.refreshedAt > 0 && !state.stale && state.workerDetails !== prunedRows) {
      prunedRows = state.workerDetails;
      var merged = teamData.mergeWorkers(state, host);
      // The primary agent has no worker row, yet its opened inspector must survive the refresh.
      var root = teamData.rootInspectWorker(host, teamData.rootStateOf(host), merged);
      teamUi.pruneTeamUiState(state, merged.concat(teamData.mergeCouncilSeats(state, host), root ? [root] : []));
    }
    fire();
  }

  refresher = refreshModule.createRefreshController({
    state: state,
    rpc: rpc,
    svc: svc,
    t: t,
    fire: fireRefreshed,
    ensureSession: ensureSession,
    registrySurfaces: function () { return registry.toolSurfacesFor(host); },
    releaseToolEmbeds: function (/** @type {any[]} */ rows) {
      (rows || []).forEach(function (/** @type {any} */ row) {
        embedSurfaceModule.releaseToolEmbed(host, row && row.id, row && row.embedId);
      });
    }
  });
  var refresh = refresher.refresh;
  var refreshAssets = refresher.refreshAssets;

  /** @param {string} path @returns {any} */
  function stateAssetFor(path) {
    var roots = [state.workspaceRoot, state.sessionDirectory];
    var target = helpers.relativizeWorkspacePath(path, roots);
    if (!target || !Array.isArray(state.assets)) return null;
    for (var i = 0; i < state.assets.length; i += 1) {
      var asset = state.assets[i];
      if (helpers.relativizeWorkspacePath(helpers.assetPathOf(asset), roots) === target) return asset;
    }
    return null;
  }
  /** @param {string} path @returns {string} */
  function relativeStatePath(path) {
    return helpers.relativizeWorkspacePath(path, [state.workspaceRoot, state.sessionDirectory]);
  }

  /**
   * Switch the active project scope for Studio surfaces, drop out-of-scope
   * Preview/Compare selections and reload assets filtered to that scope.
   * @param {string} projectId "all", "__brand__" or a discovered project id
   * @param {string} [sessionId]
   * @param {string} [directory]
   * @returns {Promise<void>}
   */
  function setActiveProject(projectId, sessionId, directory) {
    var next = String(projectId || "all").trim() || "all";
    if (sessionId) ensureSession(sessionId, directory);
    var prev = String(state.activeProject || "all");
    var projectChanged = next !== prev;
    state.activeProject = next;
    if (projectChanged) {
      state.assetsTruncated = false;
      teamUi.resetProjectTeamUiState(state);
      try { embedSurfaceModule.closeAllToolEmbeds(host); } catch (ignored) { /* no embeds */ }
    }
    sessionReset.switchScopeSelections(state, editors, { prev: prev, next: next }, function (path) {
      return helpers.pathInProjectScope(next, relativeStatePath(path));
    }, setPreviewPath);
    var sid = String(sessionId || state.sessionId || "");
    fire();
    // The Creative Lab decision is per project; assets are reloaded below.
    if (projectChanged && sid && state.refreshedAt > 0) refresh(sid, "", "", { silent: true, includeAssets: false });
    var options = { project: next === "all" ? undefined : next };
    try {
      return Promise.resolve(refreshAssets(sid, options)).then(function () { /* refreshed */ }, function () { /* best effort */ });
    } catch (ignored) {
      return Promise.resolve();
    }
  }

  var effortRequest = 0;

  /**
   * @param {string} sessionId
   * @param {string} mode one of EFFORT_MODES
   * @returns {Promise<void>}
   */
  async function setEffortMode(sessionId, mode) {
    ensureSession(sessionId);
    var sid = state.sessionId;
    if (!sid || EFFORT_MODES.indexOf(mode) < 0) return;
    var request = ++effortRequest;
    try {
      var data = await rpc.setEffort(sid, mode);
      if (state.sessionId !== sid || request !== effortRequest) return;
      if (data && data.effortMode) state.effortMode = String(data.effortMode);
      else state.effortMode = mode;
      state.appliedModel = data && data.appliedModel ? String(data.appliedModel) : "";
      if (mode === "auto") {
        state.resolvedDirectorVariant = "";
      } else if (data && data.resolvedDirectorVariant) {
        state.resolvedDirectorVariant = String(data.resolvedDirectorVariant);
      }
      fire();
      if (data && data.warning) toastInfo(t("effort.warning"), String(data.warning));
      else toastInfo(t("effort.changed", { mode: t("effort." + mode) }));
    } catch (err) {
      if (state.sessionId !== sid || request !== effortRequest) return;
      toastError(t("toast.effortFailed"), errorText(err, t));
    }
  }

  var updateRequested = false;

  /** Server text shown in a toast: no terminal codes or line breaks, bounded length. @param {any} value @returns {string} */
  function toastDetail(value) {
    return String(value || "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim().slice(0, 300);
  }

  /** Hosts without Dialog keep running the action; a failing dialog cancels it. @param {any} update @returns {Promise<boolean>} */
  async function confirmUpdate(update) {
    try {
      var dialog = svc("Dialog");
      if (!dialog || typeof dialog.ConfirmAsync !== "function") return true;
      return Boolean(await dialog.ConfirmAsync({
        title: t("update.confirmTitle"),
        body: t("update.confirmBody", { current: update.current, latest: update.latest }),
        confirmLabel: t("update.confirm"), cancelLabel: t("update.cancel")
      }));
    } catch (err) {
      logError("OC-Studio: update confirmation failed", err);
      return false;
    }
  }

  /** @param {string} [sessionId] @returns {Promise<void>} */
  async function updatePlugin(sessionId) {
    // Covers the open dialog too, before pluginUpdating is set.
    if (updateRequested || state.pluginUpdating || !state.pluginUpdate) return;
    var update = state.pluginUpdate;
    if (update.pinnedSpec) {
      toastInfo(t("update.pinnedTitle"), t("update.pinnedBody", { spec: toastDetail(update.pinnedSpec), latest: update.latest }));
      return;
    }
    updateRequested = true;
    try {
      ensureSession(String(sessionId || ""));
      var sid = state.sessionId;
      if (!sid || !(await confirmUpdate(update))) return;
      state.pluginUpdating = true;
      fire();
      var result = await rpc.updatePlugin(sid);
      if (result && result.status === "in_progress") {
        toastInfo(t("studio.title"), toastDetail(result.message));
      } else if (!result || result.ok !== true) {
        toastError(t("update.failedTitle"), toastDetail(result && result.message));
      } else if (result.status === "up_to_date" && result.restartRequired !== true) {
        state.pluginUpdate = Object.assign({}, state.pluginUpdate, { updateAvailable: false });
        toastInfo(t("update.upToDate"));
      } else {
        state.pluginUpdate = Object.assign({}, state.pluginUpdate, { updateAvailable: false, restartRequired: true });
        toastInfo(t("update.successTitle"), t("update.reloadHelp"));
      }
    } catch (err) {
      toastError(t("update.failedTitle"), toastDetail(errorText(err, t)));
    } finally {
      updateRequested = false;
      if (state.pluginUpdating) {
        state.pluginUpdating = false;
        fire();
      }
    }
  }

  var media = mediaActionsModule.createMediaActions({
    svc: svc,
    t: t,
    state: state,
    editors: editors,
    fire: fire,
    toastInfo: toastInfo,
    toastError: toastError,
    ensureSession: ensureSession,
    setPreviewPath: setPreviewPath,
    rpc: rpc,
    releaseClipboardImage: releaseClipboardImage
  });

  var roleModels = roleModelModule.createRoleModelActions({
    state: state,
    rpc: rpc,
    t: t,
    fire: fire,
    ensureSession: ensureSession,
    refresh: refresh,
    toastInfo: toastInfo,
    toastError: toastError,
    now: function () { try { return svc("System").Now(); } catch (ignored) { return Date.now(); } }
  });

  /**
   * Show the inspector for an asset/worker target and remember its tab.
   * @param {any} target
   * @returns {any}
   */
  function openInspect(target) {
    if (!target) return null;
    var roots = workspacePath.rootsOf(state);
    var confined = workspacePath.confineInspectTarget(registryModule.clonePlain(target), function (path) {
      return typeof path === "string" && (helpers.isUrlLike(path) || !workspacePath.pathError(path, roots)) ? path : "";
    });
    var normalized = typeof confined === "string" ? { kind: "asset", path: confined } : confined;
    if (!normalized) return null;
    state.inspectOpen = true;
    state.inspectTarget = normalized;
    if (!state.inspectTabs || typeof state.inspectTabs !== "object") state.inspectTabs = {};
    var key = String(
      normalized.key || normalized.path || normalized.workerId ||
      (normalized.kind === "worker" && normalized.id ? normalized.id : "") ||
      normalized.id || normalized.kind || ""
    );
    if (key && !state.inspectTabs[key]) state.inspectTabs[key] = "details";
    if (normalized.path) state.selectedAssetPath = String(normalized.path);
    if (normalized.kind === "worker" && normalized.id) state.selectedWorkerId = String(normalized.id);
    else if (normalized.workerId) state.selectedWorkerId = String(normalized.workerId);
    if (normalized.path && helpers.isPlayableVideoPath(String(normalized.path))) ensureVideo(String(normalized.path), "inspect");
    fire();
    return normalized;
  }

  /** Hide the active inspector. */
  function closeInspect() {
    if (!state.inspectOpen && state.inspectTarget === null) return;
    state.inspectOpen = false;
    state.inspectTarget = null;
    fire();
  }

  /** @returns {any} plain cloned state snapshot */
  function getSnapshot() {
    return registryModule.clonePlain(state);
  }

  var host = /** @type {any} */ ({
    ctx: ctx,
    registry: registry,
    changed: changed,
    state: state,
    rpc: rpc,
    editors: editors,
    svc: svc,
    t: t,
    fire: fire,
    logError: logError,
    toastError: toastError,
    toastInfo: toastInfo,
    cleanupMedia: cleanupMedia,
    releaseVideo: releaseVideo,
    releaseClipboardImage: releaseClipboardImage,
    releaseImages: releaseImages,
    imageFor: imageFor,
    thumbFor: thumbFor,
    progressiveImage: progressiveImage,
    ensureSession: ensureSession,
    clearSession: clearSession,
    ensureVideo: ensureVideo,
    setPreviewPath: setPreviewPath,
    setActiveProject: setActiveProject,
    refresh: refresh,
    refreshAssets: refreshAssets,
    setEffortMode: setEffortMode,
    updatePlugin: updatePlugin,
    loadAvailableModels: roleModels.loadAvailableModels,
    openRoleModelEditor: roleModels.openRoleModelEditor,
    setRoleModelDraft: roleModels.setRoleModelDraft,
    cancelRoleModelEditor: roleModels.cancelRoleModelEditor,
    saveRoleModel: roleModels.saveRoleModel,
    revertRoleModel: roleModels.revertRoleModel,
    openInBrowser: media.openInBrowser,
    requestOpen: media.requestOpen,
    readTextPreview: media.readTextPreview,
    openSubagentSession: media.openSubagentSession,
    openInspect: openInspect,
    closeInspect: closeInspect,
    getSnapshot: getSnapshot,
    teamSnapshot: teamHot.snapshot,
    holdTeamSnapshot: teamHot.hold,
    pasteClipboardImage: media.pasteClipboardImage,
    playAudioFile: media.playAudioFile,
    stopAudio: media.stopAudio,
    pauseAudio: media.pauseAudio,
    resumeAudio: media.resumeAudio,
    importReference: media.importReference,
    pickReferenceFile: media.pickReferenceFile,
    openLocalApp: media.openLocalApp,
    revealInExplorer: media.revealInExplorer,
    launchToolSurface: function (/** @type {string} */ toolId, /** @type {any} */ options) { return toolSurfaces.launchToolSurface(host, toolId, options); },
    stopToolSurface: function (/** @type {string} */ toolId) { return toolSurfaces.stopToolSurface(host, toolId); },
    openToolSurface: function (/** @type {string} */ toolId, /** @type {any} */ options) { return toolSurfaces.openToolSurface(host, toolId, options); },
    closeToolSurface: function (/** @type {string} */ toolId) { return toolSurfaces.closeToolSurface(host, toolId); },
    readToolSurfaceContext: function (/** @type {string} */ toolId) { return toolSurfaces.readToolSurfaceContext(host, toolId); },
    popToolSurfaceToBrowser: function (/** @type {string} */ toolId) { return toolSurfaces.popToolSurfaceToBrowser(host, toolId); },
    openToolSurfaceExternally: function (/** @type {string} */ toolId) { return toolSurfaces.openToolSurfaceExternally(host, toolId); },
    classifyPath: classifyPath,
    dispose: function () {
      if (contractHandle) {
        try { contractHandle.withdraw(); } catch (ignored) { /* already withdrawn */ }
      }
      if (refresher) refresher.dispose();
      cleanupMedia();
    }
  });
  var contractHandle = registryModule.provideStudioContract(ctx, host, registry);
  host.studioContract = contractHandle;
  return host;
}

module.exports = { createHost: createHost };
