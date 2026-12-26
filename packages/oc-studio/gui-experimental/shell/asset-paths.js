"use strict";

// Workspace-relative path rules for the asset surfaces. isWorkPath mirrors the
// server rule in src/asset-priority.ts.

var WORK_ROOTS = /^(exports|outputs|deliverables|sources)$/;
var FINISHED_AREAS = /^(exports|outputs|deliverables)$/;
var FINISHED_FILE = /\.(png|jpe?g|webp|gif|avif|svg|bmp|tiff?|mp4|webm|mov|mkv|m4v|avi|mpg|mpeg|pdf)$/i;

/** @param {any} path @returns {string[]} lowercased folders without a leading `projects/<id>/` */
function foldersOf(path) {
  var parts = String(path || "").split(/[\\/]/).slice(0, -1).filter(function (part) { return part !== "" && part !== "."; });
  if (String(parts[0] || "").toLowerCase() === "projects") parts = parts.slice(2);
  return parts.map(function (part) { return part.toLowerCase(); });
}

/** @param {any} path @returns {string} first folder inside the workspace or project, or "" */
function areaOf(path) { return foldersOf(path)[0] || ""; }

/** True for files inside a `*-work/` folder below an output or source folder. @param {any} path @returns {boolean} */
function isWorkPath(path) {
  var folders = foldersOf(path);
  return WORK_ROOTS.test(folders[0] || "") && folders.slice(1).some(function (name) { return /^.+-work$/.test(name); });
}

/** Judged by extension, not asset kind, so editor project files never count. @param {any} path @returns {boolean} */
function isFinishedDeliverable(path) {
  return FINISHED_AREAS.test(areaOf(path)) && !isWorkPath(path) && FINISHED_FILE.test(String(path || ""));
}

module.exports = { areaOf: areaOf, isWorkPath: isWorkPath, isFinishedDeliverable: isFinishedDeliverable };
