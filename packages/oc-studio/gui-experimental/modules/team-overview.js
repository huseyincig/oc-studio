"use strict";

// Team Overview cards: status summary, active work, Chair synthesis and latest results.

var ui = require("@opencode/ui");
var projectScope = require("../shell/project-scope.js");
var teamUiState = require("../shell/team-ui-state.js");
var teamCards = require("./team-cards.js");
var teamData = require("./team-data.js");
var teamDonut = require("./team-donut.js");
var teamSeat = require("./team-seat.js");
var telemetry = require("./team-telemetry-strip.js");
var workerLabel = require("./team-worker-label.js");
var gantt = require("./team-trajectory-gantt.js");
var artifacts = require("./team-inspector-artifacts.js");
var studioUi = require("../shell/studio-ui.js");
var helpers = require("../rpc-helpers.js");
var assetsGroups = require("./assets-groups.js");

var tr = teamCards.tr;
var roleLabel = workerLabel.roleLabel;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };
var MAX_ACTIVE = 4;
var MAX_BINS = 12;
var EXCERPT_MAX = 220;
/** @type {Record<string, number>} */
var BUCKET_ORDER = { attention: 0, running: 1, waiting: 2 };

/** @param {any} host @param {string} id */
function selectWorker(host, id) {
  host.state.teamSelection = { kind: "worker", id: id };
  teamCards.safeFire(host);
}

/** @param {any} state @returns {number[]} real activity timestamps in the active project */
function activityTimes(state) {
  var all = projectScope.normalizeScope(state.activeProject) === "all";
  return (Array.isArray(state.activity) ? state.activity : []).filter(function (/** @type {any} */ entry) {
    var path = String((entry && (entry.path || entry.assetPath)) || "");
    return all || !path || projectScope.pathInScope(state, path);
  }).map(function (/** @type {any} */ entry) {
    return teamData.parseTimestamp(entry && (entry.timestamp || entry.time || entry.at || entry.createdAt));
  }).filter(Number.isFinite);
}

/** @param {any} host @param {any} state @returns {any} null unless three timestamps span real time */
function activityChart(host, state) {
  var times = activityTimes(state);
  if (times.length < 3 || typeof ui.chart !== "function") return null;
  var first = Math.min.apply(null, times), span = Math.max.apply(null, times) - first;
  if (!(span > 0)) return null;
  var count = Math.min(MAX_BINS, times.length);
  /** @type {number[]} */
  var bins = [];
  for (var i = 0; i < count; i += 1) bins.push(0);
  times.forEach(function (time) { bins[Math.min(count - 1, Math.floor((time - first) / span * count))] += 1; });
  var title = tr(host, "team.overview.activityTitle", "Latest activity");
  var index = state.teamChartHover;
  var hovered = typeof index === "number" && index >= 0 && index < count ? index : undefined;
  return ui.col({ key: "team-chart", gap: 4, w: "full", minW: 0, clip: true }, [
    ui.text(title, { key: "team-chart-title", size: 11, color: "text-weak" }),
    ui.chart(/** @type {any} */ ({
      key: "team-activity-chart", kind: "bar", w: "full", minW: 0, height: 48, series: [{ name: title, values: bins, color: "accent" }], label: title,
      hoveredIndex: hovered,
      onHover: function (/** @type {any} */ event) {
        var next = event && typeof event.index === "number" ? event.index : null;
        if (next === (typeof state.teamChartHover === "number" ? state.teamChartHover : null)) return;
        state.teamChartHover = next;
        teamCards.safeFire(host);
      }
    })),
    hovered === undefined ? null : clippedText("team-chart-detail", tr(host, "team.overview.bucket", "{{time}} — {{count}} events", {
      time: gantt.formatClock(first + hovered * span / count), count: bins[hovered]
    }), { size: 11, mono: true, color: "text-weak" }, STACKED)
  ]);
}

/** @param {any} host @param {any[]} workers @param {any} [layout] @param {string} [sessionId] @returns {any} */
function statusCard(host, workers, layout, sessionId) {
  var root = teamData.rootStateOf(host, sessionId);
  var head = [
    ui.text(tr(host, "team.overview.statusTitle", "Worker status"), { key: "team-status-title", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-status-scope", text: tr(host, "team.overview.thisSession", "This session"), variant: "subtle" })
  ];
  var status = teamCards.card("team-status-card", [
    ui.row({ key: "team-status-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head),
    teamDonut.renderDonut(host, teamData.summarizeWorkers(workers, root), layout),
    activityChart(host, host.state)
  ]);
  // Notices lead. Without any of them the card stands alone.
  var notices = [telemetry.fallbackNotice(host, layout), telemetry.isContinuityUrgent(host) ? telemetry.continuityBar(host) : null].filter(Boolean);
  if (!notices.length) return status;
  return ui.col({ key: "team-status-stack", gap: layout && layout.isCompact ? 8 : 10, w: "full", minW: 0, clip: true },
    notices.concat([status]));
}

/** Model, variant and recorded run time of a worker; seats already name their model. @param {any} host @param {any} worker @param {number} index @param {boolean} seat @returns {any} */
function runLine(host, worker, index, seat) {
  var model = seat ? "" : [teamCards.shortModel(worker.model), worker.variant].filter(Boolean).join(" · ");
  var duration = teamCards.formatDuration(gantt.elapsedMs(worker, host.state.refreshedAt));
  if (!model && !duration) return null;
  return ui.row({ key: "worker-run-" + index, gap: 6, align: "center", justify: "between", w: "full", minW: 0 }, [
    clippedText("worker-model-" + index, model, { size: 11, mono: true, color: "text-weak", help: [worker.model, worker.variant].filter(Boolean).join(" · ") }),
    duration ? ui.text(duration, { key: "worker-duration-" + index, size: 11, mono: true, color: "text-weak", shrink: false }) : null
  ]);
}

/** @param {string} status @returns {"success" | "danger" | "warning" | "subtle"} */
function statusVariant(status) {
  var lower = String(status || "").toLowerCase();
  if (/error|failed|blocked|interrupt/.test(lower)) return "danger";
  if (/active|running|working|queued/.test(lower)) return "success";
  if (/wait|pause|stalled|loop/.test(lower)) return "warning";
  return "subtle";
}

/** @param {any} host @param {any} worker @param {number} index @param {string} label @returns {any} */
function activeRow(host, worker, index, label) {
  var seat = teamSeat.isSeat(worker.roleId);
  var status = String(worker.status || "active");
  var selected = host.state.teamSelection && host.state.teamSelection.id === worker.id;
  /** @type {any[]} */
  var summary = [ui.row({ key: "worker-head-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
    ui.icon(statusVariant(status) === "success" ? "status-active" : "status", { key: "worker-icon-" + index, size: 16 }),
    clippedText("worker-label-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
    ui.badge({ key: "worker-status-" + index, text: teamCards.capText(status, 18), help: status, variant: statusVariant(status) })
  ])];
  if (seat) summary.push.apply(summary, teamSeat.seatNodes(ui, clippedText, host.t, worker, "worker-" + index, { role: true, model: true }));
  else if (worker.roleId && !worker.isRootSession) summary.push(ui.row({ key: "worker-meta-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, [
    ui.badge({ key: "worker-role-" + index, text: teamCards.capText(roleLabel(host, worker), 28), help: worker.roleId, variant: "accent" })
  ]));
  if (worker.task) summary.push(clippedText("worker-task-" + index, worker.task, { size: 12, help: worker.task }, STACKED));
  summary.push(runLine(host, worker, index, seat));
  // The primary agent has no delegated record to inspect and no subagent session to open.
  if (worker.isRootSession) {
    return teamCards.miniCard("worker-" + index, [
      ui.col({ key: "team-active-run-" + index, gap: 4, w: "full", minW: 0, clip: true, label: label }, summary)
    ], { gap: 4, border: "border-weak" });
  }
  var child = String(worker.childSessionId || worker.childSessionID || "");
  /** @type {any[]} */
  var actions = [ui.button({
    key: "worker-inspect-" + index, text: tr(host, "team.graph.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
    onPress: function () { teamCards.openInspect(host, worker.id, label); }
  })];
  if (child) actions.push(ui.button({
    key: "worker-subagent-" + index, text: tr(host, "team.trajectory.openSubagent", "Open Subagent"), icon: "branch", size: "small", variant: "ghost",
    onPress: function () { teamCards.openSubagent(host, child); }
  }));
  return teamCards.miniCard("worker-" + index, [
    ui.col({
      key: "team-active-run-" + index, gap: 4, w: "full", minW: 0, clip: true, radius: 6,
      role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: label,
      onPress: function () { selectWorker(host, worker.id); }
    }, summary),
    teamCards.workerTelemetryRow(host, worker, index),
    ui.row({ key: "worker-actions-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, actions)
  ], { gap: 4, border: selected ? "accent" : "border-weak" });
}

/** @param {any} host @param {string} sessionId @param {any[]} workers @returns {any} */
function activeCard(host, sessionId, workers) {
  var state = host.state;
  var root = teamData.rootStateOf(host, sessionId);
  var active = teamData.workRows(workers, root).filter(teamData.isActive)
    .sort(function (a, b) { return BUCKET_ORDER[teamData.bucketOf(a)] - BUCKET_ORDER[teamData.bucketOf(b)]; });
  var rootRow = teamData.activeRootWorker(host, root, workers);
  // After attention rows, so the root never pushes one past the visible limit.
  if (rootRow) active.splice(active.filter(function (worker) { return teamData.bucketOf(worker) === "attention"; }).length, 0, rootRow);
  /** @type {any[]} */
  var children = [ui.row({ key: "team-workers-head", gap: 6, align: "center", w: "full", minW: 0 }, [
    clippedText("team-workers-label", tr(host, "team.activeWorkers", "Active workers"), { size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-workers-count", text: tr(host, "worker.active", "{{count}} active", { count: active.length }), variant: active.length ? "success" : "subtle", shrink: false }),
    ui.button({
      key: "team-refresh", text: tr(host, "status.refresh", "Refresh"), icon: "refresh", size: "small", variant: "ghost", loading: Boolean(state.loading), shrink: false,
      onPress: async function () { if (typeof host.refresh === "function") await host.refresh(sessionId); }
    })
  ])];
  if (!active.length) {
    children.push(ui.text(tr(host, "team.noWorkers", "No workers are running right now."), { key: "workers-empty", size: 12, color: "text-weak", w: "full", minW: 0 }));
  }
  var labelOf = workerLabel.createLabeler(host, workers);
  active.slice(0, MAX_ACTIVE).forEach(function (worker, index) {
    children.push(activeRow(host, worker, index, worker.isRootSession ? worker.label : labelOf(worker)));
  });
  if (active.length > MAX_ACTIVE) {
    children.push(ui.button({
      key: "team-active-more", text: tr(host, "preview.analysis.more", "+{{count}} more", { count: active.length - MAX_ACTIVE }), icon: "task", size: "small", variant: "ghost",
      onPress: function () {
        teamUiState.setTeamView(state, "queue");
        state.teamQueueLane = "running";
        state.teamQueueLanePicked = "";
        teamCards.safeFire(host);
      }
    }));
  }
  return teamCards.card("team-workers-col", children);
}

/** @param {any} worker @returns {number} */
function finishedAt(worker) {
  var time = teamData.parseTimestamp(worker.endedAt || worker.updatedAt);
  return Number.isFinite(time) ? time : 0;
}

/** @param {any} text @returns {string} one capped line without Markdown */
function oneLine(text) {
  return studioUi.plainExcerpt(text, EXCERPT_MAX);
}

/** Newest file reported for exactly this worker; role-attributed rows never count. @param {any} state @param {any} worker @returns {string} */
function producedPath(state, worker) {
  var rows = artifacts.activityFor(state, worker).filter(function (/** @type {any} */ row) {
    return String(row.workerId || "") === String(worker.id) && (row.path || row.assetPath);
  }).sort(function (/** @type {any} */ a, /** @type {any} */ b) {
    return (teamData.parseTimestamp(b.timestamp) || 0) - (teamData.parseTimestamp(a.timestamp) || 0);
  });
  var raw = rows.length ? rows[0].path || rows[0].assetPath : worker.path;
  if (!raw) return "";
  var path = String(projectScope.relativizePath(state, String(raw)) || "").replace(/\\/g, "/");
  if (!path || path.charAt(0) === "/" || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.split("/").indexOf("..") >= 0) return "";
  return projectScope.pathInScope(state, path) ? path : "";
}

/** The Assets status of the file, else what a report listing it proves. @param {any} host @param {string} path @returns {string} */
function resultStatus(host, path) {
  var own = (host.state.assets || []).filter(function (/** @type {any} */ asset) { return asset && asset.path === path; })[0];
  var status = assetsGroups.qaStatusOf(host.state, own || { path: path });
  if (status && status !== "delivered") return status;
  var proof = telemetry.proofOf(host, path);
  if (proof.hashStatus === "stale") return "stale";
  return proof.hashStatus === "verified" ? proof.verdict || "integrity" : status;
}

/** File chip and proof badge. @param {any} host @param {string} path @param {number} index @returns {any} */
function fileLine(host, path, index) {
  if (!path) return null;
  var name = helpers.baseName(path);
  var type = studioUi.typeBadgeText(path);
  var status = resultStatus(host, path);
  /** @type {any} */
  var badge = { key: "team-result-proof-" + index, shrink: false };
  if (status === "integrity" || status === "delivered") badge.variant = "subtle";
  return ui.row({ key: "team-result-asset-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
    type ? ui.badge({ key: "team-result-type-" + index, text: type, variant: "subtle", mono: true, shrink: false }) : null,
    clippedText("team-result-file-" + index, name, { size: 12, color: "text-strong", help: path }),
    assetsGroups.statusBadge(host, status, badge)
  ]);
}

/** @param {any} host @param {any[]} workers @returns {any} the last three completed results outside the Creative Lab, or null */
function resultsCard(host, workers) {
  var latest = workers.filter(function (worker) {
    return !teamSeat.isSeat(worker.roleId) && oneLine(worker.resultExcerpt) && teamData.bucketOf(worker) === "completed";
  }).sort(function (a, b) { return finishedAt(b) - finishedAt(a); }).slice(0, 3);
  if (!latest.length) return null;
  var rows = latest.map(function (worker, index) {
    var role = roleLabel(host, worker);
    var time = teamSeat.formatStamp(worker.endedAt || worker.updatedAt);
    return teamCards.miniCard("team-result-row-" + index, [
      fileLine(host, producedPath(host.state, worker), index),
      ui.row({ key: "team-result-meta-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
        clippedText("team-result-role-" + index, role, { size: 12, weight: "medium", color: "text-strong", help: role }),
        time ? ui.text(time, { key: "team-result-time-" + index, size: 10, mono: true, color: "text-weak", shrink: false }) : null
      ]),
      clippedText("team-result-excerpt-" + index, oneLine(worker.resultExcerpt), { size: 11, color: "text-weak" }, STACKED)
    ], { gap: 2, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: role, onPress: function () { selectWorker(host, worker.id); } });
  });
  var title = tr(host, "team.overview.recentResults", "Latest results");
  return teamCards.card("team-results-card", [
    ui.row({ key: "team-results-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      clippedText("team-results-title", title, { size: 13, weight: "semibold", color: "text-strong" }),
      ui.button({
        key: "team-results-all", text: tr(host, "team.overview.viewAll", "View all"), icon: "task", size: "small", variant: "ghost", shrink: false,
        onPress: function () {
          teamUiState.setTeamView(host.state, "queue");
          host.state.teamQueueLane = "done";
          host.state.teamQueueLanePicked = "";
          teamCards.safeFire(host);
        }
      })
    ])
  ].concat(rows), { gap: 6 });
}

/** @param {any} host @returns {any} the Chair synthesis, or null without one */
function resultCard(host) {
  var state = host.state;
  var decision = state.creativeLabDecision;
  if (!decision) return null;
  var title = tr(host, "team.lab.synthesis", "Chair synthesis");
  var source = decision.title || decision.path;
  var excerpt = oneLine(decision.excerpt);
  return teamCards.card("team-result-card", [
    ui.row({ key: "team-result-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon("flask", { key: "team-result-icon", size: 14 }),
      clippedText("team-result-title", title, { size: 13, weight: "semibold", color: "text-strong" }),
      decision.hasRecommendation ? ui.badge({ key: "team-result-recommendation", text: tr(host, "team.lab.recommendation", "Recommendation"), variant: "accent" }) : null
    ]),
    clippedText("team-result-source", source, { size: 11, color: "text-weak", help: source }, STACKED),
    excerpt ? ui.text(excerpt, { key: "team-result-excerpt", size: 12, color: "text-strong", w: "full", minW: 0 }) : null
  ], {
    gap: 4, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: title + ": " + source,
    onPress: function () {
      var from = state.teamView || "overview";
      state.labReturnId = "synthesis";
      teamUiState.setTeamView(state, "lab");
      state.labReturnView = from;
      state.labDetailId = "synthesis";
      teamCards.safeFire(host);
    }
  });
}

module.exports = { statusCard: statusCard, activeCard: activeCard, resultCard: resultCard, resultsCard: resultsCard };
