"use strict";

// Pure worker, activity and Creative Lab normalizers used by studio-state.js.
// Absent timestamps stay empty: nothing here derives one from another.

var teamSeat = require("../modules/team-seat.js");
var skillNames = require("./skill-names.js");

var RESULT_EXCERPT_MAX = 2000;
var DECISION_EXCERPT_MAX = 4000;
var DECISION_MEDIA_MAX = 12;
var DECISION_PATH_MAX = 1024;
var MEETINGS_SCAN_MAX = 24;
var SEAT_IDS_MAX = 24;
var ID_MAX = 200;

/** @param {any} value @returns {number} */
function positiveCount(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

/** @param {any} value @param {number} max @returns {string} */
function text(value, max) {
  return typeof value === "string" ? value.slice(0, max) : "";
}

var WORKER_TELEMETRY = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd", "ttftMs", "tps", "retryUntil"];
var USAGE_TOTALS = ["stepCount", "updatedAt"];
var USAGE_TIMINGS = ["lastTtftMs", "avgTtftMs", "lastTps", "avgTps"];
var COOLING_MAX = 8;
var DELIVERABLES_MAX = 24;
var CAMPAIGN_WORKERS_MAX = 8;
var PRODUCED_MAX = 12;
var TOKEN_TOTALS = ["inputTokens", "outputTokens", "reasoningTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd"];

/** @param {any} value @returns {boolean} */
function isMetric(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Copy reported numbers only; absent or invalid metrics stay absent. @param {any} target @param {any} source @param {string[]} keys @returns {any} */
function copyMetrics(target, source, keys) {
  keys.forEach(function (key) { if (isMetric(source[key])) target[key] = source[key]; });
  return target;
}

/** @param {any} target @param {any} source @param {string[]} keys @returns {any} */
function copyTexts(target, source, keys) {
  keys.forEach(function (key) {
    var value = text(source[key], ID_MAX).trim();
    if (value) target[key] = value;
  });
  return target;
}

/** @param {any} raw getState `usage` @returns {any} null when not reported */
function normalizeUsage(raw) {
  if (!raw || typeof raw !== "object") return null;
  /** @type {any} */
  var out = {};
  USAGE_TOTALS.forEach(function (key) { out[key] = isMetric(raw[key]) ? raw[key] : 0; });
  return copyTexts(copyMetrics(out, raw, TOKEN_TOTALS.concat(USAGE_TIMINGS)), raw, ["lastModel"]);
}

/** @param {any} raw getState `fallback` or `continuity.fallbackState` @returns {any} */
function normalizeFallback(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.active !== "boolean") return null;
  var out = copyTexts(copyMetrics({ active: raw.active }, raw, ["untilMs"]), raw, ["primaryModel", "activeModel", "reason"]);
  var cooling = (Array.isArray(raw.coolingModels) ? raw.coolingModels : []).filter(function (/** @type {any} */ row) {
    return row && text(row.model, ID_MAX).trim() && isMetric(row.untilMs);
  }).slice(0, COOLING_MAX).map(function (/** @type {any} */ row) {
    return copyTexts(copyMetrics({ untilMs: row.untilMs }, row, ["trippedAtMs"]), row, ["model", "reason"]);
  });
  if (cooling.length) out.coolingModels = cooling;
  var switches = uniqueRows(raw.fallbacks, "sessionID", COOLING_MAX).map(function (/** @type {any} */ row) {
    return copyTexts(copyMetrics({}, row, ["switchedAt", "untilMs"]), row, ["sessionID", "agent", "primaryModel", "activeModel", "reason"]);
  });
  if (switches.length) out.fallbacks = switches;
  return out;
}

/** @param {any} rows @param {string} key @param {number} max @returns {any[]} the first row per key */
function uniqueRows(rows, key, max) {
  /** @type {Record<string, boolean>} */
  var seen = Object.create(null);
  return (Array.isArray(rows) ? rows : []).filter(function (/** @type {any} */ row) {
    var id = row && typeof row === "object" ? text(row[key], DECISION_PATH_MAX).trim() : "";
    if (!id || seen[id]) return false;
    seen[id] = true;
    return true;
  }).slice(0, max);
}

/** @param {any} value @returns {string} a reported file path without traversal segments */
function reportedPath(value) {
  var path = typeof value === "string" ? value.trim() : "";
  if (!path || path.length > DECISION_PATH_MAX || path.indexOf("\0") >= 0) return "";
  return path.replace(/\\/g, "/").split("/").indexOf("..") >= 0 ? "" : path;
}

/** @param {any} rows @returns {any[]} */
function normalizeCampaignWorkers(rows) {
  return uniqueRows(rows, "childSessionID", CAMPAIGN_WORKERS_MAX).map(function (/** @type {any} */ row) {
    return Object.assign(copyTexts({}, row, ["childSessionID", "agent", "recordedAt"]), {
      reason: text(row.reason, 300).trim(),
      producedFiles: (Array.isArray(row.producedFiles) ? row.producedFiles : []).map(reportedPath).filter(Boolean).slice(0, PRODUCED_MAX)
    });
  });
}

/** @param {any} raw getState `continuity` @returns {any} null when not reported */
function normalizeContinuity(raw) {
  if (!raw || typeof raw !== "object") return null;
  var out = copyTexts({
    verifiedCount: positiveCount(raw.verifiedCount),
    interruptedCount: positiveCount(raw.interruptedCount)
  }, raw, ["activeProject", "councilId", "reconciledAt"]);
  var failure = raw.directorFailure;
  if (failure && typeof failure === "object") {
    var failureClass = text(failure.failureClass, ID_MAX).trim();
    var summary = text(failure.summary, 300).trim() || failureClass;
    if (summary) {
      out.directorFailure = {
        failureClass: failureClass, summary: summary, at: text(failure.at, 40),
        activeWorkerCount: positiveCount(failure.activeWorkerCount)
      };
    }
  }
  var fallbackState = normalizeFallback(raw.fallbackState);
  if (fallbackState) out.fallbackState = fallbackState;
  var delivered = uniqueRows(raw.verifiedDeliverables, "path", DELIVERABLES_MAX).map(function (/** @type {any} */ row) {
    return copyTexts(copyMetrics({ path: reportedPath(row.path) }, row, ["sizeBytes"]), row, ["agent", "verifiedAt"]);
  }).filter(function (/** @type {any} */ row) { return row.path; });
  if (delivered.length) out.verifiedDeliverables = delivered;
  ["interruptedWorkers", "completedWorkers"].forEach(function (name) {
    var workers = normalizeCampaignWorkers(raw[name]);
    if (workers.length) out[name] = workers;
  });
  return out;
}

/**
 * Normalize detailed worker rows for the Team/activity surfaces.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeWorkerDetails(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ entry) {
    var row = typeof entry === "string" ? { id: entry } : entry;
    if (!row || typeof row !== "object") return;
    var id = String(row.id || row.workerId || row.sessionId || row.role || row.name || "");
    var label = String(row.label || row.name || row.title || row.role || id);
    if (!id && !label) return;
    var skills = skillNames.normalizeSkillNames(row.loadedSkills);
    result.push(Object.assign(teamSeat.normalizeSeatFields(row), copyMetrics({}, row, WORKER_TELEMETRY), skills.length ? { loadedSkills: skills } : {}, {
      id: id || label,
      label: label || id,
      role: String(row.role || row.roleId || row.agent || ""),
      roleId: String(row.roleId || row.role || row.agent || ""),
      status: String(row.status || row.state || "active"),
      task: String(row.task || row.taskSummary || row.description || ""),
      taskSummary: String(row.taskSummary || row.task || row.description || ""),
      model: String(row.model || ""),
      variant: String(row.variant || row.modelVariant || ""),
      effort: String(row.effortMode || row.effort || ""),
      childSessionId: String(row.childSessionId || row.childSessionID || row.sessionId || ""),
      childSessionID: String(row.childSessionID || row.childSessionId || row.sessionId || ""),
      endedAt: String(row.endedAt || row.finishedAt || ""),
      durationMs: typeof row.durationMs === "number" && Number.isFinite(row.durationMs) && row.durationMs >= 0
        ? Math.round(row.durationMs)
        : 0,
      parentId: String(row.parentId || row.parentID || ""),
      phase: typeof row.phase === "string" ? row.phase : "",
      health: typeof row.health === "string" ? row.health : "",
      stallReason: typeof row.stallReason === "string" ? row.stallReason : "",
      reasoningChars: positiveCount(row.reasoningChars),
      outputChars: positiveCount(row.outputChars),
      toolCount: positiveCount(row.toolCount),
      lastTool: typeof row.lastTool === "string" ? row.lastTool : "",
      lastEventAt: typeof row.lastEventAt === "string" ? row.lastEventAt : "",
      failureClass: typeof row.failureClass === "string" ? row.failureClass : "",
      resultExcerpt: text(row.resultExcerpt, RESULT_EXCERPT_MAX),
      updatedAt: String(row.updatedAt || row.lastActivityAt || ""),
      startedAt: String(row.startedAt || "")
    }));
  });
  return result;
}

/** @param {any} rows @returns {any[]} */
function normalizeWorkerHistory(rows) {
  return normalizeWorkerDetails(rows);
}

/**
 * Normalize activity timeline rows for the Activity surface.
 * @param {any} rows
 * @returns {any[]}
 */
function normalizeActivity(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {any[]} */
  var result = [];
  rows.forEach(function (/** @type {any} */ row, /** @type {number} */ index) {
    if (typeof row === "string") {
      var line = row.trim();
      if (line) result.push({ id: "activity-" + index, kind: "info", text: line, detail: "", status: "", timestamp: "", path: "", workerId: "", roleId: "" });
      return;
    }
    if (!row || typeof row !== "object") return;
    var summary = String(row.text || row.message || row.summary || row.title || row.label || row.action || "");
    if (!summary) return;
    var roleId = String(row.roleId || row.role || "");
    result.push({
      id: String(row.id || row.eventId || "activity-" + index),
      kind: String(row.kind || row.type || "info"),
      text: summary,
      detail: String(row.detail || row.description || ""),
      status: String(row.status || ""),
      failureClass: typeof row.failureClass === "string" ? row.failureClass : "",
      timestamp: String(row.timestamp || row.time || row.at || row.createdAt || ""),
      path: String(row.path || row.assetPath || ""),
      roleId: roleId,
      workerId: String(row.workerId || row.worker || roleId || "")
    });
  });
  return result;
}

/** @param {any} value @returns {string} a workspace-relative path, or "" when it could escape */
function relativePath(value) {
  var path = typeof value === "string" ? value.trim().replace(/\\/g, "/") : "";
  if (!path || path.charAt(0) === "/" || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.indexOf("\0") >= 0) return "";
  return path.split("/").indexOf("..") >= 0 ? "" : path;
}

/**
 * @param {any} raw getState `creativeLabDecision`
 * @returns {null | { projectId: string, path: string, title: string, updatedAt: string, excerpt: string, hasRecommendation: boolean, truncated: boolean, mediaPaths: string[] }}
 */
function normalizeCreativeLabDecision(raw) {
  if (!raw || typeof raw !== "object") return null;
  var projectId = typeof raw.projectId === "string" ? raw.projectId.trim() : "";
  var path = relativePath(raw.path);
  if (!path || path.length > DECISION_PATH_MAX) return null;
  var excerpt = typeof raw.excerpt === "string" ? raw.excerpt : "";
  return {
    projectId: projectId,
    path: path,
    title: text(raw.title, 200),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    excerpt: excerpt.slice(0, DECISION_EXCERPT_MAX),
    hasRecommendation: raw.hasRecommendation === true,
    truncated: raw.truncated === true || excerpt.length > DECISION_EXCERPT_MAX,
    mediaPaths: (Array.isArray(raw.mediaPaths) ? raw.mediaPaths : []).map(relativePath).filter(Boolean).slice(0, DECISION_MEDIA_MAX)
  };
}

/** @param {any} raw getState `creativeLabMeetings` @returns {any[]} at most three, newest first */
function normalizeCreativeLabMeetings(raw) {
  /** @type {Record<string, boolean>} */
  var seen = Object.create(null);
  /** @type {any[]} */
  var out = [];
  (Array.isArray(raw) ? raw.slice(0, MEETINGS_SCAN_MAX) : []).forEach(function (/** @type {any} */ row) {
    var id = row && typeof row === "object" ? text(row.id, ID_MAX).trim() : "";
    if (!id || seen[id]) return;
    seen[id] = true;
    /** @type {string[]} */
    var seatIds = [];
    var rawSeats = Array.isArray(row.seatIds) ? row.seatIds : [];
    for (var i = 0; i < rawSeats.length && seatIds.length < SEAT_IDS_MAX; i += 1) {
      var seat = typeof rawSeats[i] === "string" ? rawSeats[i].trim().slice(0, ID_MAX) : "";
      if (seat && seatIds.indexOf(seat) < 0) seatIds.push(seat);
    }
    out.push({
      id: id,
      projectId: text(row.projectId, 200).trim(),
      startedAt: text(row.startedAt, 40),
      updatedAt: text(row.updatedAt, 40),
      seatIds: seatIds,
      documentReplaced: row.documentReplaced === true,
      decision: normalizeCreativeLabDecision(row.decision)
    });
  });
  /** @param {any} meeting @returns {number} */
  function time(meeting) { return Date.parse(meeting.updatedAt || meeting.startedAt) || 0; }
  return out.sort(function (a, b) { return time(b) - time(a); }).slice(0, 3);
}

/**
 * Keep only the selected project's meetings; a late response for another
 * project leaves the ones already shown.
 * @param {any} raw @param {any} held @param {string} activeProject @returns {any[]}
 */
function scopeCreativeLabMeetings(raw, held, activeProject) {
  var meetings = normalizeCreativeLabMeetings(raw);
  if (activeProject === "all") return meetings;
  /** @param {any} meeting @returns {boolean} */
  function inProject(meeting) { return !meeting.projectId || meeting.projectId === activeProject; }
  var own = meetings.filter(inProject);
  if (own.length || !meetings.length) return own;
  return Array.isArray(held) ? held.filter(inProject) : [];
}

module.exports = {
  normalizeUsage: normalizeUsage,
  normalizeFallback: normalizeFallback,
  normalizeContinuity: normalizeContinuity,
  normalizeCreativeLabMeetings: normalizeCreativeLabMeetings,
  scopeCreativeLabMeetings: scopeCreativeLabMeetings,
  normalizeWorkerDetails: normalizeWorkerDetails,
  normalizeWorkerHistory: normalizeWorkerHistory,
  normalizeActivity: normalizeActivity,
  normalizeCreativeLabDecision: normalizeCreativeLabDecision
};
