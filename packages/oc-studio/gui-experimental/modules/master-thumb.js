"use strict";
// One rule for master thumbnails, shared by the filmstrip and the assets list.
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");

/**
 * The host rasterizes vector and native masters ignoring maxSize, so a master is only shown through its raster companion.
 * @param {any} state @param {any} asset @param {string} path @returns {string | null} null when not a master, "" without a raster companion
 */
function masterThumbSource(state, asset, path) {
  var master = String((asset && asset.assetRole) || "").toLowerCase() === "master" || helpers.isMasterFile(path)
    || /(^|\/)sources\/.*\.(svg|xcf|kra|fig|pen)$/i.test(path);
  if (!master) return null;
  var value = asset && asset.companionPreview;
  var raw = String((typeof value === "string" ? value : value && value.path) || "").trim();
  var companion = raw ? projectScope.relativizePath(state || {}, raw) : "";
  return /\.svg$/i.test(companion) || helpers.isMasterFile(companion) ? "" : companion;
}

module.exports = { masterThumbSource: masterThumbSource };
