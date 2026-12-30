"use strict";

// Pure queue model: files real workers and activity rows into the four status
// lanes and keeps their recorded timestamps.

var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var teamData = require("./team-data.js");
var projectScope = require("../shell/project-scope.js");
var helpers = require("../rpc-helpers.js");

var LANES = ["running", "review", "attention", "done"];

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** Live watchdog signal that puts a worker in Attention, or "". @param {any} worker @returns {string} */
function healthSignal(worker) {
  var health = String(worker.health || "").toLowerCase();
  if (/^interrupted/.test(health)) return "interrupted";
  if (worker.phase === "completed") return "";
  if (health === "loop_detected") return "loop";
  return health === "stalled_warning" ? "stalled" : "";
}

/** @param {any} host @param {string} signal @returns {string} */
function signalLabel(host, signal) {
  if (signal === "interrupted") return teamCards.tr(host, "team.worker.interrupted", "Interrupted");
  if (signal === "loop") return teamCards.tr(host, "team.worker.loopDetected", "Loop detected");
  return teamCards.tr(host, "team.worker.stalled", "Stalled");
}

/** The reported cause behind a warning, or "". @param {any} host @param {any} worker @returns {string} */
function blockerReason(host, worker) {
  if (worker.phase === "completed") return "";
  var signal = healthSignal(worker);
  return String(worker.failureClass || worker.stallReason || (signal ? signalLabel(host, signal) : "")).trim();
}

/** Returns "" for idle workers, which belong to no lane. @param {any} worker @returns {string} */
function workerLane(worker) {
  var role = normRole(worker.roleId || worker.role);
  var status = String(worker.status || "").toLowerCase();
  if (worker.phase === "failed" || healthSignal(worker)) return "attention";
  if (worker.phase === "completed") return "done";
  if (worker.phase === "idle") return "";
  if (role === "brandguardian" || role === "brandqa" || role === "qa") return "review";
  if (/review|qa|validat|approv|pending|wait/.test(status)) return "review";
  return "running";
}

/** @param {any} item @returns {string} */
function activityLane(item) {
  var kind = String(item.kind || item.type || "info").toLowerCase();
  var role = normRole(item.roleId || item.role);
  var status = String(item.status || "").toLowerCase();
  var text = String(item.text || item.label || item.message || "").toLowerCase();
  if (/error|fail|block|cancel|attention|watchdog|stall|loop|interrupt/.test(kind) ||
      /error|fail|block|stall|interrupt/.test(status) ||
      /\b(failed|failure|error|watchdog|stalled|loop detected|interrupted|cancelled|canceled)\b/.test(text)) {
    return "attention";
  }
  if (kind === "export" || kind === "deliverable" || kind === "preview" ||
      /done|complete|pass|success|finish|resolved/.test(status) ||
      /\b(completed|finished|done|passed|resolved)\b/.test(text)) {
    return "done";
  }
  if (kind === "review" || kind === "qa" || kind === "validate" || kind === "validation" || role === "brandguardian" || role === "brandqa" || role === "qa") return "review";
  return "running";
}

/** @param {any} item @returns {boolean} */
function isPendingQaAdvisory(item) {
  return String(item.kind || item.type || "").toLowerCase() === "qa" &&
    String(item.status || "").toLowerCase() === "pending" &&
    /^no brand-guardian qa yet\b/i.test(String(item.label || item.text || item.message || "").trim());
}

/** Paths listed by a "Claimed files missing from …: a, b" warning; empty for any other row. @param {any} state @param {any} item @returns {string[]} */
function claimedFiles(state, item) {
  if (String(item.kind || item.type || "").toLowerCase() !== "qa") return [];
  var text = String(item.label || item.text || item.message || "").trim();
  var colon = text.indexOf(": ");
  if (colon < 0 || !/^claimed files missing from\b/i.test(text)) return [];
  return text.slice(colon + 2).split(", ").map(function (path) { return projectScope.relativizePath(state, path); }).filter(Boolean);
}

/** Project ids named anywhere in free text or a path. @param {any} state @param {string} text @returns {string[]} */
function projectsNamed(state, text) {
  var plain = String(text || "").replace(/\\/g, "/");
  [state.workspaceRoot, state.sessionDirectory].forEach(function (root) {
    var prefix = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (prefix) plain = plain.split(prefix + "/").join("");
  });
  return (plain.match(/(?:[^\s\/"'`(),:;]+\/)?projects\/[^\s\/"'`(),:;]+/g) || [])
    .map(function (match) { return helpers.projectOfPath(match.replace(/\.+$/, "")); })
    .filter(Boolean);
}

/** @param {any} state @param {string[]} files @returns {boolean} */
function allPresent(state, files) {
  /** @type {Record<string, number>} */
  var present = {};
  var delivered = state.continuity && state.continuity.verifiedDeliverables;
  [state.assets, delivered].forEach(function (rows) {
    (Array.isArray(rows) ? rows : []).forEach(function (/** @type {any} */ row) {
      present[projectScope.relativizePath(state, helpers.assetPathOf(row))] = 1;
    });
  });
  return files.every(function (path) { return present[path] === 1; });
}

/** @param {any} state @param {any} [host] @param {string} [sessionId] @returns {Record<string, any[]>} */
function collectQueue(state, host, sessionId) {
  /** @type {Record<string, any[]>} */
  var lanes = { running: [], review: [], attention: [], done: [] };
  /** @type {Record<string, number>} */
  var workerIds = {};
  /** @type {Record<string, number>} */
  var workerLabels = {};
  /** @type {Record<string, number>} */
  var workerRoles = {};
  /** @type {Record<string, number>} */
  var failedRoles = {};
  var latestGuardianStartMs = -Infinity;
  /** @type {{ startedMs: number, projects: string[] }[]} */
  var guardianRuns = [];
  /** @type {Record<string, number>} */
  var advisories = {};
  teamCards.mergeWorkers(state, host, sessionId).forEach(function (/** @type {any} */ worker) {
    workerIds[String(worker.id || "")] = 1;
    var workerLabel = String(worker.label || "").trim().toLowerCase();
    if (workerLabel) workerLabels[workerLabel] = 1;
    var roleNorm = normRole(worker.roleId || worker.role);
    if (roleNorm) workerRoles[roleNorm] = 1;
    if (roleNorm && (worker.phase === "failed" || healthSignal(worker) === "interrupted")) failedRoles[roleNorm] = 1;
    var lane = workerLane(worker);
    if (lane === "done" && (roleNorm === "brandguardian" || roleNorm === "brandqa" || roleNorm === "qa")) {
      // A run only covers what existed when it started; an unknown start covers nothing.
      var startedMs = Date.parse(worker.startedAt);
      if (startedMs > latestGuardianStartMs) latestGuardianStartMs = startedMs;
      guardianRuns.push({ startedMs: startedMs, projects: projectsNamed(state || {}, worker.path + " " + worker.task) });
    }
    if (!lane) return;
    var signal = lane === "attention" ? healthSignal(worker) : "";
    lanes[lane].push({
      key: "worker-" + worker.id, kind: "worker", id: worker.id, workerId: worker.id,
      label: worker.label || worker.roleId || worker.id, role: worker.roleId || "",
      status: worker.status, statusText: signal ? signalLabel(host, signal) : worker.status, phase: worker.phase, lane: lane,
      badge: signal ? (signal === "interrupted" ? "danger" : "warning") : "",
      reason: lane === "attention" ? blockerReason(host, worker) : "",
      model: worker.model, variant: worker.variant, durationMs: teamCards.durationFor(worker),
      startedAt: worker.startedAt, endedAt: worker.endedAt, timestamp: String((worker.raw && worker.raw.timestamp) || ""),
      task: worker.task, path: "", childSessionId: worker.childSessionId,
      retryUntil: (worker.raw || worker).retryUntil, raw: worker.raw,
      seat: teamSeat.isSeat(worker) ? worker : null
    });
  });
  // Seats belong to the Creative Lab view; restored ones never reach mergeWorkers.
  /** @type {Record<string, number>} */
  var failedSeatIds = {};
  teamData.mergeCouncilSeats(state, host, sessionId).forEach(function (/** @type {any} */ seat) {
    if (seat.phase === "failed" || healthSignal(seat) === "interrupted") failedSeatIds[String(seat.id)] = 1;
  });
  var hasFailedSeat = Object.keys(failedSeatIds).length > 0;
  var activityTypes = ["export", "preview", "deliverable", "review", "qa", "validate", "validation", "error", "failed", "blocked", "delegation", "worker", "watchdog"];
  /** @type {Record<string, number>} */
  var repeats = {};
  (Array.isArray(state && state.activity) ? state.activity : []).forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    if (!entry) return;
    var item = typeof entry === "string" ? { text: entry } : (typeof entry === "object" ? entry : null);
    if (!item) return;
    // Same suffixing as selection pruning, so a selected event survives a refresh.
    var base = "activity-" + String(item.id || index);
    repeats[base] = (repeats[base] || 0) + 1;
    var key = repeats[base] === 1 ? base : base + "-" + repeats[base];
    var text = String(item.label || item.text || item.message || item.summary || item.title || "").trim();
    if (!text) return;
    var kind = String(item.kind || item.type || "info").toLowerCase();
    if (activityTypes.indexOf(kind) < 0) return;
    // Nudges are history; a still-stuck worker reaches Attention through its own health.
    if (/^watchdog nudge\b/i.test(text)) return;
    var itemMs = Date.parse(item.timestamp || item.endedAt || item.startedAt);
    var missing = claimedFiles(state || {}, item);
    if (missing.length) {
      if (allPresent(state || {}, missing)) return;
      var projects = missing.map(function (path) { return helpers.projectOfPath(path); }).filter(Boolean);
      // No slack: only a run that started at or after the warning can have seen it.
      if (guardianRuns.some(function (run) {
        return itemMs <= run.startedMs && (!run.projects.length || projects.every(function (id) { return run.projects.indexOf(id) >= 0; }));
      })) return;
    }
    if (isPendingQaAdvisory(item)) {
      // The slack covers a receipt written just after an immediately launched guardian run.
      if (itemMs <= latestGuardianStartMs + 2000) return;
      var advisory = text + "|" + normRole(item.roleId || item.role);
      if (advisories[advisory]) return;
      advisories[advisory] = 1;
    }
    var itemWorkerId = String(item.workerId || item.worker || "").trim();
    if (kind === "worker" || kind === "delegation") {
      if (itemWorkerId && workerIds[itemWorkerId]) return;
      if (workerIds[String(item.id || "")] || workerLabels[text.toLowerCase()]) return;
      var itemRoleNorm = normRole(item.roleId || item.role);
      var textNorm = normRole(text);
      var seatRow = itemRoleNorm ? itemRoleNorm === "creativelabseat" : textNorm.indexOf("creativelabseat") >= 0;
      if (seatRow) {
        if (activityLane(item) !== "attention") return;
        // The state normalizer fills a missing workerId with the role id.
        var seatId = normRole(itemWorkerId) === "creativelabseat" ? "" : itemWorkerId;
        if (failedSeatIds[String(item.id || "")] || (seatId ? failedSeatIds[seatId] : hasFailedSeat)) return;
      } else {
        // A failure may belong to an evicted row, so only a failed same-role worker can stand in for it.
        var roles = /fail|error|interrupt|block|cancel/i.test(String(item.status || "")) ? failedRoles : workerRoles;
        if (itemRoleNorm ? roles[itemRoleNorm] : Object.keys(roles).some(function (r) { return textNorm.indexOf(r) >= 0; })) return;
      }
    }
    var lane = activityLane(item);
    var rawPath = String(item.path || item.assetPath || "");
    var path = rawPath ? projectScope.relativizePath(state || {}, rawPath) : "";
    if (path && state && state.activeProject && String(state.activeProject) !== "all" && !projectScope.pathInScope(state, path)) return;
    var phase = lane === "attention" ? "failed" : lane === "done" ? "completed" : "running";
    var statusText = String(item.status || (lane === "attention" ? "error" : lane === "done" ? "done" : kind));
    lanes[lane].push({
      key: key, kind: "activity", id: String(item.id || index),
      workerId: String(item.workerId || item.worker || ""), label: text, role: String(item.roleId || item.role || "").trim() || kind,
      reason: lane === "attention" ? String(item.failureClass || "") : "",
      status: statusText, statusText: statusText, phase: phase, lane: lane, model: "", variant: "", durationMs: 0,
      startedAt: String(item.startedAt || ""), endedAt: String(item.endedAt || ""), timestamp: String(item.timestamp || ""),
      task: String(item.detail || item.description || ""), path: path, childSessionId: ""
    });
  });
  return lanes;
}

module.exports = { LANES: LANES, collectQueue: collectQueue };
