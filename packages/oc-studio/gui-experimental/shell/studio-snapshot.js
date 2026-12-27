"use strict";
// Plain-data cloning and redaction of the Studio state handed to extension subscribers.
var helpers = require("./rpc-helpers.js");

/** @param {any} value @param {Map<any, any>} [seen] @returns {any} */
function clonePlain(value, seen) {
  if (value === null || typeof value !== "object") return value;
  var map = seen || new Map(); if (map.has(value)) return map.get(value);
  if (Array.isArray(value)) {
    var list = /** @type {any[]} */ ([]); map.set(value, list);
    value.forEach(function (item) { list.push(clonePlain(item, map)); }); return list;
  }
  var out = /** @type {any} */ ({}); map.set(value, out);
  Object.keys(value).forEach(function (key) { if (typeof value[key] !== "function") out[key] = clonePlain(value[key], map); });
  return out;
}

/** @param {any} value @param {Set<any>} seen @returns {void} */
function stripAbsolutePaths(value, seen) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) { value.forEach(function (item) { stripAbsolutePaths(item, seen); }); return; }
  if (Object.prototype.hasOwnProperty.call(value, "absolutePath")) delete value.absolutePath;
  if (Object.prototype.hasOwnProperty.call(value, "videoPosterDataUrl")) delete value.videoPosterDataUrl;
  Object.keys(value).forEach(function (key) { stripAbsolutePaths(value[key], seen); });
}

/**
 * Workspace-relative form of a path; "" when it would expose a local absolute
 * path or a loopback URL.
 * @param {any} value @param {any[]} roots @returns {string}
 */
function publicPath(value, roots) {
  var path = helpers.relativizeWorkspacePath(String(value || ""), roots);
  if (/^https?:\/\/(?:[^/?#]*@)?(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?:[:/?#]|$)/i.test(path)) return "";
  return /^(?:[/\\~]|[A-Za-z]:|file:)/i.test(path) ? "" : path;
}

/** @param {any} record @param {string[]} keys @param {any[]} roots */
function redactFields(record, keys, roots) {
  if (!record || typeof record !== "object") return;
  keys.forEach(function (key) { if (typeof record[key] === "string" && record[key]) record[key] = publicPath(record[key], roots); });
}

/** @param {string} text @param {any[]} rawPaths @param {any[]} roots @returns {string} */
function redactEmbeddedPaths(text, rawPaths, roots) {
  var out = String(text || "");
  if (!out) return out;
  rawPaths.forEach(function (raw) {
    if (typeof raw !== "string" || !raw) return;
    var safe = publicPath(raw, roots);
    if (safe !== raw) out = out.split(raw).join(safe || "[redacted]");
  });
  roots.forEach(function (root) {
    var clean = String(root || "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
    if (!clean) return;
    out = out.split(clean + "/").join("").split(clean + "\\").join("").split(clean).join("");
  });
  return out.replace(/https?:\/\/(?:[^/?#\s]*@)?(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\])(?::\d+)?[^\s]*/gi, "[redacted]");
}

/**
 * Free text with no known path fields: workspace paths become relative, any
 * other local path is removed.
 * @param {string} text @param {any[]} roots @returns {string}
 */
function redactFreeText(text, roots) {
  return redactEmbeddedPaths(text, [], roots)
    .replace(/(^|[\s"'`(=\[{<,:])(?:file:|~[/\\]|[A-Za-z]:[\\/]|\\\\|\/(?![/\s]))[^\s"'`)\]}>,;]*/g, "$1[redacted]");
}

/** @param {any} fallback @param {any[]} roots */
function redactReasons(fallback, roots) {
  if (!fallback || typeof fallback !== "object") return;
  [fallback].concat(Array.isArray(fallback.coolingModels) ? fallback.coolingModels : [], Array.isArray(fallback.fallbacks) ? fallback.fallbacks : []).forEach(function (/** @type {any} */ row) {
    if (row && typeof row.reason === "string") row.reason = redactFreeText(row.reason, roots);
  });
}

/** @param {any} value @param {any[]} roots @returns {string} workspace-relative, or "" for anything outside */
function workspaceOnly(value, roots) {
  var path = publicPath(value, roots);
  return path.replace(/\\/g, "/").split("/").indexOf("..") >= 0 ? "" : path;
}

/** @param {any} continuity @param {any[]} roots */
function redactCampaignLists(continuity, roots) {
  (Array.isArray(continuity.verifiedDeliverables) ? continuity.verifiedDeliverables : []).forEach(function (/** @type {any} */ row) {
    row.path = workspaceOnly(row.path, roots);
  });
  [continuity.interruptedWorkers, continuity.completedWorkers].forEach(function (rows) {
    (Array.isArray(rows) ? rows : []).forEach(function (/** @type {any} */ row) {
      delete row.childSessionID;
      if (typeof row.reason === "string") row.reason = redactFreeText(row.reason, roots);
      if (Array.isArray(row.producedFiles)) {
        row.producedFiles = row.producedFiles.map(function (/** @type {any} */ file) { return workspaceOnly(file, roots); }).filter(Boolean);
      }
    });
  });
}

/** @param {any} qa @param {any[]} roots */
function redactQa(qa, roots) {
  if (!qa || typeof qa !== "object") return;
  if (qa.reportPath) qa.reportPath = workspaceOnly(qa.reportPath, roots);
  if (Array.isArray(qa.files)) {
    qa.files = qa.files.filter(function (/** @type {any} */ file) {
      if (!file || typeof file !== "object") return false;
      file.path = workspaceOnly(file.path, roots);
      return Boolean(file.path);
    });
  }
}

/** @param {any} state @returns {any} */
function redactSnapshot(state) {
  var out = clonePlain(state);
  if (!out || typeof out !== "object") return out;
  var roots = [out.workspaceRoot, out.sessionDirectory];
  delete out.textPreviews; delete out.missingText; delete out.missingEpoch; delete out.configPaths; delete out.workspaceRoot; delete out.sessionDirectory; delete out.sharedLibraryDir;
  delete out.toolEmbedMeta; delete out.embedUrl;
  // Internal navigation state holds raw paths and URLs.
  delete out.projectMediaStash; delete out.returnTo;
  ["workerDetails", "workerHistory", "councilSeats"].forEach(function (key) {
    if (!Array.isArray(out[key])) return;
    out[key].forEach(function (/** @type {any} */ worker) {
      if (worker && typeof worker === "object") { delete worker.taskSummary; delete worker.task; delete worker.resultExcerpt; delete worker.stallReason; }
    });
  });
  var continuity = out.continuity;
  if (continuity && typeof continuity === "object") {
    redactFields(continuity, ["activeProject"], roots);
    var failure = continuity.directorFailure;
    if (failure && typeof failure.summary === "string") failure.summary = redactFreeText(failure.summary, roots);
    redactReasons(continuity.fallbackState, roots);
    redactCampaignLists(continuity, roots);
  }
  redactReasons(out.fallback, roots);
  var writes = out.resourceGate && out.resourceGate.activeWrites;
  if (Array.isArray(writes)) writes.forEach(function (/** @type {any} */ row) { delete row.sessionID; row.path = workspaceOnly(row.path, roots); });
  if (Array.isArray(out.assets)) out.assets.forEach(function (/** @type {any} */ asset) {
    stripAbsolutePaths(asset, new Set());
    if (!asset) return;
    redactQa(asset.qa, roots);
    redactQa(asset.raw && asset.raw.qa, roots);
  });
  if (Array.isArray(out.toolSurfaces)) out.toolSurfaces.forEach(function (/** @type {any} */ surface) { if (surface && typeof surface === "object") { delete surface.projectDir; delete surface.url; delete surface.embedUrl; } });
  redactFields(out, ["previewPath", "selectedAssetPath", "compareA", "compareB", "videoSrc", "audioPath"], roots);
  if (Array.isArray(out.recentPreviews)) {
    out.recentPreviews = out.recentPreviews.map(function (/** @type {any} */ entry) {
      if (typeof entry === "string") return publicPath(entry, roots);
      redactFields(entry, ["path", "compareWith"], roots);
      return entry;
    }).filter(function (/** @type {any} */ entry) { return typeof entry === "string" ? Boolean(entry) : Boolean(entry && entry.path); });
  }
  if (Array.isArray(out.activity)) {
    out.activity.forEach(function (/** @type {any} */ row) {
      if (!row || typeof row !== "object") return;
      var rawPaths = [row.path, row.assetPath];
      if (typeof row.text === "string") row.text = redactEmbeddedPaths(row.text, rawPaths, roots);
      if (typeof row.label === "string") row.label = redactEmbeddedPaths(row.label, rawPaths, roots);
      if (typeof row.detail === "string") row.detail = redactEmbeddedPaths(row.detail, rawPaths, roots);
      redactFields(row, ["path", "assetPath"], roots);
    });
  }
  redactFields(out.inspectTarget, ["path", "key"], roots);
  if (out.inspectTabs && typeof out.inspectTabs === "object") {
    var tabs = /** @type {Record<string, any>} */ ({});
    Object.keys(out.inspectTabs).forEach(function (/** @type {string} */ key) {
      var entry = out.inspectTabs[key];
      var match = /^(asset:)?(.*)$/.exec(key);
      var rest = match ? publicPath(match[2], roots) : "";
      if (!rest) return;
      redactFields(entry, ["path", "key"], roots);
      if (entry && typeof entry === "object" && typeof entry.instance === "string") entry.instance = (match && match[1] || "") + rest;
      tabs[(match && match[1] || "") + rest] = entry;
    });
    out.inspectTabs = tabs;
  }
  return out;
}

module.exports = { clonePlain: clonePlain, stripAbsolutePaths: stripAbsolutePaths, redactSnapshot: redactSnapshot };
