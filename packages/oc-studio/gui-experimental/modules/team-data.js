"use strict";

// Pure Team worker data: merging, lifecycle phase, telemetry, duration and
// status buckets. No UI imports, so the shell can use it too.

var teamSessions = require("./team-sessions.js");
var teamSeat = require("./team-seat.js");
var skillNames = require("../shell/skill-names.js");
var helpers = require("../rpc-helpers.js");

/**
 * Parse a real ISO/epoch timestamp into epoch ms. Returns NaN when missing.
 * @param {any} value
 * @returns {number}
 */
function parseTimestamp(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  var text = typeof value === "string" ? value.trim() : "";
  if (!text) return NaN;
  var parsed = Date.parse(text);
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : NaN;
}

/**
 * @param {number} ms
 * @returns {string}
 */
function formatDuration(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "";
  var total = Math.round(ms);
  if (total < 1000) return total + "ms";
  var seconds = total / 1000;
  if (seconds < 60) {
    var rounded = Math.round(seconds * 10) / 10;
    if (rounded < 60) return rounded + "s";
  }
  var mins = Math.floor(seconds / 60);
  var rem = Math.round(seconds - mins * 60);
  if (rem === 60) { mins += 1; rem = 0; }
  if (mins < 60) return mins + "m" + (rem ? " " + rem + "s" : "");
  var hours = Math.floor(mins / 60);
  var remMin = mins - hours * 60;
  return hours + "h" + (remMin ? " " + remMin + "m" : "");
}

/**
 * @param {any} status
 * @param {any} [worker]
 * @returns {"running" | "completed" | "failed" | "idle"}
 */
function workerPhase(status, worker) {
  if (worker && (worker.error || worker.failed === true)) return "failed";
  var lower = String(status || "").toLowerCase();
  if (/error|fail|block|cancel|attention|interrupt|denied|timeout/.test(lower)) return "failed";
  if (/done|complete|pass|success|finish|closed|resolved|\bok\b/.test(lower)) return "completed";
  // A stalled worker is nudged but still running; its warning comes from `health`.
  if (/active|running|working|progress|busy|start|queued|delegat|pending|waiting|review|qa|validat|stalled/.test(lower)) return "running";
  return "idle";
}

/**
 * Semantic appearance for a worker phase across graph nodes and pills.
 * @param {string} phase
 * @returns {any}
 */
function phaseAppearance(phase) {
  if (phase === "running") {
    return { fill: "accent-subtle", border: "accent", dot: "accent", edge: "accent", badge: "accent", icon: "status-active" };
  }
  if (phase === "completed") {
    return { fill: "status-success-bg", border: "status-success", dot: "status-success", edge: "status-success", badge: "success", icon: "circle-check" };
  }
  if (phase === "failed") {
    return { fill: "status-danger-bg", border: "status-danger", dot: "status-danger", edge: "status-danger", badge: "danger", icon: "circle-x" };
  }
  return { fill: "surface-2", border: "border-weak", dot: "icon-weaker", edge: "border-base", badge: "subtle", icon: "clock" };
}

/**
 * Compact value formatter for live worker character counters (12.4k, 1.2M).
 * @param {number} value
 * @returns {string}
 */
function formatCharCount(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return "";
  if (value >= 1000000) return String(Math.round(value / 100000) / 10) + "M";
  if (value >= 1000) return String(Math.round(value / 100) / 10) + "k";
  return String(Math.round(value));
}

/**
 * Normalize additive WorkerWatchdog telemetry fields without inventing zeros.
 * @param {any} worker
 * @returns {{ phase: string, health: string, stallReason: string, reasoningChars: number, outputChars: number, toolCount: number, lastTool: string, lastEventAt: string, signal: string, present: boolean }}
 */
function telemetryOf(worker) {
  var item = worker && typeof worker === "object" ? worker : {};
  var phase = typeof item.telemetryPhase === "string"
    ? item.telemetryPhase.trim()
    : (typeof item.phase === "string" && !/^(running|completed|failed)$/.test(item.phase.trim().toLowerCase()) ? item.phase.trim() : "");
  var health = typeof item.health === "string" ? item.health.trim() : "";
  var stallReason = typeof item.stallReason === "string" ? item.stallReason.trim() : "";
  var reasoningChars = typeof item.reasoningChars === "number" && Number.isFinite(item.reasoningChars) && item.reasoningChars > 0 ? item.reasoningChars : 0;
  var outputChars = typeof item.outputChars === "number" && Number.isFinite(item.outputChars) && item.outputChars > 0 ? item.outputChars : 0;
  var toolCount = typeof item.toolCount === "number" && Number.isFinite(item.toolCount) && item.toolCount > 0 ? item.toolCount : 0;
  var lastTool = typeof item.lastTool === "string" ? item.lastTool.trim() : "";
  var lastEventAt = typeof item.lastEventAt === "string"
    ? item.lastEventAt.trim()
    : (typeof item.lastEventAt === "number" && Number.isFinite(item.lastEventAt) && item.lastEventAt > 0 ? String(item.lastEventAt) : "");
  var healthLower = health.toLowerCase();
  var statusLower = String(item.status || item.state || "").toLowerCase();
  var signal = "";
  if (/^interrupted/.test(healthLower) || /^interrupted/.test(statusLower)) signal = "interrupted";
  else if (healthLower === "loop_detected" || statusLower === "loop_detected" || statusLower === "loop") signal = "loop";
  else if (/^stalled/.test(healthLower) || /^stalled/.test(statusLower)) signal = "stalled";
  var present = Boolean(phase || signal || stallReason || reasoningChars > 0 || outputChars > 0 || toolCount > 0 || lastTool || lastEventAt);
  return {
    phase: phase, health: health, stallReason: stallReason,
    reasoningChars: reasoningChars, outputChars: outputChars, toolCount: toolCount,
    lastTool: lastTool, lastEventAt: lastEventAt, signal: signal, present: present
  };
}

/**
 * Merge real worker rows from workerDetails, workerHistory and activeWorkers,
 * then reconcile against live Sessions when a host is provided.
 * @param {any} state
 * @param {any} [host]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function mergeWorkers(state, host, sessionId) {
  /** @type {any[]} */
  var out = [];
  /** @type {Record<string, number>} */
  var seen = {};
  /** @param {any} entry @param {string} source @returns {void} */
  function addRow(entry, source) {
    var item = entry && typeof entry === "object" ? entry : { id: String(entry || ""), label: String(entry || "") };
    var id = String(item.id || item.workerId || item.sessionId || item.roleId || item.role || item.label || "").trim();
    var label = String(item.label || item.name || item.title || id || "").trim();
    if (!id && !label) return;
    var dedupe = id || label;
    if (seen[dedupe]) return;
    seen[dedupe] = 1;
    // Retired watchdog fallback rows; marked seen so a later bare id cannot revive them.
    if (String(item.status || item.state || "").toLowerCase() === "superseded") return;
    var roleId = String(item.roleId || item.role || item.agent || "").trim();
    var status = String(item.status || item.state || "active");
    var durationMs = typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs >= 0
      ? Math.round(item.durationMs) : 0;
    var telemetry = telemetryOf(item);
    out.push({
      id: id || label,
      label: item.seatLabel || label || id,
      seatLabel: item.seatLabel, seatRound: item.seatRound, seatLens: item.seatLens,
      councilId: String(item.councilId || ""),
      roleId: roleId,
      role: roleId,
      status: status,
      phase: workerPhase(status, item),
      telemetryPhase: telemetry.phase,
      health: telemetry.health,
      stallReason: telemetry.stallReason,
      reasoningChars: telemetry.reasoningChars,
      outputChars: telemetry.outputChars,
      toolCount: telemetry.toolCount,
      lastTool: telemetry.lastTool,
      lastEventAt: telemetry.lastEventAt,
      model: String(item.model || ""),
      variant: String(item.variant || item.modelVariant || ""),
      effort: String(item.effort || item.effortMode || ""),
      task: String(item.taskSummary || item.task || item.description || item.detail || ""),
      childSessionId: String(item.childSessionId || item.childSessionID || item.sessionId || ""),
      startedAt: String(item.startedAt || ""),
      endedAt: String(item.endedAt || item.finishedAt || ""),
      updatedAt: String(item.updatedAt || item.lastActivityAt || ""),
      durationMs: durationMs,
      failureClass: String(item.failureClass || ""),
      resultExcerpt: String(item.resultExcerpt || ""),
      parentId: String(item.parentId || item.parentID || ""),
      path: String(item.path || item.assetPath || ""),
      loadedSkills: skillNames.normalizeSkillNames(item.loadedSkills),
      source: source,
      raw: item
    });
  }
  (Array.isArray(state && state.workerDetails) ? state.workerDetails : []).forEach(function (/** @type {any} */ row) { addRow(row, "details"); });
  (Array.isArray(state && state.workerHistory) ? state.workerHistory : []).forEach(function (/** @type {any} */ row) { addRow(row, "history"); });
  (Array.isArray(state && state.activeWorkers) ? state.activeWorkers : []).forEach(function (/** @type {any} */ row) { addRow(row, "active"); });
  if (host) teamSessions.reconcileWorkers(out, host, state, sessionId);
  return out;
}

/**
 * Live Creative Lab seats plus the restart-restored `councilSeats`, one row per id.
 * Restored rows merge as history, so live rows win and Sessions reconcile them alike.
 * @param {any} state
 * @param {any} [host]
 * @param {string} [sessionId]
 * @returns {any[]}
 */
function mergeCouncilSeats(state, host, sessionId) {
  var history = Array.isArray(state && state.workerHistory) ? state.workerHistory : [];
  var restored = Array.isArray(state && state.councilSeats) ? state.councilSeats : [];
  var combined = Object.assign({}, state, { workerHistory: history.concat(restored) });
  return mergeWorkers(combined, host, sessionId).filter(teamSeat.isSeat);
}

/** @param {any} worker @returns {number} */
function durationFor(worker) {
  if (!worker) return 0;
  if (typeof worker.durationMs === "number" && Number.isFinite(worker.durationMs) && worker.durationMs > 0) {
    return Math.round(worker.durationMs);
  }
  var start = parseTimestamp(worker.startedAt);
  var end = parseTimestamp(worker.endedAt || worker.updatedAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) return Math.round(end - start);
  return 0;
}

/**
 * Exactly one bucket per worker; the first match wins.
 * @param {any} worker merged or normalized row
 * @returns {"attention" | "waiting" | "running" | "completed"}
 */
function bucketOf(worker) {
  var item = worker && typeof worker === "object" ? worker : {};
  var status = String(item.status || item.state || "").toLowerCase();
  // Only merged rows carry a lifecycle `phase`; raw rows carry the telemetry one.
  var phase = typeof item.telemetryPhase === "string" ? item.phase : workerPhase(status, item);
  var signal = telemetryOf(item).signal;
  if (phase === "failed" || signal === "interrupted" || (signal && phase !== "completed")) return "attention";
  if (phase === "idle" || /queued|pending|waiting/.test(status)) return "waiting";
  return phase === "completed" ? "completed" : "running";
}

/** @param {any} value @returns {string} */
function normAgent(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} state @param {any} agent @returns {boolean} true for none, the built-in director or the configured `directorId` */
function isDirectorAgent(state, agent) {
  var norm = normAgent(agent);
  return !norm || norm === "creativedirector" || norm === "director" || norm === normAgent(state && state.directorId);
}

/** @param {any} session @returns {string} `provider/model` as reported by the live session, else "" */
function sessionModel(session) {
  return session && session.providerId && session.modelId ? session.providerId + "/" + session.modelId : "";
}

/**
 * The root session with its live primary agent, which worker rows do not cover.
 * `used` (busy or spent tokens) drives token accounting; only `busy` counts as work.
 * @param {any} host @param {string} [sessionId]
 * @returns {{ id: string, busy: boolean, used: boolean, agent: string, model: string, variant: string, title: string, startedAt: string }}
 */
function rootStateOf(host, sessionId) {
  var state = (host && host.state) || {};
  var context = teamSessions.sessionContext(host, sessionId, state);
  var session = context.rootSession || {};
  var busy = context.rootBusy === true || state.rootBusy === true;
  var usage = state.usage;
  var spent = Boolean(usage && (usage.stepCount > 0 || (usage.inputTokens || 0) + (usage.outputTokens || 0) > 0));
  var agent = String(session.agent || "").trim();
  var director = isDirectorAgent(state, agent);
  return {
    id: context.rootId,
    busy: busy,
    used: busy || spent,
    agent: agent || String(state.directorId || "creative-director"),
    // The applied model and resolved variant belong to the Director only.
    model: sessionModel(session) || (director ? String(state.appliedModel || "") : ""),
    variant: String(session.variant || (director ? state.resolvedDirectorVariant : "") || ""),
    title: String(session.title || ""),
    // The session reports no turn start; `created`/`updated` would fabricate a duration.
    startedAt: ""
  };
}

/** @param {any} host @param {string} agent @returns {string} "Build"/"Plan", agency role, reported role label, director name, else the id */
function primaryAgentLabel(host, agent) {
  if (agent === "build") return "Build";
  if (agent === "plan") return "Plan";
  var state = (host && host.state) || {};
  /** @param {string} key @returns {string} */
  function localized(key) {
    var label = host && typeof host.t === "function" ? String(host.t(key) || "") : "";
    return label && label !== key ? label : "";
  }
  if (Object.prototype.hasOwnProperty.call(helpers.ROLE_I18N_KEYS, agent)) return localized(helpers.ROLE_I18N_KEYS[agent]) || agent;
  var role = (Array.isArray(state.roles) ? state.roles : []).filter(function (/** @type {any} */ entry) { return entry && entry.id === agent; })[0];
  if (role && role.label) return String(role.label);
  return (isDirectorAgent(state, agent) && localized("role.creativeDirector")) || agent;
}

/** @param {any} worker @param {string} id @returns {boolean} */
function ownedBy(worker, id) {
  return Boolean(id) && (worker.id === id || worker.childSessionId === id);
}

/**
 * Rows that count as work: an idle root's own rows are its past turns, not tasks.
 * @param {any[]} workers @param {{ id: string, busy: boolean }} [root] @returns {any[]}
 */
function workRows(workers, root) {
  var rows = Array.isArray(workers) ? workers : [];
  if (!root || root.busy !== false) return rows;
  return rows.filter(function (/** @type {any} */ worker) { return !ownedBy(worker, root.id); });
}

/** @param {any[]} workers @param {string} id @returns {boolean} an unfinished row already represents the root */
function listsActiveSession(workers, id) {
  return workers.some(function (/** @type {any} */ worker) { return ownedBy(worker, id) && isActive(worker); });
}

/**
 * Live worker row for a busy primary agent; it has no child session or delegated record.
 * @param {any} host @param {any} root from rootStateOf @param {any[]} workers
 * @returns {any} null while idle or already listed
 */
function activeRootWorker(host, root, workers) {
  if (!root || root.busy !== true || listsActiveSession(workers, root.id)) return null;
  return rootRow(host, root);
}

/** @param {any} host @param {any} root from rootStateOf @returns {any} */
function rootRow(host, root) {
  var status = root.busy === true ? "running" : "idle";
  return {
    id: root.id || "root-agent", roleId: root.agent, label: primaryAgentLabel(host, root.agent),
    status: status, phase: status, model: root.model, variant: root.variant,
    task: root.title, startedAt: root.startedAt, isRootSession: true,
    loadedSkills: skillNames.normalizeSkillNames(host && host.state && host.state.rootLoadedSkills)
  };
}

/**
 * Detail row of the primary agent for an opened inspector, busy or idle. Not a work row.
 * @param {any} host @param {any} root from rootStateOf @param {any[]} workers
 * @returns {any} null without a root
 */
function rootInspectWorker(host, root, workers) {
  if (!root) return null;
  var base = rootRow(host, root);
  var owned = workers.filter(function (/** @type {any} */ worker) { return ownedBy(worker, root.id); });
  var listed = owned.filter(isActive)[0];
  if (root.busy === true && !listed) return base;
  var row = root.busy === true ? listed : owned.filter(function (/** @type {any} */ worker) { return worker.id === root.id; })[0];
  if (!row) return base;
  var skills = skillNames.normalizeSkillNames((row.loadedSkills || []).concat(base.loadedSkills));
  if (root.busy === true) return Object.assign({}, row, { loadedSkills: skills });
  // The turn is over: keep what the row recorded, drop its live state.
  var idle = Object.assign({}, row, {
    status: "idle", phase: "idle", telemetryPhase: "", health: "", stallReason: "", loadedSkills: skills, isRootSession: true
  });
  ["label", "model", "variant", "task"].forEach(function (/** @type {string} */ name) {
    var value = /** @type {Record<string, any>} */ (base)[name];
    if (value) idle[name] = value;
  });
  return idle;
}

/** Running, queued, or still-running attention rows; ended or failed runs are not active work. @param {any} worker */
function isActive(worker) {
  var bucket = bucketOf(worker);
  return bucket === "running" || bucket === "waiting" || (bucket === "attention" && worker.phase === "running");
}

/**
 * @param {any[]} workers
 * @param {{ id: string, busy: boolean, used: boolean }} [rootState]
 * @returns {{ total: number, attention: number, waiting: number, running: number, completed: number }}
 */
function summarizeWorkers(workers, rootState) {
  var out = { total: 0, attention: 0, waiting: 0, running: 0, completed: 0 };
  var rows = workRows(workers, rootState).filter(function (/** @type {any} */ worker) { return !teamSeat.isSeat(worker); });
  rows.forEach(function (/** @type {any} */ worker) {
    out.total += 1;
    out[bucketOf(worker)] += 1;
  });
  if (rootState && rootState.busy === true && !listsActiveSession(rows, rootState.id)) {
    out.total += 1;
    out.running += 1;
  }
  return out;
}

module.exports = {
  parseTimestamp: parseTimestamp,
  formatDuration: formatDuration,
  workerPhase: workerPhase,
  phaseAppearance: phaseAppearance,
  formatCharCount: formatCharCount,
  telemetryOf: telemetryOf,
  mergeWorkers: mergeWorkers,
  mergeCouncilSeats: mergeCouncilSeats,
  durationFor: durationFor,
  bucketOf: bucketOf,
  summarizeWorkers: summarizeWorkers,
  rootStateOf: rootStateOf,
  primaryAgentLabel: primaryAgentLabel,
  isDirectorAgent: isDirectorAgent,
  sessionModel: sessionModel,
  workRows: workRows,
  activeRootWorker: activeRootWorker,
  rootInspectWorker: rootInspectWorker,
  isActive: isActive,
  sessionContext: teamSessions.sessionContext
};
