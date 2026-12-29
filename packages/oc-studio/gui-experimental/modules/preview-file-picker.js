"use strict";

// Folder and file dropdowns for the Preview tab, built from the scoped assets.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var assetPaths = require("../shell/asset-paths.js");
var studioUi = require("../shell/studio-ui.js");

var ROOT = ".";

/** @param {any} host @param {string} key @param {string} fallback @returns {string} */
function tr(host, key, fallback) { return projectScope.tr(host, key, fallback); }

/** @param {string} left @param {string} right @returns {number} */
function byName(left, right) {
  var a = left.toLowerCase(), b = right.toLowerCase();
  if (a !== b) return a < b ? -1 : 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** @param {string} folder @returns {number} 0 for folders that hold finished files */
function folderRank(folder) {
  var probe = folder + "/file.png";
  return folder !== ROOT && assetPaths.isFinishedDeliverable(probe) ? 0 : 1;
}

/** @param {string} path @returns {string} */
function folderOf(path) {
  var cut = path.lastIndexOf("/");
  return cut < 0 ? ROOT : path.slice(0, cut);
}

/** @param {any} state @returns {{ folders: string[], files: Record<string, string[]> }} */
function groupByFolder(state) {
  var list = Array.isArray(state.assets) ? state.assets : [];
  /** @type {Record<string, string[]>} */
  var files = Object.create(null);
  /** @type {Record<string, boolean>} */
  var seen = Object.create(null);
  list.forEach(function (/** @type {any} */ item) {
    if (!item || !projectScope.assetInScope(state, item)) return;
    var path = projectScope.relativizePath(state, helpers.assetPathOf(item));
    if (!path || seen[path] || helpers.isUrlLike(path)) return;
    seen[path] = true;
    var folder = folderOf(path);
    (files[folder] || (files[folder] = [])).push(path);
  });
  var folders = Object.keys(files).sort(function (left, right) { return folderRank(left) - folderRank(right) || byName(left, right); });
  return { folders: folders, files: files };
}

/** @param {string} key @param {string} caption @param {any} select @param {any} extra @returns {any} */
function labelled(key, caption, select, extra) {
  return ui.col(Object.assign({ key: key, gap: 4, minW: 0, clip: true }, extra), [
    ui.text(caption, { key: key + "-label", size: 11, color: "text-weak" }),
    select
  ]);
}

/**
 * @param {any} host
 * @param {string} path open file, workspace-relative, or ""
 * @param {any} layout
 * @param {(path: string) => any} open
 * @returns {any} null without scoped files or a native select
 */
function renderFilePicker(host, path, layout, open) {
  var state = (host && host.state) || {};
  if (typeof ui.select !== "function") return null;
  var groups = groupByFolder(state);
  if (!groups.folders.length) return null;
  var chosen = String(state.previewPickerFolder || "");
  var current = path ? folderOf(path) : "";
  var folder = groups.folders.indexOf(chosen) >= 0 ? chosen : groups.folders.indexOf(current) >= 0 ? current : String(groups.folders[0]);
  var files = (groups.files[folder] || []).slice().sort(byName);
  var selected = files.indexOf(path) >= 0 ? path : "";
  var options = files.map(function (file) { return { value: file, label: helpers.baseName(file) }; });
  if (!selected) options.unshift({ value: "", label: tr(host, "preview.picker.selectFile", "Select a file…") });
  var folderText = tr(host, "preview.picker.folder", "Folder");
  var fileText = tr(host, "preview.picker.file", "File");
  var stacked = Boolean(layout && layout.isCompact) || studioUi.usableWidth(layout) < 460;
  var column = stacked ? { w: "full" } : { grow: 1, shrink: true };
  var children = [
    labelled("preview-folder-col", folderText, ui.select({
      key: "preview-folder-select", w: "full", minW: 0, label: folderText, value: folder,
      options: groups.folders.map(function (name) {
        return { value: name, label: name === ROOT ? tr(host, "preview.picker.rootFolder", "Workspace root") : name };
      }),
      onChange: function (/** @type {any} */ event) {
        state.previewPickerFolder = String((event && event.value) || "");
        if (host && typeof host.fire === "function") host.fire();
      }
    }), column),
    labelled("preview-file-col", fileText, ui.select({
      key: "preview-file-select", w: "full", minW: 0, label: fileText, value: selected, options: options,
      onChange: function (/** @type {any} */ event) {
        var next = String((event && event.value) || "");
        return next ? open(next) : undefined;
      }
    }), column)
  ];
  var root = /** @type {any} */ ({ key: "preview-picker", gap: 6, w: "full", minW: 0, clip: true });
  return stacked ? ui.col(root, children) : ui.row(root, children);
}

module.exports = { renderFilePicker: renderFilePicker };
