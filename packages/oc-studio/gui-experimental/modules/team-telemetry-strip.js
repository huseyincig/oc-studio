"use strict";

// Overview cards for session usage, model fallback and campaign continuity.
// Each returns null unless the server reported something real.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var gantt = require("./team-trajectory-gantt.js");

var tr = teamCards.tr;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };

/** Data of a session that has not been refreshed yet is never shown. @param {any} host @param {string} name @returns {any} */
function reported(host, name) {
  var state = host && host.state;
  return state && state.refreshedAt > 0 ? state[name] || null : null;
}

/** @param {string} key @param {string} icon @param {string} title @param {any} [color] @returns {any} */
function heading(key, icon, title, color) {
  return ui.row({ key: key + "-head", gap: 6, align: "center", w: "full", minW: 0 }, [
    ui.icon(icon, { key: key + "-icon", size: 14, color: color }),
    clippedText(key + "-title", title, { size: 13, weight: "semibold", color: "text-strong", help: title })
  ]);
}

/** @param {string} key @param {string} value @param {any} [props] @returns {any} */
function line(key, value, props) {
  return clippedText(key, value, Object.assign({ size: 11, color: "text-weak", help: value }, props), STACKED);
}

/** @param {string} id @param {string} label @param {string} value @param {string} [help] @returns {any} */
function metric(id, label, value, help) {
  var key = "team-usage-" + id;
  var summary = label + ": " + (help || value);
  return teamCards.miniCard(key, [
    clippedText(key + "-label", label, { size: 10, color: "text-weak" }, STACKED),
    clippedText(key + "-value", value, { size: 13, weight: "semibold", mono: true, color: "text-strong" }, STACKED)
  ], { gap: 2, label: summary, help: summary });
}

/** @param {any} host @returns {any} */
function usageCard(host) {
  var usage = reported(host, "usage");
  if (!usage || !(usage.stepCount > 0 || usage.inputTokens + usage.outputTokens > 0)) return null;
  /** @param {number} value @returns {string} */
  function tokens(value) { return teamCards.formatCharCount(value) || "0"; }
  var children = [
    heading("team-usage", "brain", tr(host, "team.telemetry.title", "Model usage")),
    ui.box({ key: "team-usage-tokens", cols: 3, gap: 6, w: "full", minW: 0, clip: true }, [
      metric("input", tr(host, "team.telemetry.input", "Input"), tokens(usage.inputTokens)),
      metric("output", tr(host, "team.telemetry.output", "Output"), tokens(usage.outputTokens)),
      metric("cache", tr(host, "team.telemetry.cache", "Cache read"), tokens(usage.cacheReadTokens))
    ])
  ];
  var speed = [
    { id: "ttft", label: tr(host, "team.telemetry.ttft", "TTFT"), format: teamCards.formatLatency, last: usage.lastTtftMs, avg: usage.avgTtftMs },
    { id: "tps", label: tr(host, "team.telemetry.tps", "TPS"), format: teamCards.formatTps, last: usage.lastTps, avg: usage.avgTps }
  ].reduce(function (/** @type {any[]} */ list, item) {
    var value = item.format(host, item.last) || item.format(host, item.avg);
    var average = item.format(host, item.avg);
    if (value) list.push(metric(item.id, item.label, value, average ? value + " · " + tr(host, "team.telemetry.average", "average {{value}}", { value: average }) : value));
    return list;
  }, []);
  if (speed.length) children.push(ui.box({ key: "team-usage-speed", cols: speed.length, gap: 6, w: "full", minW: 0, clip: true }, speed));
  if (usage.lastModel) children.push(line("team-usage-model", usage.lastModel, { mono: true }));
  return teamCards.card("team-usage-card", children, { gap: 6 });
}

/** @param {any} host @param {string} key @param {any} entry reason and expiry @returns {any[]} */
function causeLines(host, key, entry) {
  var out = [];
  if (entry.reason) out.push(line(key + "-reason", tr(host, "team.fallback.reason", "Reason: {{reason}}", { reason: entry.reason })));
  if (entry.untilMs > 0) out.push(line(key + "-until", tr(host, "team.fallback.until", "Cooling down until {{time}}", { time: gantt.formatClock(entry.untilMs) })));
  return out;
}

/** @param {any} host @returns {any} */
function fallbackNotice(host) {
  var fallback = reported(host, "fallback");
  var cooling = (fallback && fallback.coolingModels) || [];
  if (!fallback || (fallback.active !== true && !cooling.length)) return null;
  /** @type {any[]} */
  var children = [heading("team-fallback", "warning", fallback.active === true
    ? tr(host, "team.fallback.activeTitle", "Fallback model in use")
    : tr(host, "team.fallback.coolingTitle", "Models cooling down"), "status-warning")];
  if (fallback.active === true) {
    if (fallback.primaryModel) children.push(line("team-fallback-primary", tr(host, "team.fallback.primary", "Primary: {{model}}", { model: fallback.primaryModel })));
    if (fallback.activeModel) children.push(line("team-fallback-active", tr(host, "team.fallback.current", "→ Now: {{model}}", { model: fallback.activeModel }), { color: "text-strong" }));
    children.push.apply(children, causeLines(host, "team-fallback", fallback));
  } else {
    cooling.forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
      var key = "team-cooling-" + index;
      children.push(line(key + "-model", entry.model, { color: "text-strong", mono: true }));
      children.push.apply(children, causeLines(host, key, entry));
    });
  }
  return teamCards.card("team-fallback-card", children, { gap: 4, border: "status-warning" });
}

/** @param {any} host @returns {any} */
function continuityBar(host) {
  var continuity = reported(host, "continuity");
  if (!continuity) return null;
  var failure = continuity.directorFailure;
  if (!(continuity.verifiedCount > 0 || continuity.interruptedCount > 0 || failure)) return null;
  /** @type {any[]} */
  var children = [heading("team-continuity", failure ? "warning" : "task", tr(host, "team.continuity.title", "Campaign continuity"), failure ? "status-danger" : undefined)];
  /** @type {any[]} */
  var counts = [];
  if (continuity.verifiedCount > 0) counts.push(ui.badge({
    key: "team-continuity-verified", variant: "success",
    text: tr(host, "team.continuity.verified", "{{count}} verified", { count: continuity.verifiedCount })
  }));
  if (continuity.interruptedCount > 0) counts.push(ui.badge({
    key: "team-continuity-interrupted", variant: "warning",
    text: tr(host, "team.continuity.interrupted", "{{count}} interrupted", { count: continuity.interruptedCount })
  }));
  if (counts.length) children.push(ui.row({ key: "team-continuity-counts", gap: 4, wrap: true, w: "full", minW: 0 }, counts));
  if (failure) {
    children.push(ui.text(tr(host, "team.continuity.directorFailed", "The Creative Director stopped with an error"), {
      key: "team-continuity-failure-title", size: 12, weight: "medium", color: "status-danger", w: "full", minW: 0
    }));
    children.push(ui.text(failure.summary, { key: "team-continuity-failure-summary", size: 11, color: "text-strong", selectable: true, w: "full", minW: 0 }));
    if (failure.activeWorkerCount > 0) {
      children.push(ui.text(tr(host, "team.continuity.protected", "Background workers running at that time: {{count}}. This failure did not stop them.", { count: failure.activeWorkerCount }), {
        key: "team-continuity-workers", size: 11, color: "text-weak", w: "full", minW: 0
      }));
    }
  }
  return teamCards.card("team-continuity-card", children, { gap: 4, border: failure ? "status-danger" : "border-weak" });
}

module.exports = { usageCard: usageCard, fallbackNotice: fallbackNotice, continuityBar: continuityBar };
