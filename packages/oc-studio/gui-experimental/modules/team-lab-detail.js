"use strict";

// Creative Lab detail view (one seat or the Chair synthesis) and the seat
// status helpers it shares with the grid.

var ui = require("@opencode/ui");
var teamData = require("./team-data.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var labMedia = require("./team-lab-media.js");
var teamUiState = require("../shell/team-ui-state.js");
var studioUi = require("../shell/studio-ui.js");

var WIDE_DETAIL = 820;

/** @param {any} round @returns {any} badge variant of a seat round */
function roundVariant(round) {
  return round === "ideation" ? "accent" : round === "critique" ? "warning" : "subtle";
}

/** Markdown-free text that keeps the paragraph breaks of a full result. @param {any} text @returns {string} */
function plainParagraphs(text) {
  return String(text || "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/^[ \t]*```.*$/gm, "")
    .split(/\n[ \t]*\n/)
    .map(function (part) { return studioUi.plainExcerpt(part, 0); })
    .filter(Boolean)
    .join("\n\n");
}

/** Two equal columns sharing the key of the single card they replace. @param {any} left @param {any} right @returns {any} */
function columns(left, right) {
  return ui.box({ key: "team-lab-col", cols: 2, gap: 8, w: "full", minW: 0 }, [left, right]);
}

/** @param {any} host @param {any} worker @returns {{ label: string, icon: string, color: any, badge: any, finished: boolean, live: string }} */
function seatStatus(host, worker) {
  var telemetry = teamData.telemetryOf(worker);
  var signal = telemetry.signal === "interrupted" || worker.phase !== "completed" ? telemetry.signal : "";
  var look = teamData.phaseAppearance(worker.phase);
  var label = teamCards.tr(host, "team.graph.status." + worker.phase, worker.phase);
  if (signal === "interrupted") label = teamCards.tr(host, "team.worker.interrupted", "Interrupted");
  else if (signal === "loop") label = teamCards.tr(host, "team.worker.loopDetected", "Loop detected");
  else if (signal === "stalled") label = teamCards.tr(host, "team.worker.stalled", "Stalled");
  var finished = worker.phase === "completed" || worker.phase === "failed" || signal === "interrupted";
  var phase = telemetry.phase.toLowerCase();
  var live = "";
  if (!finished && phase && phase !== "idle") {
    live = phase === "tool" && telemetry.lastTool
      ? teamCards.tr(host, "team.worker.tool", "tool: {{tool}}", { tool: telemetry.lastTool })
      : teamCards.tr(host, "team.worker.phase." + phase, telemetry.phase);
  }
  var warn = signal && signal !== "interrupted";
  return {
    label: label, finished: finished, live: live,
    icon: warn ? "warning" : look.icon,
    color: warn ? "status-warning" : look.dot,
    badge: warn ? "warning" : look.badge
  };
}

/** Honest stand-in for a finished seat without a captured result. @param {any} host @returns {string} */
function noResultText(host) {
  return teamCards.tr(host, "team.inspector.result", "Result") + ": " + teamCards.tr(host, "team.inspector.notReported", "Not reported");
}

/** Recorded duration only; never measured up to the last update. @param {any} worker @returns {string} */
function seatDuration(worker) {
  var ms = worker.durationMs > 0 ? worker.durationMs : Date.parse(worker.endedAt) - Date.parse(worker.startedAt);
  return teamData.formatDuration(ms);
}

/** @param {any} host @param {string} sessionId @param {string} path */
function openPath(host, sessionId, path) {
  if (!host || typeof host.requestOpen !== "function") return;
  try {
    var result = host.requestOpen({ sessionId: String(sessionId || ""), path: path, mode: "studio" });
    if (result && typeof result.catch === "function") result.catch(function () { /* open failed */ });
  } catch (ignored) { /* open failed */ }
}

/** @param {any} host @param {string} title @param {any[]} badges @returns {any[]} */
function header(host, title, badges) {
  return [
    ui.row({ key: "team-lab-detail-top", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.button({
        key: "team-lab-back", text: teamCards.tr(host, "team.lab.back", "Back"), icon: "arrow-left", size: "small", variant: "ghost",
        onPress: function () {
          var state = host.state;
          state.labDetailId = "";
          var from = state.labReturnView;
          if (from && from !== "lab") teamUiState.setTeamView(state, from);
          state.labReturnView = "";
          teamCards.safeFire(host);
        }
      }),
      ui.box({ key: "team-lab-detail-spacer", grow: 1, minW: 0 }, [])
    ].concat(badges)),
    ui.text(title, { key: "team-lab-detail-title", size: 14, weight: "semibold", color: "text-strong", w: "full", minW: 0 })
  ];
}

/** @param {string} key @param {string} text @param {any} [props] @returns {any} */
function block(key, text, props) {
  return ui.text(text, Object.assign({ key: key, size: 12, color: "text-strong", selectable: true, w: "full", minW: 0 }, props));
}

/** @param {any} host @param {any} worker merged seat row @param {number} [width] usable panel width @returns {any} */
function renderSeatDetail(host, worker, width) {
  var meta = teamSeat.seatMeta(host.t, worker);
  var status = seatStatus(host, worker);
  /** @type {any[]} */
  var badges = [];
  if (meta.round) badges.push(ui.badge({ key: "team-lab-detail-round", text: meta.round, variant: roundVariant(worker.seatRound) }));
  badges.push(ui.badge({ key: "team-lab-detail-status", text: status.label, variant: status.badge, icon: status.icon }));
  var children = header(host, meta.label, badges);
  var result = plainParagraphs(worker.resultExcerpt);
  if (result) children.push(block("team-lab-detail-result", result));
  else children.push(block("team-lab-detail-result", status.finished ? noResultText(host) : status.live || status.label, { color: "text-weak" }));

  /** @type {any[]} */
  var facts = [];
  /** @param {string} name @param {string} fallback @param {any} value @param {boolean} [mono] */
  function field(name, fallback, value, mono) {
    if (!value) return;
    facts.push(studioUi.kvRow("team-lab-detail-" + name, teamCards.tr(host, "team.inspector." + name, fallback), value, { mono: mono, selectable: true }));
  }
  var start = teamSeat.formatStamp(worker.startedAt);
  var end = status.finished ? teamSeat.formatStamp(worker.endedAt) : start ? status.label : "";
  field("lens", "Lens", meta.lens);
  field("model", "Model", worker.model);
  field("variant", "Variant", worker.variant);
  field("effort", "Effort", worker.effort);
  field("range", "Start → End", start && end ? start + " → " + end : start || (end && "→ " + end), true);
  field("duration", "Duration", seatDuration(worker), true);
  field("tools", "Tool calls", worker.toolCount);
  field("lastTool", "Last tool", worker.lastTool);

  /** @type {any[]} */
  var actions = [];
  if (worker.childSessionId) {
    actions.push(ui.button({
      key: "team-lab-detail-session", text: teamCards.tr(host, "team.inspector.openSession", "Open Session"), icon: "branch", size: "small", variant: "primary",
      onPress: function () { teamCards.openSubagent(host, worker.childSessionId); }
    }));
  }
  if (typeof host.openInspect === "function") {
    actions.push(ui.button({
      key: "team-lab-detail-inspect", text: teamCards.tr(host, "team.inspector.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
      onPress: function () { teamCards.openInspect(host, worker.id, meta.label); }
    }));
  }
  var actionRow = actions.length ? ui.row({ key: "team-lab-detail-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions) : null;
  if (width && width >= WIDE_DETAIL && facts.length) {
    var title = teamCards.tr(host, "team.lab.participantDetails", "Participant details");
    return columns(
      teamCards.card("team-lab-detail-main", children.concat([actionRow])),
      teamCards.card("team-lab-detail-info", [
        ui.text(title, { key: "team-lab-detail-info-title", size: 13, weight: "semibold", color: "text-strong", w: "full", minW: 0 })
      ].concat(facts), { gap: 6 })
    );
  }
  return teamCards.card("team-lab-col", children.concat(facts, [actionRow]));
}

/** @param {any} host @param {string} sessionId @param {any} decision normalized decision @param {boolean} [replaced] the file no longer holds this meeting @param {number} [width] @returns {any} */
function renderSynthesisDetail(host, sessionId, decision, replaced, width) {
  /** @type {any[]} */
  var badges = [];
  var updated = teamSeat.formatStamp(decision.updatedAt);
  if (updated) badges.push(ui.badge({ key: "team-lab-detail-updated", text: updated, variant: "subtle", icon: "clock", mono: true }));
  if (decision.hasRecommendation) badges.push(ui.badge({ key: "team-lab-detail-recommendation", text: teamCards.tr(host, "team.lab.recommendation", "Recommendation"), variant: "accent" }));
  var title = decision.title || teamCards.tr(host, "team.lab.synthesis", "Chair synthesis");
  var children = header(host, title, badges);
  var excerpt = plainParagraphs(decision.excerpt);
  if (excerpt) children.push(block("team-lab-detail-excerpt", excerpt));
  if (replaced) {
    children.push(block("team-lab-detail-replaced", teamCards.tr(host, "team.lab.documentReplaced", "The file on disk has changed since this meeting. This is the saved excerpt."), { size: 11, color: "text-weak" }));
  } else {
    if (decision.truncated === true) {
      children.push(block("team-lab-detail-truncated", teamCards.tr(host, "team.lab.truncated", "Excerpt shortened. Open the document to read the rest."), { size: 11, color: "text-weak" }));
    }
    children.push(ui.button({
      key: "team-lab-open-document", text: teamCards.tr(host, "team.lab.openDocument", "Open document"), icon: "file-document", size: "small", variant: "primary",
      help: decision.path, onPress: function () { openPath(host, sessionId, decision.path); }
    }));
  }
  if (width && width >= WIDE_DETAIL && decision.mediaPaths.length) {
    return columns(
      teamCards.card("team-lab-detail-main", children),
      teamCards.card("team-lab-detail-media", labMedia.renderMediaGrid(host, sessionId, decision, Math.floor(width / 2) - 24))
    );
  }
  return teamCards.card("team-lab-col", children.concat(labMedia.renderMediaGrid(host, sessionId, decision, width)));
}

module.exports = {
  roundVariant: roundVariant,
  openPath: openPath,
  seatStatus: seatStatus,
  noResultText: noResultText,
  seatDuration: seatDuration,
  renderSeatDetail: renderSeatDetail,
  renderSynthesisDetail: renderSynthesisDetail
};
