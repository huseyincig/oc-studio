"use strict";

// Inspector sections built from reported data only: produced files, activity
// cadence and per-attempt history of a role.

var ui = require("@opencode/ui");
var teamData = require("./team-data.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var mediaCache = require("../shell/media-cache.js");
var studioUi = require("../shell/studio-ui.js");

var MAX_FILES = 8;
var CADENCE_BINS = 16;
var CADENCE_W = 160;
var CADENCE_H = 18;
/** @type {Record<string, number>} */
var KIND_RANK = { image: 0, video: 0, master: 0, audio: 1, web: 1, document: 1 };

/**
 * Activity rows naming the worker; without any, rows naming only its role.
 * @param {any} state @param {any} worker @returns {any[]}
 */
function activityFor(state, worker) {
  var rows = (Array.isArray(state && state.activity) ? state.activity : []).filter(function (/** @type {any} */ row) {
    return row && typeof row === "object";
  });
  var id = String(worker.id || "");
  var own = id ? rows.filter(function (/** @type {any} */ row) { return String(row.workerId || "") === id; }) : [];
  var role = String(worker.roleId || "");
  // Seats share one role, so a role match would credit them with each other's work.
  if (own.length || !role || teamSeat.isSeat(worker)) return own;
  return rows.filter(function (/** @type {any} */ row) {
    var named = String(row.workerId || "");
    return (named === role || !named) && (named === role || String(row.roleId || "") === role);
  });
}

/** @param {any} state @param {any} raw @returns {string} a workspace-relative path in project scope, or "" */
function workspacePath(state, raw) {
  if (!raw) return "";
  var path = String(projectScope.relativizePath(state, String(raw)) || "").replace(/\\/g, "/");
  if (!path || path.charAt(0) === "/" || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.split("/").indexOf("..") >= 0) return "";
  return projectScope.pathInScope(state, path) ? path : "";
}

/** @param {any} state @param {any[]} rows @returns {string[]} deduplicated, deliverables first, then newest */
function producedFiles(state, rows) {
  /** @type {Record<string, number>} */
  var latest = Object.create(null);
  rows.forEach(function (/** @type {any} */ row) {
    var path = workspacePath(state, row.path || row.assetPath);
    if (!path) return;
    var time = teamData.parseTimestamp(row.timestamp);
    latest[path] = Math.max(latest[path] || 0, Number.isFinite(time) ? time : 0);
  });
  /** @param {string} path @returns {number} */
  function rank(path) {
    var kind = helpers.classifyPath(path);
    return Object.prototype.hasOwnProperty.call(KIND_RANK, kind) ? KIND_RANK[kind] : 2;
  }
  return Object.keys(latest).sort(function (a, b) { return rank(a) - rank(b) || latest[b] - latest[a]; });
}

/** Cached thumbnail only: without an Images service the cache cannot load. @param {any} state @param {string} path @returns {any} */
function cachedThumb(state, path) {
  return mediaCache.thumbFor(function () { return null; }, path, helpers.workspaceScopeKey(state));
}

/** @param {any} host @param {string} sessionId @param {string} path @param {number} index @returns {any} */
function fileRow(host, sessionId, path, index) {
  var key = "team-inspector-file-" + index;
  var handle = cachedThumb(host.state, path);
  var name = helpers.baseName(path);
  var type = studioUi.typeBadgeText(path);
  var dir = path.slice(0, path.lastIndexOf("/") + 1);
  return ui.row({
    key: key, gap: 6, align: "center", w: "full", minW: 0, clip: true, pad: 4, radius: 6,
    role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: path, help: path,
    onPress: async function () {
      if (typeof host.requestOpen !== "function") return;
      try { await host.requestOpen({ sessionId: String(sessionId || host.state.sessionId || ""), path: path, mode: "studio" }); } catch (ignored) { /* open failed */ }
    }
  }, [
    handle && typeof ui.image === "function"
      ? ui.image({ key: "team-inspector-file-thumb-" + index, image: handle, label: name, fit: "contain", w: 28, h: 28, radius: 4 })
      : type
        ? ui.box({ key: key + "-chip", w: 34, h: 28, radius: 4, shrink: false, clip: true, fill: "surface-2", border: "border-weak", align: "center", justify: "center" }, [
          ui.text(type, { key: key + "-type", size: 10, weight: "semibold", color: "text-weak", noWrap: true })
        ])
        : ui.icon("eye", { key: key + "-icon", size: 14, color: "text-weak" }),
    ui.col({ key: key + "-text", gap: 1, grow: 1, shrink: true, minW: 0, clip: true }, [
      teamCards.clippedText(key + "-name", name, { size: 12, color: "text-strong" }, { w: "full", grow: 0 }),
      dir ? teamCards.clippedText(key + "-dir", dir, { size: 10, color: "text-weak" }, { w: "full", grow: 0 }) : null
    ])
  ]);
}

/** @param {any} host @param {any[]} rows @param {string} sessionId @returns {any} */
function filesSection(host, rows, sessionId) {
  var files = producedFiles(host.state, rows);
  if (!files.length) return null;
  var nodes = [ui.text(teamCards.tr(host, "team.inspector.files", "Produced files"), { key: "team-inspector-files-label", size: 10, color: "text-weak" })]
    .concat(files.slice(0, MAX_FILES).map(function (path, index) { return fileRow(host, sessionId, path, index); }));
  if (files.length > MAX_FILES) {
    nodes.push(ui.text(teamCards.tr(host, "team.inspector.moreFiles", "+{{count}} more files", { count: files.length - MAX_FILES }), { key: "team-inspector-files-more", size: 10, color: "text-weak" }));
  }
  return ui.col({ key: "team-inspector-files", gap: 2, w: "full", minW: 0, clip: true }, nodes);
}

/** @param {any} host @param {any[]} rows @returns {any} null without two timestamps spanning real time */
function cadenceStrip(host, rows) {
  var times = rows.map(function (/** @type {any} */ row) { return teamData.parseTimestamp(row.timestamp); }).filter(Number.isFinite);
  if (times.length < 2 || typeof ui.canvas !== "function") return null;
  var first = Math.min.apply(null, times), span = Math.max.apply(null, times) - first;
  if (!(span > 0)) return null;
  /** @type {number[]} */
  var bins = [];
  for (var i = 0; i < CADENCE_BINS; i += 1) bins.push(0);
  times.forEach(function (time) { bins[Math.min(CADENCE_BINS - 1, Math.floor((time - first) / span * CADENCE_BINS))] += 1; });
  var peak = Math.max.apply(null, bins), step = CADENCE_W / CADENCE_BINS;
  /** @type {any[]} */
  var shapes = [];
  bins.forEach(function (count, index) {
    if (!count) return;
    var h = Math.max(3, Math.round(count / peak * CADENCE_H));
    shapes.push({ kind: "rect", rect: [index * step + 1, CADENCE_H - h, step - 2, h], radius: 1, fill: "accent" });
  });
  var caption = teamCards.tr(host, "team.inspector.cadence", "Activity cadence · {{count}} events · {{duration}}", { count: times.length, duration: teamData.formatDuration(span) });
  return ui.col({ key: "team-inspector-cadence", gap: 2, w: "full", minW: 0, clip: true }, [
    teamCards.clippedText("team-inspector-cadence-label", caption, { size: 10, color: "text-weak", help: caption }, { w: "full", grow: 0 }),
    ui.canvas(/** @type {any} */ ({ key: "team-inspector-cadence-canvas", w: "full", h: CADENCE_H, minW: 0, viewBox: [CADENCE_W, CADENCE_H], label: caption, shapes: shapes }))
  ]);
}

/** @param {any} host @param {any} run @param {number} index @param {number} number @param {boolean} current @returns {any} */
function attemptRow(host, run, index, number, current) {
  var key = "team-inspector-attempt-" + index;
  var look = teamData.phaseAppearance(run.phase);
  var summary = ["#" + number, run.status, run.failureClass].filter(Boolean).join(" · ");
  var time = teamSeat.formatStamp(run.startedAt || run.endedAt);
  var duration = teamData.formatDuration(run.durationMs);
  return ui.row({
    key: key, gap: 6, align: "center", w: "full", minW: 0, clip: true, pad: 4, radius: 6,
    fill: current ? "surface-selected" : undefined,
    role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: [summary, time, duration].filter(Boolean).join(" · "),
    onPress: function () {
      host.state.teamSelection = { kind: "worker", id: run.id };
      teamCards.safeFire(host);
    }
  }, [
    ui.icon(look.icon, { key: key + "-icon", size: 12, color: look.dot }),
    teamCards.clippedText(key + "-summary", summary, { size: 11, color: "text-strong", help: summary }),
    time ? ui.text(time, { key: key + "-time", size: 10, mono: true, color: "text-weak", noWrap: true, shrink: false }) : null,
    duration ? ui.text(duration, { key: key + "-duration", size: 10, mono: true, color: "text-weak", noWrap: true, shrink: false }) : null
  ]);
}

/**
 * @param {any} host @param {any[]} runs newest first, possibly bounded @param {number} total
 * @param {string} currentId @returns {any}
 */
function attemptsSection(host, runs, total, currentId) {
  var chosen = host.state.teamSections ? host.state.teamSections.inspectorAttempts : undefined;
  var open = typeof chosen === "boolean" ? chosen : runs.length > 1;
  var nodes = [ui.button({
    key: "team-inspector-attempts-toggle", size: "small", variant: "ghost", icon: open ? "chevron-down" : "chevron-right",
    text: teamCards.tr(host, "team.inspector.attempts", "Attempts") + " (" + total + ")",
    onPress: function () {
      host.state.teamSections = Object.assign({}, host.state.teamSections, { inspectorAttempts: !open });
      teamCards.safeFire(host);
    }
  })];
  if (open) {
    runs.forEach(function (/** @type {any} */ run, /** @type {number} */ index) {
      nodes.push(attemptRow(host, run, index, total - index, run.id === currentId));
    });
    if (total > runs.length) {
      nodes.push(ui.text(teamCards.tr(host, "team.inspector.attemptsShown", "Latest {{shown}} of {{total}}", { shown: runs.length, total: total }), { key: "team-inspector-attempts-note", size: 10, color: "text-weak" }));
    }
  }
  return ui.col({ key: "team-inspector-attempts", gap: 2, w: "full", minW: 0, clip: true }, nodes);
}

module.exports = {
  activityFor: activityFor,
  filesSection: filesSection,
  cadenceStrip: cadenceStrip,
  attemptsSection: attemptsSection
};
