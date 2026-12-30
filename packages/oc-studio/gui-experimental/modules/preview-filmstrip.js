"use strict";
// Carousel slides and version variants of the active preview, found only among
// listed assets, rendered as an uncropped filmstrip.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var media = require("./media-quick-actions.js");
var mediaCache = require("../shell/media-cache.js");
var seriesName = require("../shell/series-name.js");

var MAX_TILES = 12;
var VARIANT = /[-_ .](v\d{1,3}|raw|clean|final)$/i;
var tr = media.tr;

/** @param {string} path */
function parseName(path) {
  var base = helpers.baseName(path).replace(/\.[^.]+$/, "").toLowerCase();
  /** @type {string[]} */
  var variants = [];
  var match = VARIANT.exec(base);
  while (match && match.index > 0) {
    variants.unshift(match[1]);
    base = base.slice(0, match.index);
    match = VARIANT.exec(base);
  }
  return { base: base, variants: variants };
}
/** @param {string} path @returns {string} */
function dirOf(path) { return path.slice(0, path.lastIndexOf("/") + 1).toLowerCase(); }
/** @param {any} state @param {any} asset @returns {string} */
function linkedPath(state, asset) {
  var value = asset && asset.companionPreview;
  var raw = typeof value === "string" ? value : value && typeof value.path === "string" ? value.path : "";
  raw = raw || String((asset && asset.sourceMaster) || "");
  return raw.trim() ? projectScope.relativizePath(state, raw.trim()) : "";
}
/** @param {any} state @returns {{ path: string, asset: any }[]} */
function listed(state) {
  /** @type {Record<string, boolean>} */
  var seen = {};
  /** @type {{ path: string, asset: any }[]} */
  var out = [];
  (state && Array.isArray(state.assets) ? state.assets : []).forEach(function (/** @type {any} */ asset) {
    var path = asset ? projectScope.relativizePath(state, helpers.assetPathOf(asset)) : "";
    if (!path || seen[path]) return;
    seen[path] = true;
    out.push({ path: path, asset: asset });
  });
  return out;
}
/** @param {string} path @param {string} tag slide position, "" outside a series @returns {string} */
function captionFor(path, tag) {
  var name = parseName(path);
  var parts = tag ? [tag].concat(name.variants) : name.variants;
  if (parts.length) return parts.join(" · ");
  var base = helpers.baseName(path);
  return base.length > 14 ? base.slice(0, 6) + "…" + base.slice(-7) : base;
}
/** Related files of `path` including itself, naturally sorted; empty when it stands alone. @param {any} state @param {string} path @returns {{ path: string, asset: any, caption: string }[]} */
function findRelated(state, path) {
  if (!path) return [];
  var all = listed(state), me = parseName(path), dir = dirOf(path), kind = helpers.classifyPath(path);
  var active = all.filter(function (entry) { return entry.path === path; })[0];
  var linked = active ? linkedPath(state, active.asset) : "";
  var series = false;
  var slides = seriesName.seriesByBase(all.filter(function (entry) { return dirOf(entry.path) === dir && helpers.classifyPath(entry.path) === kind; })
    .map(function (entry) { return parseName(entry.path).base; }).concat(me.base));
  var mine = slides[me.base];
  var found = all.filter(function (entry) {
    if (entry.path === path) return false;
    if (helpers.projectOfPath(entry.path) !== helpers.projectOfPath(path)) return false;
    if (entry.path === linked || linkedPath(state, entry.asset) === path) return true;
    if (dirOf(entry.path) !== dir || helpers.classifyPath(entry.path) !== kind) return false;
    var other = parseName(entry.path);
    var theirs = slides[other.base];
    var slide = Boolean(mine && theirs && theirs.key === mine.key);
    if (slide && other.base !== me.base) series = true;
    return slide || other.base === me.base;
  });
  if (!found.length) return [];
  found.push(active || { path: path, asset: { path: path } });
  return found.sort(function (a, b) {
    return helpers.baseName(a.path).localeCompare(helpers.baseName(b.path), undefined, { numeric: true, sensitivity: "base" }) || a.path.localeCompare(b.path);
  }).map(function (entry) {
    var slot = series ? slides[parseName(entry.path).base] : null;
    return { path: entry.path, asset: entry.asset, caption: captionFor(entry.path, slot ? slot.tag : "") };
  });
}
/** The earlier revision (lower vN, raw before clean) or else the linked companion. @param {any} state @param {string} path @returns {{ path: string, asset: any } | null} */
function previousSibling(state, path) {
  var all = listed(state), me = parseName(path), dir = dirOf(path), kind = helpers.classifyPath(path);
  var family = all.filter(function (entry) {
    return entry.path !== path && dirOf(entry.path) === dir && helpers.classifyPath(entry.path) === kind && parseName(entry.path).base === me.base;
  });
  /** @param {string[]} variants @returns {number} an unversioned file counts as the first revision */
  function version(variants) {
    var tag = variants.filter(function (part) { return /^v\d+$/i.test(part); })[0];
    return tag ? Number(tag.slice(1)) : variants.length ? 0 : 1;
  }
  var mine = version(me.variants);
  var earlier = family.filter(function (entry) { var other = version(parseName(entry.path).variants); return other > 0 && other < mine; })
    .sort(function (a, b) { return version(parseName(b.path).variants) - version(parseName(a.path).variants); })[0];
  if (earlier) return earlier;
  if (me.variants.indexOf("clean") >= 0) {
    var raw = family.filter(function (entry) { return parseName(entry.path).variants.indexOf("raw") >= 0; })[0];
    if (raw) return raw;
  }
  var active = all.filter(function (entry) { return entry.path === path; })[0];
  var linked = active ? linkedPath(state, active.asset) : "";
  return all.filter(function (entry) { return entry.path !== path && (entry.path === linked || linkedPath(state, entry.asset) === path); })[0] || null;
}
/** @param {any} host @param {string} sessionId @param {string} path */
async function open(host, sessionId, path) {
  try {
    if (typeof host.requestOpen === "function") await host.requestOpen({ sessionId: sessionId, path: path, mode: "studio" });
    else if (typeof host.setPreviewPath === "function") host.setPreviewPath(path);
  } catch (ignored) { /* host reports open errors */ }
}
/**
 * The host rasterizes vector and native masters ignoring maxSize, so a master is only shown through its raster companion.
 * @param {any} state @param {any} asset @param {string} path @returns {string | null} null when not a master, "" without a raster companion
 */
function masterThumbSource(state, asset, path) {
  var master = String((asset && asset.assetRole) || "").toLowerCase() === "master" || helpers.isMasterFile(path)
    || /(^|\/)sources\/.*\.(svg|xcf|kra)$/i.test(path);
  if (!master) return null;
  var value = asset && asset.companionPreview;
  var raw = String((typeof value === "string" ? value : value && value.path) || "").trim();
  var companion = raw ? projectScope.relativizePath(state || {}, raw) : "";
  return /\.svg$/i.test(companion) || helpers.isMasterFile(companion) ? "" : companion;
}
/** @param {any} host @param {any} item @returns {any} thumbnail tier only, so tiles never churn the full-size cache */
function thumbnail(host, item) {
  var source = masterThumbSource(host.state, item.asset, item.path);
  if (source === null) source = helpers.classifyPath(item.path) === "image" ? item.path : "";
  return source ? mediaCache.viewImage(host, source, "thumb").handle : null;
}
/** @param {any} host @param {string} sessionId @param {any} item @param {number} index @param {string} activePath @param {string} cursor @returns {any} */
function tile(host, sessionId, item, index, activePath, cursor) {
  var state = host.state, active = item.path === activePath, handle = thumbnail(host, item), key = "preview-film-tile-" + index;
  var name = helpers.baseName(item.path);
  var slots = [["A", state.compareA], ["B", state.compareB]].filter(function (slot) { return slot[1] === item.path; })
    .map(function (slot) { return ui.badge({ key: key + "-slot-" + slot[0], text: slot[0], variant: "accent" }); });
  return ui.col({
    key: key, pad: 3, gap: 3, radius: 8, w: "full", minW: 0, clip: true, hover: "surface-hover",
    border: item.path === cursor ? "border-focus" : active ? "border-strong" : "border-weak",
    fill: active ? "surface-2" : undefined, role: "button",
    label: tr(host, "preview.filmstrip.open", "Open {{name}}", { name: name }), help: item.path,
    onPress: async function () { await open(host, sessionId, item.path); }
  }, [
    ui.box({ key: key + "-matte", w: "full", minW: 0, h: 64, fill: "surface-1", radius: 6, clip: true, align: "center", justify: "center" }, [
      handle
        ? ui.image({ key: key + "-image", image: handle, label: name, fit: "contain", w: "full", h: 64, radius: 4 })
        : ui.icon(helpers.classifyPath(item.path) === "video" ? "outline-video" : helpers.classifyPath(item.path) === "audio" ? "outline-audio" : "photo", { key: key + "-icon", size: 18 })
    ]),
    ui.row({ key: key + "-foot", gap: 3, align: "center", w: "full", minW: 0, clip: true }, [
      ui.box({ key: key + "-caption-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(item.caption, { key: key + "-caption", size: 11, mono: true, truncate: true, color: active ? "text-strong" : "text-weak" })
      ])
    ].concat(slots))
  ]);
}
/** @param {any} host @param {string} sessionId @param {string} path @param {any} [layout] @returns {any} null unless at least two files relate */
function renderFilmstrip(host, sessionId, path, layout) {
  var state = host && host.state ? host.state : {};
  var items = findRelated(state, path);
  if (items.length < 2) return null;
  var paths = items.map(function (item) { return item.path; });
  var index = paths.indexOf(path);
  var start = Math.max(0, Math.min(index - Math.floor(MAX_TILES / 2), items.length - MAX_TILES));
  var shown = items.slice(start, start + MAX_TILES);
  var ids = paths.slice(start, start + MAX_TILES);
  var cursor = state.filmCursor && ids.indexOf(state.filmCursor) >= 0 ? state.filmCursor : "";
  var compact = Boolean(layout && (layout.isCompact || layout.width < 380));
  var grid = ui.box({ key: "preview-film-grid", w: "full", minW: 0, cols: compact ? 3 : 4, gap: 4 }, shown.map(function (item, position) {
    return tile(host, sessionId, item, position, path, cursor);
  }));
  /** @param {string} key @param {string} text @param {number} target */
  function step(key, text, target) {
    return ui.button({ key: key, text: text, size: "small", variant: "ghost", disabled: target < 0 || target >= paths.length,
      onPress: async function () { if (target >= 0 && target < paths.length) await open(host, sessionId, paths[target]); } });
  }
  /** @param {"A" | "B"} slot */
  function compare(slot) {
    var help = tr(host, "preview.filmstrip.compare" + slot + "Help", "Set the current file as Compare " + slot);
    return ui.button({ key: "preview-film-compare-" + slot.toLowerCase(), text: tr(host, "preview.filmstrip.compare" + slot, slot), label: help, help: help,
      size: "small", variant: "ghost", pressed: state["compare" + slot] === path, onPress: function () { media.setCompareSlot(host, slot, path); } });
  }
  return ui.col({ key: "preview-filmstrip", gap: 4, w: "full", minW: 0, clip: true }, [
    ui.row({ key: "preview-film-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.box({ key: "preview-film-title-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(tr(host, "preview.filmstrip.title", "Series & versions"), { key: "preview-film-title", size: 11, weight: "semibold", truncate: true })
      ]),
      ui.text((index + 1) + " / " + items.length, { key: "preview-film-counter", size: 11, mono: true, color: "text-weak" })
    ]),
    media.rovingFrame(host, { key: "preview-film-focus", field: "filmCursor", ids: ids, start: path,
      onOpen: function (id) { return open(host, sessionId, id); } }, grid),
    ui.row({ key: "preview-film-controls", gap: 4, wrap: true, align: "center", w: "full", minW: 0 }, [
      step("preview-film-prev", tr(host, "preview.filmstrip.prev", "‹ Prev"), index - 1),
      step("preview-film-next", tr(host, "preview.filmstrip.next", "Next ›"), index + 1),
      compare("A"), compare("B")
    ])
  ]);
}
module.exports = { findRelated: findRelated, previousSibling: previousSibling, renderFilmstrip: renderFilmstrip, masterThumbSource: masterThumbSource };
