"use strict";
// Key/value spec sheet for Preview and Compare. A row exists only when the
// listed asset actually carries the value.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var qaStatus = require("../shell/qa-status.js");
var tr = require("./media-quick-actions.js").tr;
var filmstrip = require("./preview-filmstrip.js");

var STACK_AT = 22;

/** @param {any} bytes @returns {string} */
function formatSize(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return Math.round(bytes) + " B";
  if (bytes < 1024 * 1024) return Number((bytes / 1024).toFixed(1)) + " KB";
  return Number((bytes / (1024 * 1024)).toFixed(1)) + " MB";
}
/** @param {any} value @returns {number} 0 unless a positive finite number */
function positive(value) { return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0; }
/** @param {any} asset @returns {string} */
function dimensionsOf(asset) {
  var sources = [asset, asset && asset.dimensions, asset && asset.raw, asset && asset.raw && asset.raw.dimensions];
  for (var i = 0; i < sources.length; i += 1) {
    var source = sources[i];
    var width = positive(source && source.width), height = positive(source && source.height);
    if (width && height) return width + "×" + height;
  }
  return "";
}
/** @param {any} asset @returns {number} seconds, 0 when unknown */
function durationOf(asset) {
  var sources = [asset, asset && asset.raw];
  for (var i = 0; i < sources.length; i += 1) {
    var source = sources[i];
    var found = positive(source && source.durationSeconds) || positive(source && source.durationSec) || positive(source && source.duration);
    if (found) return found;
  }
  return 0;
}
/** Status from a QA report that names this file, or from the report itself. @param {any} host @param {any} asset @returns {string} */
function qaText(host, asset) {
  var state = host && host.state ? host.state : {};
  var path = projectScope.relativizePath(state, helpers.assetPathOf(asset));
  var assets = Array.isArray(state.assets) ? state.assets : [];
  var paths = assets.map(function (/** @type {any} */ item) { return projectScope.relativizePath(state, helpers.assetPathOf(item)); });
  var status = asset && asset.qa ? qaStatus.proofStatus(asset.qa, "", path) : "";
  for (var i = 0; !status && i < assets.length; i += 1) {
    var qa = assets[i] && assets[i].qa;
    if (!qa || !qa.files || helpers.projectOfPath(paths[i]) !== helpers.projectOfPath(path)) continue;
    var names = qa.files.map(function (/** @type {any} */ file) { return file.path; });
    if (qaStatus.coversPath(names, path, paths[i], paths)) status = qaStatus.proofStatus(qa, path, paths[i]);
  }
  if (status === "verified") return tr(host, "preview.analysis.verified", "Hashes match");
  if (status === "stale") return tr(host, "preview.analysis.stale", "Outdated");
  return status ? tr(host, "preview.analysis.unverified", "Not verified") : "";
}
/** @param {any} host @param {any} asset @returns {{ id: string, label: string, value: string }[]} */
function specRows(host, asset) {
  if (!asset) return [];
  var duration = durationOf(asset);
  return [
    { id: "dimensions", label: tr(host, "spec.dimensions", "Dimensions"), value: dimensionsOf(asset) },
    { id: "duration", label: tr(host, "spec.duration", "Duration"), value: duration ? Number(duration.toFixed(2)) + " s" : "" },
    { id: "size", label: tr(host, "spec.size", "Size"), value: formatSize(asset.sizeBytes) },
    { id: "modified", label: tr(host, "compare.modified", "Modified"), value: String(asset.modifiedAt || "") },
    { id: "qa", label: tr(host, "spec.qa", "QA"), value: qaText(host, asset) },
    { id: "role", label: tr(host, "spec.role", "Role"), value: String(asset.assetRole || "") }
  ].filter(function (row) { return Boolean(row.value); });
}
/** @param {any} host @param {any} asset @param {string} prefix key prefix @param {string} [suffix] key suffix @returns {any} */
function renderSpecSheet(host, asset, prefix, suffix) {
  var tail = suffix ? "-" + suffix : "";
  var rows = specRows(host, asset).map(function (row) {
    var key = prefix + "-" + row.id;
    var stacked = row.value.length > STACK_AT;
    var label = ui.text(row.label, { key: key + "-label" + tail, size: 11, color: "text-weak" });
    var value = ui.text(row.value, { key: key + tail, size: 11, mono: true, selectable: true, truncate: true });
    if (stacked) return ui.col({ key: key + "-row" + tail, gap: 1, w: "full", minW: 0, clip: true }, [label, value]);
    return ui.row({ key: key + "-row" + tail, gap: 8, align: "center", w: "full", minW: 0, clip: true }, [
      label, ui.col({ key: key + "-value" + tail, grow: 1, shrink: true, minW: 0, clip: true, align: "end" }, [value])
    ]);
  });
  return rows.length ? ui.col({ key: prefix + "-spec" + tail, gap: 2, w: "full", minW: 0, clip: true }, rows) : null;
}
/** @param {any[]} values @returns {number | null} the first finite number */
function firstNumber(values) {
  var found = values.filter(function (value) { return typeof value === "number" && Number.isFinite(value); });
  return found.length ? found[0] : null;
}
/** @param {(path: string, changed: string) => { pending: boolean, data: any[] }} reportsFor @param {string} path @param {any} asset */
function measured(reportsFor, path, asset) {
  var out = { pending: false, lufs: /** @type {number | null} */ (null), duration: /** @type {number | null} */ (durationOf(asset) || null) };
  var kind = helpers.classifyPath(path);
  if (kind !== "audio" && kind !== "video") return out;
  var reports = reportsFor(path, String((asset && asset.modifiedAt) || ""));
  out.pending = reports.pending;
  reports.data.forEach(function (/** @type {any} */ data) {
    var loud = data.loudness && typeof data.loudness === "object" ? data.loudness : { integrated: data.loudness };
    if (out.lufs === null) out.lufs = firstNumber([loud.integrated, loud.integratedLufs, loud.integrated_lufs, loud.lufs]);
    if (out.duration === null) out.duration = firstNumber([data.duration, data.durationSec, data.durationSeconds, data.duration_seconds]);
  });
  return out;
}
/** @param {number} value @returns {string} */
function signed(value) {
  var size = Number(Math.abs(value).toFixed(1));
  return (size === 0 ? "±" : value > 0 ? "+" : "−") + size;
}
/** Chips against the earlier version or companion, only where both sides carry a number. @param {any} host @param {string} path @param {(path: string, changed: string) => { pending: boolean, data: any[] }} reportsFor @returns {any} */
function renderDelta(host, path, reportsFor) {
  var previous = path ? filmstrip.previousSibling(host.state, path) : null;
  var current = previous ? projectScope.findAsset(host.state, path) : null;
  if (!previous || !current) return null;
  var now = measured(reportsFor, path, current), before = measured(reportsFor, previous.path, previous.asset);
  /** @type {string[]} */
  var chips = [];
  if (!now.pending && !before.pending) {
    if (now.lufs !== null && before.lufs !== null) {
      var loudness = signed(now.lufs - before.lufs);
      chips.push(tr(host, "preview.analysis.deltaLufs", "LUFS " + loudness, { value: loudness }));
    }
    if (now.duration !== null && before.duration !== null) {
      var seconds = signed(now.duration - before.duration);
      chips.push(tr(host, "preview.analysis.deltaDuration", "Duration " + seconds + " s", { value: seconds }));
    }
  }
  // Byte sizes are only comparable within one format.
  var size = positive(current.sizeBytes), old = positive(previous.asset && previous.asset.sizeBytes);
  var sameFormat = path.slice(path.lastIndexOf(".")).toLowerCase() === previous.path.slice(previous.path.lastIndexOf(".")).toLowerCase();
  if (sameFormat && size && old) {
    var percent = signed((size - old) / old * 100);
    chips.push(tr(host, "preview.analysis.deltaSize", "Size " + percent + "%", { value: percent }));
  }
  if (!chips.length) return null;
  var name = helpers.baseName(previous.path);
  return ui.col({ key: "preview-analysis-delta", gap: 4, w: "full", minW: 0, clip: true }, [
    ui.text(tr(host, "preview.analysis.delta", "Change vs " + name, { name: name }), { key: "preview-analysis-delta-title", size: 11, weight: "semibold", truncate: true, help: previous.path }),
    ui.row({ key: "preview-analysis-delta-chips", gap: 4, wrap: true }, chips.map(function (text, index) {
      return ui.badge({ key: "preview-analysis-delta-" + index, text: text, variant: "subtle", mono: true });
    }))
  ]);
}
module.exports = { formatSize: formatSize, specRows: specRows, renderSpecSheet: renderSpecSheet, renderDelta: renderDelta };
