"use strict";
// Team module: Overview composition and view routing.
var ui = require("@opencode/ui");
var projectScope = require("../shell/project-scope.js");
var teamCards = require("./team-cards.js");
var teamTaskgraph = require("./team-taskgraph.js");
var teamTrajectory = require("./team-trajectory.js");
var teamQueue = require("./team-queue.js");
var teamEnvironment = require("./team-environment.js");
var teamInspector = require("./team-inspector.js");
var teamOverview = require("./team-overview.js");
var teamLab = require("./team-lab.js");
var teamResourceGrid = require("./team-resource-grid.js");
/** @type {Record<string, (host: any, sessionId: string, layout: any) => any>} */
var VIEWS = {
  graph: teamTaskgraph.renderTaskGraph,
  timeline: teamTrajectory.renderTrajectory,
  lab: teamLab.renderLab,
  queue: teamQueue.renderQueue
};
/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function safeT(host, key, args, fallback) {
  var raw = ""; try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {any} state @returns {number} */
function workerCount(state) {
  if (state && Array.isArray(state.workerDetails) && state.workerDetails.length) return state.workerDetails.length;
  return state && Array.isArray(state.activeWorkers) ? state.activeWorkers.length : 0;
}
/** @param {any} worker @returns {number} epoch ms, NaN when unreported */
function startedMs(worker) {
  return Date.parse(String(worker.startedAt || worker.updatedAt || ""));
}
/** A newer running or successful run of the same session or task. @param {any} old @param {number} index @param {any[]} workers @returns {boolean} */
function isSuperseded(old, index, workers) {
  var task = old.task || (old.raw && old.raw.target);
  return workers.some(function (/** @type {any} */ next, /** @type {number} */ at) {
    var sameWork = Boolean(old.childSessionId && next.childSessionId === old.childSessionId) ||
      Boolean(old.roleId && task && next.roleId === old.roleId && (next.task || (next.raw && next.raw.target)) === task);
    if (at === index || !sameWork || teamCards.telemetryOf(next).signal === "interrupted") return false;
    if (next.phase !== "running" && next.phase !== "completed") return false;
    var before = startedMs(old), after = startedMs(next);
    return Number.isFinite(before) && Number.isFinite(after) ? after > before : at > index;
  });
}
/** Stalled or looping runs, plus interrupted ones nothing has replaced. @param {any} host @param {any} state @returns {number} */
function attentionCount(host, state) {
  return teamCards.mergeWorkers(state, host, String(state.sessionId || "")).filter(function (/** @type {any} */ worker, /** @type {number} */ index, /** @type {any[]} */ workers) {
    var signal = teamCards.telemetryOf(worker).signal;
    if (signal === "interrupted") return !isSuperseded(worker, index, workers);
    return Boolean(signal && worker.phase === "running");
  }).length;
}
/**
 * Render the Team tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] layout props
 * @returns {any}
 */
function renderTeam(view, host, sessionId, layout) {
  var state = host.state || {};
  var compact = Boolean(layout && layout.isCompact);
  var teamView = teamCards.teamViewOf(state);
  var pad = compact ? 8 : 12;
  var paneLayout = layout && typeof layout.contentWidth === "number"
    ? Object.assign({}, layout, { contentWidth: Math.max(0, layout.contentWidth - 2 * pad) })
    : layout;
  /** @type {any[]} */
  var headerChildren = [
    ui.text(safeT(host, "team.title"), { key: "team-heading", size: 15, weight: "semibold", color: "text-strong" }),
    projectScope.scopeBadge(host, state, "team-project-badge")
  ];
  if (state.stale === true) {
    headerChildren.push(ui.badge({ key: "team-stale-badge", text: safeT(host, "team.toolHealth.stale", undefined, "Stale"), variant: "warning", icon: "warning" }));
  }
  var headerRow = ui.row({ key: "team-header", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, headerChildren);
  var viewRow = ui.row({ key: "team-view-row", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [teamCards.viewSwitcher(host, state, layout)]);
  if (teamView !== "overview") {
    var pane = VIEWS[teamView](host, sessionId, paneLayout);
    return ui.col({ key: "team-root", w: "full", minW: 0, gap: compact ? 10 : 14, pad: pad }, [headerRow, viewRow, pane]);
  }
  var workers = teamCards.mergeWorkers(state, host, sessionId);
  var rolesUnavailable = !(Array.isArray(state.roles) && state.roles.length) && Boolean(state.error);
  var summary = [
    teamOverview.statusCard(host, workers, paneLayout, sessionId),
    teamOverview.activeCard(host, sessionId, workers),
    teamResourceGrid.render(host),
    teamOverview.resultCard(host),
    teamOverview.resultsCard(host, workers)
  ];
  var setup = teamEnvironment.setupSection(host, sessionId, layout);
  var inspector = teamInspector.renderInspector(host, teamInspector.selectedWorker(host, sessionId), { sessionId: sessionId });
  // Stacked panes show the Inspector next to the rows that opened it, not below the setup section.
  // Rune UI nodes are single-placement: build each branch's container lazily so children are never placed twice.
  var body = paneLayout && paneLayout.contentWidth >= 900
    ? teamInspector.withInspector(
        paneLayout,
        ui.col({ key: "team-overview", w: "full", minW: 0, gap: compact ? 8 : 10 }, summary.concat([setup])),
        inspector
      )
    : ui.col({ key: "team-overview", w: "full", minW: 0, gap: compact ? 8 : 10 },
      summary.slice(0, 2).concat([inspector], summary.slice(2), [setup]));
  return ui.col({ key: "team-root", w: "full", minW: 0, gap: compact ? 8 : 10, pad: pad }, [
    headerRow,
    viewRow,
    rolesUnavailable ? teamEnvironment.offlineCard(host, sessionId) : null,
    body,
    state.error && !rolesUnavailable ? ui.text(state.error, { key: "team-error", size: 12, color: "text-weak" }) : null
  ]);
}
/** @param {any} registry @param {any} host @returns {any} */
function registerTeamModule(registry, host) {
  if (!registry) return null;
  var handle = null;
  if (typeof registry.registerTab === "function") {
    handle = registry.registerTab({
      id: "team", order: 5, icon: "brain", titleKey: "tab.team",
      badge: function (/** @type {any} */ ctx) {
        var target = ctx && ctx.state ? ctx : host;
        var count = workerCount(target && target.state ? target.state : {});
        return count > 0 ? String(count) : "";
      },
      render: function (/** @type {any} */ view, /** @type {any} */ ctx, /** @type {string} */ sessionId, /** @type {any} */ layout) {
        return renderTeam(view, ctx && ctx.state ? ctx : host, sessionId, layout);
      }
    });
  }
  if (typeof registry.registerStatusProvider === "function") {
    registry.registerStatusProvider({
      id: "team-health", order: 40,
      provide: function (/** @type {any} */ ctx) {
        var target = ctx && (ctx.state || typeof ctx.t === "function") ? ctx : host;
        var state = target && target.state ? target.state : {};
        /** @type {any[]} */
        var items = [];
        // Healthy operation emits nothing, so the strip takes no space.
        var health = teamEnvironment.toolHealthSnapshot(state);
        if (health.stale || state.stale === true) items.push({ id: "team-stale", text: safeT(target, "team.toolHealth.stale", undefined, "Stale"), variant: "warning" });
        var attention = attentionCount(target, state);
        if (attention) items.push({ id: "team-attention", text: teamCards.tr(target, "team.status.attention", "Workers needing attention: {{count}}", { count: attention }), variant: "warning" });
        var failing = health.servers.filter(function (server) { return /error|fail|missing/i.test(server.status); }).length;
        if (failing) items.push({ id: "team-mcp-warning", text: teamCards.tr(target, "team.status.mcpWarning", "MCP servers with problems: {{count}}", { count: failing }), variant: "warning" });
        return items;
      }
    });
  }
  return handle;
}
module.exports = { renderTeam: renderTeam, registerTeamModule: registerTeamModule };
