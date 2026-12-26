"use strict";

// Resource Gate: compact 2×2 view of the server's heavy, Krita and static job pools.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");

var tr = teamCards.tr;
var STACKED = { grow: 0, w: "full" };

/**
 * @param {string} id
 * @param {string} label
 * @param {string} value
 * @param {{ active: boolean, warning: boolean, help?: string }} look
 * @returns {any}
 */
function tile(id, label, value, look) {
  var key = "team-gate-" + id;
  var summary = label + ": " + (look.help || value);
  return teamCards.miniCard(key, [
    teamCards.clippedText(key + "-label", label, { size: 11, color: "text-weak" }, STACKED),
    ui.row({ key: key + "-value-row", gap: 4, align: "center", w: "full", minW: 0, clip: true }, [
      look.warning ? ui.icon("warning", { key: key + "-warning", size: 12, color: "status-warning" }) : null,
      teamCards.clippedText(key + "-value", value, { size: 15, weight: "semibold", mono: true, color: look.active || look.warning ? "text-strong" : "text-weak" })
    ])
  ], { gap: 2, border: look.active || look.warning ? "accent" : "border-weak", label: summary, help: summary });
}

/** @param {any} host @param {string} id @param {string} fallback @param {{ active: number, limit: number | null }} pool @returns {any} */
function poolTile(host, id, fallback, pool) {
  var limit = pool.limit === null ? "–" : pool.limit;
  return tile(id, tr(host, "team.gate." + id, fallback), tr(host, "team.gate.usage", "{{active}} / {{limit}}", { active: pool.active, limit: limit }), {
    active: pool.active > 0,
    warning: pool.limit !== null && pool.active > pool.limit
  });
}

/** @param {any} host @param {number} queued @returns {any} */
function queueTile(host, queued) {
  var value = queued > 0 ? tr(host, "team.gate.waiting", "{{count}} waiting", { count: queued }) : "0";
  return tile("queue", tr(host, "team.gate.queue", "Queue"), value, {
    active: false,
    warning: queued > 0,
    help: queued > 0 ? value : tr(host, "team.gate.idle", "Idle")
  });
}

/** @param {string} key @param {any[]} tiles @returns {any} */
function tileRow(key, tiles) {
  return ui.box({ key: key, cols: 2, gap: 6, w: "full", minW: 0, clip: true }, tiles);
}

/** @param {any} host @returns {any} null when the server does not report a gate */
function render(host) {
  var gate = host.state.resourceGate;
  if (!gate) return null;
  return teamCards.card("team-gate-card", [
    teamCards.clippedText("team-gate-title", tr(host, "team.gate.title", "Resource Gate"), { size: 13, weight: "semibold", color: "text-strong" }, STACKED),
    tileRow("team-gate-row-jobs", [
      poolTile(host, "heavy", "Heavy jobs", gate.heavy),
      poolTile(host, "krita", "Krita bridge", gate.krita)
    ]),
    tileRow("team-gate-row-queue", [
      poolTile(host, "static", "Static jobs", gate.static),
      queueTile(host, gate.heavy.queued + gate.krita.queued)
    ])
  ]);
}

module.exports = { render: render };
