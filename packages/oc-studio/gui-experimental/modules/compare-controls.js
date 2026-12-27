"use strict";
// Compare controls: mode picker, path editors, set/swap/clear actions and quick pairs.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");
var comparePairs = require("./compare-pairs.js");
var media = require("./media-quick-actions.js");
var specSheet = require("./preview-spec-sheet.js");
var studioUi = require("../shell/studio-ui.js");

/** @param {any} host @param {string} key @param {any} [args] @param {string} [fallback] @returns {string} */
function safeT(host, key, args, fallback) {
  var raw = ""; try { if (host && typeof host.t === "function") raw = String(args === undefined ? host.t(key) : host.t(key, args)); } catch (ignored) { raw = ""; }
  if ((!raw || raw === key) && fallback !== undefined) return String(fallback);
  return raw || String(fallback !== undefined ? fallback : key);
}
/** @param {any} value @returns {string} */
function companionPath(value) {
  if (typeof value === "string") return value;
  return value && typeof value === "object" ? String(value.path || value.file || "") : "";
}
/** Narrow panes stack both the path fields and the two media panes. @param {any} layout @returns {boolean} */
function isStacked(layout) { return Boolean(layout && (layout.isCompact || layout.width < 460)); }
/** @param {string} path @returns {{ dir: string, stem: string }} */
function splitPath(path) {
  var text = String(path || ""), slash = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\"));
  var name = slash >= 0 ? text.slice(slash + 1) : text, dot = name.lastIndexOf(".");
  return { dir: slash >= 0 ? text.slice(0, slash + 1).toLowerCase() : "", stem: dot > 0 ? name.slice(0, dot) : name };
}
/** @param {any} state @returns {any[]} */
function findQuickPairs(state) {
  /** @type {any[]} */
  var pairs = [];
  /** @type {Record<string, number>} */
  var seen = {};
  var activeProject = projectScope.normalizeScope(state && state.activeProject);
  var limit = 3;
  /** @param {string} first @param {string} second */
  function addPair(first, second) {
    if (pairs.length >= limit) return;
    var a = String(first || ""), b = String(second || "");
    if (!a || !b || a === b) return;
    if (activeProject !== "all") {
      if (!projectScope.pathInScope(state, a) || !projectScope.pathInScope(state, b)) return;
    }
    var dedupe = [a, b].slice().sort().join("|");
    if (seen[dedupe]) return;
    seen[dedupe] = 1;
    pairs.push({ a: a, b: b });
  }
  /** @type {Record<string, { raw?: string, clean?: string, versions: { version: number, path: string }[] }>} */
  var groups = {};
  var assets = state && Array.isArray(state.assets) ? state.assets : [];
  var scopedAssets = activeProject === "all" ? assets : assets.filter(function (/** @type {any} */ entry) {
    if (entry && typeof entry === "object") return projectScope.assetInScope(state, entry);
    return projectScope.pathInScope(state, String(entry || ""));
  });
  scopedAssets.forEach(function (/** @type {any} */ entry) {
    var rawPath = typeof entry === "string" ? entry : String(entry && (entry.path || entry.file) || "");
    var path = projectScope.relativizePath(state, rawPath);
    if (!path) return;
    var asset = entry && typeof entry === "object" ? entry : { path: path };
    var companion = companionPath(asset.companionPreview);
    if (companion) companion = projectScope.relativizePath(state, companion);
    if (companion) {
      if (asset.assetRole === "export") addPair(companion, path);
      else if (asset.assetRole === "master" || !asset.assetRole) addPair(path, companion);
    }
    var parts = splitPath(path);
    var rawClean = /^(.*?)[-_](raw|clean)$/i.exec(parts.stem);
    if (rawClean) {
      var rcKey = parts.dir + rawClean[1].toLowerCase();
      if (!groups[rcKey]) groups[rcKey] = { versions: [] };
      if (rawClean[2].toLowerCase() === "raw") groups[rcKey].raw = path; else groups[rcKey].clean = path;
    }
    var revision = /^(.*?)[-_ ]?v(\d+)$/i.exec(parts.stem);
    if (revision) {
      var revKey = parts.dir + revision[1].toLowerCase();
      if (!groups[revKey]) groups[revKey] = { versions: [] };
      groups[revKey].versions.push({ version: Number(revision[2]), path: path });
    }
  });
  Object.keys(groups).forEach(function (/** @type {string} */ key) {
    var group = groups[key];
    if (group.raw && group.clean) addPair(group.raw, group.clean);
    if (group.versions.length >= 2) {
      group.versions.sort(function (/** @type {any} */ left, /** @type {any} */ right) { return left.version - right.version; });
      for (var i = 1; i < group.versions.length; i += 1) { addPair(group.versions[i - 1].path, group.versions[i].path); if (pairs.length >= limit) break; }
    }
  });
  // Up to two extra slots so master/export and version pairs never hide creative comparisons.
  limit = pairs.length + 2;
  comparePairs.addCreativePairs(scopedAssets.map(function (/** @type {any} */ entry) {
    return projectScope.relativizePath(state, helpers.assetPathOf(entry));
  }).filter(Boolean).sort(), addPair);
  return pairs;
}
/** Middle-truncate long filenames, keeping the version suffix and extension visible. @param {string} name @returns {string} */
function shortName(name) {
  return name.length > 18 ? name.slice(0, 8) + "…" + name.slice(-9) : name;
}
/** @param {any} host @param {any} state @returns {any} */
function quickPairsRow(host, state) {
  var pairs = findQuickPairs(state);
  if (!pairs.length) return null;
  var pills = pairs.map(function (/** @type {any} */ pair, /** @type {number} */ index) {
    var names = helpers.baseName(pair.a) + " ↔ " + helpers.baseName(pair.b);
    return ui.button({ key: "compare-pair-" + index, text: shortName(helpers.baseName(pair.a)) + " ↔ " + shortName(helpers.baseName(pair.b)), label: names,
      help: names, icon: "split", size: "small", variant: "ghost",
      onPress: function () {
        state.compareA = pair.a; state.compareB = pair.b;
        if (host.editors && host.editors.compareA) host.editors.compareA.SetText(pair.a);
        if (host.editors && host.editors.compareB) host.editors.compareB.SetText(pair.b);
        if (typeof host.fire === "function") host.fire();
      } });
  });
  return ui.row({ key: "compare-pairs", gap: 6, wrap: true, align: "center" }, [
    ui.text(safeT(host, "compare.quickPairs", undefined, "Quick pairs"), { key: "compare-pairs-label", size: 12, color: "text-weak" })
  ].concat(pills));
}
/** @param {any} host @param {any} state @returns {any[]} */
function compareModeItems(host, state) {
  /** @type {any[]} */
  var items = [
    { id: "split", label: safeT(host, "compare.mode.split", undefined, "Split") },
    { id: "curtain", label: safeT(host, "compare.mode.curtain", undefined, "Curtain") }
  ];
  var modes = [];
  try { if (host && host.registry && typeof host.registry.compareModesFor === "function") modes = host.registry.compareModesFor(host) || []; } catch (ignored) { modes = []; }
  (Array.isArray(modes) ? modes : []).forEach(function (/** @type {any} */ def) {
    if (!def || !def.id) return;
    var id = String(def.id);
    if (id === "split" || id === "curtain" || items.some(function (/** @type {any} */ item) { return item.id === id; })) return;
    var rawLabel = "";
    try { rawLabel = typeof def.label === "function" ? def.label(host) : def.label || def.title || def.name || ""; } catch (ignored) { rawLabel = ""; }
    items.push({ id: id, label: String(rawLabel || id) });
  });
  return items;
}
/** @param {any} host @param {any} state @param {any[]} options @returns {string} */
function activeCompareMode(host, state, options) {
  var raw = typeof state.compareMode === "string" && state.compareMode ? state.compareMode : "split";
  return options.some(function (/** @type {any} */ item) { return item.id === raw; }) ? raw : "split";
}
/**
 * Render the controls card above the comparison.
 * @param {any} host @param {string} sessionId @param {any} layout @param {any[]} modeItems @param {string} compareMode
 * @returns {any}
 */
function controlsCard(host, sessionId, layout, modeItems, compareMode) {
  var state = host.state || {};
  /** Listed facts for a chosen side; unlisted paths get no pill. @param {string} id @param {string} path @returns {any} */
  function filePill(id, path) {
    var asset = path ? projectScope.findAsset(state, path) : null;
    if (!asset) return null;
    var key = "compare-file-" + id;
    var info = [specSheet.dimensionsOf(asset), specSheet.formatSize(Number(asset.sizeBytes || (asset.raw && asset.raw.sizeBytes)))].filter(Boolean).join(" · ");
    var type = studioUi.typeBadgeText(path);
    return ui.row({ key: key, gap: 6, align: "center", pad: 4, radius: 6, fill: "surface-2", w: "full", minW: 0, clip: true }, [
      type ? ui.badge({ key: key + "-type", text: type, variant: "subtle", mono: true }) : null,
      ui.box({ key: key + "-name-box", grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(helpers.baseName(path), { key: key + "-name", size: 11, weight: "medium", truncate: true, help: path })
      ]),
      info ? ui.text(info, { key: key + "-info", size: 10, mono: true, color: "text-weak" }) : null
    ]);
  }
  /**
   * Route compare path submissions through the server-backed open request.
   * @param {string} slot "A" or "B"
   * @param {string} rawText
   * @returns {Promise<void>}
   */
  async function submitComparePath(slot, rawText) {
    var text = String(rawText || "").trim();
    if (!text) {
      if (slot === "A") { state.compareA = ""; if (host.editors && host.editors.compareA) host.editors.compareA.SetText(""); }
      else { state.compareB = ""; if (host.editors && host.editors.compareB) host.editors.compareB.SetText(""); }
      if (typeof host.fire === "function") host.fire();
      return;
    }
    if (slot === "A") {
      var currentB = state.compareB || (host.editors && host.editors.compareB ? host.editors.compareB.Text() : "") || "";
      await host.requestOpen({ sessionId: sessionId, path: text, mode: "compare", ...(currentB ? { compareWith: currentB } : {}) });
      return;
    }
    var currentA = state.compareA || (host.editors && host.editors.compareA ? host.editors.compareA.Text() : "") || "";
    if (currentA) {
      await host.requestOpen({ sessionId: sessionId, path: currentA, mode: "compare", compareWith: text });
      return;
    }
    var result = await host.requestOpen({ sessionId: sessionId, path: text, mode: "compare" });
    if (result && result.ok) {
      var normalizedB = projectScope.relativizePath(state, String(result.normalizedPath || ""));
      state.compareA = ""; state.compareB = normalizedB;
      if (host.editors && host.editors.compareA) host.editors.compareA.SetText("");
      if (host.editors && host.editors.compareB) host.editors.compareB.SetText(state.compareB);
      if (typeof host.fire === "function") host.fire();
    }
  }
  var editorA = host.editors && host.editors.compareA, editorB = host.editors && host.editors.compareB;
  var compareA = Boolean(state.compareA), compareB = Boolean(state.compareB);
  var stacked = isStacked(layout);
  /** @param {string} slot @param {any} editor @returns {any} */
  function pathField(slot, editor) {
    var id = slot.toLowerCase();
    /** @type {any} */
    var props = { key: "compare-field-" + id, editor: editor, shrink: true, minW: 0,
      placeholder: safeT(host, "compare." + id) + " — " + safeT(host, "compare.pathPlaceholder"),
      clearable: Boolean(editor && editor.Text()), onPaste: async function (/** @type {any} */ event) { await media.handlePaste(host, sessionId, event); },
      onSubmit: async function (/** @type {any} */ event) { await submitComparePath(slot, (event && event.text) || (editor ? editor.Text() : "")); } };
    var pill = filePill(id, slot === "A" ? state.compareA : state.compareB);
    // In a column, grow would stretch the field's height instead of its width.
    if (stacked || pill) props.w = "full"; else props.grow = 1;
    if (!pill) return ui.field(props);
    /** @type {any} */
    var column = { key: "compare-side-" + id, gap: 4, shrink: true, minW: 0, clip: true };
    if (stacked) column.w = "full"; else column.grow = 1;
    return ui.col(column, [ui.field(props), pill]);
  }
  var fields = [pathField("A", editorA), pathField("B", editorB)];
  return ui.col({
    key: "compare-controls-card",
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8,
    w: "full", minW: 0, clip: true
  }, [
    ui.row({ key: "compare-mode-row", gap: 6, align: "center", wrap: true }, [
      ui.text(safeT(host, "compare.mode.label", undefined, "Compare mode"), { key: "compare-mode-label", size: 11, color: "text-weak" }),
      ui.segmented({
        key: "compare-mode", value: compareMode, showLabels: true, items: modeItems,
        onChange: function (/** @type {any} */ event) {
          var next = event && event.value ? String(event.value) : "";
          if (!modeItems.some(function (/** @type {any} */ item) { return item.id === next; })) return;
          state.compareMode = next;
          if (typeof host.fire === "function") host.fire();
        }
      })
    ]),
    ui.text(safeT(host, "compare.hint", undefined, "Paste a workspace path for each side, then compare."), {
      key: "compare-hint", size: 11, color: "text-weak", wrap: true, w: "full", minW: 0
    }),
    stacked
      ? ui.col({ key: "compare-editors", gap: 6, w: "full", minW: 0 }, fields)
      : ui.row({ key: "compare-editors", gap: 6, wrap: true }, fields),
    ui.row({ key: "compare-actions", gap: 6, wrap: true }, [
      ui.button({
        key: "compare-set-a", text: safeT(host, "compare.a") + " " + safeT(host, "compare.set"), size: "small", variant: "ghost",
        onPress: async function () { await submitComparePath("A", editorA ? editorA.Text() : ""); }
      }),
      ui.button({
        key: "compare-set-b", text: safeT(host, "compare.b") + " " + safeT(host, "compare.set"), size: "small", variant: "ghost",
        onPress: async function () { await submitComparePath("B", editorB ? editorB.Text() : ""); }
      }),
      ui.button({
        key: "compare-swap", text: safeT(host, "compare.swap"), icon: "split", size: "small", variant: "ghost", disabled: !compareA && !compareB,
        onPress: function () {
          var previousA = state.compareA; state.compareA = state.compareB; state.compareB = previousA;
          if (editorA) editorA.SetText(state.compareA); if (editorB) editorB.SetText(state.compareB);
          if (typeof host.fire === "function") host.fire();
        }
      }),
      ui.button({
        key: "compare-clear", text: safeT(host, "compare.clear"), size: "small", variant: "ghost", disabled: !compareA && !compareB,
        onPress: function () {
          state.compareA = ""; state.compareB = "";
          if (editorA) editorA.SetText(""); if (editorB) editorB.SetText("");
          if (typeof host.fire === "function") host.fire();
        }
      })
    ])
  ]);
}
module.exports = {
  safeT: safeT, companionPath: companionPath, shortName: shortName, isStacked: isStacked,
  quickPairsRow: quickPairsRow, compareModeItems: compareModeItems, activeCompareMode: activeCompareMode, controlsCard: controlsCard
};
