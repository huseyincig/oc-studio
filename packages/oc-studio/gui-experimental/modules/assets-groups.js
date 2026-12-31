"use strict";

// QA / integrity status, pinned thumbnail badges and the carousel series group card.

var ui = require("@opencode/ui");
var helpers = require("../shell/rpc-helpers.js");
var mediaCache = require("../shell/media-cache.js");
var projectScope = require("../shell/project-scope.js");
var media = require("./media-quick-actions.js");
var brandColors = require("./brand-colors.js");
var assetPaths = require("../shell/asset-paths.js");
var studioUi = require("../shell/studio-ui.js");
var specSheet = require("./preview-spec-sheet.js");
var seriesName = require("../shell/series-name.js");
var masterThumbSource = require("./master-thumb.js").masterThumbSource;

var tr = media.tr;
// Same name discipline as preview-filmstrip.js, so an opened group shows the same series.
var VARIANT = /[-_ .](v\d{1,3}|raw|clean|final)$/i;
var MIN_FRAMES = 3;
var FINISHED_DIR = /^(?:(?:.*\/)?projects\/[^/]+\/)?(exports|deliverables|outputs)(\/|$)/;
/** @type {Record<string, string[]>} */
var STATUS = {
  stale: ["assets.qaStale", "Stale", "warning", "warning"],
  pass: ["assets.qaPass", "QA Pass", "success", "circle-check"],
  fail: ["assets.qaFail", "QA Failed", "danger", "circle-x"],
  unclear: ["assets.qaUnclear", "QA unclear", "warning", "warning"],
  incomplete: ["assets.qaIncomplete", "QA Incomplete", "warning", "warning"],
  integrity: ["assets.qaIntegrity", "Integrity ✓", "neutral", ""],
  delivered: ["assets.qaDelivered", "Delivered", "neutral", ""]
};

/** A receipt in campaign continuity proves the file was claimed and stat-checked, not hashed or reviewed. @param {any} state @param {string} path */
function hasReceipt(state, path) {
  var rows = state && state.continuity && state.continuity.verifiedDeliverables;
  if (!Array.isArray(rows) || !path) return false;
  var target = projectScope.relativizePath(state, path);
  return rows.some(function (/** @type {any} */ row) {
    var listed = typeof row === "string" ? row : row && row.path;
    return Boolean(listed) && projectScope.relativizePath(state, String(listed)) === target;
  });
}
/** @param {any} state @param {any} asset @returns {string} "" when nothing is proven either way */
function qaStatusOf(state, asset) {
  var qa = (asset && asset.qa) || {};
  var raw = (asset && asset.raw && asset.raw.qa) || {};
  var verdict = qa.verdict || raw.verdict;
  if (qa.stale || qa.hashStatus === "stale") return "stale";
  if (qa.verdictIssue || raw.verdictIssue) return "unclear";
  if (verdict === "fail") return "fail";
  if (verdict === "incomplete") return "incomplete";
  if (verdict === "pass" && qa.hashStatus === "verified") return "pass";
  if (qa.hashStatus === "verified") return "integrity";
  return hasReceipt(state, helpers.assetPathOf(asset)) ? "delivered" : "";
}
/** Worst member wins; a positive status needs every member. @param {string[]} statuses @returns {string} */
function aggregateStatus(statuses) {
  var worst = ["stale", "fail", "unclear", "incomplete"].filter(function (status) { return statuses.indexOf(status) >= 0; })[0];
  if (worst) return worst;
  if (statuses.every(function (status) { return status === "pass"; })) return "pass";
  if (statuses.every(function (status) { return status === "pass" || status === "integrity"; })) return "integrity";
  return statuses.every(function (status) { return status === "pass" || status === "integrity" || status === "delivered"; }) ? "delivered" : "";
}
/** @param {any} host @param {string} status @param {any} [overrides] badge props @returns {any} */
function statusBadge(host, status, overrides) {
  var spec = STATUS[status];
  if (!spec) return null;
  var text = tr(host, spec[0], spec[1]);
  var props = /** @type {any} */ ({ key: "asset-qa-badge", text: text, help: text, variant: spec[2] });
  if (spec[3]) props.icon = spec[3];
  return ui.badge(Object.assign(props, overrides));
}
/** Status top-right and Compare A/B bottom-right, laid over a thumbnail. @param {any} host @param {string} status @param {string[]} paths @returns {any[]} */
function pinnedMarks(host, status, paths) {
  var state = (host && host.state) || {};
  /** @type {any[]} */
  var out = [];
  var badge = statusBadge(host, status);
  if (badge) out.push(ui.box({ key: "asset-qa-pin", pin: { top: 6, right: 6 } }, [badge]));
  var slots = [["a", state.compareA], ["b", state.compareB]].filter(function (slot) { return paths.indexOf(slot[1]) >= 0; });
  if (slots.length) out.push(ui.row({ key: "asset-compare-pin", pin: { bottom: 6, right: 6 }, gap: 3 }, slots.map(function (slot) {
    return ui.badge({ key: "asset-" + slot[0] + "-badge", text: String(slot[0]).toUpperCase(), variant: "accent" });
  })));
  return out;
}
/** @param {string} icon @returns {any} */
function kindChip(icon) {
  return ui.box({ key: "asset-kind-pin", pin: { top: 6, left: 6 }, pad: 3, radius: 4, fill: "surface-1", border: "border-weak" }, [ui.icon(icon, { key: "asset-kind-chip", size: 14 })]);
}
/** @param {any} asset @returns {string} the real FFmpeg poster frame of a video without a companion preview, or "" */
function videoPoster(asset) {
  if (!asset || asset.kind !== "video" || asset.companionPreview) return "";
  var url = String(asset.videoPosterDataUrl || "");
  return helpers.isRasterDataUrl(url) ? url : "";
}
/** @param {any} host @param {any} asset @returns {any} */
function posterHandle(host, asset) {
  var url = videoPoster(asset);
  if (!url) return null;
  return mediaCache.viewImage(host, url, "thumb").handle;
}
/** @param {any[]} list @returns {({ dir: string, prefix: string, key: string, tag: string } | null)[]} series slot per asset */
function seriesInfos(list) {
  var names = list.map(function (/** @type {any} */ asset) {
    var path = helpers.assetPathOf(asset).replace(/\\/g, "/");
    if (!path || (asset.kind && asset.kind !== "image") || helpers.classifyPath(path) !== "image") return null;
    var base = helpers.baseName(path).replace(/\.[^.]+$/, "").toLowerCase();
    for (var match = VARIANT.exec(base); match && match.index > 0; match = VARIANT.exec(base)) base = base.slice(0, match.index);
    return { dir: path.slice(0, path.lastIndexOf("/") + 1).toLowerCase(), base: base };
  });
  /** @type {Map<string, string[]>} */
  var folders = new Map();
  names.forEach(function (name) {
    if (name) folders.set(name.dir, (folders.get(name.dir) || []).concat(name.base));
  });
  /** @type {Map<string, ReturnType<typeof seriesName.seriesByBase>>} */
  var slots = new Map();
  folders.forEach(function (bases, dir) { slots.set(dir, seriesName.seriesByBase(bases)); });
  return names.map(function (name) {
    var series = name ? (slots.get(name.dir) || {})[name.base] : null;
    return name && series ? { dir: name.dir, prefix: series.prefix, key: name.dir + series.key, tag: series.tag } : null;
  });
}
/**
 * Fold image series of at least three frames into one entry at the first member's position.
 * @param {any[]} assets @param {any} [state] @returns {any[]} assets and `{ series: true, path, frames, members, title, dir, status }`
 */
function groupDeliverableSeries(assets, state) {
  var list = Array.isArray(assets) ? assets : [];
  var infos = seriesInfos(list);
  /** @type {Map<string, any[]>} */
  var buckets = new Map();
  infos.forEach(function (info, index) {
    if (!info) return;
    var bucket = buckets.get(info.key) || [];
    bucket.push({ asset: list[index], info: info, path: helpers.assetPathOf(list[index]) });
    buckets.set(info.key, bucket);
  });
  /** @type {any[]} */
  var out = [];
  list.forEach(function (/** @type {any} */ asset, /** @type {number} */ index) {
    var info = infos[index];
    var bucket = info ? buckets.get(info.key) : null;
    if (!info || !bucket) { out.push(asset); return; }
    var sorted = bucket.slice().sort(function (a, b) { return helpers.baseName(a.path).localeCompare(helpers.baseName(b.path), undefined, { numeric: true, sensitivity: "base" }); });
    var frames = sorted.filter(function (entry, position) { return position === 0 || entry.info.tag !== sorted[position - 1].info.tag; });
    if (frames.length < MIN_FRAMES) { out.push(asset); return; }
    if (bucket[0].asset !== asset) return;
    out.push({
      series: true, path: frames[0].path, dir: info.dir,
      title: [info.dir.split("/").filter(Boolean).pop(), info.prefix].filter(Boolean).join("/") || helpers.baseName(frames[0].path),
      frames: frames, members: sorted,
      status: aggregateStatus(sorted.map(function (entry) { return qaStatusOf(state, entry.asset); }))
    });
  });
  return out;
}
/** @param {any[]} entries @returns {boolean} series under a finished-output folder group by default */
function groupsByDefault(entries) {
  return entries.some(function (entry) { return entry.series === true && FINISHED_DIR.test(entry.dir); });
}
/** @param {any} host @param {boolean} grouped @returns {any} */
function seriesToggle(host, grouped) {
  var text = grouped ? tr(host, "assets.ungroupSeries", "Show all files") : tr(host, "assets.groupSeries", "Group series");
  return ui.button({ key: "assets-series-toggle", text: text, label: text, help: text, icon: "grid-plus", size: "small", variant: "ghost", pressed: grouped,
    onPress: function () {
      host.state.assetSeriesView = grouped ? "all" : "grouped";
      host.state.assetPage = 0;
      if (typeof host.fire === "function") host.fire();
    } });
}
/** @type {Record<string, string>} */
var AREAS = { deliverables: "Deliverables", exports: "Exports", assets: "Assets", sources: "Sources", research: "Research", brand: "Brand" };
/** @param {any} host @param {string} path @returns {string} the listed folder name of the file's area */
function areaText(host, path) {
  var area = assetPaths.areaOf(path);
  if (!area) return "";
  return AREAS[area] ? tr(host, "assets.folder." + area, AREAS[area]) : area.charAt(0).toUpperCase() + area.slice(1);
}
/** "Area / Project", or the file name when the file sits in neither. @param {any} host @param {string} path @returns {string} */
function placeText(host, path) {
  return [areaText(host, path), helpers.projectOfPath(path)].filter(Boolean).join(" / ") || helpers.baseName(path);
}
/** @param {any} asset @returns {string} "" unless a video reports its duration */
function durationText(asset) {
  return asset && asset.kind === "video" ? studioUi.formatDurationClock(specSheet.durationOf(asset)) : "";
}
/** Visible route to the context menu. @param {any} host @param {string} sessionId @param {any} asset @param {any} ops @returns {any} */
function moreButton(host, sessionId, asset, ops) {
  var key = "asset-more-" + ops.assetPath(asset), name = tr(host, "assets.actions", "Asset actions");
  return ui.button({ key: key, text: "…", label: name, help: name, size: "small", variant: "ghost",
    onPress: function () { return ops.openAssetMenu(host, sessionId, asset, { anchorKey: key }); } });
}
/** @param {any} host @param {string} sessionId @param {any} state @param {{ label: Function, btn: Function, requestOpen: Function }} ops @returns {any} */
function renderBrandCard(host, sessionId, state, ops) {
  var label = ops.label, btn = ops.btn, requestOpen = ops.requestOpen;
  var summary = state && state.brandSummary;
  if (!summary || typeof summary !== "object") return null;
  var hasColors = Array.isArray(summary.colors) && summary.colors.some(brandColors.isValidBrandColor);
  if (!summary.hasKit && !summary.hasVoice && !summary.hasProfile && !summary.brandName && !hasColors) return null;
  var head = [
    ui.icon("folder", { key: "brand-kit-icon", size: 16 }),
    ui.text(label(host, "assets.brandKit", "Brand Kit"), { key: "brand-kit-title", size: 13, weight: "semibold", color: "text-strong" })
  ];
  if (summary.brandName) head.push(ui.box({ key: "brand-name-box", grow: 1, shrink: true, minW: 0, clip: true }, [
    ui.text(String(summary.brandName), { key: "brand-name", size: 12, weight: "medium", color: "text-weak", truncate: true, help: String(summary.brandName) })
  ]));
  /** @type {any[]} */
  var children = [ui.row({ key: "brand-kit-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head)];
  var chips = brandColors.swatchChips(host, summary);
  if (chips) children.push(chips);
  /** @type {any[]} */
  var actions = [];
  if (summary.hasKit) { var kitPath = String(summary.kitPath || "brand/brand-kit.json"); actions.push(btn("brand-open-kit", label(host, "assets.openBrandKit", "Open brand kit"), "file-document", async function () { await requestOpen(host, sessionId, kitPath, "studio"); }, { help: kitPath })); }
  if (summary.hasVoice) { var voicePath = String(summary.voicePath || "brand/brand-voice.md"); actions.push(btn("brand-open-voice", label(host, "assets.openBrandVoice", "Open brand voice"), "speech-bubble", async function () { await requestOpen(host, sessionId, voicePath, "studio"); }, { help: voicePath })); }
  if (summary.hasProfile) { var profilePath = String(summary.profilePath || "brand/profile.md"); actions.push(btn("brand-open-profile", label(host, "assets.openBrandProfile", "Open brand profile"), "file-document", async function () { await requestOpen(host, sessionId, profilePath, "studio"); }, { help: profilePath })); }
  if (actions.length) children.push(ui.row({ key: "brand-kit-actions", gap: 4, wrap: true }, actions));
  return ui.col({
    key: "assets-brand-card",
    w: "full",
    minW: 0,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 6,
    clip: true
  }, children);
}
/** A master is never rasterized (the host ignores maxSize for SVG), only its raster companion. @param {any} host @param {any} frame @param {any} ops @returns {string} */
function frameSource(host, frame, ops) {
  var role = ops.roleOf ? ops.roleOf(frame.asset) : "";
  var source = masterThumbSource(host && host.state, { assetRole: role, companionPreview: frame.asset && frame.asset.companionPreview }, frame.path);
  return source === null ? frame.path : source;
}
/** 2×2 collage card; pressing it previews the first frame, where the filmstrip lists the series. @param {any} host @param {string} sessionId @param {any} group @param {any} ops @returns {any} */
function renderGroupCard(host, sessionId, group, ops) {
  var state = (host && host.state) || {};
  var count = group.frames.length, key = "asset-series-" + group.path;
  var countText = tr(host, "assets.seriesFrames", "{{count}} frames", { count: count });
  var openText = tr(host, "assets.openFilmstrip", "Open filmstrip");
  async function open() { await ops.requestOpen(host, sessionId, group.path, "studio"); }
  var tiles = [0, 1, 2, 3].map(function (index) {
    var frame = group.frames[index];
    var source = frame ? frameSource(host, frame, ops) : "";
    var handle = source ? ops.thumbHandle(host, source) : null;
    var children = !frame ? [] : [handle
      ? ui.image({ key: key + "-image-" + index, image: handle, label: helpers.baseName(frame.path), fit: /\.svg$/i.test(source) ? "contain" : "cover", w: "full", h: 64, radius: 4 },
        ui.icon("photo", { key: key + "-fallback-" + index, size: 18 }))
      : ui.icon("photo", { key: key + "-icon-" + index, size: 18 })];
    if (index === 3 && count > 4) children.push(ui.box({ key: "asset-series-more-pin", pin: { bottom: 4, left: 4 } }, [ui.badge({ key: "asset-series-more", text: "+" + (count - 4), variant: "neutral" })]));
    var props = /** @type {any} */ ({ key: key + "-tile-" + index, grow: 1, shrink: true, minW: 0, h: 64, fill: "surface-2", border: "border-weak", radius: 4, clip: true });
    // Rune collapses a w:"full" image inside a flex-centered box, so only image-less tiles center.
    if (!frame || !handle) Object.assign(props, { align: "center", justify: "center" });
    return ui.box(props, children);
  });
  var rows = [0, 1].map(function (row) {
    return ui.row({ key: key + "-row-" + row, w: "full", minW: 0, gap: 3 }, tiles.slice(row * 2, row * 2 + 2));
  });
  var marks = pinnedMarks(host, group.status, group.members.map(function (/** @type {any} */ entry) { return entry.path; }));
  var press = ui.col({ key: "asset-series-press", w: "full", minW: 0, role: "button", label: openText + ": " + group.title, help: group.path, onPress: open }, [
    ui.col({ key: "asset-series-grid", w: "full", minW: 0, gap: 3 }, rows)
  ]);
  var countPin = ui.box({ key: "asset-series-count-pin", pin: { top: 6, left: 6 } }, [ui.badge({ key: "asset-series-count", text: countText, variant: "neutral" })]);
  var collage = ui.box({ key: "asset-series-collage", w: "full", minW: 0, clip: true, radius: 8 }, [press, countPin].concat(marks));
  return ui.col({
    key: key, w: "full", minW: 0, shrink: true, clip: true, fill: "surface-1", radius: 10, pad: 8, gap: 6,
    border: state.assetCursor === group.path ? "border-focus" : "border-weak", role: "group", label: group.title + " (" + countText + ")"
  }, [
    collage,
    ui.text(group.title, { key: "asset-series-title", size: 12, weight: "medium", color: "text-strong", truncate: true, help: group.dir }),
    ui.row({ key: "asset-series-actions", gap: 4, align: "center", wrap: true }, [
      areaText(host, group.path) ? ui.badge({ key: "asset-series-area", text: areaText(host, group.path), variant: "subtle" }) : null,
      ui.button({ key: "asset-series-open", text: openText, label: openText, icon: "eye", size: "small", variant: "ghost", onPress: open })
    ])
  ]);
}

module.exports = {
  qaStatusOf: qaStatusOf, aggregateStatus: aggregateStatus, statusBadge: statusBadge, pinnedMarks: pinnedMarks,
  kindChip: kindChip, videoPoster: videoPoster, posterHandle: posterHandle,
  groupDeliverableSeries: groupDeliverableSeries, groupsByDefault: groupsByDefault,
  seriesToggle: seriesToggle, renderGroupCard: renderGroupCard,
  placeText: placeText, durationText: durationText, moreButton: moreButton, renderBrandCard: renderBrandCard
};
