"use strict";
// Scene storyboard for a previewed video, built only from a real shots.json /
// *-scenes.json in the same project and read through the bounded text cache.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var studioUi = require("../shell/studio-ui.js");
var docPreviewers = require("./previewers-docs.js");
var mediaCache = require("../shell/media-cache.js");
var tr = projectScope.tr;

var SHOT_FILE = /^(?:(.*)[-_.])?shots\.json$|^(.+)[-_.]scenes\.json$/i;
var MAX_SCENES = 24;
/** @type {WeakMap<object, { scenes: any[], owners: string[] }>} */
var parsed = new WeakMap();
/** @type {WeakMap<object, Record<string, string>>} */
var stamps = new WeakMap();

/** @param {string} path */
function dirOf(path) { return path.slice(0, path.lastIndexOf("/") + 1); }
/** @param {string} path */
function stemOf(path) { return helpers.baseName(path).toLowerCase().replace(/\.[^.]+$/, ""); }
/** @param {number} seconds */
function clock(seconds) {
  var total = Math.floor(seconds);
  return String(Math.floor(total / 60)).padStart(2, "0") + ":" + String(total % 60).padStart(2, "0");
}
/** @param {any} state @returns {Map<string, any>} listed assets by workspace-relative path */
function listed(state) {
  var out = new Map();
  (Array.isArray(state.assets) ? state.assets : []).forEach(function (/** @type {any} */ asset) {
    var path = projectScope.relativizePath(state, helpers.assetPathOf(asset));
    if (path) out.set(path, asset);
  });
  return out;
}
/**
 * Scene files that could belong to the video, by ownership evidence: 0 file name, 1 folder name,
 * 2 only video in the folder, 3 none (applies only if the JSON names the video).
 * @param {Map<string, any>} files @param {string} video @returns {{ path: string, rank: number }[]} best first
 */
function candidates(files, video) {
  var project = helpers.projectOfPath(video), stem = stemOf(video), home = dirOf(video);
  var sole = !Array.from(files.keys()).some(function (path) {
    return path !== video && dirOf(path) === home && helpers.isPlayableVideoPath(path);
  });
  /** @type {{ path: string, rank: number, stamp: string }[]} */
  var found = [];
  files.forEach(function (asset, path) {
    var match = SHOT_FILE.exec(helpers.baseName(path));
    if (!match || helpers.projectOfPath(path) !== project || (!project && dirOf(path) !== home)) return;
    var own = String(match[1] || match[2] || "").toLowerCase();
    var folder = helpers.baseName(dirOf(path).slice(0, -1)).toLowerCase();
    var rank = own === stem ? 0 : !own && folder === stem ? 1 : !own && sole && dirOf(path) === home ? 2 : 3;
    found.push({ path: path, rank: rank, stamp: String((asset && asset.modifiedAt) || "") });
  });
  return found.sort(function (a, b) { return a.rank - b.rank || b.stamp.localeCompare(a.stamp) || a.path.localeCompare(b.path); });
}
/** A declared owner is workspace-, project- or JSON-relative, or a bare file name. @param {string} declared @param {string} source @param {string} video */
function namesVideo(declared, source, video) {
  var value = declared.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  var segments = video.split("/");
  var root = helpers.projectOfPath(video) ? segments.slice(0, segments[0] === "projects" ? 2 : 3).join("/") + "/" : "";
  return value === video || root + value === video || resolveFrame(source, value) === video ||
    (value.indexOf("/") < 0 && value === helpers.baseName(video));
}
/** Frame paths are relative to the JSON file and may not leave the workspace. @param {string} base @param {any} frame */
function resolveFrame(base, frame) {
  if (typeof frame !== "string" || !frame.trim() || /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(frame.trim())) return "";
  /** @type {string[]} */
  var parts = [];
  var segments = (dirOf(base) + frame.trim().replace(/\\/g, "/")).split("/");
  for (var i = 0; i < segments.length; i += 1) {
    if (segments[i] === "..") { if (!parts.length) return ""; parts.pop(); }
    else if (segments[i] && segments[i] !== ".") parts.push(segments[i]);
  }
  return parts.join("/");
}
/** @param {string} text @returns {{ scenes: any[], owners: string[] }} scenes with a real number and time range, plus declared videos */
function parseScenes(text) {
  /** @type {any} */
  var data = null;
  try { data = JSON.parse(String(text || "").replace(/^\uFEFF/, "")); } catch (ignored) { data = null; }
  var rows = Array.isArray(data) ? data : data && (Array.isArray(data.shots) ? data.shots : data.scenes);
  var scenes = (Array.isArray(rows) ? rows : []).filter(function (/** @type {any} */ row) {
    return Boolean(row) && Number.isFinite(row.n) && Number.isFinite(row.start) && Number.isFinite(row.end) && row.start >= 0 && row.end > row.start;
  });
  var owners = ["source", "video", "file", "asset"].map(function (name) { return data ? data[name] : null; })
    .filter(function (value) { return typeof value === "string" && value.trim() !== ""; });
  return { scenes: scenes, owners: owners };
}
/** @param {any} host @param {string} sessionId @param {string} video @param {Map<string, any>} files @returns {{ source: string, scenes: any[] } | null} */
function load(host, sessionId, video, files) {
  var state = host.state, paths = candidates(files, video);
  var seen = stamps.get(state) || {};
  stamps.set(state, seen);
  for (var i = 0; i < paths.length; i += 1) {
    var path = paths[i].path;
    var key = helpers.workspaceCacheKey(state, path);
    var record = state.textPreviews ? state.textPreviews[key] : undefined;
    var stamp = String(files.get(path).modifiedAt || "") + "|" + String(files.get(path).sizeBytes || "");
    var changed = seen[key] !== undefined && seen[key] !== stamp;
    if (!record || changed) {
      if (docPreviewers.scheduleTextLoad(host, path, changed, sessionId)) seen[key] = stamp;
      return null;
    }
    seen[key] = stamp;
    if (record.status === "loading") return null;
    if (record.truncated || record.ok === false || record.status === "error") continue;
    var data = typeof record === "object" ? parsed.get(record) : undefined;
    if (!data) {
      data = parseScenes(String(typeof record === "string" ? record : record.text || ""));
      if (typeof record === "object") parsed.set(record, data);
    }
    // A file name is proof by itself; a location is proof only while the JSON names no other video.
    var rank = paths[i].rank;
    var proven = rank === 0 || data.owners.some(function (declared) { return namesVideo(declared, path, video); }) ||
      (rank < 3 && !data.owners.some(helpers.isPlayableVideoPath));
    if (proven && data.scenes.length) return { source: path, scenes: data.scenes };
  }
  return null;
}
/** @param {any} host @param {any} scene */
function sceneName(host, scene) {
  var own = typeof scene.title === "string" && scene.title.trim() ? scene.title : typeof scene.label === "string" ? scene.label : "";
  return own.trim().slice(0, 60) || tr(host, "preview.storyboard.scene", "Scene {{n}}", { n: scene.n }).replace("{{n}}", String(scene.n));
}
/** @param {any} host @param {string} path */
function frameHandle(host, path) {
  return mediaCache.viewImage(host, path, "thumb").handle;
}
/** @param {any} host @param {string} sessionId @param {string} video @param {string} source @param {any} scene @param {string} frame */
function selectedBar(host, sessionId, video, source, scene, frame) {
  var state = host.state;
  var ready = Boolean(state.videoId && (!state.videoSrc || state.videoSrc === video));
  var actions = [ui.button({
    key: "preview-storyboard-jump", text: tr(host, "preview.storyboard.jump", "Jump to timestamp"), size: "small", variant: "primary", disabled: !ready,
    onPress: function () {
      try { host.svc("Video").Seek(state.videoId, scene.start); } catch (ignored) { /* handle released */ }
      if (typeof host.fire === "function") host.fire();
    }
  })];
  if (frame) actions.push(ui.button({
    key: "preview-storyboard-open-frame", text: tr(host, "preview.storyboard.openFrame", "Open frame"), size: "small", variant: "ghost",
    onPress: async function () { if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sessionId, path: frame, mode: "studio" }); }
  }));
  var summary = sceneName(host, scene) + " · " + clock(scene.start) + "–" + clock(scene.end);
  return ui.col({ key: "preview-storyboard-selected", gap: 4, pad: 8, radius: 8, fill: "surface-2", border: "border-weak", w: "full", minW: 0, clip: true }, [
    ui.text(tr(host, "preview.storyboard.selected", "Selected scene"), { key: "preview-storyboard-selected-title", size: 11, weight: "semibold" }),
    ui.text(summary, { key: "preview-storyboard-selected-text", size: 12, truncate: true, help: source }),
    ui.row({ key: "preview-storyboard-selected-actions", gap: 6, wrap: true }, actions)
  ]);
}
/** @param {any} host @param {string} sessionId @param {string} video workspace-relative path @param {any} [layout] @returns {any} null without real scene data */
function renderStoryboard(host, sessionId, video, layout) {
  if (!host || !host.state || !helpers.isPlayableVideoPath(video)) return null;
  var files = listed(host.state);
  var found = load(host, sessionId, video, files);
  if (!found) return null;
  var source = found.source, state = host.state;
  var shown = found.scenes.slice(0, MAX_SCENES);
  /** @type {any} */
  var selected = null;
  var tiles = shown.map(function (/** @type {any} */ scene, /** @type {number} */ index) {
    var key = "preview-scene-" + index, id = video + "#" + index, active = state.previewStoryboardScene === id;
    var resolved = resolveFrame(source, scene.frame);
    var frame = files.has(resolved) ? resolved : "";
    var handle = frameHandle(host, frame), name = sceneName(host, scene), range = clock(scene.start) + "–" + clock(scene.end);
    if (active) selected = { scene: scene, frame: frame };
    return ui.col({
      key: key, pad: 4, gap: 3, radius: 8, w: "full", minW: 0, clip: true, hover: "surface-hover",
      border: active ? "border-focus" : "border-weak", fill: active ? "surface-2" : undefined,
      role: "button", label: name + " " + range,
      onPress: function () {
        state.previewStoryboardScene = id;
        if (typeof host.fire === "function") host.fire();
      }
    }, [
      ui.box({ key: key + "-matte", w: "full", minW: 0, h: 96, fill: "surface-1", radius: 6, clip: true, align: "center", justify: "center" }, [
        handle
          ? ui.image({ key: key + "-image", image: handle, label: name, fit: "contain", w: "full", h: 96, radius: 4 })
          : ui.icon("outline-video", { key: key + "-icon", size: 18 })
      ]),
      ui.text(name, { key: key + "-name", size: 11, weight: "medium", truncate: true }),
      ui.text(range, { key: key + "-time", size: 10, mono: true, color: "text-weak", truncate: true })
    ]);
  });
  var count = found.scenes.length;
  return ui.col({ key: "preview-storyboard", gap: 6, w: "full", minW: 0, clip: true }, [
    ui.row({ key: "preview-storyboard-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.box({ key: "preview-storyboard-title-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(tr(host, "preview.storyboard.title", "Scene storyboard"), { key: "preview-storyboard-title", size: 12, weight: "semibold", truncate: true })
      ]),
      ui.badge({ key: "preview-storyboard-count", text: shown.length < count ? shown.length + " / " + count : String(count), variant: "subtle", mono: true })
    ]),
    ui.text(source, { key: "preview-storyboard-source", size: 10, mono: true, color: "text-weak", truncate: true, help: source }),
    ui.box({ key: "preview-storyboard-grid", w: "full", minW: 0, cols: studioUi.usableWidth(layout) >= 480 ? 4 : 2, gap: 6 }, tiles),
    selected ? selectedBar(host, sessionId, video, source, selected.scene, selected.frame) : null
  ]);
}
module.exports = { renderStoryboard: renderStoryboard };
