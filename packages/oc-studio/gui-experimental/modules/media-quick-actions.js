"use strict";
// Small host actions shared by Preview, Compare and Assets: clipboard, composer
// quotes, danger confirmation, Compare drop targets and keyboard roving. Every
// Rune service is feature-detected so older hosts simply omit the control.
var ui = require("@opencode/ui");
var helpers = require("../rpc-helpers.js");
var projectScope = require("../shell/project-scope.js");

/** @param {any} host @param {string} key @param {string} fallback @param {any} [args] @returns {string} */
function tr(host, key, fallback, args) {
  try {
    var value = host && typeof host.t === "function" ? host.t(key, args) : "";
    if (typeof value === "string" && value && value !== key) return value;
  } catch (ignored) { /* fallback */ }
  return String(fallback).replace(/\{\{(\w+)\}\}/g, function (match, name) { return args && name in args ? String(args[name]) : match; });
}
/** @param {any} host @param {string} name @returns {any} */
function service(host, name) {
  try { var found = host && typeof host.svc === "function" ? host.svc(name) : null; if (found) return found; } catch (ignored) { /* unavailable */ }
  try { return host && host.ctx && typeof host.ctx.GetService === "function" ? host.ctx.GetService(name) || null : null; } catch (ignored) { return null; }
}
/** @param {any} host @param {string} where @param {any} err */
function report(host, where, err) {
  try { if (host && typeof host.logError === "function") host.logError("OC-Studio: " + where + " failed", err); } catch (ignored) { /* best effort */ }
}
/** @param {any} host @param {boolean} ok @param {string} title @param {string} [detail] */
function toast(host, ok, title, detail) {
  try {
    var send = host && (ok ? host.toastInfo : host.toastError);
    if (typeof send === "function") send(title, detail);
  } catch (ignored) { /* toast is chrome */ }
}
/** @param {any} host @returns {boolean} */
function canCopy(host) { var system = service(host, "System"); return Boolean(system && typeof system.CopyText === "function"); }
/** @param {any} host @param {string} path @returns {boolean} */
function copyPath(host, path) {
  if (!path || !canCopy(host)) return false;
  try { service(host, "System").CopyText(String(path)); } catch (err) {
    report(host, "copy path", err);
    toast(host, false, tr(host, "actions.copyFailed", "Could not copy the path"), path);
    return false;
  }
  toast(host, true, tr(host, "actions.pathCopied", "Path copied"), path);
  return true;
}
/** @param {any} host @param {string} key @param {string} path @returns {any} null when the clipboard is unavailable */
function copyButton(host, key, path) {
  if (!path || !canCopy(host)) return null;
  var name = tr(host, "actions.copyPath", "Copy path");
  return ui.button({ key: key, icon: "copy", label: name, help: name, size: "small", variant: "ghost", onPress: function () { copyPath(host, path); } });
}
/** A path line with its copy button; the bare text node when copying is unavailable. @param {any} host @param {string} key @param {any} textNode @param {string} path @returns {any} */
function pathLine(host, key, textNode, path) {
  var copy = copyButton(host, key + "-copy", path);
  if (!copy) return textNode;
  return ui.row({ key: key + "-line", gap: 4, align: "center", w: "full", minW: 0, clip: true }, [
    ui.box({ key: key + "-box", grow: 1, shrink: true, minW: 0, clip: true }, [textNode]), copy
  ]);
}
/** @param {any} host @returns {boolean} */
function canAttachQuote(host) {
  var composer = service(host, "Composer");
  if (!composer || typeof composer.Quotable !== "function" || typeof composer.AttachQuote !== "function") return false;
  try { return Boolean(composer.Quotable()); } catch (ignored) { return false; }
}
/** @param {any} host @param {string} path @param {string} [label] @returns {boolean} */
function attachAssetQuote(host, path, label) {
  if (!path || !canAttachQuote(host)) return false;
  try {
    service(host, "Composer").AttachQuote({ text: tr(host, "actions.quoteText", "Workspace file: {{path}}", { path: path }), label: String(label || helpers.baseName(path)), source: "OC-Studio" });
  } catch (err) {
    report(host, "attach quote", err);
    toast(host, false, tr(host, "actions.quoteFailed", "Could not attach to the composer"), path);
    return false;
  }
  toast(host, true, tr(host, "actions.quoteAttached", "Attached to the composer"), path);
  return true;
}
/** Hosts without Dialog keep running the action; a failing dialog cancels it. @param {any} host @param {string} name @param {string} path @returns {Promise<boolean>} */
async function confirmDanger(host, name, path) {
  var dialog = service(host, "Dialog");
  if (!dialog || typeof dialog.ConfirmAsync !== "function") return true;
  try {
    return Boolean(await dialog.ConfirmAsync({
      title: tr(host, "actions.confirmTitle", "Run “{{name}}”?", { name: name }),
      body: tr(host, "actions.confirmBody", "This action is marked as destructive for {{path}}.", { path: path }),
      confirmLabel: tr(host, "actions.confirm", "Run"), cancelLabel: tr(host, "actions.cancel", "Cancel"), destructive: true
    }));
  } catch (err) { report(host, "confirm", err); return false; }
}
/** Route an image paste into the existing clipboard import; text pastes are left to the field. @param {any} host @param {string} sessionId @param {any} event @returns {Promise<boolean>} */
async function handlePaste(host, sessionId, event) {
  if (!event || !event.hasImage || !host || typeof host.pasteClipboardImage !== "function") return false;
  try { await host.pasteClipboardImage(sessionId); return true; } catch (err) { report(host, "paste image", err); return false; }
}
/** @param {any} host @param {string} slot "A" or "B" @param {string} path */
function setCompareSlot(host, slot, path) {
  var key = slot === "A" ? "compareA" : "compareB";
  host.state[key] = path;
  try { if (host.editors && host.editors[key]) host.editors[key].SetText(path); } catch (ignored) { /* editor gone */ }
  if (typeof host.fire === "function") host.fire();
}
/** Drag payloads are untrusted: only listed assets may fill a slot. @param {any} host @param {string} slot @param {any} event @returns {boolean} */
function dropCompare(host, slot, event) {
  var state = host && host.state ? host.state : {};
  var path = event && event.data ? projectScope.relativizePath(state, String(event.data)) : "";
  var listed = Boolean(path) && (Array.isArray(state.assets) ? state.assets : []).some(function (/** @type {any} */ asset) {
    return projectScope.relativizePath(state, helpers.assetPathOf(asset)) === path;
  });
  if (listed) setCompareSlot(host, slot, path);
  return listed;
}
/** @param {any} host @param {string} slot @param {any} node @returns {any} */
function compareDropZone(host, slot, node) {
  if (typeof ui.dropZone !== "function") return node;
  return ui.dropZone({ key: "compare-drop-" + slot, group: "oc-studio-assets", w: "full", minW: 0, grow: 1,
    onDrop: function (/** @type {any} */ event) { dropCompare(host, slot, event); } }, [node]);
}
/** @param {any} state @param {string} field @param {string[]} ids @returns {string} the keyboard cursor, only while it is still shown */
function cursorIn(state, field, ids) {
  var value = state && state[field] ? String(state[field]) : "";
  return ids.indexOf(value) >= 0 ? value : "";
}
/**
 * Arrow-key cursor over `ids`. mod+Enter opens it, claimed only while a cursor is
 * shown; plain Enter stays with the focused nested button.
 * @param {any} host
 * @param {{ key: string, field: string, ids: string[], start?: string, vertical?: boolean, onOpen?: (id: string) => any }} options
 * @param {any} node
 * @returns {any}
 */
function rovingFrame(host, options, node) {
  if (typeof ui.frame !== "function" || !options.ids.length) return node;
  var state = host.state || {}, ids = options.ids;
  var keys = options.vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
  if (options.onOpen && cursorIn(state, options.field, ids)) keys.push("mod+Enter");
  return ui.frame({
    key: options.key, w: "full", minW: 0, gap: 0, keys: keys,
    onKey: async function (/** @type {any} */ event) {
      var name = event ? String(event.keyName || "") : "";
      if (keys.indexOf(name) < 0) return;
      var current = cursorIn(state, options.field, ids);
      if (name === "mod+Enter") {
        if (!current || !options.onOpen) return;
        state[options.field] = "";
        if (typeof host.fire === "function") host.fire();
        try { await options.onOpen(current); } catch (err) { report(host, "keyboard open", err); }
        return;
      }
      var step = name === "ArrowUp" || name === "ArrowLeft" ? -1 : 1;
      var from = ids.indexOf(current || options.start || "");
      var next = from < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, from + step));
      state[options.field] = ids[next];
      if (typeof host.fire === "function") host.fire();
    }
  }, [node]);
}
module.exports = {
  tr: tr, canCopy: canCopy, copyPath: copyPath, copyButton: copyButton, pathLine: pathLine,
  canAttachQuote: canAttachQuote, attachAssetQuote: attachAssetQuote, confirmDanger: confirmDanger,
  handlePaste: handlePaste, setCompareSlot: setCompareSlot, dropCompare: dropCompare, compareDropZone: compareDropZone,
  rovingFrame: rovingFrame
};
