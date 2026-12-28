"use strict";

// Empty Deliverables folder while finished files sit in Exports: say so and
// offer the switch.

var ui = require("@opencode/ui");

/**
 * @param {any} host
 * @param {number} count finished exports the Exports folder would show
 * @param {Function} label translator with English fallback
 * @returns {any}
 */
function renderDeliverablesEmpty(host, count, label) {
  var text = label(host, "assets.empty.deliverables", "The Deliverables folder is still empty. Exports holds {{count}} finished files.", { count: count })
    .replace("{{count}}", String(count));
  return ui.col({ key: "assets-empty-deliverables", w: "full", minW: 0, clip: true, gap: 6 }, [
    ui.text(text, { key: "assets-empty-deliverables-text", size: 13, color: "text-weak", wrap: true, w: "full", minW: 0 }),
    ui.row({ key: "assets-empty-deliverables-actions", w: "full", minW: 0, wrap: true }, [
      ui.button({
        key: "assets-empty-deliverables-open", text: label(host, "assets.empty.showExports", "Show exports"), icon: "download", size: "small", variant: "ghost",
        onPress: function () {
          if (host.state) host.state.assetFolder = "exports";
          try { if (typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
        }
      })
    ])
  ]);
}

module.exports = { renderDeliverablesEmpty: renderDeliverablesEmpty };
