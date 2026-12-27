"use strict";

// Production trajectory data and Team timeline view. Real spans come from
// workerDetails/workerHistory; activity rows become discrete milestones.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamData = require("./team-data.js");
var teamSeat = require("./team-seat.js");
var workerLabel = require("./team-worker-label.js");
var teamInspector = require("./team-inspector.js");
var projectScope = require("../shell/project-scope.js");
var scale = require("./team-timeline-scale.js");
var gantt = require("./team-trajectory-gantt.js");
var studioUi = require("../shell/studio-ui.js");

var FILTERS = ["all", "workers", "events", "attention"];
var COMPACT_WIDTH = 760;

/** Narrow panes get this short card in place of the full Inspector. @param {any} host @param {any} worker merged row @returns {any} */
function workerSummary(host, worker) {
  var title = teamSeat.isSeat(worker) ? teamSeat.seatMeta(host.t, worker).label : String(worker.label || worker.id);
  var model = [teamCards.shortModel(worker.model), worker.variant].filter(Boolean).join(" · ");
  var rows = [
    ["start", teamCards.tr(host, "team.timeline.start", "Start"), gantt.formatClock(teamCards.parseTimestamp(worker.startedAt))],
    ["duration", teamCards.tr(host, "team.inspector.duration", "Duration"), teamCards.formatDuration(gantt.elapsedMs(worker, host.state.refreshedAt))],
    ["model", teamCards.tr(host, "team.trajectory.modelVariant", "Model / Variant"), model]
  ].filter(function (row) { return row[2]; }).map(function (row) {
    return studioUi.kvRow("team-trajectory-summary-" + row[0], row[1], row[2], { stacked: false, mono: true });
  });
  /** @param {string} id @param {string} text @param {any} icon @param {() => void} onPress */
  function action(id, text, icon, onPress) {
    return ui.button({ key: "team-trajectory-summary-" + id, text: text, icon: icon, size: "small", variant: "ghost", onPress: onPress });
  }
  var actions = [
    action("inspect", teamCards.tr(host, "team.trajectory.inspectWorker", "Inspect worker"), "brain", function () {
      host.state.teamTimelineInspect = worker.id;
      teamCards.safeFire(host);
    }),
    worker.childSessionId ? action("session", teamCards.tr(host, "team.inspector.openSession", "Open Session"), "branch", function () {
      teamCards.openSubagent(host, worker.childSessionId);
    }) : null,
    action("clear", teamCards.tr(host, "team.trajectory.clear", "Clear"), "close", function () { gantt.select(host, null); })
  ];
  return teamCards.card("team-trajectory-summary", [
    teamCards.clippedText("team-trajectory-summary-title", title, { size: 12, weight: "semibold", color: "text-strong", help: title }, { w: "full", grow: 0 })
  ].concat(rows, [ui.row({ key: "team-trajectory-summary-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions)]), { fill: "surface-2", pad: 8, gap: 5 });
}

/** @param {string} raw @param {Record<string, number>} seen @returns {string} */
function uniqueEventId(raw, seen) {
  var id = String(raw || "event");
  if (!seen[id]) { seen[id] = 1; return id; }
  seen[id] += 1;
  return id + "-" + seen[id];
}

/**
 * One span per merged worker. A worker without a start time is never given one.
 * @param {any} state @param {any} [host] @param {string} [sessionId] @returns {any[]}
 */
function collectSpans(state, host, sessionId) {
  /** @type {Record<string, number>} */
  var seen = {};
  var workers = teamCards.mergeWorkers(state, host, sessionId);
  var labelOf = workerLabel.createLabeler(host, workers);
  var spans = workers.map(function (/** @type {any} */ worker) {
    var startedTs = teamCards.parseTimestamp(worker.startedAt);
    // Live telemetry phases (thinking, tool, …) are not lifecycle states.
    var phase = String(worker.phase || "");
    if (!/^(running|completed|failed|idle)$/.test(phase)) phase = teamCards.workerPhase(worker.status, worker);
    return Object.assign(teamSeat.normalizeSeatFields(worker), {
      id: uniqueEventId("worker-" + (worker.id || worker.label || "worker"), seen), workerId: String(worker.id || ""),
      label: String(worker.label || worker.roleId || worker.id || "Worker"),
      displayLabel: labelOf(worker),
      roleId: String(worker.roleId || ""), status: String(worker.status || "active"), phase: phase,
      startedTs: startedTs, endedTs: teamCards.parseTimestamp(worker.endedAt),
      lastEventTs: teamCards.parseTimestamp(worker.lastEventAt),
      durationMs: worker.durationMs > 0 ? Math.round(worker.durationMs) : 0,
      running: phase === "running", timed: Number.isFinite(startedTs),
      attention: teamData.bucketOf(worker) === "attention"
    });
  });
  return spans.sort(function (/** @type {any} */ a, /** @type {any} */ b) {
    if (a.timed !== b.timed) return a.timed ? -1 : 1;
    if (a.timed && a.startedTs !== b.startedTs) return a.startedTs - b.startedTs;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** @param {string} kind @param {any} item @param {string} text @returns {boolean} */
function failedMilestone(kind, item, text) {
  if (kind === "error" || kind === "failed") return true;
  // Nudges are history, as in the Queue: their text names the problem they respond to.
  if ((kind !== "delegation" && kind !== "worker") || /^watchdog nudge\b/i.test(text)) return false;
  return /fail|error|interrupt/i.test(String(item.status || "")) || /\b(failed|interrupted|watchdog error)\b/i.test(text);
}

/**
 * Timestamped activity rows; worker and delegation rows already shown as spans are skipped.
 * @param {any} state @param {any[]} [spans] @returns {any[]}
 */
function collectMilestones(state, spans) {
  var workerSpans = Array.isArray(spans) ? spans : collectSpans(state);
  /** @type {Record<string, number>} */
  var workerIds = {};
  /** @type {Record<string, number>} */
  var workerLabels = {};
  workerSpans.forEach(function (/** @type {any} */ span) {
    if (span.workerId) workerIds[span.workerId] = 1;
    var label = String(span.label || "").trim().toLowerCase();
    if (label) workerLabels[label] = 1;
  });
  /** @type {any[]} */
  var events = [];
  /** @type {Record<string, number>} */
  var seen = {};
  (Array.isArray(state && state.activity) ? state.activity : []).forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    var item = typeof entry === "string" ? { text: entry } : (entry && typeof entry === "object" ? entry : null);
    if (!item) return;
    var text = String(item.label || item.text || item.message || item.summary || item.title || "").trim();
    if (!text) return;
    var rawPath = String(item.path || item.assetPath || "");
    var path = rawPath ? projectScope.relativizePath(state, rawPath) : "";
    if (path && state.activeProject && String(state.activeProject) !== "all" && !projectScope.pathInScope(state, path)) return;
    var ts = teamCards.parseTimestamp(item.timestamp || item.time || item.at || item.createdAt || "");
    if (!Number.isFinite(ts)) return;
    var kind = String(item.kind || item.type || "info").toLowerCase();
    var workerId = String(item.workerId || item.worker || "").trim();
    if (kind === "worker" || kind === "delegation") {
      if (workerIds[workerId] || workerIds[String(item.id || "")] || workerLabels[text.toLowerCase()]) return;
    }
    events.push({
      id: uniqueEventId("activity-" + String(item.id || index), seen), source: "activity", ts: ts, kind: kind, label: text,
      detail: String(item.detail || item.description || ""), path: path, workerId: workerId,
      phase: failedMilestone(kind, item, text) ? "failed" : "completed",
      interrupted: kind !== "fallback" && failedMilestone(kind, item, text) && /interrupt/i.test(String(item.status || "") + " " + text)
    });
  });
  return events.sort(function (a, b) { return a.ts - b.ts; });
}

/** Timed workers and milestones in time order. @param {any} state @param {any} [host] @param {string} [sessionId] @returns {any[]} */
function collectEvents(state, host, sessionId) {
  var spans = collectSpans(state, host, sessionId);
  return sequenceOf(spans, collectMilestones(state, spans));
}

/** @param {any[]} spans @param {any[]} milestones @returns {any[]} */
function sequenceOf(spans, milestones) {
  return spans.filter(function (span) { return span.timed; })
    .map(function (span) { return Object.assign({ source: "worker", ts: span.startedTs }, span); })
    .concat(milestones)
    .sort(function (a, b) { return a.ts - b.ts; });
}

/** @param {any} host @param {any} model @returns {{ badge: any, line: any }} header badge and lone-tail sentence from real spans */
function concurrency(host, model) {
  var known = model.items.filter(scale.hasExtent);
  if (known.length < 2) return { badge: null, line: null };
  var peak = scale.peakConcurrency(known);
  var tail = scale.tailAlone(model.items);
  var short = teamCards.tr(host, "team.timeline.peakBadge", "Peak {{count}}×", { count: peak });
  if (tail) short += " · " + teamCards.tr(host, "team.timeline.tailBadge", "tail {{duration}}", { duration: teamCards.formatDuration(tail.durationMs) });
  var badge = ui.badge({ key: "team-trajectory-peak", text: short, variant: "subtle", mono: true });
  if (!tail) return { badge: badge, line: null };
  var role = teamSeat.isSeat(tail.span) ? teamSeat.seatMeta(host.t, tail.span).label
    : teamSeat.roleLabel(host.t, tail.span.roleId) || tail.span.label;
  var text = teamCards.tr(host, "team.timeline.peak", "Peak concurrency: {{count}}", { count: peak }) + " · " +
    teamCards.tr(host, "team.timeline.tailAlone", "{{role}} alone at the end: {{duration}}", { role: role, duration: teamCards.formatDuration(tail.durationMs) });
  return { badge: badge, line: ui.text(text, { key: "team-trajectory-concurrency", size: 11, color: "text-weak", wrap: true, w: "full", minW: 0 }) };
}

/** @param {any} state @returns {string} */
function filterOf(state) {
  var value = String((state && state.teamTimelineFilter) || "");
  return FILTERS.indexOf(value) >= 0 ? value : "all";
}

/** @param {any} host @returns {any} */
function filterPills(host) {
  return ui.tabs({
    key: "team-trajectory-filter", variant: "pill", size: "small", value: filterOf(host.state),
    items: [
      { id: "all", label: teamCards.tr(host, "team.trajectory.filterAll", "All") },
      { id: "workers", label: teamCards.tr(host, "team.trajectory.filterWorkers", "Workers") },
      { id: "events", label: teamCards.tr(host, "team.trajectory.milestones", "Milestones") },
      { id: "attention", label: teamCards.tr(host, "team.overview.attention", "Attention") }
    ],
    onChange: function (/** @type {any} */ event) {
      if (!event || !event.value) return;
      host.state.teamTimelineFilter = String(event.value);
      teamCards.safeFire(host);
    }
  });
}

/** @param {any} host @returns {any} zoom and pan controls */
function zoomBar(host) {
  var state = host.state;
  var view = scale.normalizeView(state.teamTimelineView);
  /** @param {string} name @param {any} props @param {{ zoom: number, start: number }} next */
  function button(name, props, next) {
    return ui.button(Object.assign({
      key: "team-trajectory-" + name, size: "small", variant: "ghost",
      onPress: function () { state.teamTimelineView = next; teamCards.safeFire(host); }
    }, props));
  }
  var controls = [
    button("zoom-out", { text: "−", label: teamCards.tr(host, "team.graph.zoomOut", "Zoom -"), disabled: view.zoom <= 1 }, scale.zoomView(view, 0.5)),
    ui.badge({ key: "team-trajectory-zoom-value", text: Math.round(view.zoom * 10) / 10 + "x", variant: "subtle", mono: true }),
    button("zoom-in", { text: "+", label: teamCards.tr(host, "team.graph.zoomIn", "Zoom +"), disabled: view.zoom >= scale.MAX_ZOOM }, scale.zoomView(view, 2)),
    button("earlier", { text: teamCards.tr(host, "team.timeline.earlier", "Earlier"), disabled: view.start <= 0 }, scale.panView(view, -1)),
    button("later", { text: teamCards.tr(host, "team.timeline.later", "Later"), disabled: view.start >= 1 - 1 / view.zoom }, scale.panView(view, 1)),
    button("fit", { text: teamCards.tr(host, "team.timeline.fit", "Fit") }, { zoom: 1, start: 0 })
  ];
  if (state.stale === true && state.refreshedAt > 0) {
    var time = gantt.formatClock(state.refreshedAt).slice(0, 5);
    controls.push(ui.badge({ key: "team-trajectory-asof", text: teamCards.tr(host, "team.timeline.asOf", "As of {{time}}", { time: time }), variant: "warning" }));
  }
  return ui.row({ key: "team-trajectory-zoom", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, controls);
}

/** @param {any} model @param {any[]} events @returns {any} local time range badge */
function windowBadge(model, events) {
  var stamps = events.map(function (event) { return event.ts; });
  model.items.forEach(function (/** @type {any} */ item) { stamps.push(item.start, item.end); });
  if (!stamps.length) return null;
  var min = Math.min.apply(null, stamps), max = Math.max.apply(null, stamps);
  var text = gantt.formatClock(min);
  if (max > min) text += " → " + gantt.formatClock(max) + " · " + teamCards.formatDuration(max - min);
  return ui.badge({ key: "team-trajectory-window", text: text, variant: "subtle", icon: "clock", mono: true });
}

/**
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] responsive layout ({ contentWidth, width })
 * @returns {any}
 */
function renderTrajectory(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var spans = collectSpans(state, host, sessionId);
  var events = collectMilestones(state, spans);
  var model = scale.buildTimeline(spans, events, Number(state.refreshedAt) || 0);
  var count = model.items.length + events.length;
  var load = concurrency(host, model);
  /** @type {any[]} */
  var children = [ui.row({ key: "team-trajectory-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
    ui.icon("clock", { key: "team-trajectory-icon", size: 14 }),
    ui.text(teamCards.tr(host, "team.trajectory.title", "Production trajectory"), { key: "team-trajectory-title", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-trajectory-count", text: teamCards.tr(host, "team.trajectory.events", "{{count}} events", { count: count }), variant: "subtle" }),
    windowBadge(model, events),
    load.badge
  ])];
  if (load.line) children.push(load.line);
  if (!count && !model.untimed.length) {
    children.push(ui.col({ key: "team-trajectory-empty", fill: "surface-2", border: "border-weak", radius: 8, pad: 8, gap: 4, w: "full", minW: 0 }, [
      ui.text(teamCards.tr(host, "team.trajectory.empty", "No timestamped production events yet."), { key: "team-trajectory-empty-text", size: 12, color: "text-strong", wrap: true }),
      ui.text(teamCards.tr(host, "team.trajectory.emptyHint", "Events appear here once workers or activity report real timestamps."), { key: "team-trajectory-empty-hint", size: 11, color: "text-weak", wrap: true })
    ]));
    return teamCards.card("team-trajectory-col", children);
  }

  var selection = state.teamSelection;
  var worker = selection ? teamInspector.selectedWorker(host, sessionId) : null;
  var sequence = sequenceOf(spans, events);
  var picked = selection ? (selection.kind === "worker" ? "worker-" + selection.id : selection.id) : "";
  var event = picked ? sequence.filter(function (item) { return item.id === picked; })[0] : null;
  var contentWidth = (layout && (layout.contentWidth || layout.width)) || 360;
  var summarized = Boolean(worker && layout && studioUi.usableWidth(layout) < COMPACT_WIDTH && state.teamTimelineInspect !== worker.id);
  var mainWidth = worker && contentWidth >= 900 ? contentWidth - 308 : contentWidth;

  var filter = filterOf(state);
  var visible = filter === "workers" ? []
    : filter === "attention" ? events.filter(function (item) { return item.phase === "failed"; }) : events;
  var rows = gantt.buildRows(model, visible, filter);
  var untimed = filter === "events" ? []
    : filter === "attention" ? model.untimed.filter(function (span) { return span.attention; }) : model.untimed;

  var trackW = gantt.trackWidth(Math.max(160, Math.floor(mainWidth - 22)), mainWidth >= 560);
  children.push(filterPills(host));
  if (rows.length) {
    children.push(zoomBar(host));
    children.push(gantt.chart(host, model, rows, {
      width: Math.max(160, Math.floor(mainWidth - 22)), wide: mainWidth >= 560,
      view: state.teamTimelineView, showSpans: filter !== "events"
    }));
  }
  if (summarized) children.push(workerSummary(host, worker));
  if (untimed.length) children.push(gantt.untimedSection(host, untimed));
  if (!rows.length && !untimed.length) {
    children.push(ui.text(teamCards.tr(host, "team.trajectory.filterEmpty", "No events in this filter yet."), { key: "team-trajectory-filter-empty", size: 11, color: "text-weak", wrap: true }));
  }
  if (event) children.push(gantt.detailCard(host, sessionId, event, { model: model, sequence: sequence, trackW: trackW, summarized: summarized }));
  else if (!worker) {
    children.push(ui.text(teamCards.tr(host, "team.trajectory.hint", "Select an event to inspect details or open deliverables."), { key: "team-trajectory-hint", size: 11, color: "text-weak", wrap: true }));
  }
  var main = teamCards.card("team-trajectory-col", children);
  if (!worker || summarized) return main;
  return teamInspector.withInspector(layout, main, teamInspector.renderInspector(host, worker, {
    sessionId: sessionId,
    onClose: function () { state.teamSelection = null; state.teamTimelineInspect = ""; }
  }));
}

module.exports = {
  renderTrajectory: renderTrajectory,
  collectEvents: collectEvents,
  collectSpans: collectSpans,
  collectMilestones: collectMilestones
};
