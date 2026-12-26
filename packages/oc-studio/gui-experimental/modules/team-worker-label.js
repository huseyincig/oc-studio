"use strict";

// Display names for worker rows, so parallel workers of one role stay distinguishable.

var helpers = require("../rpc-helpers.js");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

var TASK_MAX = 48;

/** @param {any} host @param {any} worker @returns {string} */
function roleLabel(host, worker) {
  if (teamSeat.isSeat(worker.roleId)) return teamSeat.seatMeta(host && host.t, worker).label;
  var roles = host && host.state && Array.isArray(host.state.roles) ? host.state.roles : [];
  var role = roles.filter(function (/** @type {any} */ entry) { return entry && entry.id === worker.roleId; })[0];
  var fallback = String((role && role.label) || worker.roleId || worker.label || worker.id);
  var key = helpers.ROLE_I18N_KEYS[worker.roleId];
  return key ? teamCards.tr(host, key, fallback) : fallback;
}

/**
 * `<role or custom name> · <task>` when the role is shared or the name is only the role id.
 * @param {any} host @param {any[]} workers all merged workers of the session
 * @returns {(worker: any) => string}
 */
function createLabeler(host, workers) {
  /** @type {Record<string, number>} */
  var counts = Object.create(null);
  workers.forEach(function (/** @type {any} */ worker) {
    if (worker.roleId) counts[worker.roleId] = (counts[worker.roleId] || 0) + 1;
  });
  return function (worker) {
    if (teamSeat.isSeat(worker.roleId)) return roleLabel(host, worker);
    var label = String(worker.label || worker.id || "");
    var roleId = String(worker.roleId || "");
    var task = String(worker.task || "").replace(/\s+/g, " ").trim();
    var bare = label.toLowerCase() === roleId.toLowerCase();
    if (!roleId || !task || (!bare && !(counts[roleId] > 1))) return label;
    return (bare ? roleLabel(host, worker) : label) + " · " + teamCards.capText(task, TASK_MAX);
  };
}

module.exports = { roleLabel: roleLabel, createLabeler: createLabeler };
