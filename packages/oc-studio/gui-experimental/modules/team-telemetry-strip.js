"use strict";

// Overview cards for session usage, model fallback and campaign continuity.
// Each returns null unless the server reported something real.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var gantt = require("./team-trajectory-gantt.js");
var models = require("./team-model-telemetry.js");
var studioUi = require("../shell/studio-ui.js");
var helpers = require("../rpc-helpers.js");

var tr = teamCards.tr;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };

/** Data of a session that has not been refreshed yet is never shown. @param {any} host @param {string} name @returns {any} */
function reported(host, name) {
  var state = host && host.state;
  return state && state.refreshedAt > 0 ? state[name] || null : null;
}

/** @param {string} key @param {any} icon @param {string} title @param {any} [color] @param {any} [extra] @returns {any} */
function heading(key, icon, title, color, extra) {
  return ui.row({ key: key + "-head", gap: 6, align: "center", w: "full", minW: 0 }, [
    ui.icon(icon, { key: key + "-icon", size: 14, color: color }),
    clippedText(key + "-title", title, { size: 13, weight: "semibold", color: "text-strong", help: title }),
    extra || null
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

/** @param {any} value @returns {string} "—" when unreported */
function tokens(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return teamCards.formatCharCount(value) || "0";
}

/** @param {any[]} rows @param {string} name @returns {number | null} */
function total(rows, name) {
  var known = rows.filter(function (row) { return row[name] !== null; });
  return known.length ? known.reduce(function (sum, row) { return sum + row[name]; }, 0) : null;
}

/** @param {any[]} rows @param {string} name @returns {number | null} */
function average(rows, name) {
  return models.mean(rows.map(function (row) { return row[name]; }).filter(function (value) { return value !== null; }));
}

/**
 * The figures behind the five boxes: the picked model, all models, or the session totals without model rows.
 * @param {any} usage @param {any[]} rows @param {any} picked @returns {any}
 */
function figures(usage, rows, picked) {
  if (picked) return { input: picked.input, output: picked.output, cache: picked.cacheRead, ttft: picked.ttft, tps: picked.tps };
  if (!rows.length) {
    return {
      input: usage.inputTokens, output: usage.outputTokens, cache: usage.cacheReadTokens,
      ttft: usage.lastTtftMs || usage.avgTtftMs, tps: usage.lastTps || usage.avgTps, avgTtft: usage.avgTtftMs, avgTps: usage.avgTps
    };
  }
  var cache = total(rows, "cacheRead"), ttft = average(rows, "ttft"), tps = average(rows, "tps");
  return {
    input: total(rows, "input"), output: total(rows, "output"), cache: cache === null ? usage.cacheReadTokens : cache,
    ttft: ttft, tps: tps, avgTtft: ttft, avgTps: tps
  };
}

/** @param {any} host @param {any} usage @param {any[]} rows @param {number} width @returns {any[]} */
function sessionMetrics(host, usage, rows, width) {
  var picked = rows.filter(function (row) { return row.id === host.state.selectedTelemetryModel; })[0] || null;
  var shown = figures(usage, rows, picked);
  var values = [shown.input, shown.output, shown.cache].map(tokens);
  var cols = width < 340 || values.some(function (value) { return value.length > 7; }) ? 2 : 3;
  var tiles = [
    metric("input", tr(host, "team.telemetry.input", "Input"), values[0]),
    metric("output", tr(host, "team.telemetry.output", "Output"), values[1]),
    metric("cache", tr(host, "team.telemetry.cache", "Cache read"), values[2])
  ];
  var out = [ui.box({ key: "team-usage-tokens", cols: cols, gap: 6, w: "full", minW: 0, clip: true }, tiles.slice(0, cols))];
  var speed = [
    { id: "ttft", label: tr(host, "team.telemetry.ttft", "TTFT"), format: teamCards.formatLatency, value: shown.ttft, avg: shown.avgTtft },
    { id: "tps", label: tr(host, "team.telemetry.tps", "TPS"), format: teamCards.formatTps, value: shown.tps, avg: shown.avgTps }
  ].reduce(function (/** @type {any[]} */ list, item) {
    var value = item.format(host, item.value) || (picked ? "—" : "");
    var mean = item.format(host, item.avg);
    var note = mean ? tr(host, "team.telemetry.average", "average {{value}}", { value: mean }) : "";
    if (value) list.push(metric(item.id, item.label, value, !note ? value : mean === value ? note : value + " · " + note));
    return list;
  }, []);
  if (speed.length) out.push(ui.box({ key: "team-usage-speed", cols: speed.length, gap: 6, w: "full", minW: 0, clip: true }, speed));
  // A third tile in two columns would leave half a row empty, so it closes the grid full width.
  out.push.apply(out, tiles.slice(cols));
  if (picked) out.push(pickedLine(host, picked));
  else if (rows.length) out.push(line("team-usage-model", tr(host, "team.telemetry.allModels", "All models ({{count}})", { count: rows.length })));
  else if (usage.lastModel) out.push(line("team-usage-model", usage.lastModel, { mono: true }));
  return out;
}

/** @param {any} host @param {any} picked model row @returns {any} its name with the control that clears the pick */
function pickedLine(host, picked) {
  var name = models.nameOf(host, picked);
  var clear = tr(host, "team.telemetry.clearModel", "Show all models");
  return ui.row({ key: "team-usage-picked", gap: 4, align: "center", w: "full", minW: 0, clip: true }, [
    clippedText("team-usage-model", name, { size: 11, mono: true, color: "text-strong", help: models.labelOf(host, picked, picked.model) }),
    ui.button({
      key: "team-usage-model-clear", icon: "close", label: clear, help: clear, size: "small", variant: "ghost", shrink: false,
      onPress: function () { models.toggle(host, picked.id); }
    })
  ]);
}

/** @param {any} host @param {any} [layout] @param {any} [root] @param {any[]} [workers] @param {boolean} [expanded] @returns {any} */
function usageCard(host, layout, root, workers, expanded) {
  var state = host && host.state;
  if (!state || !(state.refreshedAt > 0)) return null;
  var usage = state.usage;
  var spent = Boolean(usage && (usage.stepCount > 0 || (usage.inputTokens || 0) + (usage.outputTokens || 0) > 0));
  var rows = models.aggregate(state, root, workers);
  if (!spent && !rows.length) return null;
  var width = (layout && (layout.contentWidth || layout.width)) || 360;
  var children = [heading("team-usage", "brain", tr(host, "team.telemetry.title", "Model usage"))];
  children.push.apply(children, sessionMetrics(host, usage || {}, rows, width));
  children.push(models.section(host, rows, width, expanded));
  return teamCards.card("team-usage-card", children, { gap: 6 });
}

/** Cooldown countdown; the bar is drawn only when the trip time is known. @param {any} host @param {string} key @param {any} entry @returns {any[]} */
function cooldownLines(host, key, entry) {
  var now = Date.now();
  /** @type {any[]} */
  var out = [];
  if (entry.reason) out.push(line(key + "-reason", tr(host, "team.fallback.reason", "Reason: {{reason}}", { reason: entry.reason })));
  if (!(entry.untilMs > now)) return out;
  var text = tr(host, "team.fallback.left", "{{time}} left", { time: teamCards.formatRemaining(host, entry.untilMs - now) });
  var clock = tr(host, "team.fallback.until", "Cooling down until {{time}}", { time: gantt.formatClock(entry.untilMs) });
  out.push(line(key + "-until", text, { help: clock }));
  if (entry.trippedAtMs < entry.untilMs && typeof ui.progressBar === "function") {
    out.push(ui.progressBar({
      key: key + "-bar", max: 100, value: Math.min(100, Math.round((entry.untilMs - now) / (entry.untilMs - entry.trippedAtMs) * 100)),
      tone: "warning", height: 3, w: "full", minW: 0, label: text
    }));
  }
  return out;
}

/** @param {any} host @param {any} entry @param {number} index @returns {any[]} one session's primary → fallback switch */
function switchLines(host, entry, index) {
  var key = "team-switch-" + index;
  var role = entry.agent ? teamSeat.roleLabel(host.t, entry.agent) || entry.agent : "";
  var route = (entry.primaryModel || "—") + " → " + (entry.activeModel || "—");
  /** @type {any[]} */
  var out = [];
  if (role) out.push(line(key + "-agent", role, { weight: "medium", color: "text-strong" }));
  out.push(line(key + "-route", route, { color: "text-strong", mono: true }));
  if (entry.reason) out.push(line(key + "-reason", tr(host, "team.fallback.reason", "Reason: {{reason}}", { reason: entry.reason })));
  if (entry.untilMs > Date.now()) out.push(line(key + "-until", tr(host, "team.fallback.left", "{{time}} left", { time: teamCards.formatRemaining(host, entry.untilMs - Date.now()) })));
  return out;
}

/** @param {any} host @param {any} [layout] @returns {any} hidden while every model is healthy */
function fallbackNotice(host, layout) {
  var fallback = reported(host, "fallback");
  if (!fallback) return null;
  var now = Date.now();
  var cooling = (fallback.coolingModels || []).filter(function (/** @type {any} */ entry) { return entry.untilMs > now; });
  var switches = (fallback.fallbacks || []).filter(function (/** @type {any} */ entry) { return !(entry.untilMs <= now); });
  if (fallback.active !== true && !cooling.length) return null;
  // Quota and credential trips do not clear by themselves, so they rank worst.
  var severe = [fallback].concat(cooling, switches).some(function (/** @type {any} */ entry) { return /quota|auth|billing|credit/i.test(entry.reason || ""); });
  var worst = severe ? tr(host, "team.fallback.severe", "Quota or access problem") : tr(host, "team.fallback.temporary", "Temporary provider limit");
  /** @type {any[]} */
  var children = [heading("team-fallback", "warning", fallback.active === true
    ? tr(host, "team.fallback.activeTitle", "Fallback model in use")
    : tr(host, "team.fallback.coolingTitle", "Models cooling down"), "status-warning",
  ui.box({ key: "team-fallback-dot", w: 8, h: 8, radius: 4, shrink: false, fill: severe ? "status-danger" : "status-warning", label: worst, help: worst }))];
  if (fallback.active === true && switches.length > 1) {
    switches.forEach(function (/** @type {any} */ entry, /** @type {number} */ index) { children.push.apply(children, switchLines(host, entry, index)); });
  } else if (fallback.active === true) {
    var covered = cooling.filter(function (/** @type {any} */ entry) { return entry.model === fallback.primaryModel; })[0];
    var until = (covered || fallback).untilMs;
    var stacked = studioUi.usableWidth(layout) < 440;
    [
      ["primary", tr(host, "team.fallback.primaryLabel", "Primary"), fallback.primaryModel],
      ["active", tr(host, "team.fallback.nowLabel", "Now"), fallback.activeModel],
      ["cooldown", tr(host, "team.fallback.untilLabel", "Cooldown until"), until > now ? gantt.formatClock(until) : ""]
    ].forEach(function (row) {
      if (row[2]) children.push(studioUi.kvRow("team-fallback-" + row[0], row[1], row[2], { stacked: stacked, mono: true, selectable: true }));
    });
    // A matching cooldown row below already counts down with its bar.
    children.push.apply(children, cooldownLines(host, "team-fallback", covered ? { reason: fallback.reason } : fallback));
  }
  cooling.forEach(function (/** @type {any} */ entry, /** @type {number} */ index) {
    var key = "team-cooling-" + index;
    children.push(line(key + "-model", entry.model, { color: "text-strong", mono: true }));
    children.push.apply(children, cooldownLines(host, key, entry));
  });
  return teamCards.card("team-fallback-card", children, { gap: 4, border: "status-warning" });
}

/** @param {any} host @param {string} path @returns {void} */
function preview(host, path) {
  if (typeof host.requestOpen !== "function") return;
  Promise.resolve(host.requestOpen({ sessionId: String(host.state.sessionId || ""), path: path, mode: "studio" }))
    .catch(function () { /* the host reports failed opens */ });
}

var VERDICTS = /** @type {Record<string, string[]>} */ ({
  pass: ["assets.qaPass", "QA Pass"], fail: ["assets.qaFail", "QA Failed"], incomplete: ["assets.qaIncomplete", "QA Incomplete"]
});

/**
 * What the loaded QA proofs say about a delivered file: its own row wins over report listings.
 * @param {any} host @param {string} path @returns {{ hashStatus: string, verdict: string }} hashStatus "" without a hash proof
 */
function proofOf(host, path) {
  var assets = host.state.assets || [];
  var own = assets.filter(function (/** @type {any} */ asset) { return asset && asset.path === path && asset.qa; })[0];
  if (own && (own.qa.stale || own.qa.hashStatus === "stale")) return { hashStatus: "stale", verdict: "" };
  if (own && own.qa.verdictIssue) return { hashStatus: own.qa.hashStatus === "verified" ? "verified" : "", verdict: "unclear" };
  if (own && own.qa.hashStatus === "verified") return { hashStatus: "verified", verdict: own.qa.verdict || "" };
  var proof = { hashStatus: "", verdict: "" };
  assets.forEach(function (/** @type {any} */ asset) {
    var qa = asset && asset.qa;
    if (!qa || proof.hashStatus) return;
    var root = helpers.projectRootOfPath(qa.reportPath || asset.path || "");
    var file = qa.files.filter(function (/** @type {any} */ entry) { return entry.path === path || root + entry.path === path; })[0];
    if (!file) return;
    if (file.hashStatus === "changed" || file.hashStatus === "missing" || qa.outdated) proof = { hashStatus: "stale", verdict: "" };
    else if (file.hashStatus === "match") proof = { hashStatus: "verified", verdict: file.verdictIssue ? "unclear" : file.verdict || qa.verdict || "" };
  });
  return proof;
}

/** @param {any} host @param {string} path @returns {string} */
function proofLabel(host, path) {
  var proof = proofOf(host, path);
  if (proof.hashStatus === "stale") return tr(host, "assets.qaStale", "Stale");
  if (proof.verdict === "unclear") return tr(host, "assets.qaUnclear", "QA unclear");
  if (proof.hashStatus !== "verified") return tr(host, "assets.qaDelivered", "Delivered");
  var verdict = VERDICTS[proof.verdict];
  return tr(host, "assets.qaIntegrity", "Integrity ✓") + (verdict ? " · " + tr(host, verdict[0], verdict[1]) : "");
}

/** @param {any} host @param {any} item @param {number} index @returns {any} */
function deliverableRow(host, item, index) {
  var key = "team-continuity-file-" + index;
  var proof = proofLabel(host, item.path);
  return ui.col({
    key: key, gap: 1, w: "full", minW: 0, clip: true, pad: 4, radius: 6, focusable: true, role: "button", cursor: "pointer",
    hover: "surface-hover", label: item.path + " · " + proof, onPress: function () { preview(host, item.path); }
  }, [
    line(key + "-path", item.path, { mono: true, color: "text-strong" }),
    line(key + "-proof", proof)
  ]);
}

/**
 * Inspect needs a listed worker row for the campaign session; Open Session needs only its id.
 * @param {any} host @param {string} key @param {string} childId @returns {any}
 */
function workerActions(host, key, childId) {
  if (!childId) return null;
  var match = teamCards.mergeWorkers(host.state, host, String(host.state.sessionId || "")).filter(function (/** @type {any} */ row) {
    return row.childSessionId === childId || row.id === childId;
  })[0];
  return ui.row({ key: key + "-actions", gap: 4, wrap: true, w: "full", minW: 0 }, [
    match ? ui.button({
      key: key + "-inspect", text: tr(host, "team.graph.inspect", "Inspect"), icon: "eye", size: "small", variant: "ghost",
      onPress: function () { host.state.teamSelection = { kind: "worker", id: match.id }; teamCards.safeFire(host); }
    }) : null,
    ui.button({
      key: key + "-session", text: tr(host, "team.inspector.openSession", "Open Session"), icon: "branch", size: "small", variant: "ghost",
      onPress: function () { teamCards.openSubagent(host, childId); }
    })
  ]);
}

/** @param {any} host @param {string} kind @param {string} title @param {any[]} workers @returns {any[]} */
function workerList(host, kind, title, workers) {
  if (!workers.length) return [];
  var head = ui.row({ key: "team-continuity-" + kind + "-head", gap: 6, align: "center", w: "full", minW: 0 }, [
    clippedText("team-continuity-" + kind + "-title", title, { size: 11, weight: "semibold", color: "text-strong", help: title }),
    ui.badge({ key: "team-continuity-" + kind + "-count", text: String(workers.length), variant: kind === "stopped" ? "warning" : "success", shrink: false })
  ]);
  var rows = workers.map(function (worker, index) {
    var key = "team-continuity-" + kind + "-" + index;
    var role = teamSeat.roleLabel(host.t, worker.agent) || worker.agent || "—";
    return ui.col({ key: key, gap: 2, w: "full", minW: 0, clip: true }, [
      line(key + "-role", role, { color: "text-strong" }),
      worker.reason ? ui.text(worker.reason, { key: key + "-reason", size: 11, color: "text-weak", wrap: true, w: "full", minW: 0 }) : null,
      worker.producedFiles.length ? ui.row({ key: key + "-files", gap: 4, wrap: true, w: "full", minW: 0 }, worker.producedFiles.map(function (/** @type {string} */ path, /** @type {number} */ at) {
        return ui.button({
          key: key + "-file-" + at, text: teamCards.capText(path.split("/").pop(), 24), label: path, help: path,
          icon: "eye", size: "small", variant: "ghost", onPress: function () { preview(host, path); }
        });
      })) : null,
      workerActions(host, key, worker.childSessionID)
    ]);
  });
  return [teamCards.miniCard("team-continuity-" + kind, [head].concat(rows), { gap: 6 })];
}

/** @param {any} host @param {any} continuity @returns {any[]} */
function drawerBody(host, continuity) {
  /** @type {any[]} */
  var out = [];
  var reconciled = Date.parse(continuity.reconciledAt || "");
  if (Number.isFinite(reconciled)) out.push(line("team-continuity-reconciled", tr(host, "team.continuity.reconciled", "Reconciled at {{time}}", { time: gantt.formatClock(reconciled) })));
  var delivered = continuity.verifiedDeliverables || [];
  if (delivered.length) {
    out.push(line("team-continuity-files-title", tr(host, "team.continuity.deliverables", "Delivered files"), { weight: "semibold", color: "text-strong" }));
    out.push(ui.text(tr(host, "team.continuity.integrityNote", "Delivered means the file was handed over. Only Integrity ✓ means it matches its recorded hash; neither is a QA pass."), { key: "team-continuity-integrity-note", size: 10, color: "text-weak", wrap: true, w: "full", minW: 0 }));
    delivered.forEach(function (/** @type {any} */ item, /** @type {number} */ index) { out.push(deliverableRow(host, item, index)); });
  }
  return out.concat(
    workerList(host, "stopped", tr(host, "team.continuity.interruptedList", "Interrupted workers"), continuity.interruptedWorkers || []),
    workerList(host, "finished", tr(host, "team.continuity.completedList", "Finished while disconnected"), continuity.completedWorkers || [])
  );
}

/** A failure or interruption leads the Overview; delivered history does not. @param {any} host @returns {boolean} */
function isContinuityUrgent(host) {
  var continuity = reported(host, "continuity");
  if (!continuity) return false;
  return Boolean(continuity.directorFailure || continuity.interruptedCount > 0 ||
    (Array.isArray(continuity.interruptedWorkers) && continuity.interruptedWorkers.length > 0));
}

/** @param {any} host @returns {any} */
function continuityBar(host) {
  var continuity = reported(host, "continuity");
  if (!continuity) return null;
  var failure = continuity.directorFailure;
  var listed = Boolean(continuity.verifiedDeliverables || continuity.interruptedWorkers || continuity.completedWorkers);
  if (!(continuity.verifiedCount > 0 || continuity.interruptedCount > 0 || failure || listed)) return null;
  /** @type {any[]} */
  var children = [heading("team-continuity", failure ? "warning" : "task", tr(host, "team.continuity.title", "Campaign continuity"), failure ? "status-danger" : undefined)];
  /** @type {any[]} */
  var counts = [];
  if (continuity.verifiedCount > 0) counts.push(ui.badge({
    key: "team-continuity-verified", variant: "success",
    text: tr(host, "team.continuity.verified", "{{count}} delivered", { count: continuity.verifiedCount })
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
  if (listed || continuity.reconciledAt) {
    children.push(teamCards.drawer(host, {
      key: "team-continuity-drawer", sectionId: "continuity", icon: "task", title: tr(host, "team.continuity.details", "Recovery details"),
      body: function () { return drawerBody(host, continuity); }
    }));
  }
  return teamCards.card("team-continuity-card", children, { gap: 4, border: failure ? "status-danger" : "border-weak" });
}

module.exports = { usageCard: usageCard, fallbackNotice: fallbackNotice, continuityBar: continuityBar, isContinuityUrgent: isContinuityUrgent, proofOf: proofOf, proofLabel: proofLabel };
