"use strict";

// Inline role model actions shared with studio-host.js: lazy model catalog,
// per-role editor drafts, save and one-step revert.

var helpers = require("./rpc-helpers.js");

/** An older catalog is refreshed in the background when the editor opens. */
var CATALOG_MAX_AGE_MS = 60000;
var MODEL_TEXT_MAX = 120;
var ANSI_CSI = /(?:\u001b\[|\u009b)[0-?]*[ -\/]*[@-~]/g;
/** C0/C1 controls and invisible format characters, including bidi overrides. */
var INVISIBLE = /[\p{Cc}\p{Cf}]+/gu;

/** @param {any} state @returns {void} */
function resetRoleModelFields(state) {
  state.availableModels = [];
  state.modelsLoaded = false;
  state.modelsLoading = false;
  state.modelsLoadedAt = 0;
  state.modelsTruncated = false;
  state.modelsTotalCount = 0;
  state.modelsError = "";
  // Keyed by role id, so no inherited members such as "constructor".
  state.roleModelEditors = Object.create(null);
  state.roleModelHistory = Object.create(null);
  state.roleModelSaving = Object.create(null);
  state.roleModelErrors = Object.create(null);
}

/** @param {any} map @param {string} roleId @returns {any} */
function entryFor(map, roleId) {
  return map && Object.prototype.hasOwnProperty.call(map, roleId) ? map[roleId] : undefined;
}

/** @param {any} map @param {string} roleId @returns {void} */
function dropEntry(map, roleId) {
  if (Object.prototype.hasOwnProperty.call(map, roleId)) delete map[roleId];
}

/** Server text for UI: no terminal codes or line breaks, bounded length. @param {any} value @returns {string} */
function plainDetail(value) {
  return String(value || "").replace(ANSI_CSI, "").replace(INVISIBLE, " ").replace(/\s+/g, " ").trim().slice(0, 300);
}

/** A model string as shown to the user; values and comparisons keep the raw one. @param {any} value @returns {string} */
function displayModelText(value) {
  var chars = Array.from(String(value || "").replace(ANSI_CSI, "").replace(INVISIBLE, "").trim());
  return chars.length > MODEL_TEXT_MAX ? chars.slice(0, MODEL_TEXT_MAX - 1).join("") + "…" : chars.join("");
}

/** @param {any} rows @returns {any[]} */
function normalizeModels(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(function (/** @type {any} */ row) { return row && row.providerID && row.modelID; }).map(function (/** @type {any} */ row) {
    return { providerID: String(row.providerID), ref: String(row.providerID) + "/" + String(row.modelID) };
  });
}

/**
 * @param {any} deps { state, rpc, t, fire, ensureSession, refresh, toastInfo, toastError, now }
 * @returns {any}
 */
function createRoleModelActions(deps) {
  var state = deps.state, rpc = deps.rpc, t = deps.t, fire = deps.fire;
  // Bumped on every session/workspace switch so late responses are dropped.
  var epoch = 0;
  /** @type {Promise<void> | null} */
  var loading = null;
  resetRoleModelFields(state);

  function reset() {
    epoch += 1;
    loading = null;
    resetRoleModelFields(state);
  }

  /** @param {string} sessionId @returns {string} */
  function sessionFor(sessionId) {
    if (sessionId) deps.ensureSession(sessionId);
    return String(state.sessionId || "");
  }

  /** @param {string} sessionId @param {boolean} [refresh] @returns {Promise<void>} */
  function loadAvailableModels(sessionId, refresh) {
    var sid = sessionFor(sessionId);
    if (!sid) return Promise.resolve();
    if (loading) return loading;
    if (!refresh && state.modelsLoaded) {
      if (deps.now() - state.modelsLoadedAt <= CATALOG_MAX_AGE_MS) return Promise.resolve();
      refresh = true;
    }
    var request = epoch;
    state.modelsLoading = true;
    state.modelsError = "";
    fire();
    loading = (async function () {
      var models = state.availableModels, error = "";
      /** @type {{ truncated: boolean, total: number } | null} */
      var accepted = null;
      try {
        var data = await rpc.listModels(sid, Boolean(refresh));
        var next = normalizeModels(data && data.models);
        error = plainDetail(data && data.error);
        if (next.length || !error) {
          models = next;
          accepted = {
            truncated: Boolean(data && data.truncated),
            total: data && typeof data.totalCount === "number" ? data.totalCount : next.length
          };
        }
      } catch (err) {
        error = plainDetail(helpers.errorText(err, t));
      }
      if (request !== epoch) return;
      loading = null;
      state.availableModels = models;
      if (accepted) {
        state.modelsTruncated = accepted.truncated;
        state.modelsTotalCount = accepted.total;
        state.modelsLoadedAt = deps.now();
      }
      state.modelsLoaded = models.length > 0 || !error;
      state.modelsError = error;
      state.modelsLoading = false;
      fire();
    })();
    return loading;
  }

  /** @param {string} sessionId @param {string} roleId @param {string} currentModel */
  function openRoleModelEditor(sessionId, roleId, currentModel) {
    if (!sessionFor(sessionId) || !roleId) return;
    state.roleModelEditors[roleId] = { draftModel: String(currentModel || ""), providerFilter: "" };
    dropEntry(state.roleModelErrors, roleId);
    fire();
  }

  /** @param {string} roleId @param {string} draftModel @param {string} [providerFilter] */
  function setRoleModelDraft(roleId, draftModel, providerFilter) {
    var editor = entryFor(state.roleModelEditors, roleId);
    if (!editor) return;
    editor.draftModel = String(draftModel || "");
    if (providerFilter !== undefined) editor.providerFilter = String(providerFilter);
    fire();
  }

  /** @param {string} roleId */
  function cancelRoleModelEditor(roleId) {
    dropEntry(state.roleModelEditors, roleId);
    dropEntry(state.roleModelErrors, roleId);
    fire();
  }

  /**
   * @param {string} sessionId @param {string} roleId
   * @param {string | null} model null restores the server snapshot (one-step undo)
   * @returns {Promise<void>}
   */
  async function applyRoleModel(sessionId, roleId, model) {
    var sid = sessionFor(sessionId);
    var reverting = model === null;
    var undo = entryFor(state.roleModelHistory, roleId);
    if (!sid || !roleId || (reverting ? !(undo && undo.canRevert) : !model) || entryFor(state.roleModelSaving, roleId)) return;
    var request = epoch;
    state.roleModelSaving[roleId] = true;
    dropEntry(state.roleModelErrors, roleId);
    fire();
    var result = null, error = "";
    try {
      result = await (reverting ? rpc.revertRoleModel(sid, roleId) : rpc.setRoleModel(sid, roleId, model));
      if (!result || result.ok !== true) error = plainDetail(result && result.error) || t("team.roleModel.saveFailed");
    } catch (err) {
      error = plainDetail(helpers.errorText(err, t));
    }
    if (request !== epoch) return;
    dropEntry(state.roleModelSaving, roleId);
    if (error) {
      state.roleModelErrors[roleId] = { message: error, tone: "danger" };
      fire();
      deps.toastError(t("team.roleModel.saveFailed"), error);
      return;
    }
    // "" is a real value: the role inherits the session model.
    var saved = typeof result.model === "string" ? result.model : String(reverting ? undo.previousModel : model);
    var previous = typeof result.previousModel === "string" ? result.previousModel : "";
    var canRevert = typeof result.canRevert === "boolean" ? result.canRevert : Boolean(previous && previous !== saved);
    if (!reverting && canRevert) state.roleModelHistory[roleId] = { previousModel: previous, canRevert: true };
    else dropEntry(state.roleModelHistory, roleId);
    dropEntry(state.roleModelEditors, roleId);
    state.roles = state.roles.map(function (/** @type {any} */ row) {
      return row.id === roleId ? Object.assign({}, row, { model: saved }) : row;
    });
    state.customRoles = state.roles.filter(function (/** @type {any} */ row) { return row.custom; });
    var warning = plainDetail(result.warning);
    if (warning) state.roleModelErrors[roleId] = { message: warning, tone: "warning" };
    fire();
    deps.toastInfo(t(reverting ? "team.roleModel.reverted" : "team.roleModel.saved"),
      warning || (result.restartRequired ? t("team.roleModel.restartRequired") : undefined));
    deps.refresh(sid, "", "", { silent: true, includeAssets: false });
  }

  return {
    reset: reset,
    loadAvailableModels: loadAvailableModels,
    openRoleModelEditor: openRoleModelEditor,
    setRoleModelDraft: setRoleModelDraft,
    cancelRoleModelEditor: cancelRoleModelEditor,
    /** @param {string} sessionId @param {string} roleId @param {string} model @returns {Promise<void>} */
    saveRoleModel: function (sessionId, roleId, model) { return applyRoleModel(sessionId, roleId, String(model || "")); },
    /** @param {string} sessionId @param {string} roleId @returns {Promise<void>} */
    revertRoleModel: function (sessionId, roleId) { return applyRoleModel(sessionId, roleId, null); }
  };
}

module.exports = { createRoleModelActions: createRoleModelActions, entryFor: entryFor, displayModelText: displayModelText };
