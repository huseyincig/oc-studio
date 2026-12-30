"use strict";

// Shared 3-layer project scope helpers for Studio surfaces: path/asset
// classification, scope labels and badges, latest/recent project candidates
// and the project selector rendered under the Studio header.

var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var assetPaths = require("./asset-paths.js");

/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function tr(host, key, fallback, args) {
  try {
    var value = host && typeof host.t === "function" ? host.t(key, args) : "";
    if (typeof value === "string" && value && value !== key) return value;
  } catch (ignored) { /* fallback */ }
  return fallback || String(key || "");
}
/** @param {string} projectId @returns {string} */
function normalizeScope(projectId) {
  var value = String(projectId || "all").trim();
  return value || "all";
}
/** @param {any} host @param {string} projectId @returns {string} */
function scopeLabel(host, projectId) {
  var scope = normalizeScope(projectId);
  if (scope === "all") return tr(host, "projects.all", "All");
  if (scope === "__brand__") return tr(host, "projects.brandShared", "Brand & Shared");
  return scope;
}
/** @param {any} host @param {any} state @param {string} [key] @returns {any} */
function scopeBadge(host, state, key) {
  var scope = normalizeScope(state && state.activeProject);
  var text = scope === "all" ? tr(host, "projects.scopeAll", "All projects") : scopeLabel(host, scope);
  var icon = scope === "all" ? "folder" : (scope === "__brand__" ? "brain" : "workspace");
  return ui.badge({
    key: key || "project-scope-badge",
    text: text.length > 24 ? text.slice(0, 23) + "…" : text,
    help: text,
    variant: scope === "all" ? "subtle" : "accent",
    icon: icon
  });
}
/** @param {any} state @param {string} path @returns {string} */
function relativizePath(state, path) {
  return helpers.relativizeWorkspacePath(path, [state && state.workspaceRoot, state && state.sessionDirectory]);
}
/** @param {any} state @param {string} path @returns {any} */
function findAsset(state, path) {
  var target = relativizePath(state, path);
  if (!target || !state || !Array.isArray(state.assets)) return null;
  for (var i = 0; i < state.assets.length; i += 1) {
    var asset = state.assets[i];
    if (relativizePath(state, helpers.assetPathOf(asset)) === target) return asset;
  }
  return null;
}
/** @param {any} state @param {string} path @returns {boolean} */
function pathInScope(state, path) {
  var scope = normalizeScope(state && state.activeProject);
  if (scope === "all") return true;
  var target = relativizePath(state, path);
  if (!target) return false;
  return helpers.pathInProjectScope(scope, target);
}
/** @param {any} state @param {any} asset @returns {boolean} */
function assetInScope(state, asset) {
  var scope = normalizeScope(state && state.activeProject);
  if (scope === "all") return true;
  var target = relativizePath(state, helpers.assetPathOf(asset));
  if (!target) return false;
  return helpers.pathInProjectScope(scope, target);
}
/** Project tag for row badges derived from the workspace-relative path. @param {any} asset @param {any} [state] @returns {string} */
function assetProjectId(asset, state) {
  return helpers.assetProjectOf(asset, [state && state.workspaceRoot, state && state.sessionDirectory]);
}
/**
 * Pick the latest project asset: finished deliverables first, then other
 * non-master files, newest modified timestamp within each.
 * @param {any} state
 * @returns {any}
 */
function latestProjectAsset(state) {
  var scope = normalizeScope(state && state.activeProject);
  if (scope === "all") return null;
  var list = state && Array.isArray(state.assets) ? state.assets : [];
  /** @type {any} */
  var best = null;
  var bestTime = -Infinity;
  var bestRank = -1;
  list.forEach(function (/** @type {any} */ asset) {
    var path = relativizePath(state, helpers.assetPathOf(asset));
    if (!path || !helpers.pathInProjectScope(scope, path)) return;
    var role = String((asset && asset.assetRole) || "").toLowerCase();
    var master = role === "master" || helpers.isMasterFile(path);
    var raw = asset && typeof asset.modifiedAt === "string" ? Date.parse(asset.modifiedAt) : NaN;
    var time = Number.isFinite(raw) ? raw : -Infinity;
    var rank = assetPaths.isFinishedDeliverable(path) ? 2 : (master ? 0 : 1);
    if (rank > bestRank || (rank === bestRank && time > bestTime)) {
      best = asset;
      bestTime = time;
      bestRank = rank;
    }
  });
  return best;
}
/**
 * Recent previews filtered to the active project scope.
 * @param {any} state
 * @param {number} [limit]
 * @returns {any[]}
 */
function recentInScope(state, limit) {
  var scope = normalizeScope(state && state.activeProject);
  var max = typeof limit === "number" && limit > 0 ? Math.floor(limit) : 3;
  var recent = state && Array.isArray(state.recentPreviews) ? state.recentPreviews : [];
  /** @type {any[]} */
  var out = [];
  recent.forEach(function (/** @type {any} */ entry) {
    if (out.length >= max) return;
    var rawPath = typeof entry === "string" ? entry : String((entry && entry.path) || "");
    var path = relativizePath(state, rawPath);
    if (!path) return;
    if (scope !== "all" && !pathInScope(state, path)) return;
    if (out.some(function (/** @type {any} */ item) { return item.path === path; })) return;
    var mode = entry && entry.mode ? String(entry.mode) : "studio";
    var rawCompare = entry && entry.compareWith ? String(entry.compareWith) : "";
    var compareWith = "";
    if (rawCompare) {
      var candidate = relativizePath(state, rawCompare);
      if (candidate && (scope === "all" || pathInScope(state, candidate))) compareWith = candidate;
    }
    out.push({ path: path, mode: mode, compareWith: compareWith });
  });
  return out;
}
/**
 * Selector entries: All, Brand & Shared, then each discovered project.
 * @param {any} host
 * @param {any[]} projects
 * @returns {any[]}
 */
function scopeItems(host, projects) {
  /** @type {any[]} */
  var items = ["all", "__brand__"].map(function (/** @type {string} */ id) {
    var label = scopeLabel(host, id);
    return { id: id, fullLabel: label, shortLabel: label, icon: id === "all" ? "folder" : "brain" };
  });
  projects.forEach(function (/** @type {any} */ project) {
    var id = project && project.id ? String(project.id).trim() : "";
    if (!id) return;
    /** @type {any} */
    var item = { id: id, fullLabel: id, shortLabel: id.length > 28 ? id.slice(0, 14) + "…" + id.slice(-13) : id, icon: "workspace", hasBrief: project.hasBrief === true };
    if (typeof project.assetCount === "number" && Number.isFinite(project.assetCount)) {
      item.count = String(Math.max(0, Math.floor(project.assetCount)));
    }
    items.push(item);
  });
  return items;
}
/** @param {any} host @param {any} state @param {string} next @param {string} sessionId @param {string} directory @returns {void} */
function switchProject(host, state, next, sessionId, directory) {
  if (next === normalizeScope(state.activeProject)) return;
  try {
    if (host && typeof host.setActiveProject === "function") {
      var pending = host.setActiveProject(next, sessionId, directory);
      if (pending && typeof pending.catch === "function") pending.catch(function () {});
    } else {
      state.activeProject = next;
      if (host && typeof host.fire === "function") host.fire();
    }
  } catch (err) {
    try { if (host && typeof host.logError === "function") host.logError("OC-Studio project switch failed", err); } catch (ignored) { /* best effort */ }
  }
}
/**
 * Local twin of teamCards.clippedText: shell/ must not import from modules/.
 * @param {string} key @param {string} text @param {any} textProps @returns {any}
 */
function clippedText(key, text, textProps) {
  return ui.box({ key: key + "-box", grow: 1, shrink: true, minW: 0, clip: true }, [
    ui.text(text, Object.assign({ key: key, truncate: true }, textProps))
  ]);
}
/** Shared pressable look of a pill, row or tile. @param {string} key @param {any} item @param {boolean} isActive @param {() => void} onPress @param {any} extra @returns {any} */
function choiceProps(key, item, isActive, onPress, extra) {
  return Object.assign({
    key: key, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", selected: isActive,
    fill: isActive ? "accent-subtle" : "surface-2", border: isActive ? "accent" : "border-weak",
    label: item.fullLabel, help: item.fullLabel, onPress: onPress
  }, extra);
}
/** @param {string} key @param {any} item @param {boolean} isActive @returns {any} */
function countBadge(key, item, isActive) {
  return item.count === undefined ? null : ui.badge({ key: key, text: item.count, variant: isActive ? "accent" : "subtle", shrink: false });
}
/** @param {any} item @param {boolean} isActive @param {() => void} onPress @returns {any} */
function scopePill(item, isActive, onPress) {
  return ui.row(choiceProps("studio-project-item-" + item.id, item, isActive, onPress, {
    shrink: false, gap: 4, align: "center", radius: 6, pad: 6
  }), [
    item.icon === "workspace" ? null : ui.icon(item.icon, { key: "studio-project-item-icon-" + item.id, size: 12, shrink: false }),
    ui.text(item.shortLabel, { key: "studio-project-item-label-" + item.id, size: 11, weight: isActive ? "semibold" : "medium", color: isActive ? "text-strong" : "text-base" }),
    countBadge("studio-project-item-count-" + item.id, item, isActive)
  ]);
}
/** @param {any} item @param {boolean} isActive @param {() => void} onPress @returns {any} */
function scopeRow(item, isActive, onPress) {
  return ui.row(choiceProps("studio-project-row-" + item.id, item, isActive, onPress, {
    w: "full", minW: 0, shrink: false, clip: true, gap: 6, align: "center", radius: 8, pad: 6
  }), [
    ui.icon(item.icon, { key: "studio-project-row-icon-" + item.id, size: 13, shrink: false }),
    clippedText("studio-project-row-label-" + item.id, item.fullLabel, { size: 12, weight: isActive ? "semibold" : "medium", color: isActive ? "text-strong" : "text-base", help: item.fullLabel }),
    countBadge("studio-project-row-count-" + item.id, item, isActive)
  ]);
}
/** @param {any} host @param {any} item @param {boolean} isActive @param {() => void} onPress @returns {any} */
function scopeTile(host, item, isActive, onPress) {
  return ui.col(choiceProps("studio-project-tile-" + item.id, item, isActive, onPress, {
    w: "full", minW: 0, shrink: false, clip: true, radius: 8, pad: 8, gap: 4
  }), [
    ui.row({ key: "studio-project-tile-head-" + item.id, w: "full", minW: 0, gap: 6, align: "center" }, [
      ui.icon(item.icon, { key: "studio-project-tile-icon-" + item.id, size: 13, shrink: false }),
      clippedText("studio-project-tile-label-" + item.id, item.fullLabel, { size: 12, weight: "semibold", color: "text-strong", help: item.fullLabel }),
      countBadge("studio-project-tile-count-" + item.id, item, isActive)
    ]),
    item.hasBrief ? ui.row({ key: "studio-project-tile-brief-" + item.id, gap: 4, align: "center", minW: 0 }, [
      ui.icon("file-document", { key: "studio-project-tile-brief-icon-" + item.id, size: 11, color: "text-weak", shrink: false }),
      ui.text(tr(host, "project.openBrief", "Brief"), { key: "studio-project-tile-brief-label-" + item.id, size: 11, color: "text-weak" })
    ]) : null
  ]);
}
/**
 * Render the responsive project selector below the Studio header: a scrolling
 * pill strip when collapsed, a capped list (narrow) or 2-column grid (wide)
 * when expanded. Returns null when no projects were discovered.
 * @param {any} host
 * @param {any} state
 * @param {string} sessionId
 * @param {string} directory
 * @param {any} layout
 * @returns {any}
 */
function renderProjectBar(host, state, sessionId, directory, layout) {
  var projects = state && Array.isArray(state.projects) ? state.projects : [];
  var active = normalizeScope(state.activeProject);
  if (!projects.length && active === "all") return null;
  var items = scopeItems(host, projects);
  var selected = items.some(function (/** @type {any} */ item) { return item.id === active; }) ? active : "all";
  var activeEntry = projects.find(function (/** @type {any} */ project) {
    return Boolean(project && project.id) && String(project.id).trim() === active;
  });
  var isWide = Boolean(layout && !layout.isCompact && typeof layout.width === "number" && layout.width >= 460);
  var isExpanded = typeof state.projectScopeExpanded === "boolean" ? state.projectScopeExpanded : isWide;
  /** @type {any[]} */
  var headChildren = [
    ui.text(tr(host, "projects.scope", "Project scope"), { key: "studio-project-scope-label", size: 11, weight: "semibold", color: "text-weak" }),
    scopeBadge(host, state, "studio-project-active-badge")
  ];
  if (activeEntry && activeEntry.hasBrief === true && active !== "all" && active !== "__brand__") {
    var briefPath = (activeEntry.path || ("projects/" + active)) + "/brief.md";
    var briefText = tr(host, "project.openBrief", "Brief");
    headChildren.push(ui.button({
      key: "studio-project-open-brief", text: briefText, icon: "file-document", size: "small", variant: "ghost",
      label: briefText + ": " + briefPath, help: briefPath,
      onPress: async function () {
        var sid = String(sessionId || (state && state.sessionId) || "");
        try {
          if (host && typeof host.requestOpen === "function") {
            await host.requestOpen({ sessionId: sid, path: briefPath, mode: "studio" });
            return;
          }
        } catch (err) {
          try { if (host && typeof host.logError === "function") host.logError("OC-Studio open brief failed", err); } catch (ignored) { /* best effort */ }
          return;
        }
        if (host && typeof host.setPreviewPath === "function") host.setPreviewPath(briefPath);
        state.tab = "preview";
        try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
      }
    }));
  }
  var toggleText = isExpanded ? tr(host, "projects.collapse", "Collapse") : tr(host, "projects.expand", "Expand");
  var toggle = ui.button({
    key: "studio-project-scope-toggle", size: "small", variant: "ghost", shrink: false,
    icon: isExpanded ? "chevron-down" : "chevron-right", text: toggleText,
    onPress: function () {
      state.projectScopeExpanded = !isExpanded;
      try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
    }
  });
  /** @param {(item: any, isActive: boolean, onPress: () => void) => any} build @param {any[]} [list] @returns {any[]} */
  function choices(build, list) {
    return (list || items).map(function (/** @type {any} */ item) {
      return build(item, item.id === selected, function () { switchProject(host, state, item.id, sessionId, directory); });
    });
  }
  var body;
  if (!isExpanded) {
    // The active project follows the two fixed scopes so it shows without scrolling.
    var pinned = items.slice(2).filter(function (/** @type {any} */ item) { return item.id === selected; });
    var stripItems = items.slice(0, 2).concat(pinned, items.slice(2).filter(function (/** @type {any} */ item) { return item.id !== selected; }));
    body = ui.row({ key: "studio-project-strip", scrollX: true, dragAxis: "x", gap: 4, align: "center", w: "full", minW: 0, clip: true }, choices(scopePill, stripItems));
  } else if (!isWide) {
    body = ui.col({ key: "studio-project-list", gap: 4, w: "full", minW: 0, clip: true, scrollY: true, maxH: 296 }, choices(scopeRow));
  } else {
    body = ui.box({ key: "studio-project-grid", cols: 2, gap: 6, w: "full", minW: 0, clip: true, scrollY: true, maxH: 300 }, choices(function (item, isActive, onPress) {
      return scopeTile(host, item, isActive, onPress);
    }));
  }
  return ui.col({
    key: "studio-project-scope",
    gap: 4,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 8,
    w: "full",
    minW: 0,
    clip: true
  }, [
    ui.row({ key: "studio-project-scope-head", gap: 6, align: "center", w: "full", minW: 0 }, [
      ui.row({ key: "studio-project-scope-title", grow: 1, shrink: true, minW: 0, gap: 6, align: "center", wrap: true }, headChildren),
      toggle
    ]),
    body
  ]);
}

module.exports = {
  tr: tr,
  normalizeScope: normalizeScope,
  scopeLabel: scopeLabel,
  scopeBadge: scopeBadge,
  relativizePath: relativizePath,
  findAsset: findAsset,
  pathInScope: pathInScope,
  assetInScope: assetInScope,
  assetProjectId: assetProjectId,
  latestProjectAsset: latestProjectAsset,
  recentInScope: recentInScope,
  renderProjectBar: renderProjectBar
};
