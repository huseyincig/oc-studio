"use strict";

// Creative Lab decision comparison: recorded seat ideas side by side above the
// Chair decision. Only reported fields are shown; nothing is scored or ranked.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var labDetail = require("./team-lab-detail.js");
var studioUi = require("../shell/studio-ui.js");

var PATTERN = /^compare(:|$)/;

/** @param {any} state @returns {string} */
function scopeOf(state) {
  return String(state.sessionId || "") + "|" + String(state.activeProject || "all");
}

/**
 * The open comparison id, or "". A refresh prune clears labDetailId because
 * "compare" is not a worker, so the choice is also remembered per session and project.
 * @param {any} state @returns {string}
 */
function activeCompare(state) {
  var detailId = String(state.labDetailId || "");
  if (PATTERN.test(detailId)) return detailId;
  var stored = state.labCompare;
  return !detailId && stored && stored.scope === scopeOf(state) ? stored.id : "";
}

/** @param {any} host @param {string} [meetingId] @returns {any} */
function toggleButton(host, meetingId) {
  var id = meetingId ? "compare:" + meetingId : "compare";
  return ui.button({
    key: meetingId ? "team-lab-compare-toggle-" + meetingId : "team-lab-compare-toggle",
    text: teamCards.tr(host, "team.lab.compare.toggle", "Compare ideas"), icon: "split", size: "small", variant: "ghost",
    onPress: function () {
      host.state.labCompare = { id: id, scope: scopeOf(host.state) };
      host.state.labDetailId = id;
      host.state.labReturnView = "";
      teamCards.safeFire(host);
    }
  });
}

/** @param {any} host @param {any} worker @param {Function} open @returns {any} */
function ideaCard(host, worker, open) {
  var id = worker.id;
  var meta = teamSeat.seatMeta(host.t, worker);
  var excerpt = studioUi.plainExcerpt(worker.resultExcerpt, 220);
  var status = labDetail.seatStatus(host, worker);
  var facts = [teamCards.shortModel(worker.model), status.finished ? labDetail.seatDuration(worker) : status.label].filter(Boolean).join(" · ");
  /** @type {any[]} */
  var children = [teamCards.clippedText("team-lab-compare-name-" + id, meta.label, { size: 13, weight: "semibold", color: "text-strong", help: meta.label }, { w: "full", grow: 0 })];
  if (meta.round) {
    children.push(ui.row({ key: "team-lab-compare-badges-" + id, w: "full", minW: 0, clip: true }, [
      ui.badge({ key: "team-lab-compare-round-" + id, text: meta.round, variant: labDetail.roundVariant(worker.seatRound) })
    ]));
  }
  if (meta.lens) children.push(teamCards.clippedText("team-lab-compare-lens-" + id, meta.lens, { size: 11, color: "text-weak", help: meta.lens }, { w: "full", grow: 0 }));
  children.push(ui.text(excerpt || teamCards.tr(host, "team.inspector.notReported", "Not reported"), {
    key: "team-lab-compare-excerpt-" + id, size: 12, color: excerpt ? "text-strong" : "text-weak", w: "full", minW: 0
  }));
  if (facts) children.push(teamCards.clippedText("team-lab-compare-facts-" + id, facts, { size: 10, mono: true, color: "text-weak", help: worker.model || facts }, { w: "full", grow: 0 }));
  children.push(ui.button({
    key: "team-lab-compare-inspect-" + id, text: teamCards.tr(host, "team.lab.compare.inspect", "Inspect idea"), icon: "eye", size: "small", variant: "ghost",
    onPress: function () { open(host, id); }
  }));
  return teamCards.miniCard("team-lab-compare-seat-" + id, children, { gap: 4 });
}

/** @param {any} host @param {any} decision @param {string} synthesisId @param {Function} open @returns {any} */
function chairCard(host, decision, synthesisId, open) {
  var excerpt = studioUi.plainExcerpt(decision.excerpt, 320);
  /** @type {any[]} */
  var head = [teamCards.clippedText("team-lab-compare-decision-label", teamCards.tr(host, "team.lab.compare.decision", "Chair decision"), { size: 12, weight: "semibold", color: "text-strong" })];
  if (decision.hasRecommendation) {
    head.push(ui.badge({ key: "team-lab-compare-recommendation", text: teamCards.tr(host, "team.lab.recommendation", "Recommendation"), variant: "accent", shrink: false }));
  }
  /** @type {any[]} */
  var children = [ui.row({ key: "team-lab-compare-decision-head", gap: 6, align: "center", w: "full", minW: 0 }, head)];
  if (decision.title) children.push(ui.text(decision.title, { key: "team-lab-compare-decision-title", size: 13, weight: "semibold", color: "text-strong", w: "full", minW: 0 }));
  if (excerpt) children.push(ui.text(excerpt, { key: "team-lab-compare-decision-excerpt", size: 12, color: "text-strong", w: "full", minW: 0 }));
  children.push(ui.button({
    key: "team-lab-compare-open-synthesis", text: teamCards.tr(host, "team.lab.compare.openSynthesis", "Open synthesis"), icon: "arrow-right", size: "small", variant: "primary",
    onPress: function () { open(host, synthesisId); }
  }));
  return teamCards.miniCard("team-lab-compare-decision", children, { gap: 4, border: decision.hasRecommendation ? "accent" : "border-weak" });
}

/**
 * @param {any} host @param {any[]} seats @param {any} decision may be null @param {string} synthesisId
 * @param {number} width usable panel width @param {Function} open selects a seat or synthesis detail
 * @returns {any}
 */
function renderCompare(host, seats, decision, synthesisId, width, open) {
  var cols = width >= 960 ? 3 : width >= 560 ? 2 : 1;
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-lab-compare-top", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.button({
        key: "team-lab-compare-back", text: teamCards.tr(host, "team.lab.back", "Back"), icon: "arrow-left", size: "small", variant: "ghost",
        onPress: function () {
          host.state.labCompare = null;
          host.state.labDetailId = "";
          teamCards.safeFire(host);
        }
      }),
      ui.box({ key: "team-lab-compare-spacer", grow: 1, minW: 0 }, []),
      ui.badge({ key: "team-lab-compare-count", text: teamCards.tr(host, "team.lab.seatCount", "Participants: {{count}}", { count: seats.length }), variant: "subtle" })
    ]),
    ui.text(teamCards.tr(host, "team.lab.compare.title", "Decision comparison"), { key: "team-lab-compare-title", size: 14, weight: "semibold", color: "text-strong", w: "full", minW: 0 }),
    ui.text(teamCards.tr(host, "team.lab.compare.subtitle", "Recorded participant ideas, side by side"), { key: "team-lab-compare-subtitle", size: 11, color: "text-weak", w: "full", minW: 0 }),
    teamCards.grid("team-lab-compare-grid", cols, seats.map(function (/** @type {any} */ worker) { return ideaCard(host, worker, open); }))
  ];
  if (decision) children.push(chairCard(host, decision, synthesisId, open));
  return teamCards.card("team-lab-col", children);
}

module.exports = { activeCompare: activeCompare, toggleButton: toggleButton, renderCompare: renderCompare };
