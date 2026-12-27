"use strict";
// Compare module: split compare with ratio sizing, metadata strips and safe media.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var mediaCache = require("../media-cache.js");
var projectScope = require("../shell/project-scope.js");
var compareCurtain = require("./compare-curtain.js");
var controls = require("./compare-controls.js");
var media = require("./media-quick-actions.js");
var specSheet = require("./preview-spec-sheet.js");
var teamUi = require("../shell/team-ui-state.js");
var safeT = controls.safeT, companionPath = controls.companionPath, shortName = controls.shortName;
var MIN_PANE_SIZE = 140, MIN_RATIO = 0.15, MAX_RATIO = 0.85;

/** @param {number} value @param {number} min @param {number} max @returns {number} */
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
/** @param {any} layout @returns {number} */
function layoutWidth(layout) {
  var w = typeof layout === "number" ? layout : layout && typeof layout === "object" ? layout.width || layout.paneWidth || 0 : 0;
  return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 440;
}
/** @param {any} host @param {string} path @returns {string} */
function pathKind(host, path) {
  try { if (host && typeof host.classifyPath === "function") return String(host.classifyPath(path)); } catch (ignored) { /* shared fallback */ }
  return helpers.classifyPath(path);
}
/** @param {any} state @param {string} path @returns {any} */
function findAsset(state, path) {
  var target = projectScope.relativizePath(state, path);
  if (!target || !state || !Array.isArray(state.assets)) return null;
  for (var i = 0; i < state.assets.length; i += 1) {
    var asset = state.assets[i];
    if (typeof asset === "string") { if (projectScope.relativizePath(state, asset) === target) return { path: target }; continue; }
    if (asset && typeof asset === "object" && projectScope.relativizePath(state, String(asset.path || asset.file || asset.relativePath || "")) === target) return asset;
  }
  return null;
}
/** @param {any} state @param {string} path @param {any} asset @returns {string} */
function companionFor(state, path, asset) {
  var target = projectScope.relativizePath(state, path);
  var candidate = companionPath(asset && asset.companionPreview);
  if (candidate) candidate = projectScope.relativizePath(state, candidate);
  if (!candidate && state && Array.isArray(state.assets)) for (var i = 0; i < state.assets.length; i += 1) {
    var other = state.assets[i];
    var otherPath = other && typeof other === "object" ? projectScope.relativizePath(state, String(other.path || "")) : "";
    if (otherPath && otherPath !== target && projectScope.relativizePath(state, companionPath(other.companionPreview)) === target) { candidate = otherPath; break; }
  }
  return candidate && candidate !== target && !helpers.isMasterFile(candidate) ? candidate : "";
}
/** @param {string} slot @param {number} h @returns {any} */
function loadingPane(slot, h) {
  return ui.col({ key: "compare-loading-" + slot, h: h, w: "full", minW: 0, align: "center", justify: "center" }, [
    ui.icon("photo", { key: "compare-loading-icon-" + slot, size: 20, color: "text-weak" })
  ]);
}
/** A wrapping pane message. @param {string} key @param {string} text @param {number} size @param {string} [help] @returns {any} */
function paneNote(key, text, size, help) {
  /** @type {any} */
  var props = { key: key, size: size, color: "text-weak", wrap: true, w: "full", minW: 0 };
  if (help) props.help = help;
  return ui.text(text, props);
}
/** @param {any} host @param {string} slot @param {string} path @param {number} h @returns {any} */
function paneMedia(host, slot, path, h) {
  if (!path) return paneNote("compare-pane-empty-" + slot, safeT(host, "compare.empty"), 13);
  var state = host.state || {}, asset = findAsset(state, path);
  if (helpers.isMasterFile(path)) {
    var companion = companionFor(state, path, asset);
    if (companion && pathKind(host, companion) === "image") {
      var master = mediaCache.viewImage(host, companion, "progressive"), masterImage = master.handle;
      if (master.loading) return loadingPane(slot, h);
      if (masterImage !== null) {
        return ui.col({ key: "compare-master-" + slot, gap: 4 }, [
          ui.image({ key: "compare-image-" + slot, image: masterImage, label: companion, fit: "contain", preview: true, w: "full", h: h, radius: 8 }),
          ui.text(companion, { key: "compare-master-hint-" + slot, size: 11, mono: true, truncate: true, color: "text-weak" })
        ]);
      }
    }
    return paneNote("compare-master-empty-" + slot, safeT(host, "preview.unsupported") + " " + shortName(helpers.baseName(path)), 12, path);
  }
  var kind = pathKind(host, path);
  if (kind === "image") {
    var shown = mediaCache.viewImage(host, path, "progressive"), handle = shown.handle;
    if (shown.loading) return loadingPane(slot, h);
    if (handle !== null) {
      return ui.image({ key: "compare-image-" + slot, image: handle, label: path, fit: "contain", preview: true, w: "full", h: h, radius: 8 });
    }
  }
  if (helpers.isPlayableVideoPath(path)) {
    return ui.video({ key: "compare-video-" + slot, src: path, w: "full", h: h, radius: 8, controls: true, playing: false, muted: true });
  }
  if (kind === "audio") return ui.col({ key: "compare-audio-" + slot, gap: 8 }, [
    ui.icon("outline-audio", { size: 20 }),
    ui.button({ key: "compare-audio-play-" + slot, text: safeT(host, "preview.audioPlay"), size: "small", variant: "ghost",
      onPress: async function () { if (typeof host.playAudioFile === "function") await host.playAudioFile(path); } }),
    state.audioPlaying && state.audioPath === path
      ? ui.button({ key: "compare-audio-stop-" + slot, text: safeT(host, "preview.audioStop", undefined, "Stop audio"), icon: "stop", size: "small", variant: "ghost",
        onPress: function () {
          if (typeof host.stopAudio === "function") host.stopAudio();
          if (typeof host.fire === "function") host.fire();
        } })
      : null
  ]);
  return paneNote("compare-other-" + slot, safeT(host, "preview.unsupported") + " " + shortName(helpers.baseName(path)), 12, path);
}
/** A full-width line whose content clips instead of pushing past the pane. @param {string} key @param {any} node @returns {any} */
function clippedLine(key, node) {
  return ui.row({ key: key + "-clip", w: "full", minW: 0, clip: true }, [
    ui.box({ key: key + "-box", grow: 1, shrink: true, minW: 0, clip: true }, [node])
  ]);
}
/** @param {any} host @param {any} state @param {string} slot @param {string} path @returns {any} */
function metadataStrip(host, state, slot, path) {
  var asset = findAsset(state, path);
  if (!asset) return null;
  var kind = String(asset.kind || pathKind(host, path) || "");
  var companion = companionPath(asset.companionPreview);
  if (companion) companion = projectScope.relativizePath(state, companion);
  /** @type {any[]} */
  var rows = [];
  if (kind) rows.push(ui.row({ key: "compare-meta-row-" + slot, gap: 4, wrap: true, align: "center" }, [ui.badge({ key: "compare-meta-kind-" + slot, text: kind, variant: "subtle" })]));
  var sheet = specSheet.renderSpecSheet(host, asset, "compare-meta", slot);
  if (sheet) rows.push(sheet);
  if (companion) rows.push(clippedLine("compare-meta-companion-" + slot, ui.text(safeT(host, "compare.companion", undefined, "Companion") + ": " + companion, {
    key: "compare-meta-companion-" + slot, size: 11, mono: true, selectable: true, truncate: true, help: companion })));
  return rows.length ? ui.col({ key: "compare-meta-" + slot, gap: 4, w: "full", minW: 0, clip: true }, rows) : null;
}
/** @param {any} host @param {string} slot @param {string} rawPath @param {boolean} stacked @returns {any} */
function pane(host, slot, rawPath, stacked) {
  var state = host.state || {};
  var path = rawPath ? projectScope.relativizePath(state, rawPath) : "";
  var titleKey = slot === "A" ? "compare.a" : "compare.b";
  /** @type {any[]} */
  var children = [
    ui.row({ key: "compare-pane-head-" + slot, gap: 6, align: "center", w: "full", minW: 0, clip: true }, [
      ui.badge({
        key: "compare-badge-" + slot,
        text: safeT(host, slot === "A" ? "assets.compareA" : "assets.compareB", undefined, slot === "A" ? "Compare A" : "Compare B"),
        variant: slot === "A" ? "accent" : "success"
      }),
      ui.box({ key: "compare-title-" + slot + "-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(safeT(host, titleKey), { key: "compare-title-" + slot, size: 13, weight: "semibold", color: "text-strong", truncate: true })
      ])
    ])
  ];
  if (path) {
    var pathText = ui.text(path, { key: "compare-path-" + slot, size: 12, mono: true, selectable: true, truncate: true, color: "text-weak", help: path });
    var line = media.pathLine(host, "compare-path-" + slot, pathText, path);
    children.push(line === pathText ? clippedLine("compare-path-" + slot, pathText) : line);
  }
  if (path && String(state.activeProject || "all") !== "all" && !projectScope.pathInScope(state, path)) {
    children.push(ui.badge({ key: "compare-out-of-scope-badge-" + slot, text: safeT(host, "preview.outOfScope", undefined, "Preview is from another project"), variant: "warning", icon: "warning" }));
  }
  var meta = path ? metadataStrip(host, state, slot, path) : null;
  // Stacked panes are short, so the media goes above the metadata.
  children.push(paneMedia(host, slot, path, stacked ? 220 : 320));
  if (meta) children.splice(children.length - (stacked ? 0 : 1), 0, meta);
  return ui.col({
    scrollY: stacked,
    key: "compare-pane-" + slot,
    gap: 8,
    pad: 10,
    grow: 1,
    shrink: true,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    w: "full", minW: 0, clip: true
  }, children);
}
/** @param {any} host @param {string} message @param {any} err @returns {void} */
function logHostError(host, message, err) {
  try { if (host && typeof host.logError === "function") host.logError(message, err); else console.error(message, err); } catch (ignored) { /* best effort */ }
}
/** @param {any} host @param {string} type @returns {any} */
function customModeFallback(host, type) {
  var isError = type === "error";
  return ui.col({ key: isError ? "compare-custom-error" : "compare-custom-empty", fill: "surface-1", border: "border-weak", radius: 10, pad: 10, gap: 6, w: "full", minW: 0 }, [
    paneNote(isError ? "compare-custom-error-text" : "compare-custom-empty-text",
      isError ? safeT(host, "compare.mode.error", undefined, "This compare mode failed to render.") : safeT(host, "compare.mode.empty", undefined, "This compare mode did not render anything."), 12)
  ]);
}
/** @param {any} view @param {any} host @param {string} sessionId @param {any} layout @param {any} def @param {any} state @returns {any} */
function renderCustomCompare(view, host, sessionId, layout, def, state) {
  var props = {
    sessionId: String(sessionId || state.sessionId || ""), compareA: state.compareA || "", compareB: state.compareB || "",
    layout: layout, state: state
  };
  try {
    var node = typeof def.render === "function" ? def.render(view, host, props) : null;
    return node !== undefined && node !== null ? node : customModeFallback(host, "empty");
  } catch (err) {
    logHostError(host, "OC-Studio: compare mode " + String(def && def.id || "") + " failed", err);
    return customModeFallback(host, "error");
  }
}
/** @param {any} host @param {any} state @param {any} layout @returns {any} */
function renderSplitBody(host, state, layout) {
  var empty = !state.compareA && !state.compareB
    ? paneNote("compare-empty", safeT(host, "compare.empty"), 13) : null;
  // Without drop targets the empty panes would be dead space.
  if (empty && typeof ui.dropZone !== "function") return empty;
  // compare-root pads 12 on each side.
  var stacked = controls.isStacked(layout); // `extent`: height when stacked, else width.
  var extent = stacked ? 640 : Math.max(0, (layout && typeof layout.contentWidth === "number" ? layout.contentWidth : layoutWidth(layout)) - 24);
  var minSize = stacked ? 160 : MIN_PANE_SIZE, maxSize = Math.max(160, extent - minSize);
  var ratio = typeof state.compareRatio === "number" && Number.isFinite(state.compareRatio) ? clamp(state.compareRatio, MIN_RATIO, MAX_RATIO) : 0.5;
  var legacySize = !stacked && typeof state.compareSplit === "number" && Number.isFinite(state.compareSplit) && state.compareSplit > 0 ? state.compareSplit : 0;
  var size = clamp(legacySize > 0 ? legacySize : Math.round(ratio * extent), minSize, maxSize);
  /** @type {any} */
  var splitProps = {
    key: "compare-split", dir: stacked ? "vertical" : "horizontal", minSize: minSize, maxSize: maxSize, size: size,
    onResize: function (/** @type {any} */ event) {
      if (!extent || !event || typeof event.size !== "number" || !Number.isFinite(event.size)) return;
      state.compareRatio = clamp(event.size / extent, MIN_RATIO, MAX_RATIO);
      state.compareSplit = 0;
    }
  };
  if (stacked) splitProps.h = extent;
  var split = ui.splitPane(splitProps, ["A", "B"].map(function (slot) {
    return media.compareDropZone(host, slot, pane(host, slot, state["compare" + slot] || "", stacked));
  }));
  return empty ? ui.col({ key: "compare-empty-col", gap: 6, w: "full", minW: 0, clip: true }, [empty, split]) : split;
}
/**
 * Render the Compare tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] layout props ({ width }) for responsive ratio sizing
 * @returns {any}
 */
function renderCompare(view, host, sessionId, layout) {
  var state = host.state || {};
  var modeItems = controls.compareModeItems(host, state);
  var compareMode = controls.activeCompareMode(host, state, modeItems);
  var controlsCard = controls.controlsCard(host, sessionId, layout, modeItems, compareMode);
  var origin = state.returnTo;
  var back = origin && origin.tab && origin.tab !== "compare" ? ui.button({
    key: "compare-back", text: safeT(host, "team.lab.back", undefined, "Back"), icon: "arrow-left", size: "small", variant: "ghost",
    onPress: function () {
      teamUi.popReturn(state);
      if (typeof host.fire === "function") host.fire();
    } }) : null;
  var children = [
    ui.row({ key: "compare-header", gap: 6, align: "center", wrap: true }, [
      back,
      ui.text(safeT(host, "compare.title"), { key: "compare-heading", size: 15, weight: "semibold", color: "text-strong" }),
      projectScope.scopeBadge(host, state, "compare-project-badge")
    ]),
    controlsCard
  ];
  var pairs = controls.quickPairsRow(host, state);
  if (pairs) children.push(pairs);
  if (compareMode === "curtain") {
    children.push(compareCurtain.renderCurtainCompare(view, host, sessionId, layout));
  } else if (compareMode !== "split") {
    var customDef = null;
    try {
      var customModes = host.registry && typeof host.registry.compareModesFor === "function" ? host.registry.compareModesFor(host) || [] : [];
      for (var index = 0; index < customModes.length; index += 1) {
        if (customModes[index] && String(customModes[index].id) === compareMode) { customDef = customModes[index]; break; }
      }
    } catch (err) { logHostError(host, "OC-Studio: compareModesFor failed", err); }
    children.push(customDef ? renderCustomCompare(view, host, sessionId, layout, customDef, state) : renderSplitBody(host, state, layout));
  } else {
    children.push(renderSplitBody(host, state, layout));
  }
  return ui.col({ key: "compare-root", gap: 10, pad: 12, w: "full", minW: 0, clip: true }, children);
}
/** @param {any} registry @param {any} host @returns {any} */
function registerCompareModule(registry, host) {
  if (!registry || typeof registry.registerTab !== "function") return null;
  return registry.registerTab({
    id: "compare", order: 20, icon: "split", titleKey: "tab.compare",
    render: function (/** @type {any} */ view, /** @type {any} */ ctx, /** @type {string} */ sessionId, /** @type {any} */ layout) {
      return renderCompare(view, ctx && ctx.state ? ctx : host, sessionId, layout);
    }
  });
}
module.exports = { renderCompare: renderCompare, registerCompareModule: registerCompareModule };
