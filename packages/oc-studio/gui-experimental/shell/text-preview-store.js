"use strict";

// Bounded LRU text-preview cache. Keys are workspace-scoped by the caller so
// switching workspaces cannot serve stale text. Missing files are remembered
// separately because every workspace file change clears the previews.

var helpers = require("../rpc-helpers.js");

var TEXT_PREVIEW_CACHE_LIMIT = 24;
var MISSING_LIMIT = 64;
var MISSING_TTL_MS = 30000;
var MISSING_ERROR = /ENOENT|no such file|not found|cannot find|does not exist|os error [23]\b/i;

/**
 * Store a text preview record, touching LRU order and evicting oldest entries.
 * @param {any} state
 * @param {string} key
 * @param {any} record
 * @returns {any}
 */
function storeTextPreview(state, key, record) {
  if (!state.textPreviews || typeof state.textPreviews !== "object") state.textPreviews = {};
  var cache = state.textPreviews;
  delete cache[key];
  cache[key] = record;
  var keys = Object.keys(cache);
  while (keys.length > TEXT_PREVIEW_CACHE_LIMIT) {
    var oldest = keys.shift();
    if (oldest !== undefined) delete cache[oldest];
  }
  return record;
}

/** @param {any} state @param {string} key @param {number} now @returns {any} a fresh error record for a known missing file, else null */
function recallMissing(state, key, now) {
  var entry = state.missingText ? state.missingText[key] : null;
  if (!entry) return null;
  if (now - entry.at >= MISSING_TTL_MS) {
    delete state.missingText[key];
    return null;
  }
  return Object.assign({}, entry.record);
}

/**
 * Remember or clear a finished read. Skipped when a file changed while reading.
 * @param {any} state @param {string} key @param {any} record @param {number} now
 * @param {number} epoch `state.missingEpoch` from before the read
 */
function noteTextRead(state, key, record, now, epoch) {
  if (!state.missingText) state.missingText = {};
  var cache = state.missingText;
  delete cache[key];
  if (record.ok || !MISSING_ERROR.test(record.error) || (state.missingEpoch || 0) !== epoch) return;
  cache[key] = { record: record, at: now };
  var keys = Object.keys(cache);
  if (keys.length > MISSING_LIMIT) delete cache[String(keys[0])];
}

/** @param {any} state @param {any} [changedPath] all entries are dropped without one */
function forgetMissing(state, changedPath) {
  state.missingEpoch = (state.missingEpoch || 0) + 1;
  var cache = state.missingText;
  if (!cache) return;
  var roots = [state.workspaceRoot, state.sessionDirectory];
  var changed = typeof changedPath === "string" ? helpers.relativizeWorkspacePath(changedPath, roots) : "";
  Object.keys(cache).forEach(function (key) {
    if (!changed || helpers.relativizeWorkspacePath(cache[key].record.path, roots) === changed) delete cache[key];
  });
}

module.exports = {
  TEXT_PREVIEW_CACHE_LIMIT: TEXT_PREVIEW_CACHE_LIMIT,
  storeTextPreview: storeTextPreview,
  recallMissing: recallMissing,
  noteTextRead: noteTextRead,
  forgetMissing: forgetMissing
};
