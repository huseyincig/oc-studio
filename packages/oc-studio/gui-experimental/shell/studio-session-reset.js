"use strict";

// Pure per-session state reset helper shared with studio-host.js so the host
// file stays within its module budget.

var teamUi = require("./team-ui-state.js");

/**
 * Clear Preview/Compare selections that fall outside the selected project.
 * @param {any} state
 * @param {any} editors
 * @param {(path: string) => boolean} inScope
 * @param {(path: string) => void} setPreviewPath
 */
function dropOutOfScopeSelections(state, editors, inScope, setPreviewPath) {
  /** @param {any} editor */
  function clear(editor) {
    if (editor && typeof editor.SetText === "function") {
      try { editor.SetText(""); } catch (ignored) { /* editor gone */ }
    }
  }
  ["compareA", "compareB"].forEach(function (/** @type {string} */ slot) {
    var path = state[slot] ? String(state[slot]) : "";
    if (!path || inScope(path)) return;
    state[slot] = "";
    clear(editors[slot]);
  });
  var previewPath = state.previewPath ? String(state.previewPath) : "";
  if (previewPath && !inScope(previewPath)) {
    setPreviewPath("");
    clear(editors.path);
  }
  var selected = state.selectedAssetPath ? String(state.selectedAssetPath) : "";
  if (selected && !inScope(selected)) state.selectedAssetPath = "";
}

var STASH_LIMIT = 32;
var STASH_SLOTS = ["previewPath", "compareA", "compareB"];

/**
 * Swap Preview/Compare selections with the project scope: remember the outgoing
 * ones, drop what is out of scope, then refill empty slots for the incoming one.
 * @param {any} state
 * @param {any} editors
 * @param {{ prev: string, next: string }} scope
 * @param {(path: string) => boolean} inScope
 * @param {(path: string) => void} setPreviewPath
 */
function switchScopeSelections(state, editors, scope, inScope, setPreviewPath) {
  var changed = scope.prev !== scope.next;
  var stash = state.projectMediaStash || (state.projectMediaStash = {});
  if (changed) {
    delete stash[scope.prev];
    stash[scope.prev] = { previewPath: state.previewPath || "", compareA: state.compareA || "", compareB: state.compareB || "" };
    Object.keys(stash).slice(0, -STASH_LIMIT).forEach(function (/** @type {string} */ key) { delete stash[key]; });
  }
  if (scope.next !== "all") dropOutOfScopeSelections(state, editors, inScope, setPreviewPath);
  var saved = changed ? stash[scope.next] : null;
  if (!saved) return;
  STASH_SLOTS.forEach(function (/** @type {string} */ slot) {
    var path = String(saved[slot] || "");
    if (!path || state[slot] || (scope.next !== "all" && !inScope(path))) return;
    if (slot === "previewPath") setPreviewPath(path);
    else state[slot] = path;
    var editor = editors[slot === "previewPath" ? "path" : slot];
    if (editor && typeof editor.SetText === "function") {
      try { editor.SetText(path); } catch (ignored) { /* editor gone */ }
    }
  });
}

/**
 * Reset every per-session field so stale data never leaks between sessions.
 * @param {any} state
 * @param {any} editors
 */
function resetSessionFields(state, editors) {
  // Hot reload restores tab and paths afterwards, only on an exact identity match.
  state.previewPath = "";
  state.compareA = "";
  state.compareB = "";
  state.assetFolder = "all";
  state.assetKind = "all";
  state.previewAreaFilter = "all";
  state.previewPickerFolder = "";
  if (state.sessionId) {
    state.tab = "team";
    state.returnTo = null;
    state.projectMediaStash = {};
    state.assetView = undefined;
    state.assetSeriesView = undefined;
    state.toolsBarOpen = undefined;
    state.teamGraphBand = undefined;
  }
  state.sessionId = "";
  state.sessionDirectory = "";
  state.sessionServer = "";
  state.effortMode = "auto";
  state.appliedModel = "";
  state.directorId = "";
  state.resolvedDirectorVariant = "";
  state.configPaths = null;
  state.roles = [];
  state.customRoles = [];
  state.activeWorkers = [];
  state.workerDetails = [];
  state.rootLoadedSkills = [];
  state.workerHistory = [];
  state.councilSeats = [];
  state.projectScopeExpanded = undefined;
  state.activity = [];
  state.toolSurfaces = [];
  state.activeToolSurface = "";
  state.toolEmbeds = {};
  state.toolEmbedMeta = {};
  state.toolSurfaceBusy = {};
  state.stale = false;
  state.brandSummary = null;
  state.projects = [];
  state.activeProject = "all";
  state.sharedLibraryDir = "";
  state.toolHealth = [];
  state.resourceGate = null;
  state.usage = null;
  state.fallback = null;
  state.continuity = null;
  state.recentPreviews = [];
  state.assets = [];
  state.assetsTotalCount = 0;
  state.assetsTotalScope = { kind: "all", project: "all" };
  state.assetsProjectTotals = {};
  state.assetsTruncated = false;
  state.workspaceRoot = "";
  state.selectedAssetPath = "";
  state.selectedWorkerId = "";
  state.compareSplit = 0;
  state.compareRatio = 0.5;
  state.compareMode = "split";
  state.compareCurtainRatio = 0.5;
  state.compareCurtain = 0.5;
  state.compareZoom = "fit";
  state.compareSafeZone = "off";
  state.textPreviews = {};
  state.inspectTabs = {};
  state.inspectTarget = null;
  state.inspectOpen = false;
  state.assetPage = 0;
  state.assetPageKey = "";
  state.audioPlaying = false;
  state.audioPath = "";
  state.audioSurface = "";
  state.audioTimer = null;
  state.audioPaused = false;
  state.loading = false;
  state.assetsLoading = false;
  state.error = "";
  state.refreshedAt = 0;
  teamUi.resetTeamUiState(state);
  if (editors && editors.search && typeof editors.search.SetText === "function") editors.search.SetText("");
  if (editors && editors.path && typeof editors.path.SetText === "function") editors.path.SetText("");
  if (editors && editors.compareA && typeof editors.compareA.SetText === "function") editors.compareA.SetText("");
  if (editors && editors.compareB && typeof editors.compareB.SetText === "function") editors.compareB.SetText("");
}

module.exports = { resetSessionFields: resetSessionFields, dropOutOfScopeSelections: dropOutOfScopeSelections, switchScopeSelections: switchScopeSelections };
