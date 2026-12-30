"use strict";

// Empty-state quick-pick gallery for the Preview tab: the latest finished
// deliverables in the active scope (5, 10 or 15).

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var assetPaths = require("../shell/asset-paths.js");
var studioUi = require("../shell/studio-ui.js");
var mediaCache = require("../shell/media-cache.js");
var assetsGroups = require("./assets-groups.js");
var specSheet = require("./preview-spec-sheet.js");
var media = require("./media-quick-actions.js");
var filmstrip = require("./preview-filmstrip.js");

var LIMITS = [5, 10, 15];
/** @type {Record<string, number>} */
var AREA_ORDER = { deliverables: 0, outputs: 1, exports: 2 };

var AREAS = [
  { id: "all", key: "assets.folder.all", fallback: "All" },
  { id: "deliverables", key: "assets.folder.deliverables", fallback: "Deliverables" },
  { id: "exports", key: "assets.folder.exports", fallback: "Exports" },
  { id: "outputs", key: "preview.area.outputs", fallback: "Outputs" }
];

/** @param {any} value @returns {string} */
function normalizeArea(value) {
  return AREAS.some(function (area) { return area.id === value; }) ? String(value) : "all";
}

/** @param {any} host @param {any} state @param {string} selected @returns {any} */
function areaFilters(host, state, selected) {
  return ui.row({ key: "preview-area-filters", gap: 4, wrap: true, w: "full", minW: 0 }, AREAS.map(function (area) {
    var active = area.id === selected;
    return ui.button({
      key: "preview-area-" + area.id, text: tr(host, area.key, area.fallback), size: "small",
      variant: active ? "primary" : "ghost", pressed: active,
      onPress: function () {
        state.previewAreaFilter = area.id;
        if (host && typeof host.fire === "function") host.fire();
      }
    });
  }));
}

/** @param {any} value @returns {number} */
function normalizeLimit(value) {
  return LIMITS.indexOf(Number(value)) >= 0 ? Number(value) : LIMITS[0];
}

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function tr(host, key, fallback, args) {
  var value = "";
  try {
    if (host && typeof host.t === "function") value = String(args === undefined ? host.t(key) : host.t(key, args));
  } catch (ignored) { value = ""; }
  if (!value || value === key) {
    value = String(fallback !== undefined ? fallback : key);
    if (args && typeof args === "object") {
      value = value.replace(/\{\{(\w+)\}\}/g, function (match, name) {
        return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : match;
      });
    }
  }
  return value;
}

/** @param {any} asset @param {any} state @returns {string} */
function companionPath(asset, state) {
  var raw = asset && typeof asset === "object" ? asset.companionPreview : "";
  if (typeof raw === "string" && raw.trim()) return projectScope.relativizePath(state || {}, raw.trim());
  if (raw && typeof raw === "object" && typeof raw.path === "string" && raw.path.trim()) {
    return projectScope.relativizePath(state || {}, raw.path.trim());
  }
  return "";
}

/**
 * Finished deliverables in the active scope: deliverables, outputs, then
 * exports, newest first within each.
 * @param {any} state
 * @returns {any[]}
 */
function finishedAssets(state) {
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  /** @type {any[]} */
  var found = [];
  list.forEach(function (/** @type {any} */ asset, /** @type {number} */ index) {
    if (!asset) return;
    var path = projectScope.relativizePath(state || {}, helpers.assetPathOf(asset));
    if (!path || !assetPaths.isFinishedDeliverable(path)) return;
    if (String((state && state.activeProject) || "all") !== "all" && !projectScope.assetInScope(state || {}, asset)) return;
    var raw = asset && typeof asset.modifiedAt === "string" ? Date.parse(asset.modifiedAt) : NaN;
    found.push({
      asset: asset,
      path: path,
      kind: String((asset && asset.kind) || helpers.classifyPath(path) || ""),
      area: AREA_ORDER[assetPaths.areaOf(path)],
      time: Number.isFinite(raw) ? raw : -Infinity,
      order: index
    });
  });
  return found.sort(function (/** @type {any} */ left, /** @type {any} */ right) {
    if (left.area !== right.area) return left.area - right.area;
    if (left.time > right.time) return -1;
    if (left.time < right.time) return 1;
    return left.order - right.order;
  });
}

/** @param {any} state @param {number} [limit] defaults to the chosen limit @returns {any[]} */
function latestQuickAssets(state, limit) {
  var max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : normalizeLimit(state && state.quickPickLimit);
  return finishedAssets(state).slice(0, max);
}

/** @param {any} host @param {any} state @returns {any} */
function limitSelect(host, state) {
  return ui.select({
    key: "preview-quick-picks-limit", w: 72,
    label: tr(host, "preview.quickPickCount", "Number of files to show"),
    value: String(normalizeLimit(state.quickPickLimit)),
    options: LIMITS.map(function (limit) { return { value: String(limit), label: String(limit) }; }),
    onChange: function (/** @type {any} */ event) {
      state.quickPickLimit = normalizeLimit(event && event.value);
      if (host && typeof host.fire === "function") host.fire();
    }
  });
}

/** @param {any} host @param {any} asset @param {string} path @param {any} state @returns {any} */
function quickThumbnail(host, asset, path, state) {
  var kind = String((asset && asset.kind) || helpers.classifyPath(path) || "");
  var source = filmstrip.masterThumbSource(state, asset, path);
  if (source === null) source = kind === "image" ? path : kind === "master" ? companionPath(asset, state) : "";
  return source ? mediaCache.viewImage(host, source, "thumb").handle : null;
}

/** @param {any} host @param {string} sessionId @param {string} path */
async function openPick(host, sessionId, path) {
  if (host && typeof host.requestOpen === "function") {
    try {
      await host.requestOpen({ sessionId: String(sessionId || ""), path: path, mode: "studio" });
    } catch (ignored) { /* host reports open errors */ }
    return;
  }
  if (host && typeof host.setPreviewPath === "function") {
    host.setPreviewPath(path);
  } else if (host && host.editors && host.editors.path && typeof host.editors.path.SetText === "function") {
    host.editors.path.SetText(path);
  }
}

/** @param {any} host @param {string} sessionId @param {string} path @param {string} anchorKey */
async function openPickMenu(host, sessionId, path, anchorKey) {
  try {
    var items = [
      { id: "browser", title: tr(host, "preview.openBrowser", "Open in Browser"), icon: "globe" },
      { id: "local", title: tr(host, "preview.openLocal", "Open in Local App"), icon: "monitor" },
      { id: "reveal", title: tr(host, "preview.reveal", "Reveal in Folder"), icon: "folder" },
      { id: "copy", title: tr(host, "actions.copyPath", "Copy path"), icon: "copy" }
    ];
    if (helpers.classifyPath(path) === "audio" || helpers.isPlayableVideoPath(path)) items.shift();
    var picked = await host.svc("Menu").OpenAsync({ anchorKey: anchorKey, label: tr(host, "assets.actions", "Asset actions"), items: items });
    if (picked === "browser") await host.requestOpen({ sessionId: String(sessionId || ""), path: path, mode: "browser" });
    else if (picked === "local") host.openLocalApp(path);
    else if (picked === "reveal") host.revealInExplorer(path);
    else if (picked === "copy") media.copyPath(host, path);
  } catch (err) {
    if (host && typeof host.logError === "function") host.logError("OC-Studio preview: quick pick menu", err);
  }
}

/** @param {any} host @param {string} sessionId @param {string} path @param {number} index @param {any} state */
function pickActions(host, sessionId, path, index, state) {
  var suffix = "-" + index;
  var buttons = [ui.button({ key: "preview-pick-open" + suffix, text: tr(host, "assets.preview", "Preview"), size: "small", variant: "ghost",
    onPress: async function () { await openPick(host, sessionId, path); } })];
  /** @type {Array<"A" | "B">} */ (["A", "B"]).forEach(function (slot) {
    var help = tr(host, "assets.compare" + slot, "Compare " + slot);
    buttons.push(ui.button({ key: "preview-pick-" + slot.toLowerCase() + suffix, text: slot, label: help, help: help, size: "small", variant: "ghost",
      pressed: state["compare" + slot] === path, onPress: function () { media.setCompareSlot(host, slot, path); } }));
  });
  var menu = null;
  try { menu = host && typeof host.svc === "function" ? host.svc("Menu") : null; } catch (ignored) { menu = null; }
  if (menu && typeof menu.OpenAsync === "function") {
    var more = tr(host, "assets.actions", "Asset actions"), key = "preview-pick-more" + suffix;
    buttons.push(ui.button({ key: key, text: "…", label: more, help: more, size: "small", variant: "ghost",
      onPress: async function () { await openPickMenu(host, sessionId, path, key); } }));
  }
  return ui.row({ key: "preview-pick-actions" + suffix, gap: 2, wrap: true, w: "full", minW: 0 }, buttons);
}

/** @param {any} host @param {string} sessionId @param {any} item @param {number} index @param {any} state @returns {any} */
function quickPickCard(host, sessionId, item, index, state) {
  var path = String(item.path || "");
  var name = String((item.asset && (item.asset.label || item.asset.title)) || helpers.baseName(path) || path);
  var handle = quickThumbnail(host, item.asset, path, state) || (item.kind === "video"
    ? (companionPath(item.asset, state) ? quickThumbnail(host, { kind: "image" }, companionPath(item.asset, state), state) : assetsGroups.posterHandle(host, item.asset))
    : null);
  var duration = item.kind === "video" || item.kind === "audio" ? studioUi.formatDurationClock(specSheet.durationOf(item.asset)) : "";
  var meta = [studioUi.typeBadgeText(path), specSheet.dimensionsOf(item.asset)].filter(Boolean).join(" · ");
  var proof = assetsGroups.statusBadge(host, assetsGroups.qaStatusOf(state, item.asset));
  var thumb = handle
    ? ui.box({ key: "preview-quick-pick-matte-" + index, fill: "surface-1", border: "border-weak", radius: 4, w: "full", minW: 0, h: 64, clip: true, align: "center", justify: "center" }, [
        ui.image({ key: "preview-quick-pick-image-" + index, image: handle, label: name, fit: "contain", w: "full", h: 64, radius: 4 })
      ])
    : ui.col({
        key: "preview-quick-pick-icon-" + index,
        fill: "surface-1",
        border: "border-weak",
        radius: 4,
        h: 64,
        align: "center",
        justify: "center"
      }, [
        ui.icon(item.kind === "video" ? "outline-video" : item.kind === "audio" ? "outline-audio" : item.kind === "document" ? "file-document" : "photo", {
          key: "preview-quick-pick-glyph-" + index, size: 20
        })
      ]);
  var visual = duration
    ? ui.box({ key: "preview-quick-pick-media-" + index, w: "full", minW: 0, clip: true }, [
        thumb,
        ui.box({ key: "preview-quick-pick-duration-pin-" + index, pin: { bottom: 4, right: 4 } }, [
          ui.badge({ key: "preview-quick-pick-duration-" + index, text: duration, variant: "neutral", mono: true })
        ])
      ])
    : thumb;
  var press = ui.col({
    key: "preview-quick-pick-" + index,
    gap: 4,
    w: "full",
    minW: 0,
    clip: true,
    role: "button",
    label: tr(host, "preview.quickOpenLatest", "Open latest: {{name}}", { name: name }),
    help: path,
    onPress: async function () { await openPick(host, sessionId, path); }
  }, [
    visual,
    ui.box({ key: "preview-quick-pick-name-box-" + index, w: "full", minW: 0, clip: true }, [
      ui.text(name, { key: "preview-quick-pick-name-" + index, size: 11, weight: "medium", color: "text-strong", truncate: true })
    ])
  ]);
  return ui.col({
    key: "preview-quick-pick-card-" + index,
    fill: "surface-2", border: "border-weak", radius: 8, pad: 6, gap: 4, w: "full", minW: 0, clip: true, hover: "surface-hover"
  }, [
    press,
    ui.row({ key: "preview-quick-pick-meta-row-" + index, gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, [
      meta ? ui.text(meta, { key: "preview-quick-pick-meta-" + index, size: 10, color: "text-weak" }) : null,
      proof
    ]),
    pickActions(host, sessionId, path, index, state)
  ]);
}

/** Button labels cannot truncate, so long filenames are capped; callers keep the full path in help. @param {string} name */
function capName(name) { return name.length > 28 ? name.slice(0, 27) + "…" : name; }

/** @param {any} host @param {string} sessionId @param {string} path @param {string} mode @param {string} [compareWith] */
async function requestProjectOpen(host, sessionId, path, mode, compareWith) {
  if (!path || !host || typeof host.requestOpen !== "function") return null;
  /** @type {any} */
  var request = { sessionId: String(sessionId || ""), path: String(path), mode: mode || "studio" };
  if (compareWith) request.compareWith = String(compareWith);
  try { return await host.requestOpen(request); } catch (err) {
    if (typeof host.logError === "function") host.logError("OC-Studio preview: open project path", err);
    return null;
  }
}

/** Quick open (single project) and recents. @param {any} host @param {any} state @param {string} sessionId @param {string} path @param {boolean} outOfScope @returns {any} */
function renderProjectFocus(host, state, sessionId, path, outOfScope) {
  var scope = projectScope.normalizeScope(state.activeProject);
  var all = scope === "all";
  if (all && path) return null;
  var scopeText = projectScope.scopeLabel(host, scope);
  var latest = projectScope.latestProjectAsset(state);
  var recent = projectScope.recentInScope(state, 3);
  /** @type {any[]} */
  var children = [];
  if (!all && (!path || outOfScope)) {
    if (latest) {
      var latestPath = projectScope.relativizePath(state, helpers.assetPathOf(latest));
      var latestName = String((latest && latest.label) || helpers.baseName(latestPath));
      children.push(ui.col({ key: "preview-quick-open-col", gap: 4, w: "full", minW: 0 }, [
        ui.text(tr(host, "preview.quickOpenHint", "Quick open in {{project}}", { project: scopeText }), { key: "preview-quick-hint", size: 12, wrap: true, w: "full", minW: 0 }),
        ui.button({ key: "preview-quick-open", text: tr(host, "preview.quickOpenLatest", "Open latest: {{name}}", { name: capName(latestName) }), icon: "eye", size: "small", variant: "primary", help: latestPath,
          onPress: async function () { await requestProjectOpen(host, sessionId, latestPath, "studio"); } })
      ]));
    } else {
      children.push(ui.text(tr(host, "preview.noProjectAssets", "No deliverables in {{project}} yet.", { project: scopeText }), { key: "preview-project-empty", size: 12, wrap: true, w: "full", minW: 0 }));
    }
  }
  if (recent.length) {
    var buttons = recent.map(function (/** @type {any} */ entry, /** @type {number} */ index) {
      var mode = entry.mode === "compare" ? "compare" : "studio";
      return ui.button({ key: "preview-recent-" + index, text: capName(helpers.baseName(entry.path)), icon: "eye", size: "small", variant: "ghost", help: entry.path,
        onPress: async function () { await requestProjectOpen(host, sessionId, entry.path, mode, entry.compareWith); } });
    });
    children.push(ui.col({ key: "preview-recent-col", gap: 4, w: "full", minW: 0 }, [
      ui.text(all ? tr(host, "preview.recentAll", "Recent previews") : tr(host, "preview.recentProject", "Recent in {{project}}", { project: scopeText }), { key: "preview-recent-label", size: 11, weight: "semibold", wrap: true, w: "full", minW: 0 }),
      ui.row({ key: "preview-recent-row", gap: 4, wrap: true }, buttons)
    ]));
  }
  return children.length ? ui.col({ key: "preview-project-focus", gap: 6, w: "full", minW: 0, clip: true }, children) : null;
}

/**
 * @param {any} host
 * @param {string} sessionId
 * @param {any} state
 * @param {any} [layout]
 * @returns {any}
 */
function renderQuickPickGallery(host, sessionId, state, layout) {
  var finished = finishedAssets(state);
  if (!finished.length) return null;
  var area = normalizeArea(state.previewAreaFilter);
  var inArea = area === "all" ? finished : finished.filter(function (/** @type {any} */ item) { return assetPaths.areaOf(item.path) === area; });
  var picks = inArea.slice(0, normalizeLimit(state.quickPickLimit));
  var width = studioUi.usableWidth(layout);
  var cols = layout && layout.isCompact ? 1 : width >= 900 ? 4 : width >= 640 ? 3 : width >= 380 ? 2 : 1;
  return ui.col({ key: "preview-quick-picks-section", gap: 6, w: "full", minW: 0 }, [
    ui.row({ key: "preview-quick-picks-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.icon("photo", { key: "preview-quick-picks-icon", size: 14 }),
      ui.box({ key: "preview-quick-picks-title-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(tr(host, "preview.latestDeliverables", "Latest deliverables"), {
          key: "preview-quick-picks-title", size: 12, weight: "semibold", color: "text-strong", truncate: true
        })
      ]),
      inArea.length > LIMITS[0] ? limitSelect(host, state) : null
    ]),
    areaFilters(host, state, area),
    picks.length
      ? ui.box({ key: "preview-quick-picks", cols: cols, gap: 6, w: "full", minW: 0 }, picks.map(function (/** @type {any} */ item, /** @type {number} */ index) {
        return quickPickCard(host, sessionId, item, index, state);
      }))
      : ui.text(tr(host, "preview.areaEmpty", "No finished files in this area yet."), { key: "preview-area-empty", size: 12, color: "text-weak", wrap: true, w: "full", minW: 0 })
  ]);
}

module.exports = {
  normalizeLimit: normalizeLimit,
  latestQuickAssets: latestQuickAssets,
  renderQuickPickGallery: renderQuickPickGallery,
  renderProjectFocus: renderProjectFocus
};
