"use strict";

// Agency role card: identity row with inline actions, then the model line or
// the inline model selector.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var roleModelActions = require("../shell/role-model-actions.js");

var entryFor = roleModelActions.entryFor;
var displayModelText = roleModelActions.displayModelText;
var tr = teamCards.tr;
var clippedText = teamCards.clippedText;

/** Above this many models a provider filter is shown. */
var FILTER_THRESHOLD = 20;

/** @param {any} props @returns {any} */
function action(props) {
  return ui.button(Object.assign({ size: "small", variant: "ghost", help: props.label }, props));
}

/** @param {any} state @param {string} field @param {string} roleId @returns {any} */
function entryOf(state, field, roleId) {
  return entryFor(state[field], roleId);
}

/** @param {string} key @param {string} text @param {"text-weak" | "status-warning" | "status-danger"} color @returns {any} */
function note(key, text, color) {
  return ui.text(text, { key: key, size: 11, color: color, wrap: true, w: "full", minW: 0 });
}

/** @param {any} host @param {string} sessionId @param {string} roleId @param {string} current @param {number} index @returns {any[]} */
function actionButtons(host, sessionId, roleId, current, index) {
  var state = host.state;
  var saving = Boolean(entryOf(state, "roleModelSaving", roleId));
  var editor = entryOf(state, "roleModelEditors", roleId);
  if (editor) {
    return [
      action({
        key: "role-save-" + index, icon: "check", variant: "primary", label: tr(host, "team.roleModel.save", "Save model"),
        loading: saving, disabled: saving || !editor.draftModel || editor.draftModel === current,
        onPress: function () { return host.saveRoleModel(sessionId, roleId, editor.draftModel); }
      }),
      action({
        key: "role-cancel-" + index, icon: "outline-undo", label: tr(host, "team.roleModel.cancel", "Cancel model change"),
        disabled: saving, onPress: function () { host.cancelRoleModelEditor(roleId); }
      })
    ];
  }
  var previous = entryOf(state, "roleModelHistory", roleId);
  return [
    action({
      key: "role-edit-" + index, icon: "pencil-line", label: tr(host, "team.roleModel.edit", "Change model"), disabled: saving,
      onPress: function () {
        host.openRoleModelEditor(sessionId, roleId, current);
        return host.loadAvailableModels(sessionId);
      }
    }),
    previous && previous.canRevert === true ? action({
      key: "role-undo-" + index, icon: "outline-undo", loading: saving, disabled: saving,
      label: tr(host, "team.roleModel.undo", "Revert to {{model}}", {
        model: previous.previousModel ? displayModelText(previous.previousModel) : tr(host, "team.roleModel.sessionDefault", "Session default")
      }),
      onPress: function () { return host.revertRoleModel(sessionId, roleId); }
    }) : null
  ].filter(Boolean);
}

/** @param {any} host @param {string} sessionId @param {string} roleId @param {string} current @param {number} index @returns {any[]} */
function modelSelector(host, sessionId, roleId, current, index) {
  var state = host.state, editor = entryOf(state, "roleModelEditors", roleId);
  /** @type {{ providerID: string, ref: string }[]} */
  var models = state.availableModels;
  if (!models.length) {
    if (state.modelsLoading) return [note("role-models-loading-" + index, tr(host, "team.roleModel.loading", "Loading models…"), "text-weak")];
    return [
      state.modelsError
        ? note("role-models-error-" + index, state.modelsError, "status-danger")
        : note("role-models-empty-" + index, tr(host, "team.roleModel.empty", "No connected models."), "text-weak"),
      ui.row({ key: "role-models-retry-row-" + index, w: "full", minW: 0, clip: true }, [action({
        key: "role-models-retry-" + index, icon: "refresh", text: tr(host, "team.roleModel.retry", "Retry"),
        label: tr(host, "team.roleModel.retry", "Retry"),
        onPress: function () { return host.loadAvailableModels(sessionId, true); }
      })])
    ];
  }
  /** @type {Record<string, boolean>} */
  var known = Object.create(null);
  /** @type {Record<string, boolean>} */
  var providers = Object.create(null);
  models.forEach(function (model) { known[model.ref] = true; providers[model.providerID] = true; });
  var providerIds = Object.keys(providers).sort();
  var filtered = models.length > FILTER_THRESHOLD && providerIds.length > 1;
  var own = current.slice(0, current.indexOf("/"));
  var provider = filtered ? editor.providerFilter || (providers[own] ? own : "all") : "all";
  var refs = Object.keys(known).filter(function (ref) {
    return provider === "all" || ref.indexOf(provider + "/") === 0;
  }).sort();
  // The select must always contain the saved and drafted values.
  [editor.draftModel, current].forEach(function (/** @type {string} */ ref) {
    if (ref && refs.indexOf(ref) < 0) refs.unshift(ref);
  });
  var options = refs.map(function (ref) {
    var shown = displayModelText(ref);
    return { value: ref, label: known[ref] ? shown : tr(host, "team.roleModel.unlisted", "{{model}} (not in list)", { model: shown }) };
  });
  if (!editor.draftModel) options.unshift({ value: "", label: tr(host, "team.roleModel.choose", "Select a model…") });
  var providerLabel = tr(host, "team.roleModel.provider", "Provider");
  return [
    filtered ? ui.select({
      key: "role-model-provider-" + index, w: "full", minW: 0, label: providerLabel, value: provider,
      options: [{ value: "all", label: tr(host, "team.roleModel.allProviders", "All providers") }].concat(
        providerIds.map(function (id) { return { value: id, label: displayModelText(id) }; })),
      onChange: function (/** @type {any} */ event) {
        host.setRoleModelDraft(roleId, editor.draftModel, String((event && event.value) || "all"));
      }
    }) : null,
    ui.select({
      key: "role-model-select-" + index, w: "full", minW: 0, label: tr(host, "team.roleModel.select", "Model"),
      value: editor.draftModel, options: options,
      onChange: function (/** @type {any} */ event) { host.setRoleModelDraft(roleId, String((event && event.value) || "")); }
    }),
    state.modelsTruncated ? truncatedHint(host, index) : null
  ].filter(Boolean);
}

/** @param {any} host @param {number} index @returns {any} */
function truncatedHint(host, index) {
  var text = tr(host, "team.roleModel.catalogTruncated", "Showing {{shown}} of {{total}} models", {
    shown: host.state.availableModels.length, total: host.state.modelsTotalCount
  });
  return ui.row({ key: "role-models-truncated-row-" + index, w: "full", minW: 0, clip: true }, [
    clippedText("role-models-truncated-" + index, text, { size: 11, color: "text-weak", help: text })
  ]);
}

/** @param {any} host @param {string} current @param {number} index @returns {any} */
function modelLine(host, current, index) {
  var text = displayModelText(current) || tr(host, "team.roleModel.sessionDefault", "Session default");
  return ui.row({ key: "role-model-line-" + index, gap: 4, align: "center", w: "full", minW: 0, clip: true }, [
    ui.text(tr(host, "team.roleModel.label", "Model:"), { key: "role-model-prefix-" + index, size: 11, color: "text-weak" }),
    clippedText("role-model-" + index, text, { size: 11, mono: Boolean(current), color: current ? "text-strong" : "text-weak", help: text })
  ]);
}

/**
 * @param {any} host @param {string} sessionId @param {any} role @param {number} index
 * @param {boolean} compact the card itself is narrower than 380px
 * @returns {any}
 */
function roleCard(host, sessionId, role, index, compact) {
  var custom = Boolean(role.custom), label = String(role.label || role.id || ""), id = String(role.id || "");
  var model = String(role.model || ""), effort = String(role.defaultEffort || "");
  /** @type {any[]} */
  var badges = [];
  if (effort) badges.push(ui.badge({ key: "role-effort-" + index, text: teamCards.capText(effort, 16), help: effort, variant: "subtle" }));
  if (custom) badges.push(ui.badge({ key: "role-custom-badge-" + index, text: tr(host, "team.customRoles", "Custom roles"), variant: "accent" }));
  if (role.disabled) badges.push(ui.badge({ key: "role-disabled-badge-" + index, text: tr(host, "team.disabled", "Disabled"), variant: "subtle" }));
  // Several badges would squeeze the name out of a narrow card, so they get their own line.
  var stacked = compact && badges.length > 1;
  var editing = Boolean(entryOf(host.state, "roleModelEditors", id));
  var feedback = entryOf(host.state, "roleModelErrors", id);
  var head = [
    ui.icon(custom ? "flask" : "brain", { key: "role-icon-" + index, size: 16 }),
    clippedText("role-label-" + index, label, { size: 13, weight: "medium", color: "text-strong", help: label }),
    !compact && id && id !== label ? clippedText("role-id-" + index, id, { size: 11, mono: true, color: "text-weak", help: id }, { grow: 0, maxW: 110 }) : null,
    !stacked && badges.length ? ui.row({ key: "role-badges-" + index, gap: 4, minW: 0 }, badges) : null,
    id ? ui.row({ key: "role-actions-" + index, gap: 2, justify: "end", minW: 0 }, actionButtons(host, sessionId, id, model, index)) : null
  ].filter(Boolean);
  return ui.col({
    key: "role-row-" + index, gap: 6, w: "full", minW: 0, clip: true,
    fill: "surface-2", border: "border-weak", radius: 8, pad: 8
  }, [
    ui.row({ key: "role-head-" + index, gap: 6, align: "center", w: "full", minW: 0, clip: true }, head),
    stacked ? ui.row({ key: "role-badges-" + index, gap: 4, wrap: true, w: "full", minW: 0 }, badges) : null,
    editing
      ? ui.col({ key: "role-model-editor-" + index, gap: 6, w: "full", minW: 0, clip: true }, modelSelector(host, sessionId, id, model, index))
      : modelLine(host, model, index),
    feedback ? note("role-model-feedback-" + index, feedback.message, feedback.tone === "warning" ? "status-warning" : "status-danger") : null
  ].filter(Boolean));
}

module.exports = { roleCard: roleCard };
