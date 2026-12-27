"use strict";

// Shared Rune UI primitives and display formatters. Pure CommonJS without side
// effects; every row and tile stays inside a narrow panel (contract 1.23).

var ui = require("@opencode/ui");

var DEFAULT_WIDTH = 440;
var WIDE_PANE = 860;
var STACK_CHARS = 32;

/** @param {any} value @returns {boolean} */
function isPositive(value) { return typeof value === "number" && Number.isFinite(value) && value > 0; }

/** @param {any} layout @param {number} [fallback] @returns {number} */
function usableWidth(layout, fallback) {
  if (layout && isPositive(layout.contentWidth)) return layout.contentWidth;
  if (layout && isPositive(layout.width)) return layout.width;
  return fallback || DEFAULT_WIDTH;
}

/** @param {any} layout @param {number} [threshold] @returns {boolean} */
function isWidePane(layout, threshold) { return usableWidth(layout) >= (threshold || WIDE_PANE); }

/**
 * Markdown as one plain line. Code spans are set aside first so their symbols
 * are not read as emphasis.
 * @param {any} text @param {number} max @returns {string}
 */
function plainExcerpt(text, max) {
  /** @type {string[]} */
  var code = [];
  var value = String(text || "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/`([^`\n]+)`/g, function (/** @type {string} */ _match, /** @type {string} */ inner) {
      return "\u0000" + (code.push(inner) - 1) + "\u0000";
    })
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*(?:[-*]|\d+\.)[ \t]+/gm, "")
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1")
    .replace(/\*\*(\S(?:[^\n]*?\S)?)\*\*/g, "$1")
    .replace(/(^|[^\w])__(\S(?:[^\n]*?\S)?)__(?!\w)/g, "$1$2")
    .replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?![\w*])/g, "$1$2")
    .replace(/\u0000(\d+)\u0000/g, function (/** @type {string} */ _match, /** @type {string} */ index) {
      return code[Number(index)] || "";
    })
    .replace(/\s+/g, " ")
    .trim();
  var chars = Array.from(value);
  return max > 0 && chars.length > max ? chars.slice(0, max - 1).join("").trimEnd() + "…" : value;
}

/** @param {any} seconds @returns {string} `MM:SS`, "" when not measured */
function formatDurationClock(seconds) {
  if (!isPositive(seconds)) return "";
  var total = Math.round(seconds);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}

/** @param {any} path @returns {string} uppercase extension of at most 5 characters */
function typeBadgeText(path) {
  var name = String(path || "").split(/[?#]/)[0].split(/[\\/]/).pop() || "";
  var dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1, dot + 6).toUpperCase() : "";
}

/**
 * @param {string} key @param {string} label @param {any} value
 * @param {{ stacked?: boolean, compact?: boolean, mono?: boolean, selectable?: boolean, color?: string }} [opts]
 * @returns {any}
 */
function kvRow(key, label, value, opts) {
  var options = opts || {};
  var text = value === undefined || value === null ? "" : String(value);
  var stacked = typeof options.stacked === "boolean"
    ? options.stacked
    : Boolean(options.compact) || text.length > STACK_CHARS;
  var name = ui.text(label, { key: key + "-label", size: 11, color: "text-weak", truncate: true });
  var shown = ui.box({ key: key + "-value-box", grow: 1, shrink: true, minW: 0, w: stacked ? "full" : undefined, clip: true }, [
    ui.text(text, {
      key: key + "-value", size: 12, truncate: true, help: text, mono: Boolean(options.mono),
      selectable: Boolean(options.selectable), color: /** @type {any} */ (options.color || "text-strong")
    })
  ]);
  /** @type {any} */
  var props = { key: key, gap: stacked ? 2 : 8, w: "full", minW: 0, clip: true };
  if (stacked) return ui.col(props, [name, shown]);
  return ui.row(Object.assign(props, { align: "center", justify: "between" }), [name, shown]);
}

/**
 * @param {string} key @param {string} label @param {any} value
 * @param {{ color?: string, help?: string }} [opts]
 * @returns {any}
 */
function metricTile(key, label, value, opts) {
  var options = opts || {};
  var text = value === undefined || value === null ? "" : String(value);
  return ui.col({
    key: key, fill: "surface-2", border: "border-weak", radius: 8, pad: 8, gap: 2, w: "full", minW: 0, clip: true
  }, [
    ui.text(label, { key: key + "-label", size: 10, color: "text-weak", truncate: true }),
    ui.text(text, {
      key: key + "-value", size: 13, weight: "semibold", mono: true, truncate: true,
      color: /** @type {any} */ (options.color || "text-strong"), help: options.help || text
    })
  ]);
}

module.exports = {
  usableWidth: usableWidth,
  isWidePane: isWidePane,
  plainExcerpt: plainExcerpt,
  formatDurationClock: formatDurationClock,
  typeBadgeText: typeBadgeText,
  kvRow: kvRow,
  metricTile: metricTile
};
