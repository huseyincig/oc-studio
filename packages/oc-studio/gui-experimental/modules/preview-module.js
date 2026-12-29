"use strict";
// Modular Preview tab: path entry, clipboard/drop import, action row, dynamic
// previewer resolution through the Studio registry, and inspector cards below
// the preview body. Built-in media/doc previewers are registered here too.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var registryModule = require("../shell/studio-registry.js");
var projectScope = require("../shell/project-scope.js");
var mediaPreviewers = require("./previewers-media.js");
var docPreviewers = require("./previewers-docs.js");
var quickPicksModule = require("./preview-quick-picks.js");
var analysisModule = require("./preview-analysis.js");
var filmstrip = require("./preview-filmstrip.js");
var media = require("./media-quick-actions.js");
var specSheet = require("./preview-spec-sheet.js");
var teamUi = require("../shell/team-ui-state.js");
var studioUi = require("../shell/studio-ui.js");
var storyboard = require("./preview-storyboard.js");
var filePicker = require("./preview-file-picker.js");
/** @type {any} */
var builtinRegistry = null;
/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function tr(host, key, fallback, args) {
  try { if (host && typeof host.t === "function") { var value = host.t(key, args); if (value !== undefined && value !== null && String(value) && String(value) !== key) return String(value); } } catch (ignored) { /* fallback */ }
  return fallback || String(key || "");
}
/** @param {string} key @param {string} text @param {any} [extra] @param {() => any} [onPress] @returns {any} */
function btn(key, text, extra, onPress) {
  var p = extra || {};
  return ui.button({ key: key, text: text, icon: p.icon, size: p.size || "small", variant: p.variant || "ghost", disabled: p.disabled, pressed: p.pressed, label: p.label, loading: p.loading, help: p.help, onPress: onPress || p.onPress });
}
/** @param {any} host @param {string} label @param {any} err @returns {void} */
function logError(host, label, err) { try { if (host && typeof host.logError === "function") host.logError("OC-Studio preview: " + label, err); } catch (ignored) { /* best-effort */ } }
/** A malformed report must never break Preview. @param {any} host @param {string} sessionId @param {string} path @returns {any} */
function safeAnalysis(host, sessionId, path) {
  try { return analysisModule.renderAnalysis(host, sessionId, path); } catch (err) { logError(host, "analysis", err); return null; }
}
/** @returns {any} */
function builtin() {
  if (!builtinRegistry) {
    builtinRegistry = registryModule.createStudioRegistry(function () { /* built-in registry */ });
    docPreviewers.registerDocPreviewers(builtinRegistry);
    mediaPreviewers.registerMediaPreviewers(builtinRegistry);
  }
  return builtinRegistry;
}
/** @param {any} host @returns {any} */
function registryFor(host) { return host && host.registry && typeof host.registry.previewerFor === "function" ? host.registry : builtin(); }
/** @param {any} registry @param {any} asset @param {any} host @returns {any} */
function findPreviewer(registry, asset, host) {
  var found = null;
  if (registry && typeof registry.previewerFor === "function") { try { found = registry.previewerFor(asset, host); } catch (err) { logError(host, "previewerFor", err); } }
  if (found) return found;
  var built = builtin();
  if (built !== registry && typeof built.previewerFor === "function") { try { return built.previewerFor(asset, host); } catch (err) { logError(host, "previewerFor", err); } }
  return null;
}
/** @param {any} host @param {string} sessionId @param {string} path @returns {Promise<boolean>} */
async function openInBrowser(host, sessionId, path) {
  if (host && typeof host.requestOpen === "function") {
    try { await host.requestOpen({ sessionId: sessionId, path: path, mode: "browser" }); return true; } catch (err) { logError(host, "open browser", err); return false; }
  }
  try {
    var browser = host && typeof host.svc === "function" ? host.svc("Browser") : null;
    if (browser && typeof browser.OpenAsync === "function") { await browser.OpenAsync({ url: path, sessionId: sessionId }); return true; }
    if (browser && typeof browser.Open === "function") { browser.Open(path, sessionId); return true; }
  } catch (err) { logError(host, "open browser", err); }
  return false;
}
/** @param {any} host @param {string} path @returns {void} */
function openLocal(host, path) {
  var opened = false;
  try {
    if (host && typeof host.openLocalApp === "function") opened = Boolean(host.openLocalApp(path));
    else { var system = host && typeof host.svc === "function" ? host.svc("System") : null; opened = Boolean(system && typeof system.OpenPath === "function" && system.OpenPath(path)); }
  } catch (ignored) { opened = false; }
  if (!opened && host && typeof host.toastError === "function") { try { host.toastError(tr(host, "toast.previewFailed", "Could not open the preview"), path); } catch (ignored) { /* toast */ } }
}
/** @param {any} host @param {string} path @returns {any} */
function buildAsset(host, path) {
  var state = host && host.state ? host.state : {};
  var relative = projectScope.relativizePath(state, path);
  var list = Array.isArray(state.assets) ? state.assets : [];
  var found = null;
  for (var index = 0; index < list.length; index += 1) { if (projectScope.relativizePath(state, helpers.assetPathOf(list[index])) === relative) { found = list[index]; break; } }
  var kind = found && found.kind ? String(found.kind) : helpers.classifyPath(relative);
  /** @type {any} */
  var asset = { path: relative, kind: kind, label: found && found.label ? String(found.label) : helpers.baseName(relative) };
  if (found) {
    if (found.assetRole) asset.assetRole = String(found.assetRole);
    if (found.companionPreview !== undefined && found.companionPreview !== null) asset.companionPreview = found.companionPreview;
    if (found.absolutePath) asset.absolutePath = String(found.absolutePath);
  }
  if (!asset.assetRole && (kind === "master" || helpers.isMasterFile(relative))) asset.assetRole = "master";
  return asset;
}
/** @param {any} host @param {string} sessionId @param {any} asset @returns {any} */
function fallbackCard(host, sessionId, asset) {
  var path = asset && asset.path ? String(asset.path) : "";
  var kind = asset && asset.kind ? String(asset.kind) : helpers.classifyPath(path);
  var isDoc = kind === "document" || kind === "master";
  var title = isDoc ? tr(host, "preview.documentCard", "Document") : tr(host, "preview.unsupported", "This file type opens in the local app or browser.");
  return ui.col({ key: "preview-file-card", gap: 8, w: "full", minW: 0, clip: true }, [
    ui.row({ key: "preview-file-head", gap: 8, align: "center", wrap: true, w: "full", minW: 0 }, [
      ui.icon(isDoc ? "file-document" : "globe", { key: "preview-file-icon", size: 18 }),
      ui.box({ key: "preview-file-title-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(title, { key: "preview-file-title", size: 13, weight: "semibold", wrap: true, w: "full", minW: 0 })
      ])
    ]),
    ui.text(path, { key: "preview-fallback-path", size: 12, mono: true, selectable: true, truncate: true }),
    ui.text(tr(host, "preview.externalHint", "Preview this file in the Desktop Browser or open it with the default local app."), { key: "preview-file-hint", size: 12, wrap: true, w: "full", minW: 0 }),
    ui.row({ key: "preview-file-actions", gap: 6, wrap: true }, [
      btn("preview-file-browser", tr(host, "preview.openBrowser", "Open in Browser"), { icon: "globe", variant: "primary" }, async function () { await openInBrowser(host, sessionId, path); }),
      btn("preview-file-open", tr(host, "preview.openFile", "Open File"), { icon: "monitor" }, function () { openLocal(host, path); })
    ])
  ]);
}
/** @param {any} view @param {any} host @param {string} sessionId @param {any} asset @param {any} registry @param {any} [layout] @returns {any} */
function previewBody(view, host, sessionId, asset, registry, layout) {
  var previewer = findPreviewer(registry, asset, host);
  if (previewer) {
    var render = typeof previewer.render === "function" ? previewer.render : (typeof previewer.renderPreview === "function" ? previewer.renderPreview : previewer.preview);
    if (typeof render === "function") {
      try { var node = render.call(previewer, asset, host, view, sessionId, layout); if (node !== undefined && node !== null) return node; } catch (err) { logError(host, "previewer.render", err); }
    }
  }
  return fallbackCard(host, sessionId, asset);
}
/** @param {any} host @param {string} sessionId @returns {any[]} */
function actionRow(host, sessionId) {
  var state = host && host.state ? host.state : {};
  var path = state.previewPath ? projectScope.relativizePath(state, String(state.previewPath)) : "";
  if (!path) return [];
  var sid = sessionId || state.sessionId || "";
  /** @type {any[]} */
  /** @param {"A" | "B"} slot */
  function compareWith(slot) {
    var fallback = "Set as Compare " + slot;
    var key = slot === "A" ? "preview.compareWithA" : "preview.compareWith";
    return btn("preview-compare-" + slot.toLowerCase(), tr(host, key, fallback), { icon: "split" }, function () {
      media.setCompareSlot(host, slot, path);
      pausePreviewMedia(host);
      teamUi.rememberReturn(state, "compare");
      state.tab = "compare";
      try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
    });
  }
  /** @type {any[]} */
  var buttons = [
    btn("preview-pin", tr(host, "preview.pinTab", "Pin in Tab"), { icon: "eye" }, function () {
      try { if (host && typeof host.openInspect === "function") host.openInspect({ kind: "asset", path: path }); } catch (err) { logError(host, "pin in tab", err); }
    }),
    btn("preview-reveal", tr(host, "preview.reveal", "Reveal in Folder"), { icon: "folder" }, function () {
      try {
        if (host && typeof host.revealInExplorer === "function") host.revealInExplorer(path);
        else if (host && typeof host.svc === "function") { var system = host.svc("System"); if (system && typeof system.Reveal === "function") system.Reveal(path); }
      } catch (ignored) { /* path may be remote */ }
    }),
    btn("preview-local", tr(host, "preview.openLocal", "Open in Local App"), { icon: "monitor" }, function () { openLocal(host, path); }),
    // The Browser pane has no player for local audio or video.
    !helpers.isUrlLike(path) && (helpers.classifyPath(path) === "audio" || helpers.isPlayableVideoPath(path)) ? null
      : btn("preview-browser", tr(host, "preview.openBrowser", "Open in Browser"), { icon: "globe" }, async function () { await openInBrowser(host, sid, path); }),
    compareWith("A"),
    compareWith("B")
  ];
  if (typeof ui.openInButton === "function") buttons.push(ui.openInButton({ key: "preview-open-in", path: path }));
  if (media.canAttachQuote(host)) buttons.push(btn("preview-quote", tr(host, "actions.attachQuote", "Attach to chat"), { icon: "speech-bubble" }, function () {
    media.attachAssetQuote(host, path, helpers.baseName(path));
  }));
  return [ui.row({ key: "preview-actions", gap: 6, wrap: true, w: "full", minW: 0 }, buttons.filter(Boolean))];
}
/** @type {Record<string, string>} */
var KIND_LABELS = { video: "Video", image: "Image", audio: "Audio", document: "Document", master: "Master", web: "Web" };
/** @param {any} host @param {string} kind @returns {any} */
function kindBadge(host, kind) {
  var fallback = KIND_LABELS[kind];
  return fallback ? ui.badge({ key: "preview-kind-badge", text: tr(host, "preview.kind." + kind, fallback), variant: "subtle" }) : null;
}
/** @param {any} view @param {any} host @param {string} sessionId @param {any} reg @param {any} target @returns {any[]} */
function inspectorNodes(view, host, sessionId, reg, target) {
  if (!reg || typeof reg.inspectorsFor !== "function") return [];
  var inspectors = [];
  try { inspectors = reg.inspectorsFor(target, host) || []; } catch (err) { logError(host, "inspectorsFor", err); return []; }
  /** @type {any[]} */
  var nodes = [];
  inspectors.forEach(function (/** @type {any} */ inspector, /** @type {number} */ index) {
    if (!inspector) return;
    var render = typeof inspector.render === "function" ? inspector.render : (typeof inspector.renderInspector === "function" ? inspector.renderInspector : null);
    if (typeof render !== "function") return;
    try { var node = render.call(inspector, target, host, view, sessionId); if (node !== undefined && node !== null) nodes.push(node); } catch (err) { logError(host, "inspector.render#" + String(inspector.id || index), err); }
  });
  return nodes;
}
/** @param {any} host @param {string} sessionId @param {string} path @param {string} mode @param {string} [compareWith] @returns {Promise<any>} */
function requestProjectOpen(host, sessionId, path, mode, compareWith) {
  if (!path || !host || typeof host.requestOpen !== "function") return Promise.resolve(null);
  /** @type {any} */
  var request = { sessionId: String(sessionId || ""), path: String(path), mode: mode || "studio" };
  if (compareWith) request.compareWith = String(compareWith);
  try { return Promise.resolve(host.requestOpen(request)); } catch (err) { logError(host, "open project path", err); return Promise.resolve(null); }
}
/** Keep the file being closed reachable from the recent previews. @param {any} state */
function rememberClosed(state) {
  if (!state.previewPath) return;
  var path = projectScope.relativizePath(state, String(state.previewPath));
  var rest = (Array.isArray(state.recentPreviews) ? state.recentPreviews : []).filter(function (/** @type {any} */ entry) {
    return projectScope.relativizePath(state, String((typeof entry === "string" ? entry : entry && entry.path) || "")) !== path;
  });
  state.recentPreviews = [{ path: path, mode: "studio" }].concat(rest).slice(0, 10);
}
/** @param {any} host @returns {void} */
function clearPreview(host) {
  var h = host || {};
  var state = h.state || {};
  try { if (typeof h.stopAudio === "function") h.stopAudio(); else if (typeof h.pauseAudio === "function") h.pauseAudio(); } catch (ignored) { /* audio */ }
  try { if ((!state.videoSurface || state.videoSurface === "preview") && typeof h.releaseVideo === "function") h.releaseVideo(); } catch (ignored) { /* video */ }
  try { if (typeof h.releaseClipboardImage === "function") h.releaseClipboardImage(); else state.clipboardImage = null; } catch (ignored) { state.clipboardImage = null; }
  rememberClosed(state);
  if (typeof h.setPreviewPath === "function") { try { h.setPreviewPath(""); } catch (ignored) { state.previewPath = ""; } }
  else { state.previewPath = ""; }
  try { if (h.editors && h.editors.path && typeof h.editors.path.SetText === "function") h.editors.path.SetText(""); } catch (ignored) { /* editor */ }
  try { if (typeof h.fire === "function") h.fire(); } catch (ignored) { /* disposed */ }
}
/** @param {any} host @returns {void} */
function pausePreviewMedia(host) {
  var state = (host && host.state) || {};
  var previewOwned = !state.audioSurface || state.audioSurface === "preview";
  try { if (previewOwned && host && typeof host.pauseAudio === "function") host.pauseAudio(); } catch (ignored) { /* audio */ }
  try { if (state.videoId && (!state.videoSurface || state.videoSurface === "preview")) host.svc("Video").Pause(state.videoId); } catch (ignored) { /* released */ }
}
/** Return to the tab that opened Preview; a directly opened Preview clears back to its list. @param {any} host @returns {void} */
function goBack(host) {
  var state = (host && host.state) || {};
  var origin = state.returnTo;
  if (!origin || !origin.tab || origin.tab === "preview") { state.returnTo = null; clearPreview(host); return; }
  pausePreviewMedia(host);
  teamUi.popReturn(state);
  try { if (typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
}
/** @param {any} state @returns {string[]} */
function siblingPreviewPaths(state) {
  var list = Array.isArray(state && state.assets) ? state.assets : [];
  /** @type {string[]} */
  var paths = [];
  /** @type {Record<string, boolean>} */
  var seen = {};
  for (var i = 0; i < list.length; i += 1) {
    var item = list[i];
    if (!item || !projectScope.assetInScope(state, item)) continue;
    var rel = projectScope.relativizePath(state, helpers.assetPathOf(item));
    if (!rel || seen[rel]) continue;
    seen[rel] = true;
    paths.push(rel);
  }
  return paths;
}
var SPLIT_AT = 860;
/**
 * The open file: one column, or stage and facts beside series and analysis on wide panes.
 * Masters lay out their own two columns, so they keep the full width.
 * @param {any[]} body @param {any} view @param {any} h @param {string} sid @param {string} path @param {any} registry @param {any} layout
 */
function pushActive(body, view, h, sid, path, registry, layout) {
  var state = h.state || {};
  var asset = buildAsset(h, path);
  var width = studioUi.usableWidth(layout);
  var canSplit = width >= SPLIT_AT && asset.kind !== "master";
  var columnWidth = canSplit ? Math.floor((width - 10) * 0.6) : 0;
  var columnLayout = canSplit ? { width: columnWidth, contentWidth: columnWidth } : layout;
  /** @type {any[]} */
  var series = [];
  var sideWidth = width - 10 - columnWidth;
  var strip = filmstrip.renderFilmstrip(h, sid, path, canSplit ? { width: sideWidth, contentWidth: sideWidth } : layout);
  if (strip) series.push(strip);
  /** @type {any[]} */
  var review = [];
  var analysis = safeAnalysis(h, sid, path);
  if (analysis) review.push(ui.text(tr(h, "preview.analysis.title", "Analysis & QA"), { key: "preview-analysis-heading", size: 12, weight: "semibold" }), analysis);
  review = review.concat(inspectorNodes(view, h, sid, registry, { kind: "asset", asset: asset, path: path }));
  var split = canSplit && series.length + review.length > 0;
  if (!split) columnLayout = layout;
  var stage = [previewBody(view, h, sid, asset, registry, layout)];
  // The web card draws its own embed; other previewers (URL ending in .png etc.) would hide it.
  var previewer = findPreviewer(registry, asset, h);
  if (state.embedId && state.embedUrl === state.previewPath && !(previewer && previewer.id === "web") && typeof ui.embed === "function") {
    stage.push(ui.embed({ key: "preview-embed", embed: state.embedId, w: "full", h: 280, radius: 8 }));
  }
  var facts = [media.pathLine(h, "preview-path", ui.text(path, { key: "preview-path", size: 12, mono: true, selectable: true, truncate: true }), path)];
  var spec = specSheet.renderSpecSheet(h, projectScope.findAsset(state, path), "preview-meta", "", columnLayout);
  if (spec) facts.push(spec);
  var scenes = storyboard.renderStoryboard(h, sid, path, columnLayout);
  if (scenes) facts.push(scenes);
  if (!split) {
    stage.concat(series, facts, review).forEach(function (node) { body.push(node); });
    return;
  }
  body.push(ui.row({ key: "preview-split", gap: 10, align: "start", w: "full", minW: 0 }, [
    ui.col({ key: "preview-col-main", grow: 3, shrink: true, minW: 0, clip: true, gap: 8 }, stage.concat(facts)),
    ui.col({ key: "preview-col-side", grow: 2, shrink: true, minW: 0, clip: true, gap: 8 }, series.concat(review))
  ]));
}
/**
 * Render the Preview tab for a session.
 * @param {any} view render View (Handler/Memo)
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] optional layout info ({ width, isCompact })
 * @returns {any}
 */
function renderPreview(view, host, sessionId, layout) {
  var h = host || {};
  var state = h.state || {};
  var sid = String(sessionId || state.sessionId || "");
  var path = state.previewPath ? projectScope.relativizePath(state, String(state.previewPath)) : "";
  var hasClipboard = Boolean(state.clipboardImage && state.clipboardImage.image);
  var hasActivePreview = Boolean(path || hasClipboard);
  var outOfScope = Boolean(path) && String(state.activeProject || "all") !== "all" && !projectScope.pathInScope(state, path);
  var siblings = path ? siblingPreviewPaths(state) : [];
  var siblingIdx = path ? siblings.indexOf(path) : -1;
  var originTab = state.returnTo && state.returnTo.tab;
  var backText = originTab && originTab !== "assets" && originTab !== "preview"
    ? tr(h, "team.lab.back", "Back") : tr(h, "preview.back", "Back to list");
  // When Back leaves for another tab, the Preview list stays one press away.
  var listButton = hasActivePreview && originTab && originTab !== "preview"
    ? btn("preview-list", tr(h, "preview.back", "Back to list"), { icon: "folder", variant: "ghost" }, function () { clearPreview(h); })
    : null;
  /** @type {any[]} */
  var backItems = [
    hasActivePreview
      ? btn("preview-back", backText, { icon: "arrow-left", variant: "ghost" }, function () { goBack(h); })
      : null,
    listButton
  ];
  /** @type {any[]} */
  var titleItems = [
    ui.box({ key: "preview-heading-box", grow: 1, shrink: true, minW: 0, clip: true }, [
      ui.text(path ? helpers.baseName(path) : tr(h, "preview.title", "Deliverable preview"), { key: "preview-heading", size: 13, weight: "semibold", truncate: true, help: path || undefined })
    ]),
    path ? kindBadge(h, buildAsset(h, path).kind) : null
  ];
  /** @type {any[]} */
  var navItems = [
    siblingIdx >= 0 && siblings.length > 1
      ? ui.row({ key: "preview-nav-group", gap: 4, align: "center" }, [
          btn("preview-prev", tr(h, "preview.prev", "Previous"), { icon: "chevron-left", disabled: siblingIdx <= 0 }, async function () {
            if (siblingIdx > 0) await requestProjectOpen(h, sid, siblings[siblingIdx - 1], "studio");
          }),
          ui.text(String(siblingIdx + 1) + " / " + String(siblings.length), { key: "preview-nav-counter", size: 11, color: "text-weak", mono: true }),
          btn("preview-next", tr(h, "preview.next", "Next"), { icon: "chevron-right", disabled: siblingIdx >= siblings.length - 1 }, async function () {
            if (siblingIdx < siblings.length - 1) await requestProjectOpen(h, sid, siblings[siblingIdx + 1], "studio");
          })
        ])
      : null,
    projectScope.scopeBadge(h, state, "preview-project-badge"),
    outOfScope ? ui.badge({ key: "preview-out-of-scope-badge", text: tr(h, "preview.outOfScope", "Preview is from another project"), variant: "warning", icon: "warning" }) : null
  ];
  // One row crushes the title to a sliver on narrow panes.
  var split = Boolean(layout && (layout.isCompact || (typeof layout.width === "number" && layout.width < 460)));
  // Two Back buttons would crush a narrow title, so they get their own row.
  var header = split
    ? ui.col({ key: "preview-header", gap: 6, w: "full", minW: 0 }, [
      listButton ? ui.row({ key: "preview-header-back", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, backItems) : null,
      ui.row({ key: "preview-header-title", gap: 6, align: "center", w: "full", minW: 0 }, listButton ? titleItems : backItems.concat(titleItems)),
      navItems.some(Boolean) ? ui.row({ key: "preview-header-nav", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, navItems) : null
    ].filter(Boolean))
    : ui.row({ key: "preview-header", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, backItems.concat(titleItems, navItems));
  var focusNode = quickPicksModule.renderProjectFocus(h, state, sid, path, outOfScope);
  var registry = registryFor(h);
  var compact = Boolean(layout && (layout.isCompact || (typeof layout.width === "number" && layout.width < 380)));
  /** @type {any[]} */
  var body = [];
  if (state.clipboardImage && state.clipboardImage.image && !path) {
    var capture = state.clipboardImage;
    var caption = tr(h, "preview.clipboardCaption", "Clipboard image ({{width}}×{{height}})", { width: capture.width, height: capture.height });
    body.push(ui.image({ key: "clipboard-image", image: capture.image, label: caption, fit: "contain", preview: true, w: "full", h: 300, radius: 8 }));
    body.push(ui.text(caption, { key: "clipboard-caption", size: 12 }));
  } else if (path) {
    pushActive(body, view, h, sid, path, registry, layout);
  } else {
    body.push(ui.text(tr(h, "preview.empty", "Pick an asset from Assets, paste a path below, or drop a file here."), { key: "preview-empty", size: 13, color: "text-weak", wrap: true, w: "full", minW: 0 }));
    var projectAnalysis = safeAnalysis(h, sid, "");
    if (projectAnalysis) body.push(projectAnalysis);
  }
  if (!path && state.embedId && typeof ui.embed === "function") {
    body.push(ui.text(tr(h, "preview.embedTitle", "Embedded browser preview"), { key: "embed-title", size: 12, weight: "semibold" }));
    body.push(ui.embed({ key: "preview-embed", embed: state.embedId, w: "full", h: 280, radius: 8 }));
  }
  var editor = h.editors && h.editors.path ? h.editors.path : null;
  var typed = "";
  if (editor && typeof editor.Text === "function") { try { typed = String(editor.Text() || ""); } catch (ignored) { typed = ""; } }
  /** @type {any[]} */
  var pathChildren = [];
  if (editor) {
    pathChildren.push(ui.field({
      key: "preview-path-field", editor: editor, grow: 1, shrink: true, minW: 0, placeholder: tr(h, "preview.pathPlaceholder", "Workspace path, e.g. out/key-visual.png"), icon: "folder", clearable: Boolean(typed),
      onPaste: async function (/** @type {any} */ event) { await media.handlePaste(h, sid, event); },
      onSubmit: async function (/** @type {any} */ event) {
        var text = (event && event.text) || (typeof editor.Text === "function" ? editor.Text() : "");
        var target = projectScope.relativizePath(state, String(text || ""));
        if (target && h && typeof h.requestOpen === "function") { try { await h.requestOpen({ sessionId: sid, path: target, mode: "studio" }); } catch (err) { logError(h, "open path", err); } }
      }
    }));
  }
  pathChildren.push(btn("preview-open-path", tr(h, "preview.openPath", "Open path"), { icon: "eye", variant: "primary", disabled: !editor }, async function () {
    var text = editor && typeof editor.Text === "function" ? String(editor.Text() || "") : "";
    var target = projectScope.relativizePath(state, text);
    if (target && h && typeof h.requestOpen === "function") { try { await h.requestOpen({ sessionId: sid, path: target, mode: "studio" }); } catch (err) { logError(h, "open path", err); } }
  }));
  var quickPicks = !path && !hasClipboard ? quickPicksModule.renderQuickPickGallery(h, sid, state, layout) : null;
  var picker = filePicker.renderFilePicker(h, path, layout, function (/** @type {string} */ selected) {
    return requestProjectOpen(h, sid, selected, "studio");
  });
  var stageCard = ui.col({
    key: "preview-stage",
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8,
    w: "full",
    minW: 0,
    clip: true
  }, path ? body : body.concat(actionRow(h, sid)));
  var pathRow = ui.row({ key: "preview-path-row", gap: 6, wrap: true, w: "full", minW: 0 }, pathChildren);
  var importRow = ui.row({ key: "preview-import-row", gap: 6, wrap: true }, [
    btn("preview-pick", tr(h, "preview.pickFile", "Pick reference file"), { icon: "plus" }, async function () { try { if (h && typeof h.pickReferenceFile === "function") await h.pickReferenceFile(sid); } catch (err) { logError(h, "pick file", err); } }),
    btn("preview-paste", tr(h, "preview.pasteImage", "Paste clipboard image"), { icon: "copy" }, async function () { try { if (h && typeof h.pasteClipboardImage === "function") await h.pasteClipboardImage(sid); } catch (err) { logError(h, "paste image", err); } })
  ]);
  var dropProps = /** @type {any} */ ({
    key: "preview-dropzone", group: "oc-studio-assets", w: "full", minW: 0,
    onDrop: async function (/** @type {any} */ event) {
      var dropped = event && event.data ? String(event.data) : "";
      if (dropped && h && typeof h.importReference === "function") { try { await h.importReference(sid, dropped); } catch (err) { logError(h, "drop import", err); } }
    }
  });
  var dropHint = ui.text(tr(h, "preview.dropHint", "Drop a client reference file to preview it"), {
    key: "preview-drop-hint", size: 12, color: "text-weak", wrap: true, w: "full", minW: 0
  });
  var stageDropZone = ui.dropZone(dropProps, [stageCard]);
  /** @type {any[]} */
  var contentChildren;
  if (hasActivePreview) {
    // Show the artwork right under the header before input controls; keep the
    // drop target wrapped around the stage so drops work across the preview.
    contentChildren = [header].concat(path ? actionRow(h, sid) : [], [stageDropZone]);
    if (focusNode) contentChildren.push(focusNode);
    if (picker) contentChildren.push(picker);
    contentChildren.push(pathRow, importRow, dropHint);
  } else {
    contentChildren = [header, focusNode, picker, pathRow, importRow].filter(Boolean);
    if (quickPicks) contentChildren.push(quickPicks);
    contentChildren.push(stageDropZone, dropHint);
  }
  var content = ui.col({ key: "preview-content", gap: 10, pad: compact ? 8 : 12, w: "full", minW: 0, clip: true }, contentChildren);
  return ui.frame({
    key: "preview-frame", gap: 0,
    onFileDrop: async function (/** @type {any} */ event) {
      var paths = event && Array.isArray(event.paths) ? event.paths : [];
      if (paths.length && h && typeof h.importReference === "function") { try { await h.importReference(sid, String(paths[0])); } catch (err) { logError(h, "file drop", err); } }
    }
  }, [content]);
}
/**
 * Register the preview tab and all built-in media/doc previewers.
 * @param {any} registry studio registry
 * @param {any} [host] studio host captured for tab renders
 * @returns {any} tab handle
 */
function registerPreviewModule(registry, host) {
  var reg = registry || (host && host.registry) || null;
  if (!reg) return null;
  docPreviewers.registerDocPreviewers(reg);
  mediaPreviewers.registerMediaPreviewers(reg);
  if (typeof reg.registerTab !== "function") return null;
  if (host && !host.registry) { try { host.registry = reg; } catch (ignored) { /* frozen host */ } }
  return reg.registerTab({
    id: "preview", title: "Preview", titleKey: "tab.preview", icon: "eye", order: 10,
    render: function (/** @type {any} */ view, /** @type {any} */ ctx, /** @type {any} */ sid, /** @type {any} */ layout) {
      return renderPreview(view, host || ctx || {}, sid || "", layout);
    }
  });
}
module.exports = { renderPreview: renderPreview, registerPreviewModule: registerPreviewModule };
