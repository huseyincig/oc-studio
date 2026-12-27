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
    labDetailId: "",
    labReturnId: "",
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

/** @param {any} state */
function resetProjectTeamUiState(state) {
  Object.assign(state, {
    labDetailId: "", labReturnId: "", labExpandedMedia: "", labMediaShowAll: false,
    filmCursor: "", assetCursor: "", creativeLabDecision: null, creativeLabMeetings: [],
    teamSelection: null, teamGraphCamera: null, teamGraphDrag: null,
    teamGraphCentered: "", teamTimelineDrag: null, teamChartHover: null, selectedTelemetryModel: ""
  });
}

/** In-progress pointer/cursor state never survives a reload. */
var TRANSIENT = ["teamGraphDrag", "teamTimelineDrag", "teamChartHover", "labExpandedMedia", "labMediaShowAll", "filmCursor", "assetCursor"];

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
  return true;
}

/**
 * Holds a hot-reload snapshot until its session is loaded again.
 * @param {any} state
 */
function createHotTeamState(state) {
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
    restoreTeamUiState(state, pending);
    pending = null;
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
    if (id && !workerIds[id]) state[key] = "";
  });
}

/** Switch Team views; the Inspector selection never follows into another view. @param {any} state @param {string} next */
function setTeamView(state, next) {
  if ((state.teamView || "overview") !== next) state.teamSelection = null;
  state.teamView = next;
}

module.exports = {
  resetTeamUiState: resetTeamUiState,
  resetProjectTeamUiState: resetProjectTeamUiState,
  snapshotTeamUiState: snapshotTeamUiState,
  restoreTeamUiState: restoreTeamUiState,
  createHotTeamState: createHotTeamState,
  pruneTeamUiState: pruneTeamUiState,
  setTeamView: setTeamView
};
