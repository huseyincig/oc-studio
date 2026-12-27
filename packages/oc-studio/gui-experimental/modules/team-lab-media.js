"use strict";

// Creative Lab concept media: the framed mockup grid with its in-place preview
// and Compare actions, plus the compact strip on the synthesis card. Images are
// always contained so baked-in headlines are never cropped.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var teamCards = require("./team-cards.js");
var comparePairs = require("./compare-pairs.js");
var mediaCache = require("../shell/media-cache.js");
var projectScope = require("../shell/project-scope.js");
var studioUi = require("../shell/studio-ui.js");
var assetsGroups = require("./assets-groups.js");

var VISIBLE = 4;

/**
 * Recorded dimensions and QA status of a tile; nothing for a file the asset list does not hold.
 * @param {any} host @param {string} path @param {number} index @returns {any[]}
 */
function assetFacts(host, path, index) {
  var asset = projectScope.findAsset(host.state, path);
  if (!asset) return [];
  var dims = asset.dimensions || {};
  var w = Number(asset.width || asset.pixelWidth || dims.width || 0);
  var h = Number(asset.height || asset.pixelHeight || dims.height || 0);
  /** @type {any[]} */
  var out = [];
  if (w > 0 && h > 0) {
    var meta = w + " × " + h;
    out.push(teamCards.clippedText("team-lab-media-meta-" + index, meta, { size: 10, color: "text-weak", help: [studioUi.typeBadgeText(path), meta].filter(Boolean).join(" · ") }, { w: "full", grow: 0 }));
  }
  var badge = assetsGroups.statusBadge(host, assetsGroups.qaStatusOf(host.state, asset));
  if (badge) out.push(ui.row({ key: "team-lab-media-qa-" + index, w: "full", minW: 0, clip: true }, [badge]));
  return out;
}

/** @param {string} path @returns {boolean} */
function isVisual(path) {
  var kind = helpers.classifyPath(path);
  return kind === "image" || kind === "video";
}

/** @param {any} host @param {string} path @param {"thumb" | "progressive"} mode @returns {{ handle: any, loading: boolean }} */
function viewImage(host, path, mode) {
  if (!host || typeof ui.image !== "function" || helpers.classifyPath(path) !== "image") return { handle: null, loading: false };
  return mediaCache.viewImage(host, path, mode);
}

/**
 * Matte frame holding a contained image, or the media-kind glyph without one.
 * @param {string} key @param {string} suffix @param {any} handle @param {string} path @param {number} height @param {string} [imageKey]
 * @returns {any}
 */
function frame(key, suffix, handle, path, height, imageKey) {
  var kind = helpers.classifyPath(path);
  var content = handle
    ? ui.image({ key: imageKey || key + "-image-" + suffix, image: handle, label: helpers.baseName(path), fit: "contain", w: "full", h: height })
    : ui.icon(kind === "video" ? "outline-video" : kind === "audio" ? "outline-audio" : kind === "image" ? "photo" : "file-document", {
        key: key + "-glyph-" + suffix, size: 20, color: "text-weak"
      });
  return ui.col({
    key: key + "-frame-" + suffix, fill: "surface-1", border: "border-weak", radius: 6, pad: 4,
    h: height + 8, align: "center", justify: "center", w: "full", minW: 0, clip: true
  }, [content]);
}

/** @param {any} host @param {any} request */
function open(host, request) {
  try {
    var result = host.requestOpen(request);
    if (result && typeof result.catch === "function") result.catch(function () { /* host reports open errors */ });
  } catch (ignored) { /* host reports open errors */ }
}

/** @param {any} host @param {"compareA" | "compareB"} slot @param {string} path */
function writeSlot(host, slot, path) {
  host.state[slot] = path;
  try { if (host.editors && host.editors[slot]) host.editors[slot].SetText(path); } catch (ignored) { /* editor gone */ }
}

/** @param {any} host @param {string} sessionId @param {string[]} pair */
function openPair(host, sessionId, pair) {
  if (typeof host.requestOpen === "function") {
    open(host, { sessionId: sessionId, path: pair[0], mode: "compare", compareWith: pair[1] });
    return;
  }
  writeSlot(host, "compareA", pair[0]);
  writeSlot(host, "compareB", pair[1]);
  host.state.tab = "compare";
  teamCards.safeFire(host);
}

/** Concept stems first, then two files of one kind. @param {string[]} paths @returns {string[] | null} */
function topPair(paths) {
  var visual = paths.filter(isVisual);
  if (visual.length < 2) return null;
  /** @type {string[] | null} */
  var found = null;
  comparePairs.addCreativePairs(visual, function (a, b) { if (!found && a && b && a !== b) found = [a, b]; });
  if (found) return found;
  for (var i = 0; i < visual.length; i += 1) {
    for (var j = i + 1; j < visual.length; j += 1) {
      if (helpers.classifyPath(visual[i]) === helpers.classifyPath(visual[j])) return [visual[i], visual[j]];
    }
  }
  return visual.slice(0, 2);
}

/** @param {any} host @param {string} path @param {number} index @returns {any} */
function tile(host, path, index) {
  var expanded = host.state.labExpandedMedia === path;
  var name = helpers.baseName(path) || path;
  return ui.col({
    key: "team-lab-media-" + index, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover",
    label: path, help: path, fill: "surface-2", border: expanded ? "border-strong" : "border-weak",
    radius: 8, pad: 4, gap: 4, w: "full", minW: 0, clip: true,
    onPress: function () {
      host.state.labExpandedMedia = expanded ? "" : path;
      teamCards.safeFire(host);
    }
  }, [
    frame("team-lab-media", String(index), viewImage(host, path, "thumb").handle, path, 72),
    teamCards.clippedText("team-lab-media-name-" + index, name, { size: 11, color: "text-strong" }, { w: "full", grow: 0 })
  ].concat(assetFacts(host, path, index)));
}

/** @param {any} host @param {string} sessionId @param {string} path @returns {any} */
function expandedPanel(host, sessionId, path) {
  var shown = viewImage(host, path, "progressive");
  var handle = shown.handle;
  /** @type {any[]} */
  var actions = [ui.button({
    key: "team-lab-media-open", text: teamCards.tr(host, "team.lab.media.openPreview", "Open in Preview"), icon: "eye", size: "small", variant: "ghost",
    onPress: function () { if (typeof host.requestOpen === "function") open(host, { sessionId: sessionId, path: path, mode: "studio" }); }
  })];
  if (isVisual(path)) {
    ["A", "B"].forEach(function (side) {
      var slot = side === "A" ? "compareA" : "compareB";
      var chosen = host.state[slot] === path;
      actions.push(ui.button({
        key: "team-lab-media-compare-" + side.toLowerCase(), text: teamCards.tr(host, "assets.compare" + side, "Compare " + side),
        icon: "split", size: "small", variant: chosen ? "neutral" : "ghost",
        onPress: function () {
          writeSlot(host, /** @type {"compareA" | "compareB"} */ (slot), path);
          teamCards.safeFire(host);
        }
      }));
    });
  }
  return ui.col({ key: "team-lab-media-expanded", gap: 4, w: "full", minW: 0, clip: true }, [
    frame("team-lab-media", "expanded", handle, path, handle || shown.loading ? 220 : 72, "team-lab-media-preview"),
    teamCards.clippedText("team-lab-media-path", path, { size: 10, mono: true, color: "text-weak", help: path, selectable: true }, { w: "full", grow: 0 }),
    ui.row({ key: "team-lab-media-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions)
  ]);
}

/**
 * @param {any} host @param {string} sessionId @param {any} decision normalized decision @param {number} [width] content width
 * @returns {any[]}
 */
function renderMediaGrid(host, sessionId, decision, width) {
  var paths = decision.mediaPaths;
  if (!paths.length) return [];
  var showAll = host.state.labMediaShowAll === decision.path;
  var visible = showAll ? paths : paths.slice(0, VISIBLE);
  var pair = topPair(paths);
  /** @type {any[]} */
  var head = [teamCards.clippedText("team-lab-media-label", teamCards.tr(host, "team.lab.media", "Related media"), { size: 10, color: "text-weak" })];
  if (pair) {
    var chosen = pair;
    head.push(ui.button({
      key: "team-lab-media-compare-pair", text: teamCards.tr(host, "team.lab.media.comparePair", "Compare A vs B"), icon: "split", size: "small", variant: "ghost",
      help: chosen.map(helpers.baseName).join(" ↔ "), onPress: function () { openPair(host, sessionId, chosen); }
    }));
  }
  var nodes = [
    ui.row({ key: "team-lab-media-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head),
    ui.box({ key: "team-lab-media-grid", cols: width && width < 340 ? 1 : 2, gap: 6, w: "full", minW: 0 },
      visible.map(function (/** @type {string} */ path, /** @type {number} */ index) { return tile(host, path, index); }))
  ];
  if (paths.length > VISIBLE) {
    nodes.push(ui.button({
      key: "team-lab-media-more", size: "small", variant: "ghost", icon: showAll ? "chevron-down" : "chevron-right",
      text: showAll
        ? teamCards.tr(host, "team.lab.media.less", "Show less")
        : teamCards.tr(host, "team.lab.media.more", "+{{count}} more", { count: paths.length - VISIBLE }),
      onPress: function () {
        host.state.labMediaShowAll = showAll ? "" : decision.path;
        teamCards.safeFire(host);
      }
    }));
  }
  var expanded = String(host.state.labExpandedMedia || "");
  if (visible.indexOf(expanded) >= 0) nodes.push(expandedPanel(host, sessionId, expanded));
  return nodes;
}

/** Non-interactive thumbnails for the pressable synthesis card. @param {any} host @param {string} sessionId @param {string[]} mediaPaths @returns {any} */
function renderCompactMediaStrip(host, sessionId, mediaPaths) {
  if (!mediaPaths.length) return null;
  return ui.box({ key: "team-lab-strip", cols: VISIBLE, gap: 4, w: "full", minW: 0, clip: true },
    mediaPaths.slice(0, VISIBLE).map(function (/** @type {string} */ path, /** @type {number} */ index) {
      return frame("team-lab-strip", String(index), viewImage(host, path, "thumb").handle, path, 40);
    }));
}

module.exports = {
  renderMediaGrid: renderMediaGrid,
  renderCompactMediaStrip: renderCompactMediaStrip,
  topPair: topPair
};
