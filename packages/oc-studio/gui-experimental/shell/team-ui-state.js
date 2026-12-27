"use strict";

// Team tab UI state: defaults, scoped resets, hot-reload snapshot and pruning.
// teamSelection is { kind: "worker" | "event", id }; teamGraphCamera null means Fit;
// labDetailId is a worker id, "synthesis" (newest) or "synthesis:<meetingId>".

/** @returns {Record<string, any>} */
function defaults() {
  return {
    teamView: "overview",
    teamSelection: null,
    teamGraphCamera: null,
    teamGraphDrag: null,
    teamGraphFoldDone: false,
    teamGraphCentered: "",
    teamTimelineView: { zoom: 1, start: 0 },
    teamTimelineDrag: null,
    teamChartHover: null,
    teamTimelineFilter: "all",
    teamQueueLane: "running",
    teamQueueLanePicked: "",
    labDetailId: "",
    labReturnId: "",
    labReturnView: "",
    labExpandedMedia: "",
    labMediaShowAll: false,
    filmCursor: "",
    assetCursor: "",
    selectedTelemetryModel: "",
    teamSections: {}
  };
}

/** @param {any} state */
function resetTeamUiState(state) {
  Object.assign(state, defaults(), { creativeLabDecision: null, creativeLabMeetings: [] });
}

/** Production workers are session-wide, so selection and camera survive. @param {any} state */
function resetProjectTeamUiState(state) {
  Object.assign(state, {
    labDetailId: "", labReturnId: "", labReturnView: "", labExpandedMedia: "", labMediaShowAll: false,
    filmCursor: "", assetCursor: "", creativeLabDecision: null, creativeLabMeetings: [], selectedTelemetryModel: "",
    teamTimelineDrag: null, teamChartHover: null
  });
  for (var origin = state.returnTo; origin; origin = origin.prev) origin.labDetailId = "";
}

var RETURN_DEPTH = 4;

/** Remember where a programmatic tab jump came from; call before switching. @param {any} state @param {string} nextTab */
function rememberReturn(state, nextTab) {
  var prevTab = String(state.tab || "team");
  if (prevTab === nextTab) return;
  state.returnTo = { tab: prevTab, teamView: state.teamView || "overview", labDetailId: state.labDetailId || "", prev: state.returnTo || null };
  var last = state.returnTo;
  for (var depth = 1; depth < RETURN_DEPTH && last; depth += 1) last = last.prev;
  if (last) last.prev = null;
}

/** Go back one remembered jump. @param {any} state @returns {any} the origin restored, or null */
function popReturn(state) {
  var origin = state.returnTo;
  if (!origin || !origin.tab) return null;
  state.returnTo = origin.prev || null;
  state.tab = origin.tab;
  if (origin.tab === "team") {
    state.teamView = origin.teamView || "overview";
    state.labDetailId = origin.labDetailId || "";
  }
  return origin;
}

/** In-progress pointer/cursor state never survives a reload. */
var TRANSIENT = ["teamGraphDrag", "teamTimelineDrag", "teamChartHover", "labExpandedMedia", "labMediaShowAll", "filmCursor", "assetCursor"];

/** Tab and paths travel with the snapshot; the values are their reset defaults. @type {Record<string, string>} */
var NAV_DEFAULTS = { tab: "team", previewPath: "", compareA: "", compareB: "", assetFolder: "all", assetKind: "all" };

/** @param {any} state @returns {any} plain snapshot without in-progress drag or hover state */
function snapshotTeamUiState(state) {
  /** @type {any} */
  var out = {
    sessionId: String(state.sessionId || ""),
    directory: String(state.sessionDirectory || ""),
    server: String(state.sessionServer || ""),
    activeProject: String(state.activeProject || "all")
  };
  Object.keys(defaults()).forEach(function (key) {
    if (TRANSIENT.indexOf(key) < 0 && state[key] !== undefined) out[key] = JSON.parse(JSON.stringify(state[key]));
  });
  Object.keys(NAV_DEFAULTS).forEach(function (key) {
    if (state[key]) out[key] = String(state[key]);
  });
  return out;
}

/** @param {any} state @param {any} snap @returns {boolean} true only on an exact identity match */
function restoreTeamUiState(state, snap) {
  if (!snap || typeof snap !== "object" || !snap.sessionId) return false;
  if (snap.sessionId !== String(state.sessionId || "") ||
      snap.directory !== String(state.sessionDirectory || "") ||
      snap.server !== String(state.sessionServer || "") ||
      snap.activeProject !== String(state.activeProject || "all")) return false;
  Object.keys(defaults()).forEach(function (key) {
    if (TRANSIENT.indexOf(key) < 0 && snap[key] !== undefined) state[key] = snap[key];
  });
  // A choice made while the identity was still incomplete wins over the saved one.
  Object.keys(NAV_DEFAULTS).forEach(function (key) {
    if (snap[key] && (!state[key] || state[key] === NAV_DEFAULTS[key])) state[key] = String(snap[key]);
  });
  return true;
}

/**
 * Holds a hot-reload snapshot until its session is loaded again.
 * @param {any} state
 * @param {() => void} [onRestored]
 */
function createHotTeamState(state, onRestored) {
  /** @type {any} */
  var pending = null;
  function apply() {
    if (!pending || !state.sessionId) return;
    var directory = String(state.sessionDirectory || "");
    var server = String(state.sessionServer || "");
    if (state.sessionId !== pending.sessionId || (directory && directory !== pending.directory) || (server && server !== pending.server)) {
      pending = null;
      return;
    }
    // Directory or server not reported yet.
    if (directory !== pending.directory || server !== pending.server) return;
    state.activeProject = pending.activeProject || "all";
    var restored = restoreTeamUiState(state, pending);
    pending = null;
    if (restored && onRestored) onRestored();
  }
  return {
    apply: apply,
    /** @param {any} snap */
    hold: function (snap) {
      pending = snap && typeof snap === "object" && snap.sessionId ? snap : null;
      apply();
    },
    snapshot: function () { return pending || (state.sessionId ? snapshotTeamUiState(state) : null); }
  };
}

/**
 * Drop selections whose item is gone. Call only after a successful refresh.
 * @param {any} state
 * @param {any[]} workers merged worker rows, including live-only sessions
 */
function pruneTeamUiState(state, workers) {
  var workerIds = Object.create(null);
  var eventIds = Object.create(null);
  var seen = Object.create(null);
  workers.forEach(function (/** @type {any} */ worker) {
    workerIds[worker.id] = true;
    eventIds["worker-" + worker.id] = true;
  });
  (Array.isArray(state.activity) ? state.activity : []).forEach(function (/** @type {any} */ entry) {
    var base = "activity-" + entry.id;
    seen[base] = (seen[base] || 0) + 1;
    eventIds[seen[base] === 1 ? base : base + "-" + seen[base]] = true;
  });
  var selected = state.teamSelection;
  if (selected && !(selected.kind === "event" ? eventIds : workerIds)[selected.id]) state.teamSelection = null;
  (Array.isArray(state.creativeLabMeetings) ? state.creativeLabMeetings : []).forEach(function (/** @type {any} */ meeting) {
    if (!meeting.decision) return;
    workerIds["synthesis"] = true;
    workerIds["synthesis:" + meeting.id] = true;
  });
  if (state.creativeLabDecision) workerIds["synthesis"] = true;
  ["labDetailId", "labReturnId"].forEach(function (key) {
    var id = state[key];
    if (!id || workerIds[id]) return;
    state[key] = "";
    if (key === "labDetailId") state.labReturnView = "";
  });
}

/** Switch Team views; the Inspector selection never follows into another view. @param {any} state @param {string} next */
function setTeamView(state, next) {
  if ((state.teamView || "overview") !== next) {
    state.teamSelection = null;
    state.labReturnView = "";
  }
  state.teamView = next;
}

module.exports = {
  resetTeamUiState: resetTeamUiState,
  resetProjectTeamUiState: resetProjectTeamUiState,
  snapshotTeamUiState: snapshotTeamUiState,
  restoreTeamUiState: restoreTeamUiState,
  createHotTeamState: createHotTeamState,
  pruneTeamUiState: pruneTeamUiState,
  setTeamView: setTeamView,
  rememberReturn: rememberReturn,
  popReturn: popReturn
};
