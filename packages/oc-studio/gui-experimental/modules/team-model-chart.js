"use strict";

// Speed scatter of the per-model telemetry: measured output rate against
// first-token time, with numeric axes and short point names.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");

var tr = teamCards.tr;
var CHART_H = 200;
var LEFT = 44;
var RIGHT = 10;
var TOP = 12;
var BOTTOM = 20;
var TICKS = 4;
var LABEL_H = 13;
var LABEL_CHARS = 14;
var NICE = [1, 1.2, 1.4, 1.5, 2, 2.5, 3, 3.5, 4, 5, 5.5, 6, 7, 8, 10];
var GENERIC = /^(flash|pro|mini|max|turbo|lite|preview|latest|instruct|chat)$/i;

/** @param {number} max @returns {number} a readable step so that TICKS steps cover `max` */
function niceStep(max) {
  var raw = max / TICKS, unit = Math.pow(10, Math.floor(Math.log10(raw)));
  return (NICE.filter(function (step) { return step * unit >= raw; })[0] || 10) * unit;
}

/** @param {string} model @returns {string} the last distinctive word of a model id, "" without one */
function keyWord(model) {
  var words = teamCards.shortModel(model).split(/[-_ ]/).filter(function (word) { return word && !/^v?\d/i.test(word) && !GENERIC.test(word); });
  var word = words[words.length - 1] || "";
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** Short names that stay distinct; a clash falls back to the model id and variant. @param {any[]} points @returns {string[]} */
function shortNames(points) {
  var words = points.map(function (point) { return keyWord(point.model); });
  return points.map(function (point, index) {
    var word = words[index];
    var unique = word && words.indexOf(word) === words.lastIndexOf(word);
    var name = unique ? word : [teamCards.shortModel(point.model), point.variant].filter(Boolean).join(" ");
    return teamCards.capText(name, LABEL_CHARS);
  });
}

/** @param {{ x: number, y: number, w: number, h: number }} a @param {{ x: number, y: number, w: number, h: number }} b */
function overlaps(a, b) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }

/**
 * First free spot beside each marker; a name with no free spot is left to the marker's tooltip.
 * @param {number[][]} spots @param {string[]} names @param {number} w @param {number} h @returns {any[]}
 */
function placeLabels(spots, names, w, h) {
  var taken = spots.map(function (spot) { return { x: spot[0] - 8, y: spot[1] - 8, w: 16, h: 16 }; });
  return spots.map(function (spot, index) {
    var width = names[index].length * 6 + 4;
    var found = [[8, -15], [-8 - width, -15], [8, 3], [-8 - width, 3]].map(function (offset) {
      return { x: spot[0] + offset[0], y: spot[1] + offset[1], w: width, h: LABEL_H };
    }).filter(function (box) {
      return box.x >= 0 && box.y >= 0 && box.x + box.w <= w && box.y + box.h <= h &&
        !taken.some(function (other) { return overlaps(box, other); });
    })[0] || null;
    if (found) taken.push(found);
    return found;
  });
}

/** @param {string} key @param {number} left @param {number} top @param {number} width @param {string} text @param {any} [look] @returns {any} */
function pinned(key, left, top, width, text, look) {
  return ui.box({ key: key + "-box", pin: { left: left, top: top }, w: width, h: LABEL_H, minW: 0, clip: true }, [
    ui.text(text, Object.assign({ key: key, size: 10, color: "text-weak", truncate: true }, look))
  ]);
}

/** @param {any[]} points @returns {any[]} points no other point beats on both speed and first token, by speed */
function frontier(points) {
  return points.filter(function (point) {
    return !points.some(function (other) {
      return other.tps >= point.tps && other.ttft <= point.ttft && (other.tps > point.tps || other.ttft < point.ttft);
    });
  }).sort(function (a, b) { return a.tps - b.tps; });
}

/**
 * @param {any} host @param {any[]} points rows with a measured speed and first token @param {number} width
 * @param {{ labelOf: (row: any) => string, card: (row: any) => any }} entry @returns {any}
 */
function render(host, points, width, entry) {
  var state = host.state;
  var w = Math.max(160, Math.min(560, Math.floor(width - 44))), h = CHART_H;
  var stepX = niceStep(Math.max.apply(null, points.map(function (p) { return p.tps; })) * 1.1);
  var stepY = niceStep(Math.max.apply(null, points.map(function (p) { return p.ttft; })) * 1.1);
  var picked = points.filter(function (p) { return p.id === state.teamModelPick; })[0] || points[0];
  /** @param {number} tps */
  function xOf(tps) { return LEFT + (tps / (stepX * TICKS)) * (w - LEFT - RIGHT); }
  /** @param {number} ttft */
  function yOf(ttft) { return h - BOTTOM - (ttft / (stepY * TICKS)) * (h - TOP - BOTTOM); }
  var front = frontier(points);
  /** @type {any[]} */
  var shapes = [];
  /** @type {any[]} */
  var axis = [];
  for (var t = 0; t <= TICKS; t += 1) {
    var x = xOf(t * stepX), y = yOf(t * stepY);
    shapes.push({ kind: "line", from: [LEFT, y], to: [w - RIGHT, y], color: t ? "border-weak" : "border-base", width: 1 });
    axis.push(pinned("team-models-ytick-" + t, 0, y - 7, LEFT - 4, t ? teamCards.formatLatency(host, t * stepY) : "0", { mono: true }));
    axis.push(pinned("team-models-xtick-" + t, Math.max(0, Math.min(w - 34, x - 12)), h - BOTTOM + 4, 34,
      String(Math.round(t * stepX * 10) / 10), { mono: true }));
  }
  shapes.push({ kind: "line", from: [LEFT, TOP], to: [LEFT, h - BOTTOM], color: "border-base", width: 1 });
  var spots = points.map(function (p) { return [xOf(p.tps), yOf(p.ttft)]; });
  for (var i = 1; i < front.length; i += 1) {
    shapes.push({ kind: "line", from: spots[points.indexOf(front[i - 1])], to: spots[points.indexOf(front[i])], color: "accent", width: 1.5, dash: [4, 3] });
  }
  var names = shortNames(points);
  var labels = placeLabels(spots, names, w, h - BOTTOM).map(function (box, index) {
    return box ? pinned("team-models-point-" + index, box.x, box.y, box.w, names[index], { weight: "semibold", color: "text-strong" }) : null;
  });
  var markers = points.map(function (p, index) {
    var spot = spots[index], onFront = front.indexOf(p) >= 0;
    var label = entry.labelOf(p) + " · " + teamCards.formatLatency(host, p.ttft) + " · " + teamCards.formatTps(host, p.tps);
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
    ui.text("↑ " + tr(host, "team.models.yAxis", "First-token time"), { key: "team-models-y-title", size: 10, color: "text-weak" }),
    ui.box({ key: "team-models-plot", w: w, h: h, minW: 0, clip: true }, [canvas].concat(axis, labels, markers)),
    ui.text(tr(host, "team.models.xAxis", "Output rate · tok/s") + " →", { key: "team-models-x-title", size: 10, color: "text-weak" }),
    ui.text(tr(host, "team.models.frontier", "Dashed line: speed frontier (lower first-token time, higher rate). Not a quality ranking."), { key: "team-models-frontier", size: 10, color: "text-weak", wrap: true, w: "full", minW: 0 }),
    entry.card(picked)
  ]);
}

module.exports = { render: render };
