"use strict";

// Per model + variant telemetry from reported worker and session figures.
// Unmeasured values stay null and read as "—"; nothing here ranks quality.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamData = require("./team-data.js");
var modelChart = require("./team-model-chart.js");

var tr = teamCards.tr;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };
// From this width a card puts the status beside the name instead of on the provider line.
var NARROW = 540;
// Below this width the four figures wrap onto two columns.
var FOUR_COLUMNS = 420;
var DASH = "—";

/** @param {any} value @returns {number | null} */
function measured(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/** @param {any} row @param {string} name @param {number | null} value */
function add(row, name, value) {
  if (value !== null) row[name] = (row[name] === null ? 0 : row[name]) + value;
}

/** @param {number[]} values @returns {number | null} */
function mean(values) {
  return values.length ? values.reduce(function (sum, value) { return sum + value; }, 0) / values.length : null;
}

/** @param {any} rawModel @param {any} [rawVariant] @returns {{ model: string, variant: string }} splits a `model#variant` id; a reported variant wins */
function splitModelVariant(rawModel, rawVariant) {
  var model = String(rawModel || "");
  var variant = String(rawVariant || "");
  var hash = model.indexOf("#");
  if (hash > 0) {
    variant = variant || model.slice(hash + 1).trim();
    model = model.slice(0, hash);
  }
  return { model: model, variant: variant };
}

var VARIANT_RANKS = ["low", "medium", "balanced", "high", "xhigh", "max"];

/** @param {string} variant lowercase @returns {number} */
function variantRank(variant) {
  if (variant === "" || variant === "default" || variant === "none") return 0;
  var index = VARIANT_RANKS.indexOf(variant);
  return index < 0 ? VARIANT_RANKS.length + 1 : index + 1;
}

/** @param {string} a @param {string} b @returns {number} */
function compareText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

/** @param {any} row @returns {number} running, then failed, then settled */
function tier(row) { return row.running > 0 ? 0 : row.failed > 0 ? 1 : 2; }

/** Status, model name, variant level, then worker rows before the session row. @param {any} a @param {any} b @returns {number} */
function compareRows(a, b) {
  var left = a.variant.toLowerCase(), right = b.variant.toLowerCase();
  return tier(a) - tier(b)
    || compareText(teamCards.shortModel(a.model).toLowerCase(), teamCards.shortModel(b.model).toLowerCase())
    // The same name from two providers must not interleave their variants.
    || compareText(a.model.toLowerCase(), b.model.toLowerCase())
    || variantRank(left) - variantRank(right)
    || compareText(left, right)
    || Number(a.session) - Number(b.session);
}

/**
 * One entry per model + variant over the merged worker rows, including the Creative Lab seats the
 * caller passes in, plus the root session; empty until something is measured.
 * The Worker status donut counts only production workers plus a busy root session, excluding `creative-lab-seat`.
 * @param {any} state
 * @param {{ id: string, busy: boolean, used: boolean }} [rootState]
 * @param {any[]} [workers] merged rows, the same input the donut filters
 * @returns {any[]}
 */
function aggregate(state, rootState, workers) {
  var root = rootState || teamData.rootStateOf({ state: state });
  var listed = false;
  /** @type {Record<string, any>} */
  var groups = Object.create(null);
  /** @type {any[]} */
  var out = [];
  /** @type {Record<string, boolean>} */
  var sessions = Object.create(null);
  /** @param {string} id @param {string} model @param {string} variant @param {boolean} session @returns {any} */
  function group(id, model, variant, session) {
    if (!groups[id]) {
      groups[id] = { id: id, model: model, variant: variant, session: session, runs: 0, running: 0, failed: 0, input: null, output: null, cacheRead: null, ttfts: [], speeds: [] };
      out.push(groups[id]);
    }
    return groups[id];
  }
  (workers || teamData.mergeWorkers(state)).forEach(function (/** @type {any} */ worker) {
    var figures = worker.raw || worker;
    if (root.id && (worker.id === root.id || worker.childSessionId === root.id)) listed = true;
    var used = splitModelVariant(worker.model, worker.variant);
    var row = group((used.model || "unknown") + "|" + used.variant, used.model, used.variant, false);
    row.runs += 1;
    if (/fail|error|interrupt/i.test(worker.status)) row.failed += 1;
    else if (!worker.endedAt && /running|active|working/i.test(worker.status)) row.running += 1;
    if (measured(figures.ttftMs) !== null) row.ttfts.push(figures.ttftMs);
    if (measured(figures.tps) !== null) row.speeds.push(figures.tps);
    // A reused child session reports cumulative tokens, so it counts once.
    var child = worker.childSessionId || worker.id;
    if (sessions[child]) return;
    sessions[child] = true;
    add(row, "input", measured(figures.inputTokens));
    add(row, "output", measured(figures.outputTokens));
    add(row, "cacheRead", measured(figures.cacheReadTokens));
  });
  var usage = state.usage || {};
  var spent = Boolean(usage.stepCount > 0 || (usage.inputTokens || 0) + (usage.outputTokens || 0) > 0);
  if (root.used || spent) {
    // Session totals can span model switches, so they are never merged into a worker row.
    var last = splitModelVariant(usage.lastModel);
    var own = group("session|" + (usage.lastModel || ""), last.model, last.variant, true);
    own.runs = root.used && !listed ? 1 : 0;
    if (own.runs && root.busy) own.running = 1;
    add(own, "input", measured(usage.inputTokens));
    add(own, "output", measured(usage.outputTokens));
    add(own, "cacheRead", measured(usage.cacheReadTokens));
    var ttft = measured(usage.avgTtftMs) || measured(usage.lastTtftMs);
    var tps = measured(usage.avgTps) || measured(usage.lastTps);
    if (ttft !== null) own.ttfts.push(ttft);
    if (tps !== null) own.speeds.push(tps);
  }
  out.forEach(function (row) {
    row.ttft = mean(row.ttfts);
    row.tps = mean(row.speeds);
  });
  var anything = out.some(function (row) {
    return (row.input !== null || row.output !== null || row.cacheRead !== null || row.ttft !== null || row.tps !== null);
  });
  return anything ? out.sort(compareRows) : [];
}

/** @param {any} host @param {any} row @param {string} model @returns {string} */
function labelOf(host, row, model) {
  var base = model || tr(host, "team.telemetry.unknownModel", "Unknown model");
  var name = row.variant ? base + " · " + row.variant : base;
  return row.session ? name + " · " + tr(host, "team.overview.thisSession", "This session") : name;
}

/** @param {any} host @param {any} row @returns {string} the display name, without the provider */
function nameOf(host, row) {
  return labelOf(host, row, teamCards.shortModel(row.model));
}

/** @param {any} host @param {any} row @returns {any} display strings */
function cells(host, row) {
  var status = [
    row.running ? tr(host, "team.models.running", "{{count}} running", { count: row.running }) : "",
    row.failed ? tr(host, "team.models.failed", "{{count}} failed", { count: row.failed }) : ""
  ].filter(Boolean).join(" · ");
  return {
    id: row.id,
    model: nameOf(host, row),
    runs: String(row.runs),
    input: teamCards.formatCharCount(row.input) || DASH,
    output: teamCards.formatCharCount(row.output) || DASH,
    ttft: teamCards.formatLatency(host, row.ttft) || DASH,
    tps: teamCards.formatTps(host, row.tps) || DASH,
    status: status || tr(host, "team.models.settled", "Finished")
  };
}

/** @param {any[]} rows @param {string} name @param {number} direction 1 keeps the highest, -1 the lowest @returns {any} */
function best(rows, name, direction) {
  var known = rows.filter(function (row) { return row[name] !== null; });
  if (known.length < 2) return null;
  return known.reduce(function (found, row) { return (row[name] - found[name]) * direction > 0 ? row : found; });
}

/** @param {any} host @param {any[]} rows @returns {any[]} */
function highlights(host, rows) {
  /** @type {any[]} */
  var out = [];
  var fast = best(rows, "ttft", -1), quick = best(rows, "tps", 1);
  /** @param {string} key @param {any} row @param {string} text */
  function line(key, row, text) {
    out.push(ui.text(text, { key: key, size: 11, color: "text-weak", wrap: true, w: "full", minW: 0, help: labelOf(host, row, row.model) }));
  }
  if (fast) line("team-models-fastest", fast, tr(host, "team.models.fastestTtft", "Latency measurement · fastest first token: {{model}} ({{value}})", { model: nameOf(host, fast), value: teamCards.formatLatency(host, fast.ttft) }));
  if (quick) line("team-models-quickest", quick, tr(host, "team.models.highestTps", "Speed measurement · highest output rate: {{model}} ({{value}})", { model: nameOf(host, quick), value: teamCards.formatTps(host, quick.tps) }));
  return out;
}

/** Pressing the selected model again returns the totals to all models. @param {any} host @param {string} id */
function toggle(host, id) {
  host.state.selectedTelemetryModel = host.state.selectedTelemetryModel === id ? "" : id;
  teamCards.safeFire(host);
}

/** @param {any} row @returns {number} input plus output, 0 when neither was measured */
function tokensOf(row) { return (row.input || 0) + (row.output || 0); }

/**
 * One basis for every bar: output rate against the fastest model, or the token share when no rate was measured.
 * @param {any[]} rows @returns {(row: any) => { percent: number, rate: boolean } | null}
 */
function shareOf(rows) {
  var fastest = Math.max.apply(null, rows.map(function (row) { return row.tps || 0; }).concat(0));
  var total = rows.reduce(function (sum, row) { return sum + tokensOf(row); }, 0);
  return function (row) {
    var part = fastest ? row.tps || 0 : tokensOf(row);
    return part ? { percent: Math.round(part / (fastest || total) * 100), rate: fastest > 0 } : null;
  };
}

/** @param {any} host @param {string} key @param {{ percent: number, rate: boolean }} share @returns {any[]} */
function shareNodes(host, key, share) {
  var args = { value: share.percent };
  var text = share.rate ? tr(host, "team.models.rateShare", "Output rate: {{value}}% of the fastest", args)
    : tr(host, "team.models.tokenShare", "Token share: {{value}}%", args);
  var bar = typeof ui.progressBar === "function"
    ? ui.progressBar({ key: key + "-bar", value: share.percent, max: 100, tone: "accent", h: 4, w: "full", minW: 0, label: text })
    : ui.row({ key: key + "-bar", w: "full", h: 4, minW: 0, clip: true, radius: 2, fill: "surface-1", label: text }, [
      ui.box({ key: key + "-bar-fill", grow: share.percent, h: 4, minW: 0, fill: "accent" }),
      ui.box({ key: key + "-bar-rest", grow: 100 - share.percent, h: 4, minW: 0 })
    ]);
  return [clippedText(key + "-share", text, { size: 10, color: "text-weak", help: text }, STACKED), bar];
}

/**
 * One pressable entry per model: name and run count, provider, four labelled figures and a proportional bar.
 * @param {any} host @param {any} row @param {string} key @param {number} width @param {(row: any) => any} share @returns {any}
 */
function modelCard(host, row, key, width, share) {
  var selected = host.state.selectedTelemetryModel === row.id;
  var shown = cells(host, row);
  var full = labelOf(host, row, row.model);
  var wide = width >= NARROW;
  var slash = row.model.indexOf("/");
  var origin = [slash > 0 ? row.model.slice(0, slash) : "", row.variant, wide ? "" : shown.status].filter(Boolean).join(" · ");
  var head = [clippedText(key + "-name", shown.model, { size: 12, weight: "semibold", color: "text-strong", help: full })];
  if (wide) head.push(ui.badge({ key: key + "-status", text: shown.status, variant: row.failed ? "danger" : row.running ? "accent" : "success", shrink: false }));
  head.push(ui.badge({
    key: key + "-runs", variant: "subtle", shrink: false,
    text: row.runs === 1 ? tr(host, "team.models.runOne", "1 run") : tr(host, "team.models.runsBadge", "{{count}} runs", { count: row.runs })
  }));
  var figures = [
    ["input", tr(host, "team.telemetry.input", "Input"), shown.input], ["output", tr(host, "team.telemetry.output", "Output"), shown.output],
    ["ttft", tr(host, "team.telemetry.ttft", "TTFT"), shown.ttft], ["tps", tr(host, "team.telemetry.tps", "TPS"), shown.tps]
  ].map(function (figure) {
    var id = key + "-" + figure[0];
    return ui.col({ key: id, gap: 1, w: "full", minW: 0, clip: true }, [
      ui.text(figure[1], { key: id + "-label", size: 10, color: "text-weak", truncate: true }),
      ui.text(figure[2], { key: id + "-value", size: 12, weight: "semibold", mono: true, color: "text-strong", truncate: true, help: figure[2] })
    ]);
  });
  var part = share(row);
  var children = [
    ui.row({ key: key + "-head", justify: "between", align: "center", gap: 8, w: "full", minW: 0 }, head),
    origin ? clippedText(key + "-subtitle", origin, { size: 11, color: "text-weak", help: origin }, STACKED) : null,
    ui.box({ key: key + "-kpis", cols: width < FOUR_COLUMNS ? 2 : 4, gap: 6, w: "full", minW: 0, clip: true }, figures)
  ].concat(part ? shareNodes(host, key, part) : []);
  return teamCards.miniCard(key, children, Object.assign({ gap: 3 }, pressProps(host, row, full, selected)));
}

/** @param {any} host @param {any} row @param {string} full @param {boolean} selected @returns {any} shared look of a pressable model entry */
function pressProps(host, row, full, selected) {
  return {
    fill: selected ? "surface-selected" : "surface-2", border: selected ? "accent" : "border-weak",
    role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: full, help: full,
    onPress: function () { toggle(host, row.id); }
  };
}

/** @param {any} host @param {any[]} rows @param {number} width @returns {any} */
function cardList(host, rows, width) {
  var share = shareOf(rows);
  return ui.col({ key: "team-models-list", gap: 6, w: "full", minW: 0, clip: true },
    rows.map(function (row, index) { return modelCard(host, row, "team-models-card-" + index, width, share); }));
}

/** @param {any} host @param {any[]} points @param {any[]} rows @param {number} width @returns {any} */
function scatter(host, points, rows, width) {
  var share = shareOf(rows);
  return modelChart.render(host, points, width, {
    labelOf: function (row) { return labelOf(host, row, row.model); },
    card: function (row) { return modelCard(host, row, "team-models-picked", width, share); }
  });
}

/** @param {any} host @param {any[]} rows @param {number} width @returns {any[]} */
function body(host, rows, width) {
  var points = rows.filter(function (row) { return row.ttft !== null && row.tps !== null; });
  var distinct = points.map(function (row) { return row.model; }).filter(function (model, index, all) { return all.indexOf(model) === index; });
  var canChart = distinct.length >= 2 && typeof ui.canvas === "function";
  var mode = canChart && host.state.teamModelView === "chart" ? "chart" : "table";
  return [
    canChart ? ui.segmented({
      key: "team-models-view", value: mode, showLabels: true,
      label: tr(host, "team.models.view", "Model view"),
      items: [
        { id: "table", label: tr(host, "team.models.table", "Table") },
        { id: "chart", label: tr(host, "team.models.chart", "Chart") }
      ],
      onChange: function (/** @type {any} */ event) {
        host.state.teamModelView = event && event.value === "chart" ? "chart" : "table";
        teamCards.safeFire(host);
      }
    }) : null,
    mode === "chart" ? scatter(host, points, rows, width) : cardList(host, rows, width)
  ].concat(highlights(host, rows));
}

/**
 * @param {any} host @param {any[]} rows from aggregate @param {number} width
 * @param {boolean} [expanded] open until the user closes it (two-column Overview)
 * @returns {any}
 */
function section(host, rows, width, expanded) {
  if (!rows.length) return null;
  var title = tr(host, "team.models.title", "Per-model telemetry");
  var render = function () { return body(host, rows, width); };
  if (expanded) {
    return teamCards.disclosureCard(host, host.state, {
      key: "team-models", sectionId: "models", icon: "brain", title: title, badgeText: String(rows.length), defaultOpen: true, renderBody: render
    });
  }
  return teamCards.drawer(host, { key: "team-models", sectionId: "models", icon: "brain", title: title, badge: String(rows.length), body: render });
}

module.exports = { aggregate: aggregate, section: section, nameOf: nameOf, labelOf: labelOf, mean: mean, toggle: toggle };
