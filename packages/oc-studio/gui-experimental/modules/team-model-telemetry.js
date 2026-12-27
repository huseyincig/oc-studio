"use strict";

// Per model + variant telemetry from reported worker and session figures.
// Unmeasured values stay null and read as "—"; nothing here ranks quality.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamData = require("./team-data.js");

var tr = teamCards.tr;
var clippedText = teamCards.clippedText;
var STACKED = { grow: 0, w: "full" };
// Below this the fixed columns (398px with padding and gaps) squeeze the model name.
var NARROW = 540;
var CHART_H = 180;
var PAD = 16;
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

/**
 * One entry per model + variant over the merged worker rows, including measured live Creative Lab
 * seats in `workerDetails`, plus the root session; empty until something is measured.
 * The Worker status donut counts only production workers plus the root session, excluding `creative-lab-seat`.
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
    var row = group((worker.model || "unknown") + "|" + (worker.variant || ""), worker.model || "", worker.variant || "", false);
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
  if (root.used || usage.lastModel) {
    // Session totals can span model switches, so they are never merged into a worker row.
    var own = group("session|" + (usage.lastModel || ""), usage.lastModel || "", "", true);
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
    return !row.session && (row.input !== null || row.output !== null || row.cacheRead !== null || row.ttft !== null || row.tps !== null);
  });
  return anything ? out : [];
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

/** @param {any} host @param {any} row @param {string} key @returns {any} */
function modelCard(host, row, key) {
  var selected = host.state.selectedTelemetryModel === row.id;
  var shown = cells(host, row);
  var lines = [
    tr(host, "team.models.runs", "Runs") + " " + shown.runs + " · " + tr(host, "team.telemetry.input", "Input") + " " + shown.input +
      " · " + tr(host, "team.telemetry.output", "Output") + " " + shown.output,
    tr(host, "team.telemetry.ttft", "TTFT") + " " + shown.ttft + " · " + tr(host, "team.telemetry.tps", "TPS") + " " + shown.tps,
    shown.status
  ];
  var full = labelOf(host, row, row.model);
  return teamCards.miniCard(key, [
    clippedText(key + "-name", shown.model, { size: 12, weight: "semibold", color: "text-strong", help: full }, STACKED)
  ].concat(lines.map(function (text, index) {
    return clippedText(key + "-line-" + index, text, { size: 11, mono: true, color: "text-weak", help: text }, STACKED);
  })), Object.assign({ gap: 2 }, pressProps(host, row, full, selected)));
}

/** @param {any} host @param {any} row @param {string} full @param {boolean} selected @returns {any} shared look of a pressable model entry */
function pressProps(host, row, full, selected) {
  return {
    fill: selected ? "surface-selected" : "surface-2", border: selected ? "accent" : "border-weak",
    role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: full, help: full,
    onPress: function () { toggle(host, row.id); }
  };
}

// Numeric columns stay fixed so the model name takes all remaining width.
var COLUMNS = [
  { id: "runs", key: "team.models.runs", title: "Runs", w: 50 },
  { id: "input", key: "team.telemetry.input", title: "Input", w: 48 },
  { id: "output", key: "team.telemetry.output", title: "Output", w: 48 },
  { id: "ttft", key: "team.telemetry.ttft", title: "TTFT", w: 48 },
  { id: "tps", key: "team.telemetry.tps", title: "TPS", w: 72 },
  { id: "status", key: "team.models.status", title: "Status", w: 80 }
];

/** @param {string} key @param {string} model @param {any} modelProps @param {(column: any) => string} value @param {any} textProps @returns {any[]} */
function rowCells(key, model, modelProps, value, textProps) {
  return [ui.box({ key: key + "-model-box", grow: 1, shrink: true, minW: 0, clip: true }, [
    // No `w: "full"`: in a Rune row it takes the whole width and pushes the other cells off.
    ui.text(model, Object.assign({ key: key + "-model", truncate: true }, modelProps))
  ])].concat(COLUMNS.map(function (column) {
    var text = value(column);
    return ui.box({ key: key + "-" + column.id + "-box", grow: 0, shrink: false, w: column.w, minW: 0, clip: true }, [
      ui.text(text, Object.assign({ key: key + "-" + column.id, truncate: true, help: text }, textProps))
    ]);
  }));
}

/** @param {any} host @param {any[]} rows @param {number} width @returns {any} */
function table(host, rows, width) {
  if (width < NARROW) {
    return ui.col({ key: "team-models-list", gap: 6, w: "full", minW: 0, clip: true },
      rows.map(function (row, index) { return modelCard(host, row, "team-models-card-" + index); }));
  }
  // Own rows rather than `ui.table`, which truncates the name and has no per-row hover or tooltip.
  var head = ui.row({ key: "team-models-head", gap: 6, px: 8, align: "center", w: "full", minW: 0 },
    rowCells("team-models-head", tr(host, "team.models.model", "Model / variant"), { size: 11, color: "text-weak" },
      function (column) { return tr(host, column.key, column.title); }, { size: 11, color: "text-weak" }));
  return ui.col({ key: "team-models-table", gap: 4, w: "full", minW: 0, clip: true, label: tr(host, "team.models.title", "Per-model telemetry") },
    [head].concat(rows.map(function (row, index) {
      var key = "team-models-row-" + index;
      var shown = cells(host, row);
      var selected = host.state.selectedTelemetryModel === row.id;
      return ui.row(Object.assign({ key: key, gap: 6, px: 8, py: 6, radius: 8, align: "center", w: "full", minW: 0, clip: true },
        pressProps(host, row, labelOf(host, row, row.model), selected)),
      rowCells(key, shown.model, { size: 11, weight: "medium", color: "text-strong" },
        function (column) { return /** @type {any} */ (shown)[column.id]; }, { size: 11, mono: true }));
    })));
}

/** @param {any[]} points @returns {any[]} points no other point beats on both speed and first token, by speed */
function frontier(points) {
  return points.filter(function (point) {
    return !points.some(function (other) {
      return other.tps >= point.tps && other.ttft <= point.ttft && (other.tps > point.tps || other.ttft < point.ttft);
    });
  }).sort(function (a, b) { return a.tps - b.tps; });
}

/** @param {any} host @param {any[]} points @param {number} width @returns {any} speed scatter with the picked model below */
function chart(host, points, width) {
  var state = host.state;
  var w = Math.max(160, Math.min(560, Math.floor(width - 44))), h = CHART_H;
  var maxTps = Math.max.apply(null, points.map(function (p) { return p.tps; })) * 1.1;
  var maxTtft = Math.max.apply(null, points.map(function (p) { return p.ttft; })) * 1.1;
  var picked = points.filter(function (p) { return p.id === state.teamModelPick; })[0] || points[0];
  /** @param {any} p @returns {number[]} */
  function at(p) { return [PAD + (p.tps / maxTps) * (w - 2 * PAD), h - PAD - (p.ttft / maxTtft) * (h - 2 * PAD)]; }
  var front = frontier(points);
  /** @type {any[]} */
  var shapes = [
    { kind: "line", from: [PAD, h - PAD], to: [w - PAD, h - PAD], color: "border-base", width: 1 },
    { kind: "line", from: [PAD, PAD], to: [PAD, h - PAD], color: "border-base", width: 1 }
  ];
  for (var i = 1; i < front.length; i += 1) shapes.push({ kind: "line", from: at(front[i - 1]), to: at(front[i]), color: "accent", width: 1.5, dash: [4, 3] });
  var markers = points.map(function (p, index) {
    var spot = at(p), onFront = front.indexOf(p) >= 0;
    var label = labelOf(host, p, p.model) + " · " + teamCards.formatLatency(host, p.ttft) + " · " + teamCards.formatTps(host, p.tps);
    // Frontier markers are round and filled, the others square and hollow.
    return ui.box({
      key: "team-models-marker-" + index, pin: { left: spot[0] - 8, top: spot[1] - 8 }, w: 16, h: 16, radius: onFront ? 8 : 3,
      fill: onFront ? "accent" : "surface-2", border: p === picked ? "text-strong" : "accent",
      focusable: true, role: "button", cursor: "pointer", label: label, help: label,
      onPress: function () { state.teamModelPick = p.id; teamCards.safeFire(host); }
    });
  });
  var canvas = ui.canvas(/** @type {any} */ ({
    key: "team-models-canvas", pin: { left: 0, top: 0 }, w: w, h: h, viewBox: [w, h], shapes: shapes,
    label: tr(host, "team.models.chartLabel", "Speed scatter: output rate against first-token time")
  }));
  return ui.col({ key: "team-models-chart", gap: 4, w: "full", minW: 0, clip: true }, [
    ui.text("↑ " + tr(host, "team.telemetry.ttft", "TTFT") + " · " + tr(host, "team.telemetry.tps", "TPS") + " →", { key: "team-models-axes", size: 10, color: "text-weak" }),
    ui.box({ key: "team-models-plot", w: w, h: h, minW: 0, clip: true }, [canvas].concat(markers)),
    ui.text(tr(host, "team.models.frontier", "Dashed line: speed frontier (lower first-token time, higher rate). Not a quality ranking."), { key: "team-models-frontier", size: 10, color: "text-weak", wrap: true, w: "full", minW: 0 }),
    modelCard(host, picked, "team-models-picked")
  ]);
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
    mode === "chart" ? chart(host, points, width) : table(host, rows, width)
  ].concat(highlights(host, rows));
}

/** @param {any} host @param {any[]} rows from aggregate @param {number} width @returns {any} */
function section(host, rows, width) {
  if (!rows.length) return null;
  return teamCards.drawer(host, {
    key: "team-models", sectionId: "models", icon: "brain", title: tr(host, "team.models.title", "Per-model telemetry"),
    badge: String(rows.length), body: function () { return body(host, rows, width); }
  });
}

module.exports = { aggregate: aggregate, section: section, nameOf: nameOf, labelOf: labelOf, mean: mean, toggle: toggle };
