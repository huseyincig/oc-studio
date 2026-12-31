"use strict";

// Visual helpers for the modular Assets tab: validated brand color swatches
// and the responsive thumbnail card grid. Pure CommonJS and feature-detected
// so minimal fake-UI hosts keep rendering.

var ui = require("@opencode/ui");
var projectScope = require("../shell/project-scope.js");
var brandColors = require("./brand-colors.js");
var pager = require("./assets-pager.js");
var media = require("./media-quick-actions.js");
var groups = require("./assets-groups.js");
var masterThumbSource = require("./master-thumb.js").masterThumbSource;

var HEX_COLOR_RE = brandColors.HEX_COLOR_RE;
/** @type {Record<string, [string, string]>} */
var ROLE_FALLBACK = {
  master: ["assets.role.master", "Master"],
  export: ["assets.role.export", "Export"],
  brand: ["assets.role.brand", "Brand"]
};

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function label(host, key, fallback, args) {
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

/** @param {any} value @returns {boolean} */
function isValidHexColor(value) {
  return brandColors.isValidHexColor(value);
}

/** @param {string} key @param {string} icon @param {string} name @param {any} onPress @param {boolean} [pressed] @returns {any} */
function cardButton(key, icon, name, onPress, pressed) {
  /** @type {any} */
  var props = {
    key: key,
    icon: icon,
    text: name,
    label: name,
    help: name,
    size: "small",
    variant: pressed ? "primary" : "ghost",
    onPress: onPress
  };
  if (pressed !== undefined) props.pressed = Boolean(pressed);
  return ui.button(props);
}

/** @param {any} host @param {any} summary @returns {any} */
function swatchChips(host, summary) {
  return brandColors.swatchChips(host, summary);
}

/** @param {any} asset @returns {string} */
function cardTitle(asset) {
  var path = String((asset && asset.path) || "");
  return String((asset && (asset.label || asset.title)) || String(path).split(/[\\/]/).pop() || path);
}

/** @param {string} kind @returns {string} */
function assetIcon(kind) {
  return kind === "image" || kind === "master"
    ? "photo"
    : kind === "video"
      ? "outline-video"
      : kind === "audio"
        ? "outline-audio"
        : kind === "web"
          ? "globe"
          : kind === "document"
            ? "file-document"
            : "folder";
}
/** @param {any} asset @returns {number} */
function clampedAspect(asset) {
  var dims = asset && asset.dimensions && typeof asset.dimensions === "object" ? asset.dimensions : {};
  var w = Number((asset && (asset.width || asset.pixelWidth)) || dims.width || 0);
  var h = Number((asset && (asset.height || asset.pixelHeight)) || dims.height || 0);
  if (!(w > 0 && h > 0)) return 1;
  return Math.max(0.45, Math.min(1.5, w / h));
}

/** Thumbnail with its pinned marks; `visual` selects the larger, uncropped Cards frame. @param {any} host @param {any} asset @param {any} ops @param {boolean} visual @returns {any} */
function thumbnail(host, asset, ops, visual) {
  var path = ops.assetPath(asset);
  var source = masterThumbSource(host && host.state, { assetRole: ops.roleOf(asset), companionPreview: asset && asset.companionPreview }, path);
  if (source === null) source = ops.isImage(asset) ? path : "";
  var handle = source ? ops.thumbHandle(host, source) : groups.posterHandle(host, asset);
  var kind = String((asset && asset.kind) || "");
  /** @type {any} */
  var frameProps = visual
    ? { w: "full", fill: "surface-2", border: "border-weak", radius: 8, h: 148, aspect: clampedAspect(asset), minW: 0, shrink: true, clip: true, align: "center", justify: "center", gap: 4 }
    : { w: "full", fill: "surface-2", border: "border-weak", radius: 6, h: 72, align: "center", justify: "center", gap: 4 };
  /** @type {any} */
  var content;
  if (handle && !visual && ((ops.isIcon && ops.isIcon(asset)) || ops.extensionOf(path) === "svg")) {
    // Cover-cropping a small vector turns it into an unreadable blob.
    content = ui.box({ key: "asset-card-icon-frame", w: "full", h: 108, pad: 8, fill: "surface-2", radius: 6, align: "center", justify: "center" }, [
      ui.image({ key: "asset-card-image", image: handle, label: cardTitle(asset), fit: "contain", w: "full", h: 92 })
    ]);
  } else if (handle) {
    content = ui.image({ key: "asset-card-image", image: handle, label: cardTitle(asset), fit: visual ? "contain" : "cover", w: "full", h: visual ? 148 : 108, radius: 6 });
  } else {
    var ext = ops.extensionOf(path);
    var tag = ext ? ext.toUpperCase() : String(kind || "file").slice(0, 4).toUpperCase();
    content = ui.col(Object.assign({ key: "asset-card-thumb-fallback" }, frameProps), [
      ui.icon(assetIcon(kind), { key: "asset-card-icon", size: visual ? 28 : 22 }),
      ui.badge({ key: "asset-card-ext", text: tag, variant: "subtle", mono: true })
    ]);
  }
  var state = (host && host.state) || {};
  var marks = (handle ? [groups.kindChip(assetIcon(kind))] : []).concat(groups.pinnedMarks(host, groups.qaStatusOf(state, asset), [String((asset && asset.path) || "")]));
  var duration = groups.durationText(asset);
  if (duration) marks.push(ui.box({ key: "asset-duration-pin", pin: { bottom: 6, left: 6 } }, [ui.badge({ key: "asset-duration-badge", text: duration, variant: "neutral", mono: true })]));
  if (visual && handle) return ui.box(Object.assign({ key: "asset-visual-frame" }, frameProps), [content].concat(marks));
  return ui.box({ key: "asset-card-thumb", w: "full", minW: 0, shrink: true, clip: true }, [content].concat(marks));
}

/** @param {any} host @param {any} state @param {any} asset @param {any} ops @returns {any} */
function cardBadges(host, state, asset, ops) {
  var role = String(ops.roleOf(asset) || (asset && asset.assetRole) || "").toLowerCase();
  /** @type {any[]} */
  var badges = [];
  if (role && ROLE_FALLBACK[role]) {
    var entry = ROLE_FALLBACK[role];
    var variant = /** @type {"accent" | "success" | "subtle"} */ (role === "master" ? "accent" : role === "export" ? "success" : "subtle");
    badges.push(ui.badge({ key: "asset-role-badge", text: label(host, entry[0], entry[1]), variant: variant }));
  }
  return badges.concat(markerBadges(host, state || {}, asset, ops));
}

/** Icon, source and project badges shared by rows and cards. @param {any} host @param {any} state @param {any} asset @param {any} ops @returns {any[]} */
function markerBadges(host, state, asset, ops) {
  /** @type {any[]} */
  var badges = [];
  if (ops.isIcon && ops.isIcon(asset)) badges.push(ui.badge({ key: "asset-icon-badge", text: label(host, "assets.badge.icon", "Icon"), variant: "subtle" }));
  if (asset && asset.sourceNewer === true) badges.push(ui.badge({ key: "asset-source-newer-badge", text: label(host, "assets.badge.sourceNewer", "Source newer"), help: label(host, "assets.badge.sourceNewerHelp", "The linked source master was saved more recently. Check whether a fresh export is needed."), variant: "warning", icon: "warning" }));
  var projectId = String(state.activeProject || "all") === "all" ? projectScope.assetProjectId(asset, state) : "";
  if (projectId) {
    badges.push(ui.badge({
      key: "asset-project-badge",
      text: projectId === "__brand__" ? label(host, "projects.brandShared", "Brand & Shared") : projectId.length > 22 ? projectId.slice(0, 21) + "…" : projectId,
      help: projectId === "__brand__" ? label(host, "projects.brandShared", "Brand & Shared") : projectId,
      variant: "subtle",
      icon: projectId === "__brand__" ? "brain" : "workspace"
    }));
  }
  return badges;
}

/** @param {any} state @param {string} path the keyboard cursor gets the focus ring */
function cursorBorder(state, path) { return state.assetCursor === path ? "border-focus" : "border-weak"; }

/** Arrow keys move a visible cursor over the shown page; Enter previews it. @param {any} host @param {string} sessionId @param {any[]} shown @param {any} ops @param {boolean} vertical @param {any} node @returns {any} */
function assetRoving(host, sessionId, shown, ops, vertical, node) {
  return media.rovingFrame(host, {
    key: "assets-roving", field: "assetCursor", ids: shown.map(function (/** @type {any} */ asset) { return ops.assetPath(asset); }),
    vertical: vertical,
    onOpen: function (/** @type {string} */ path) { return ops.requestOpen(host, sessionId, path, "studio"); }
  }, node);
}

/**
 * Render one framed thumbnail card for the Assets grid.
 * @param {any} host
 * @param {string} sessionId
 * @param {any} asset
 * @param {any} ops
 * @returns {any}
 */
function renderAssetCard(host, sessionId, asset, ops) {
  var state = host && host.state ? host.state : {};
  var path = ops.assetPath(asset);
  var title = cardTitle(asset);
  var role = ops.roleOf(asset);
  var badges = cardBadges(host, state, asset, ops);
  var actions = [
    cardButton("asset-preview", "eye", label(host, "assets.preview", "Preview"), async function () {
      await ops.requestOpen(host, sessionId, path, "studio");
    }),
    cardButton("asset-compare-a", "split", label(host, "assets.compareA", "Compare A"), function () {
      ops.setCompare(host, state, "A", asset);
    }, state.compareA === path),
    cardButton("asset-compare-b", "split", label(host, "assets.compareB", "Compare B"), function () {
      ops.setCompare(host, state, "B", asset);
    }, state.compareB === path),
    cardButton("asset-pin", "sidebar", label(host, "assets.pin", "Pin"), function () {
      ops.pinAsset(host, asset);
    }, undefined),
    groups.moreButton(host, sessionId, asset, ops)
  ];
  var card = ui.col({
    key: "asset-card-" + path,
    w: "full",
    fill: "surface-1",
    border: cursorBorder(state, path),
    radius: 10,
    pad: 8,
    gap: 6,
    minW: 0,
    shrink: true,
    hover: "surface-hover",
    clip: true,
    role: "group",
    label: title + (role ? " (" + role + ")" : "")
  }, [
    thumbnail(host, asset, ops, false),
    ui.text(title, {
      key: "asset-label",
      size: 12,
      weight: "medium",
      color: "text-strong",
      truncate: true,
      help: path
    }),
    badges.length
      ? ui.row({ key: "asset-card-meta", gap: 4, align: "center", wrap: true }, badges)
      : null,
    ui.row({ key: "asset-card-actions", gap: 2, align: "center", wrap: true }, actions)
  ]);
  return ui.frame({
    key: "asset-card-ctx-" + path,
    w: "full",
    minW: 0,
    gap: 0,
    onContextMenu: function (/** @type {any} */ event) {
      return ops.openAssetMenu(host, sessionId, asset, event);
    }
  }, [
    ui.dragItem({ key: "asset-card-drag-" + path, group: ops.ASSET_GROUP, data: path, label: title }, [card])
  ]);
}

/**
 * Render one framed list row for the Assets virtual list / fallback list.
 * @param {any} host
 * @param {string} sessionId
 * @param {any} asset
 * @param {any} ops
 * @returns {any}
 */
function renderAssetRow(host, sessionId, asset, ops) {
  var state = host && host.state ? host.state : {};
  var path = ops.assetPath(asset);
  var role = ops.roleOf(asset);
  var text = cardTitle(asset);
  /** @type {any[]} */
  var badges = [ui.badge({ key: "asset-kind-badge", text: String((asset && asset.kind) || "file"), variant: "subtle" })];
  if (role && ROLE_FALLBACK[role]) {
    var entry = ROLE_FALLBACK[role];
    badges.push(ui.badge({ key: "asset-role-badge", text: label(host, entry[0], entry[1]), variant: "subtle" }));
  }
  badges = badges.concat(markerBadges(host, state, asset, ops));
  var proof = groups.statusBadge(host, groups.qaStatusOf(state, asset));
  if (proof) badges.push(proof);
  var duration = groups.durationText(asset);
  if (duration) badges.push(ui.badge({ key: "asset-duration-badge", text: duration, variant: "neutral", mono: true }));
  if (state.compareA === path) badges.push(ui.badge({ key: "asset-a-badge", text: "A", variant: "accent" }));
  if (state.compareB === path) badges.push(ui.badge({ key: "asset-b-badge", text: "B", variant: "accent" }));
  var companion = ops.companionPathOf(asset);
  if (companion) {
    var companionRole = role === "master"
      ? label(host, "assets.role.export", "Export")
      : label(host, "assets.role.master", "Master");
    var compBase = String(companion).split(/[\\/]/).pop() || String(companion);
    if (compBase.length > 24) compBase = compBase.slice(0, 23) + "…";
    badges.push(ops.btn("asset-companion", companionRole + ": " + compBase, "link", async function () {
      await ops.requestOpen(host, sessionId, companion, "studio");
    }, {
      help: companion,
      label: label(host, "assets.openCompanion", "Open companion") + ": " + companion
    }));
  }
  /** @type {any[]} */
  var actions = [
    ops.btn("asset-preview", label(host, "assets.preview", "Preview"), "eye", async function () {
      await ops.requestOpen(host, sessionId, path, "studio");
    }),
    ops.btn("asset-compare-a", label(host, "assets.compareA", "Compare A"), "", function () {
      ops.setCompare(host, state, "A", asset);
    }, { pressed: state.compareA === path }),
    ops.btn("asset-compare-b", label(host, "assets.compareB", "Compare B"), "", function () {
      ops.setCompare(host, state, "B", asset);
    }, { pressed: state.compareB === path }),
    ops.btn("asset-pin", label(host, "assets.pin", "Pin"), "sidebar", function () {
      ops.pinAsset(host, asset);
    }, { help: label(host, "assets.pinHelp", "Pin in Tab") }),
    ops.btn("asset-browser", label(host, "assets.browser", "Browser"), "globe", async function () {
      await ops.requestOpen(host, sessionId, path, "browser");
    })
  ];
  if (typeof ui.openInButton === "function" && path) actions.push(ui.openInButton({ key: "asset-openin", path: path }));
  actions.push(groups.moreButton(host, sessionId, asset, ops));
  // Badges and actions get their own lines so they never squeeze the filename.
  var row = ui.col({
    key: "asset-row",
    gap: 6,
    fill: "surface-1",
    border: cursorBorder(state, path),
    radius: 8,
    pad: 8,
    hover: "surface-hover",
    w: "full",
    minW: 0,
    clip: true
  }, [
    ui.row({ key: "asset-row-head", gap: 8, align: "center", w: "full", minW: 0, clip: true }, [
      ops.thumbnailNode(host, asset),
      ui.col({ key: "asset-meta", gap: 2, grow: 1, shrink: true, minW: 0, clip: true }, [
        ui.text(text, { key: "asset-label", size: 13, weight: "medium", truncate: true, help: path }),
        ui.text(groups.placeText(host, path), { key: "asset-path", size: 11, color: "text-weak", truncate: true, help: path })
      ])
    ]),
    ui.row({ key: "asset-badges", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, badges),
    ui.row({ key: "asset-actions", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, actions)
  ]);
  var drag = ui.dragItem({ key: "asset-drag-" + path, group: ops.ASSET_GROUP, data: path, label: text }, [row]);
  return ui.frame({
    key: "asset-ctx-" + path,
    w: "full",
    minW: 0,
    gap: 0,
    onContextMenu: function (/** @type {any} */ event) {
      return ops.openAssetMenu(host, sessionId, asset, event);
    }
  }, [drag]);
}

/** Render one rich visual card for the Nyx-style Cards gallery. @param {any} host @param {string} sessionId @param {any} asset @param {any} ops @returns {any} */
function renderAssetVisualCard(host, sessionId, asset, ops) {
  var state = host && host.state ? host.state : {};
  var path = ops.assetPath(asset), title = cardTitle(asset), role = ops.roleOf(asset);
  var badges = cardBadges(host, state, asset, ops);
  var actions = [
    cardButton("asset-preview", "eye", label(host, "assets.preview", "Preview"), async function () { await ops.requestOpen(host, sessionId, path, "studio"); }),
    cardButton("asset-compare-a", "split", label(host, "assets.compareA", "Compare A"), function () { ops.setCompare(host, state, "A", asset); }, state.compareA === path),
    cardButton("asset-compare-b", "split", label(host, "assets.compareB", "Compare B"), function () { ops.setCompare(host, state, "B", asset); }, state.compareB === path),
    cardButton("asset-pin", "sidebar", label(host, "assets.pin", "Pin"), function () { ops.pinAsset(host, asset); }, undefined),
    groups.moreButton(host, sessionId, asset, ops)
  ];
  /** @type {any[]} */
  var children = [
    thumbnail(host, asset, ops, true),
    ui.text(title, { key: "asset-label", size: 13, weight: "medium", color: "text-strong", truncate: true, help: path }),
    ui.text(path || title, { key: "asset-card-path", size: 11, mono: true, color: "text-weak", truncate: true, selectable: true })
  ];
  if (badges.length) children.push(ui.row({ key: "asset-card-meta", gap: 4, align: "center", wrap: true }, badges));
  var companion = ops.companionPathOf(asset);
  if (companion) {
    var companionRole = role === "master" ? label(host, "assets.role.export", "Export") : label(host, "assets.role.master", "Master");
    var cardCompBase = String(companion).split(/[\\/]/).pop() || String(companion);
    if (cardCompBase.length > 24) cardCompBase = cardCompBase.slice(0, 23) + "…";
    children.push(ops.btn("asset-companion", companionRole + ": " + cardCompBase, "link", async function () {
      await ops.requestOpen(host, sessionId, companion, "studio");
    }, { help: companion, label: label(host, "assets.openCompanion", "Open companion") + ": " + companion }));
  }
  children.push(ui.row({ key: "asset-card-actions", gap: 2, align: "center", wrap: true }, actions));
  var card = ui.col({
    key: "asset-card-" + path, w: "full", fill: "surface-1", border: cursorBorder(state, path), radius: 10, pad: 10, gap: 6,
    minW: 0, shrink: true, hover: "surface-hover", clip: true, role: "group",
    label: title + (role ? " (" + role + ")" : "")
  }, children);
  return ui.frame({
    key: "asset-card-ctx-" + path, w: "full", minW: 0, gap: 0,
    onContextMenu: function (/** @type {any} */ event) { return ops.openAssetMenu(host, sessionId, asset, event); }
  }, [ui.dragItem({ key: "asset-card-drag-" + path, group: ops.ASSET_GROUP, data: path, label: title }, [card])]);
}
/** Render the Cards gallery: one page window in responsive 2/1 columns built directly in render(). @param {any} host @param {string} sessionId @param {any[]} assets @param {any} layout @param {any} ops @returns {any} */
function renderAssetCards(host, sessionId, assets, layout, ops) {
  var state = host && host.state ? host.state : {};
  var list = Array.isArray(assets) ? assets : [];
  var width = layout && typeof layout.width === "number" ? layout.width : 0;
  var compact = Boolean(layout && layout.isCompact);
  var cols = compact ? 1 : (width >= 860 ? 2 : 1);
  var view = pager.pageWindow(state, "cards", ops.query, ops.entries || list);
  /** @type {any[]} */
  var children = [
    assetRoving(host, sessionId, view.items, ops, false, ui.box({ key: "assets-cards-grid", w: "full", cols: cols, gap: 8, minW: 0 }, view.items.map(function (/** @type {any} */ asset) {
      return asset.series ? groups.renderGroupCard(host, sessionId, asset, ops) : renderAssetVisualCard(host, sessionId, asset, ops);
    })))
  ];
  var footer = pager.renderPager(host, view, list.length, ops.assetTotal, label);
  if (footer) children.push(footer);
  return ui.col({ key: "assets-cards-wrap", w: "full", minW: 0, gap: 8 }, children);
}

/**
 * Render one page window of the responsive Assets card grid.
 * @param {any} host
 * @param {string} sessionId
 * @param {any[]} assets
 * @param {any} layout
 * @param {any} ops
 * @returns {any}
 */
function renderAssetGrid(host, sessionId, assets, layout, ops) {
  var state = host && host.state ? host.state : {};
  var list = Array.isArray(assets) ? assets : [];
  var width = layout && typeof layout.width === "number" ? layout.width : 0;
  var compact = Boolean(layout && layout.isCompact);
  var collections = (compact || (width > 0 && width < 520)) ? 1 : (layout && layout.isWide && (width === 0 || width >= 860) ? 3 : 2);
  var view = pager.pageWindow(state, "grid", ops.query, ops.entries || list);
  var cards = view.items.map(function (/** @type {any} */ asset) {
    return asset.series ? groups.renderGroupCard(host, sessionId, asset, ops) : renderAssetCard(host, sessionId, asset, ops);
  });
  /** @type {any[]} */
  var children = [assetRoving(host, sessionId, view.items, ops, false, ui.box({ key: "assets-grid", w: "full", minW: 0, cols: collections, gap: 8 }, cards))];
  var footer = pager.renderPager(host, view, list.length, ops.assetTotal, label, [
    ops.btn("assets-grid-list-switch", label(host, "assets.switchToList", "List view"), "bullet-list", function () {
      state.assetView = "list";
      ops.safeFire(host);
    })
  ]);
  if (footer) children.push(footer);
  return ui.col({ key: "assets-grid-wrap", w: "full", minW: 0, gap: 8 }, children);
}

/** Render one page of list rows directly during render(): Rune's ui.image throws inside ui.virtualList.renderRow. @param {any} host @param {string} sessionId @param {any[]} assets @param {any} ops @param {any} translate @returns {any} */
function renderAssetList(host, sessionId, assets, ops, translate) {
  var state = host && host.state ? host.state : {};
  var page = pager.pageWindow(state, "list", ops.query, ops.entries || assets);
  /** @type {any[]} */
  var children = [];
  page.items.forEach(function (/** @type {any} */ asset, /** @type {number} */ index) {
    children.push(asset.series ? groups.renderGroupCard(host, sessionId, asset, ops) : renderAssetRow(host, sessionId, asset, ops));
    if (index < page.items.length - 1) children.push(ui.divider({ key: "asset-divider-" + index }));
  });
  var footer = pager.renderPager(host, page, assets.length, ops.assetTotal, translate);
  if (footer) children.push(footer);
  return assetRoving(host, sessionId, page.items, ops, true, ui.col({ key: "assets-list", w: "full", minW: 0, gap: 4 }, children));
}

module.exports = {
  HEX_COLOR_RE: HEX_COLOR_RE,
  isValidHexColor: isValidHexColor,
  isValidBrandColor: brandColors.isValidBrandColor,
  swatchChips: swatchChips,
  renderAssetCard: renderAssetCard,
  renderAssetVisualCard: renderAssetVisualCard,
  renderAssetCards: renderAssetCards,
  renderAssetRow: renderAssetRow,
  renderAssetList: renderAssetList,
  renderAssetGrid: renderAssetGrid
};
