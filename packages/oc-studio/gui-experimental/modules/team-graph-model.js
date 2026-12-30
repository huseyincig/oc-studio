"use strict";

// Run graph built only from reported workers: who ran, and who delegated to
// whom (recorded parentId). Nothing is inferred between specialists and QA.

var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var teamData = require("./team-data.js");

var ROLES = [
  { id: "brand-strategist", icon: "magnifying-glass", key: "team.graph.strategy", label: "Strategy", aliases: ["brandstrategist", "strategy", "strategist"] },
  { id: "copywriter", icon: "speech-bubble", key: "team.graph.copy", label: "Copy", aliases: ["copywriter", "copy"] },
  { id: "art-director", icon: "photo", key: "team.graph.art", label: "Art", aliases: ["artdirector", "art"] },
  { id: "motion-designer", icon: "outline-video", key: "team.graph.motion", label: "Motion", aliases: ["motiondesigner", "motion"] },
  { id: "brand-guardian", icon: "check", key: "team.graph.qa", label: "Brand QA", aliases: ["brandguardian", "brandqa", "qa"] }
];
var DIRECTOR_ALIASES = ["creativedirector", "director"];

var MAX_RUNS = 8;

/** @param {any[]} runs @returns {any[]} newest attempts first */
function runSummaries(runs) {
  /** @param {any} run @returns {number} */
  function time(run) { return teamCards.parseTimestamp(run.startedAt || run.updatedAt || run.endedAt) || 0; }
  return runs.slice().sort(function (a, b) { return time(b) - time(a); }).slice(0, MAX_RUNS).map(function (/** @type {any} */ run) {
    return {
      id: run.id, status: run.status, phase: run.phase, startedAt: run.startedAt, endedAt: run.endedAt,
      durationMs: teamCards.durationFor(run), failureClass: run.failureClass
    };
  });
}

/**
 * The node with all its ancestors and descendants along recorded edges.
 * @param {Array<{ from: string, to: string }>} edges @param {string} key @returns {Record<string, boolean>}
 */
function relatedNodeIds(edges, key) {
  /** @type {Record<string, boolean>} */
  var related = Object.create(null);
  related[key] = true;
  /** @param {string} at @param {"from" | "to"} near @param {"from" | "to"} far */
  function walk(at, near, far) {
    edges.forEach(function (edge) {
      if (edge[near] !== at || related[edge[far]]) return;
      related[edge[far]] = true;
      walk(edge[far], near, far);
    });
  }
  walk(key, "to", "from");
  walk(key, "from", "to");
  return related;
}

/** @param {any} value @returns {string} */
function normRole(value) { return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, ""); }

/** @param {any} worker @returns {string} */
function roleOf(worker) { return normRole(worker.roleId || worker.role || worker.id || worker.label); }

/** @param {string} norm @returns {any} */
function canonicalRole(norm) {
  return ROLES.filter(function (role) { return role.aliases.indexOf(norm) >= 0; })[0] || null;
}

/** @param {any} host @param {string} phase @returns {string} */
function statusLabel(host, phase) {
  if (phase === "running") return teamCards.tr(host, "team.graph.status.running", "Running");
  if (phase === "completed") return teamCards.tr(host, "team.graph.status.completed", "Completed");
  if (phase === "failed") return teamCards.tr(host, "team.graph.status.failed", "Failed");
  return teamCards.tr(host, "team.graph.status.idle", "Idle");
}

/** A running attempt wins, then the newest finished one; idle rows come last. @param {any[]} runs @returns {any} */
function latestRun(runs) {
  var best = runs[0] || null, bestRank = 3, bestTime = -Infinity;
  runs.forEach(function (/** @type {any} */ worker) {
    var rank = worker.phase === "running" ? 0 : worker.phase === "failed" || worker.phase === "completed" ? 1 : 2;
    var ts = teamCards.parseTimestamp(worker.startedAt || worker.updatedAt || worker.endedAt);
    var time = Number.isFinite(ts) ? ts : -Infinity;
    if (rank < bestRank || (rank === bestRank && time > bestTime)) { best = worker; bestRank = rank; bestTime = time; }
  });
  return best;
}

/** Child work drives the phase only while the root's own state is unknown. @param {any} live @param {boolean} busy @param {any} director @param {any[]} workers @returns {string} */
function directorPhase(live, busy, director, workers) {
  var phases = workers.map(function (/** @type {any} */ worker) { return worker.phase; });
  if (busy) return "running";
  var running = phases.indexOf("running") >= 0;
  var failed = phases.indexOf("failed") >= 0, completed = phases.indexOf("completed") >= 0;
  if (!live.rootSessionFound || live.rootBusy === null) {
    if (running) return "running";
    if (director) return director.phase;
    return failed ? "failed" : completed ? "completed" : "idle";
  }
  return running ? "idle" : completed ? "completed" : failed ? "failed" : "idle";
}

/**
 * @param {any[]} nodes @param {Record<string, string>} owners worker and child session ids to node keys
 * @returns {Array<{ from: string, to: string }>}
 */
function resolveEdges(nodes, owners) {
  /** @type {Record<string, string>} */
  var parent = {};
  nodes.slice(1).forEach(function (/** @type {any} */ node) {
    var id = String((node.worker && node.worker.parentId) || "");
    var key = owners["w:" + id] || owners["s:" + id] || "director";
    parent[node.key] = key === node.key ? "director" : key;
  });
  nodes.slice(1).forEach(function (/** @type {any} */ node) {
    /** @type {Record<string, boolean>} */
    var seen = {};
    for (var at = node.key; at !== "director"; at = parent[at]) {
      if (seen[at]) { parent[at] = "director"; break; }
      seen[at] = true;
    }
  });
  return nodes.slice(1).map(function (/** @type {any} */ node) { return { from: parent[node.key], to: node.key }; });
}

/**
 * @param {any} host @param {any} state @param {string} [sessionId]
 * @returns {{ nodes: any[], edges: Array<{ from: string, to: string }>, idleRoleCount: number, activeCount: number, empty: boolean }}
 */
function buildRunGraph(host, state, sessionId) {
  var root = teamData.rootStateOf(host, sessionId);
  var workers = teamData.workRows(teamCards.mergeWorkers(state, host, sessionId), root);
  /** @type {any[]} */
  var directorRuns = [];
  /** @type {any[]} */
  var seats = [];
  /** @type {Record<string, any[]>} */
  var byRole = Object.create(null);
  /** @type {string[]} */
  var customOrder = [];
  workers.forEach(function (/** @type {any} */ worker) {
    var norm = roleOf(worker);
    if (teamSeat.isSeat(worker)) { seats.push(worker); return; }
    if (DIRECTOR_ALIASES.indexOf(norm) >= 0) { directorRuns.push(worker); return; }
    var canonical = canonicalRole(norm);
    var bucket = canonical ? canonical.id : "custom:" + norm;
    if (!byRole[bucket]) {
      byRole[bucket] = [];
      if (!canonical) customOrder.push(bucket);
    }
    byRole[bucket].push(worker);
  });

  /** @type {Record<string, string>} */
  var owners = Object.create(null);
  /** @type {any[]} */
  var nodes = [];
  /** @param {any} node @param {any[]} runs */
  function add(node, runs) {
    runs.forEach(function (/** @type {any} */ run) {
      owners["w:" + run.id] = node.key;
      if (run.childSessionId) owners["s:" + run.childSessionId] = node.key;
    });
    node.statusLabel = statusLabel(host, node.phase);
    node.attemptCount = runs.length;
    node.runs = runSummaries(runs);
    node.runIds = runs.map(function (/** @type {any} */ run) { return run.id; });
    node.runningCount = runs.filter(function (/** @type {any} */ run) { return run.phase === "running"; }).length;
    nodes.push(node);
  }

  var director = latestRun(directorRuns);
  var live = teamCards.sessionContext(host, sessionId, state);
  var isDirector = teamData.isDirectorAgent(state, root.agent);
  var session = live.rootSession || {};
  // A renamed director keeps its reported role label; otherwise the node uses the short "Director".
  var named = !isDirector || (DIRECTOR_ALIASES.indexOf(normRole(root.agent)) < 0 &&
    (state.roles || []).some(function (/** @type {any} */ role) { return role && role.id === root.agent && role.label; }));
  add({
    key: "director", kind: "director", roleId: isDirector ? "creative-director" : root.agent, icon: "brain", worker: director,
    label: named ? teamData.primaryAgentLabel(host, root.agent) : teamCards.tr(host, "team.graph.director", "Director"),
    phase: directorPhase(live, root.busy, director, workers),
    model: !isDirector ? root.model : teamData.sessionModel(session) || (director ? director.model : String(state.appliedModel || "")),
    variant: !isDirector ? root.variant : String(session.variant || "") || (director ? director.variant : String(state.resolvedDirectorVariant || ""))
  }, directorRuns);

  /** @param {string} key @param {string} roleId @param {string} label @param {string} icon @param {any[]} runs @param {string} kind */
  function addRole(key, roleId, label, icon, runs, kind) {
    var worker = latestRun(runs);
    add({
      key: key, kind: kind, roleId: roleId, label: label, icon: icon, worker: worker,
      phase: worker.phase, model: worker.model, variant: worker.variant
    }, runs);
  }

  var idleRoleCount = 0;
  ROLES.forEach(function (role) {
    var runs = byRole[role.id];
    if (!runs) { idleRoleCount += 1; return; }
    addRole(role.id, role.id, teamCards.tr(host, role.key, role.label), role.icon, runs, "role");
  });
  customOrder.forEach(function (bucket, index) {
    var runs = byRole[bucket], worker = latestRun(runs);
    var roleId = String(worker.roleId || "");
    addRole("custom-" + index, roleId, String(worker.label || roleId || teamCards.tr(host, "team.graph.custom", "Custom")), "flask", runs, "custom");
  });
  seats.forEach(function (/** @type {any} */ seat) {
    addRole("seat-" + seat.id, teamSeat.CREATIVE_LAB_SEAT_ID, teamSeat.seatMeta(host.t, seat).label, "flask", [seat], "seat");
  });

  (Array.isArray(state.roles) ? state.roles : []).forEach(function (/** @type {any} */ role) {
    var norm = normRole(role && (role.id || role.roleId || role.name));
    if (!norm || canonicalRole(norm) || DIRECTOR_ALIASES.indexOf(norm) >= 0 || teamSeat.isSeat(role.id)) return;
    if (!byRole["custom:" + norm]) idleRoleCount += 1;
  });

  return {
    nodes: nodes,
    edges: resolveEdges(nodes, owners),
    idleRoleCount: idleRoleCount,
    activeCount: workers.filter(function (/** @type {any} */ worker) { return worker.phase === "running"; }).length,
    empty: workers.length === 0
  };
}

module.exports = { buildRunGraph: buildRunGraph, relatedNodeIds: relatedNodeIds };
