"use strict";

// Resource Gate: compact 2×2 view of the server's heavy, Krita and static job pools.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

var tr = teamCards.tr;
var STACKED = { grow: 0, w: "full" };

/**
 * @param {string} id
 * @param {string} label
 * @param {string} value
 * @param {{ active: boolean, warning: boolean, help?: string, percent?: number, overLimit?: boolean, multiSlot?: boolean }} look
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
    ]),
    look.percent === undefined ? null : slotBar(key + "-bar", summary, look.percent, Boolean(look.overLimit), Boolean(look.multiSlot))
  ], { gap: 2, border: look.active || look.warning ? "accent" : "border-weak", label: summary, help: summary });
}

/** Share of job slots in use. Normal permitted usage stays accent; danger is reserved for active > limit. @param {string} key @param {string} label @param {number} percent @param {boolean} overLimit @param {boolean} multiSlot @returns {any} */
function slotBar(key, label, percent, overLimit, multiSlot) {
  var tone = overLimit ? "danger" : (multiSlot && percent >= 80 && percent < 100) ? "warning" : "accent";
  if (typeof ui.progressBar === "function") {
    return ui.progressBar({ key: key, value: percent, max: 100, tone: /** @type {any} */ (tone), w: "full", h: 4, minW: 0, label: label });
  }
  var fill = tone === "accent" ? "accent" : tone === "warning" ? "status-warning" : "status-danger";
  return ui.row({ key: key, w: "full", h: 4, minW: 0, clip: true, radius: 2, fill: "surface-1", label: label }, [
    ui.box({ key: key + "-fill", grow: percent, h: 4, minW: 0, fill: /** @type {any} */ (fill) }),
    ui.box({ key: key + "-rest", grow: 100 - percent, h: 4, minW: 0 })
  ]);
}

/** @param {any} host @param {string} id @param {string} fallback @param {{ active: number, limit: number | null }} pool @returns {any} */
function poolTile(host, id, fallback, pool) {
  var limit = pool.limit === null ? "–" : pool.limit;
  var overLimit = pool.limit !== null && pool.active > pool.limit;
  return tile(id, tr(host, "team.gate." + id, fallback), tr(host, "team.gate.usage", "{{active}} / {{limit}}", { active: pool.active, limit: limit }), {
    active: pool.active > 0,
    warning: overLimit,
    overLimit: overLimit,
    multiSlot: pool.limit !== null && pool.limit > 1,
    percent: pool.limit !== null && pool.limit > 0 ? Math.min(100, Math.round((pool.active / pool.limit) * 100)) : undefined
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

/** @param {any} host @param {any[]} writes @returns {any} one line for the held file-write leases */
function leaseRow(host, writes) {
  var first = writes[0];
  var role = String(first.agent || "");
  if (role) role = teamSeat.roleLabel(host.t, role) || role;
  var holder = [role, first.waitingCount > 0 ? tr(host, "team.gate.waiting", "{{count}} waiting", { count: first.waitingCount }) : ""].filter(Boolean).join(" · ");
  var text = "[W] " + first.path + (holder ? " (" + holder + ")" : "");
  if (writes.length > 1) text = "+" + (writes.length - 1) + " · " + text;
  var help = writes.map(function (/** @type {any} */ row) { return row.path; }).join("\n");
  return ui.row({ key: "team-gate-lease", w: "full", minW: 0, clip: true, label: tr(host, "team.gate.lease", "Active file write") + ": " + text }, [
    teamCards.clippedText("team-gate-lease-text", text, { size: 11, mono: true, color: "text-weak", help: help })
  ]);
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
    ]),
    gate.activeWrites && gate.activeWrites.length ? leaseRow(host, gate.activeWrites) : null
  ]);
}

module.exports = { render: render };
