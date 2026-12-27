"use strict";

// Shared Inspector panel for one worker, used by the Team views.

var ui = require("@opencode/ui");
var teamData = require("./team-data.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var artifacts = require("./team-inspector-artifacts.js");
var studioUi = require("../shell/studio-ui.js");

var SIDE_WIDTH = 300;
var SIDE_BREAKPOINT = 900;

/**
 * The merged worker behind state.teamSelection, or null.
 * @param {any} host @param {string} [sessionId]
 * @returns {any}
 */
function selectedWorker(host, sessionId) {
  var state = host && host.state ? host.state : {};
  var selected = state.teamSelection;
  if (!selected || !selected.id) return null;
  var id = String(selected.id);
  if (selected.kind === "event") id = id.indexOf("worker-") === 0 ? id.slice(7) : "";
  /** @param {any} worker @returns {boolean} */
  function matches(worker) { return worker.id === id; }
  // A finished seat may only remain in the restored council rows.
  return teamData.mergeWorkers(state, host, sessionId).filter(matches)[0] ||
    teamData.mergeCouncilSeats(state, host, sessionId).filter(matches)[0] || null;
}

var KV_LONG = 36;

/** Long values stack under their label; short ones sit beside it. @param {string} key @param {string} label @param {string} value @param {{ long?: boolean, mono?: boolean }} look @returns {any} */
function field(key, label, value, look) {
  var props = { size: 12, color: /** @type {"text-strong"} */ ("text-strong"), selectable: true, mono: Boolean(look.mono) };
  if (look.long || value.length > KV_LONG) {
    return ui.col({ key: key, gap: 1, w: "full", minW: 0, clip: true }, [
      ui.text(label, { key: key + "-label", size: 10, color: "text-weak" }),
      ui.text(value, Object.assign({ key: key + "-value", w: /** @type {"full"} */ ("full"), minW: 0 }, props))
    ]);
  }
  return ui.row({ key: key, gap: 6, align: "center", w: "full", minW: 0, clip: true }, [
    ui.box({ key: key + "-label-box", w: 84, shrink: false, clip: true }, [ui.text(label, { key: key + "-label", size: 10, color: "text-weak", truncate: true })]),
    teamCards.clippedText(key + "-value", value, Object.assign({ help: value }, props))
  ]);
}

/** @param {Function} say @param {any} stats from teamCards.workerStats @returns {any} 2×2 tiles, null without any reported figure */
function telemetryGrid(say, stats) {
  if (!(stats.input || stats.output || stats.ttft || stats.tps)) return null;
  return teamCards.grid("team-inspector-telemetry", 2, [
    ["inputTokens", "Input tokens", stats.input], ["outputTokens", "Output tokens", stats.output],
    ["ttft", "TTFT", stats.ttft], ["tps", "TPS", stats.tps]
  ].map(function (entry) {
    return studioUi.metricTile("team-inspector-" + entry[0], say(entry[0], entry[1]), entry[2] || "—");
  }));
}

/**
 * @param {any} host
 * @param {any} worker merged row
 * @param {{ sessionId?: string, attempts?: number, runs?: any[], onClose?: () => void }} [options]
 * @returns {any} null without a worker
 */
function renderInspector(host, worker, options) {
  if (!worker) return null;
  var opts = options || {};
  /** @param {string} name @param {string} fallback @returns {string} */
  function say(name, fallback) { return teamCards.tr(host, "team.inspector." + name, fallback); }
  /** @param {string} name @param {string} fallback @param {any} value @param {{ long?: boolean, mono?: boolean }} [look] @returns {any} null for unreported values */
  function row(name, fallback, value, look) {
    return value ? field("team-inspector-" + name, say(name, fallback), String(value), look || {}) : null;
  }

  var telemetry = teamData.telemetryOf(worker);
  var bucket = teamData.bucketOf(worker);
  var look = teamData.phaseAppearance(typeof worker.telemetryPhase === "string" ? worker.phase : teamData.workerPhase(worker.status, worker));
  if (bucket === "attention" && telemetry.signal && telemetry.signal !== "interrupted") {
    look = { icon: "warning", dot: "status-warning" };
  }
  var status = telemetry.signal === "loop" ? teamCards.tr(host, "team.worker.loopDetected", "Loop detected")
    : telemetry.signal === "stalled" ? teamCards.tr(host, "team.worker.stalled", "Stalled")
      : String(worker.status || "");
  var running = bucket === "running" && !worker.endedAt;
  var end = running && worker.startedAt ? teamCards.tr(host, "team.trajectory.running", "Running") : worker.endedAt;
  var range = [worker.startedAt, end].filter(Boolean).join(" → ");
  var activity = artifacts.activityFor(host.state || {}, worker);
  var start = teamData.parseTimestamp(worker.startedAt);
  var stop = teamData.parseTimestamp(worker.endedAt);
  var duration = worker.durationMs > 0 ? worker.durationMs : (Number.isFinite(start) && Number.isFinite(stop) ? stop - start : 0);
  var title = teamSeat.isSeat(worker) ? teamSeat.seatMeta(host.t, worker).label : String(worker.label || worker.id);
  var stats = teamCards.workerStats(host, worker);

  /** @type {any[]} */
  var children = [
    ui.text(say("title", "Specialist inspector"), { key: "team-inspector-heading", size: 10, color: "text-weak" }),
    ui.row({ key: "team-inspector-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon(look.icon, { key: "team-inspector-status-icon", size: 16, color: look.dot }),
      teamCards.clippedText("team-inspector-title", title, { size: 13, weight: "semibold", color: "text-strong", help: title }),
      ui.button({
        key: "team-inspector-close", text: say("close", "Close"), icon: "close", size: "small", variant: "ghost",
        onPress: function () {
          if (opts.onClose) opts.onClose();
          else if (host.state) host.state.teamSelection = null;
          teamCards.safeFire(host);
        }
      })
    ]),
    status ? ui.text(status, { key: "team-inspector-status", size: 12, color: look.dot, w: "full", minW: 0 }) : null,
    teamCards.retryNotice(host, worker, "team-inspector-retry"),
    row("stallReason", "Stall reason", telemetry.stallReason, { long: true }),
    row("task", "Task", worker.task, { long: true }),
    row("duration", "Duration", teamData.formatDuration(duration), { mono: true }),
    row("phase", "Phase", telemetry.phase ? teamCards.tr(host, "team.worker.phase." + telemetry.phase, telemetry.phase) : ""),
    row("tools", "Tool calls", telemetry.toolCount, { mono: true }),
    row("lastTool", "Last tool", telemetry.lastTool, { mono: true }),
    telemetryGrid(say, stats),
    worker.failureClass ? field("team-inspector-failure", say("failureClass", "Failure class"), String(worker.failureClass), {}) : null,
    row("result", "Result", studioUi.plainExcerpt(worker.resultExcerpt, 0), { long: true }),
    artifacts.filesSection(host, activity, opts.sessionId || ""),
    artifacts.cadenceStrip(host, activity),
    row("model", "Model", worker.model, { mono: true }),
    row("variant", "Variant", worker.variant),
    row("effort", "Effort", worker.effort),
    row("range", "Start → End", range, { mono: true })
  ];
  if (teamSeat.isSeat(worker)) {
    var seat = teamSeat.seatMeta(host.t, worker);
    children.push(row("seat", "Seat", seat.label), row("round", "Round", seat.round), row("lens", "Lens", seat.lens, { long: true }));
  } else if (opts.attempts && opts.attempts > 1) {
    children.push(opts.runs && opts.runs.length > 1
      ? artifacts.attemptsSection(host, opts.runs, opts.attempts, worker.id)
      : row("attempts", "Attempts", opts.attempts, { mono: true }));
  }

  var skills = worker.loadedSkills;
  if (skills && skills.length) {
    children.push(ui.col({ key: "team-inspector-skills", gap: 3, w: "full", minW: 0, clip: true }, [
      ui.text(say("loadedSkills", "Loaded skills"), { key: "team-inspector-skills-label", size: 10, color: "text-weak" }),
      ui.row({ key: "team-inspector-skills-list", gap: 4, wrap: true, w: "full", minW: 0 }, skills.map(function (/** @type {string} */ name, /** @type {number} */ index) {
        return ui.badge({ key: "team-inspector-skill-" + index, text: teamCards.capText(name, 32), help: name, variant: "subtle" });
      }))
    ]));
  }

  /** @type {any[]} */
  var actions = [];
  if (worker.childSessionId) {
    actions.push(ui.button({
      key: "team-inspector-open-session", text: say("openSession", "Open Session"), icon: "branch", size: "small", variant: "primary",
      onPress: function () { teamCards.openSubagent(host, worker.childSessionId); }
    }));
  }
  if (actions.length) children.push(ui.row({ key: "team-inspector-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions));
  return teamCards.card("team-inspector", children);
}

/**
 * Put the Inspector beside `main` on wide panes and below it otherwise.
 * @param {any} layout @param {any} main @param {any} inspector
 * @returns {any}
 */
function withInspector(layout, main, inspector) {
  if (!inspector) return main;
  if (!layout || !(layout.contentWidth >= SIDE_BREAKPOINT)) {
    return ui.col({ key: "team-inspector-layout", w: "full", minW: 0, gap: 8 }, [main, inspector]);
  }
  return ui.row({ key: "team-inspector-layout", w: "full", minW: 0, gap: 8, align: "start" }, [
    ui.col({ key: "team-inspector-main", grow: 1, shrink: true, minW: 0, clip: true }, [main]),
    ui.col({ key: "team-inspector-side", w: SIDE_WIDTH, minW: SIDE_WIDTH, shrink: false, clip: true }, [inspector])
  ]);
}

module.exports = { selectedWorker: selectedWorker, renderInspector: renderInspector, withInspector: withInspector };
