"use strict";

// Coalesced getState/listAssets refresh engine split out of studio-host.js.
// The controller owns refresh queues, in-flight generations and bounded
// startup retries while the host supplies state, RPC and UI notifications.

var helpers = require("./rpc-helpers.js");
var rpcErrors = require("./rpc-errors.js");
var stateHelpers = require("./studio-state.js");
var tasks = require("./studio-task.js");
var errorText = helpers.errorText;

/** @type {Record<string, number>} */
var SERVER_ASSET_KINDS = { image: 1, video: 1, audio: 1, web: 1, document: 1 };
/** @type {string[]} */
var OTHER_ASSET_KINDS = ["document", "web"];
/** @type {number[]} */
var RETRY_DELAYS = [0.5, 1.5, 3];
var EXPIRY_CUSHION_MS = 100;
// Longer waits re-arm in steps; timers overflow past 2^31 ms.
var EXPIRY_MAX_WAIT_MS = 60 * 60 * 1000;
/** @param {any} state @param {number} now @returns {number} the nearest future cooldown or retry expiry, or 0 */
function nextExpiry(state, now) {
  var cooling = (state.fallback && state.fallback.coolingModels) || [];
  var times = cooling.map(function (/** @type {any} */ row) { return row.untilMs; })
    .concat((state.workerDetails || []).map(function (/** @type {any} */ row) { return row.retryUntil; }))
    .filter(function (/** @type {any} */ at) { return typeof at === "number" && at > now; });
  return times.length ? Math.min.apply(null, times) : 0;
}
/** @param {any} err @returns {boolean} */
function projectOptionRejected(err) {
  var message = String((err && (err.message || err.error)) || err || "").toLowerCase();
  if (!message) return false;
  if (message.indexOf("project") >= 0 && /(unknown|unexpected|additional|unrecognized|not allowed|not supported|unsupported|invalid|validation|extra|schema)/.test(message)) return true;
  return /(unknown|unexpected|additional|unrecognized|extra)\s+(property|field|key)|validation|schema|invalid input|invalid request|unsupported/.test(message);
}
/** Older servers valid only the five concrete kinds and reject `kind: "other"`. @param {any} err @returns {boolean} */
function kindOptionRejected(err) {
  var message = String((err && (err.message || err.error)) || err || "").toLowerCase();
  if (!message) return false;
  if (message.indexOf("kind") >= 0 && /(unknown|unexpected|additional|unrecognized|not allowed|not supported|unsupported|invalid|not valid|not a valid|validation|extra|schema|enum|allowed|one of|must be|expected)/.test(message)) return true;
  if (/\bother\b/.test(message) && /(unknown|unexpected|unrecognized|unsupported|not supported|invalid|not valid|not allowed)/.test(message)) return true;
  return /(unknown|unexpected|unrecognized|unsupported|invalid)/.test(message) && /(enum|option|value|filter)/.test(message);
}

/**
 * @param {any} deps { state, rpc, svc, t, fire, ensureSession }
 * @returns {any} { refresh, refreshAssets, reset, dispose }
 */
function createRefreshController(deps) {
  var state = deps.state;
  var rpc = deps.rpc;
  var svc = deps.svc;
  var t = deps.t;
  var fire = deps.fire;
  var ensureSession = deps.ensureSession;

  var refreshRunning = false;
  var refreshQueued = false;
  var refreshQueuedSilent = true;
  var refreshQueuedIncludeAssets = false;
  /** @type {{ sessionId: string, directory: string, serverId: string } | null} */
  var refreshTarget = null;
  var refreshPromise = Promise.resolve();
  var assetsRunning = false;
  var assetsQueued = false;
  var assetsQueuedSilent = true;
  var assetsRequested = 0;
  var assetsProject = "";
  var assetsPromise = Promise.resolve();
  var refreshQueuedForce = false;
  var assetsQueuedForce = false;
  var seenMediaRevision = Number(state.mediaRevision) || 0;
  var listedKind = "all";
  var disposed = false;
  var generation = 0;
  /** @type {any} */
  var pendingWait = null;
  /** @type {any} */
  var expiryTimer = null;

  function cancelExpiry() {
    tasks.cancel(expiryTimer);
    expiryTimer = null;
  }

  /** Cooldowns and retries end without a server event, so redraw when the nearest one passes. */
  function armExpiry() {
    cancelExpiry();
    var now = Date.now();
    var at = nextExpiry(state, now);
    if (!at || disposed) return;
    var gen = generation;
    expiryTimer = tasks.delay(Math.min(EXPIRY_MAX_WAIT_MS, at - now + EXPIRY_CUSHION_MS) / 1000, function () {
      expiryTimer = null;
      if (disposed || signalAborted() || gen !== generation) return;
      fire();
      armExpiry();
    });
  }

  /** @returns {{ sessionId: string, directory: string, serverId: string }} */
  function currentIdentity() {
    return {
      sessionId: String(state.sessionId || ""),
      directory: String(state.sessionDirectory || ""),
      serverId: String(state.sessionServer || "")
    };
  }
  /** @param {any} target @returns {boolean} */
  function matchesIdentity(target) {
    if (!target) return false;
    return String(state.sessionId || "") === target.sessionId &&
      String(state.sessionDirectory || "") === target.directory &&
      String(state.sessionServer || "") === target.serverId;
  }

  function cancelPendingWait() {
    if (!pendingWait) return;
    var waiter = pendingWait;
    pendingWait = null;
    try { waiter.cancel(); } catch (ignored) { /* already settled */ }
  }

  /** @returns {boolean} */
  function signalAborted() {
    var signal = tasks.taskSignal();
    return Boolean(signal && signal.aborted);
  }

  /** `mediaRevision` advances only on FileChanged, so a new value asks the server to rescan once. */
  function takeFileChange() {
    var revision = Number(state.mediaRevision) || 0;
    var changed = revision > seenMediaRevision;
    seenMediaRevision = revision;
    return changed;
  }

  /** Abort in-flight retry waits when the routed session changes. */
  function reset() {
    generation += 1;
    refreshQueuedSilent = true;
    refreshQueuedIncludeAssets = false;
    assetsQueuedSilent = true;
    refreshQueuedForce = false;
    assetsQueuedForce = false;
    listedKind = "all";
    state.assetsError = "";
    cancelPendingWait();
    cancelExpiry();
  }

  /** Stop retry waits and further refresh work when the plugin disposes. */
  function dispose() {
    disposed = true;
    refreshQueued = false;
    refreshQueuedSilent = true;
    refreshQueuedIncludeAssets = false;
    assetsQueued = false;
    assetsQueuedSilent = true;
    generation += 1;
    cancelPendingWait();
    cancelExpiry();
  }

  /**
   * @param {number} seconds
   * @param {string} sid
   * @param {number} gen
   * @returns {Promise<boolean>}
   */
  function waitRetry(seconds, sid, gen) {
    var waiter = tasks.startWait(seconds, [tasks.taskSignal()]);
    pendingWait = waiter;
    return waiter.promise.then(function (/** @type {boolean} */ ok) {
      if (pendingWait === waiter) pendingWait = null;
      if (!ok || disposed || signalAborted() || gen !== generation || state.sessionId !== sid) {
        return false;
      }
      return true;
    });
  }

  /**
   * Fetch getState with bounded backoff retries for rpc.unavailable and
   * transient startup failures, aborting on dispose or session switch.
   * @param {string} sid
   * @param {number} gen
   * @param {boolean} force
   * @returns {Promise<any>}
   */
  async function fetchState(sid, gen, force) {
    var retries = 0;
    var project = String(state.activeProject || "");
    if (project === "all") project = "";
    for (;;) {
      try {
        return await rpc.getState(sid, project, force);
      } catch (err) {
        if (disposed || signalAborted() || gen !== generation || state.sessionId !== sid) throw err;
        // Older servers reject the additive `refresh` field.
        if (force && projectOptionRejected(err)) {
          force = false;
          continue;
        }
        // Older servers reject the additive `projectSlug` field.
        if (project && projectOptionRejected(err)) {
          project = "";
          continue;
        }
        if (state.refreshedAt > 0) {
          // Keep the last valid snapshot visible and mark it stale promptly.
          state.stale = true;
          throw err;
        }
        if (!rpcErrors.isRetryableError(err) || retries >= RETRY_DELAYS.length) throw err;
        var ok = await waitRetry(RETRY_DELAYS[retries], sid, gen);
        retries += 1;
        if (!ok) throw err;
      }
    }
  }

  /**
   * One coalesced refresh pass. Any call made while this loop is running
   * marks the dirty flag so the latest session/filter reloads next.
   * @returns {Promise<void>}
   */
  async function runRefresh() {
    try {
      while (!disposed && !signalAborted() && refreshQueued) {
        refreshQueued = false;
        var silent = refreshQueuedSilent;
        var includeAssets = refreshQueuedIncludeAssets;
        refreshQueuedSilent = true;
        refreshQueuedIncludeAssets = false;
        var force = refreshQueuedForce;
        refreshQueuedForce = false;
        var target = refreshTarget || currentIdentity();
        var sid = target.sessionId;
        var gen = generation;
        var showSpinner = !silent || !(state.refreshedAt > 0);
        if (showSpinner) {
          state.loading = true;
          state.error = "";
          fire();
        }
        try {
          var data = await fetchState(sid, gen, force);
          if (disposed || signalAborted()) continue;
          if (gen !== generation || !matchesIdentity(target)) continue;
          if (data && typeof data === "object") {
            stateHelpers.applyServerState(state, data, svc("System").Now(), t, {
              releaseToolEmbeds: deps.releaseToolEmbeds,
              registrySurfaces: deps.registrySurfaces
            });
            armExpiry();
          }
          state.error = "";
          state.stale = false;
          if (includeAssets) await refreshAssets(sid, { silent: silent, refresh: force });
        } catch (err) {
          if (!disposed && !signalAborted() && gen === generation && matchesIdentity(target)) {
            state.error = errorText(err, t);
            state.stale = true;
          }
        } finally {
          if (!disposed && !signalAborted() && gen === generation && matchesIdentity(target)) {
            state.loading = false;
            fire();
          } else if (!disposed && !refreshQueued) {
            state.loading = false;
            fire();
          }
        }
      }
    } finally {
      refreshRunning = false;
      if (refreshQueued && !disposed && !signalAborted()) {
        refreshRunning = true;
        refreshPromise = runRefresh();
      }
    }
  }

  /**
   * Load getState + optional assets for a session. Safe to call repeatedly;
   * calls made while a refresh is in flight coalesce into a follow-up pass.
   * Background callers pass `{ silent: true }` so the Refresh button does not
   * spin on routine event updates once initial state is loaded.
   * @param {string} sessionId
   * @param {string} [directory]
   * @param {string} [serverId]
   * @param {{ silent?: boolean, includeAssets?: boolean }} [options]
   * @returns {Promise<void>}
   */
  function refresh(sessionId, directory, serverId, options) {
    if (disposed || signalAborted()) return Promise.resolve();
    ensureSession(sessionId, directory, serverId);
    if (!state.sessionId) return Promise.resolve();
    var opts = options && typeof options === "object" ? options : {};
    var silent = Boolean(opts.silent);
    var includeAssets = opts.includeAssets !== false;
    // Only the Refresh buttons call without options or a server id; host events always pass one.
    var manual = serverId === undefined && options === undefined;
    if (takeFileChange() || manual) refreshQueuedForce = true;
    refreshTarget = currentIdentity();
    if (!refreshQueued) {
      refreshQueuedSilent = silent;
      refreshQueuedIncludeAssets = includeAssets;
    } else {
      if (!silent) refreshQueuedSilent = false;
      if (includeAssets) refreshQueuedIncludeAssets = true;
    }
    refreshQueued = true;
    if (!refreshRunning) {
      refreshRunning = true;
      refreshPromise = runRefresh();
    }
    return refreshPromise;
  }

  /**
   * Call listAssets with optional project; older servers rejecting the
   * additive `project` field fall back to one un-scoped retry.
   * @param {any} input
   * @param {string} project
   * @returns {Promise<{ data: any; fallback: boolean }>}
   */
  async function listAssetsScoped(input, project) {
    try {
      return { data: await rpc.listAssets(input), fallback: false };
    } catch (err) {
      // Older servers reject the additive `refresh` field.
      if (input.refresh && projectOptionRejected(err) && !kindOptionRejected(err)) {
        var unforced = Object.assign({}, input);
        delete unforced.refresh;
        return listAssetsScoped(unforced, project);
      }
      if (!project || !projectOptionRejected(err) || kindOptionRejected(err)) throw err;
      /** @type {any} */
      var fallbackInput = {};
      Object.keys(input || {}).forEach(function (/** @type {string} */ key) {
        if (key !== "project") fallbackInput[key] = input[key];
      });
      return { data: await rpc.listAssets(fallbackInput), fallback: true };
    }
  }

  /**
   * @param {any[]} rows
   * @param {string} project
   * @param {any} roots
   * @returns {any[]}
   */
  function filterAssetsByProject(rows, project, roots) {
    if (!project || !Array.isArray(rows)) return rows || [];
    return rows.filter(function (/** @type {any} */ asset) {
      var path = helpers.relativizeWorkspacePath(helpers.assetPathOf(asset), roots);
      return helpers.pathInProjectScope(project, path);
    });
  }

  /**
   * One coalesced assets pass, guarded by session and request generation so
   * an older response never overwrites a newer session or filter result.
   * @returns {Promise<void>}
   */
  async function runRefreshAssets() {
    try {
      while (!disposed && !signalAborted() && assetsQueued) {
        assetsQueued = false;
        var silent = assetsQueuedSilent;
        assetsQueuedSilent = true;
        var force = assetsQueuedForce;
        assetsQueuedForce = false;
        /** @param {any} input @param {string} scope */
        var list = function (input, scope) {
          return listAssetsScoped(force ? Object.assign(input, { refresh: true }) : input, scope);
        };
        var sid = state.sessionId;
        var seq = assetsRequested;
        var project = assetsProject;
        var assetGen = generation;
        var assetTarget = currentIdentity();
        var showAssetsSpinner = !silent || !(state.refreshedAt > 0);
        if (showAssetsSpinner) {
          state.assetsLoading = true;
          fire();
        }
        try {
          /** @type {any[]} */
          var responses = [];
          var usedFallback = false;
          var queryKind = String(state.assetKind || "all").trim().toLowerCase();
          if (!queryKind) queryKind = "all";
          var queryProject = project || "all";
          var otherQuery = queryKind === "other";
          if (otherQuery) {
            // Newer servers filter "other" in one call; older ones reject the kind.
            /** @type {any} */
            var otherInput = { sessionID: sid, kind: "other", limit: 100 };
            if (project) otherInput.project = project;
            try {
              var otherResult = await list(otherInput, project);
              if (otherResult.fallback) usedFallback = true;
              responses = [otherResult.data];
            } catch (err) {
              if (!kindOptionRejected(err)) throw err;
              var fallbackResults = await Promise.all(OTHER_ASSET_KINDS.map(function (/** @type {string} */ kind) {
                /** @type {any} */
                var legacyInput = { sessionID: sid, kind: kind, limit: 100 };
                if (project) legacyInput.project = project;
                return list(legacyInput, project);
              }));
              responses = fallbackResults.map(function (/** @type {any} */ entry) {
                if (entry && entry.fallback) usedFallback = true;
                return entry ? entry.data : null;
              });
            }
          } else {
            /** @type {any} */
            var input = { sessionID: sid, limit: 100 };
            if (SERVER_ASSET_KINDS[state.assetKind]) input.kind = state.assetKind;
            if (project) input.project = project;
            var result = await list(input, project);
            if (result.fallback) usedFallback = true;
            responses = [result.data];
          }
          if (disposed || signalAborted() || assetGen !== generation || !matchesIdentity(assetTarget) || seq !== assetsRequested) continue;
          var root = "";
          var declaredTotal = 0;
          var hasDeclaredTotal = false;
          var rawTotal = 0;
          var truncated = false;
          responses.forEach(function (/** @type {any} */ data) {
            if (!data || typeof data !== "object") return;
            if (data.truncated === true) truncated = true;
            if (!root && data.workspaceRoot) root = String(data.workspaceRoot);
            var rowsAvailable = Array.isArray(data.assets) ? data.assets.length : 0;
            rawTotal += rowsAvailable;
            if (typeof data.totalCount === "number" && Number.isFinite(data.totalCount) && data.totalCount >= 0) {
              hasDeclaredTotal = true;
              declaredTotal += Math.max(Math.floor(data.totalCount), rowsAvailable);
            } else {
              declaredTotal += rowsAvailable;
            }
          });
          state.assetsError = "";
          if (root) state.workspaceRoot = root;
          var roots = [state.workspaceRoot, state.sessionDirectory];
          /** @type {any[]} */
          var merged = [];
          responses.forEach(function (/** @type {any} */ data) {
            if (!data || typeof data !== "object" || !Array.isArray(data.assets)) return;
            var rows = data.assets;
            if (usedFallback) rows = filterAssetsByProject(rows, project, roots);
            merged = merged.concat(rows);
          });
          if (otherQuery) merged = merged.slice(0, 100);
          state.assets = stateHelpers.normalizeAssetRows(merged, roots);
          var totalCount = (hasDeclaredTotal && !usedFallback)
            ? Math.max(declaredTotal, state.assets.length)
            : Math.max(rawTotal, state.assets.length);
          state.assetsTotalCount = totalCount;
          state.assetsTruncated = truncated;
          state.assetsTotalScope = { kind: queryKind, project: queryProject };
          if (queryKind === "all" && !usedFallback) {
            var projectTotals = state.assetsProjectTotals && typeof state.assetsProjectTotals === "object" ? state.assetsProjectTotals : (state.assetsProjectTotals = {});
            projectTotals[queryProject] = totalCount;
          }
          // Assets-only refresh must not clear state.stale; only full getState success does.
        } catch (err) {
          if (!disposed && !signalAborted() && assetGen === generation && matchesIdentity(assetTarget) && seq === assetsRequested) {
            // Listing failures belong to the Assets tab; live Team state stays current.
            state.assetsError = errorText(err, t);
          }
        } finally {
          if (!disposed && !signalAborted() && assetGen === generation && matchesIdentity(assetTarget) && seq === assetsRequested) {
            state.assetsLoading = false;
            fire();
          }
        }
      }
    } finally {
      assetsRunning = false;
    }
  }

  /**
   * @param {string} sessionId
   * @param {{ project?: string, silent?: boolean, refresh?: boolean }} [options]
   * @returns {Promise<void>}
   */
  function refreshAssets(sessionId, options) {
    if (disposed || signalAborted()) return Promise.resolve();
    ensureSession(sessionId);
    if (!state.sessionId) return Promise.resolve();
    var silent = Boolean(options && typeof options === "object" && options.silent);
    var project = "";
    if (options && typeof options === "object" && Object.prototype.hasOwnProperty.call(options, "project")) {
      project = options.project === undefined || options.project === null ? "" : String(options.project).trim();
      if (project === "all") project = "";
    } else {
      var active = state.activeProject ? String(state.activeProject).trim() : "all";
      project = active && active !== "all" ? active : "";
    }
    assetsProject = project;
    // A kind filter change calls in the same shape as the Refresh button but needs no rescan.
    var kind = String(state.assetKind || "all");
    var manual = options === undefined && kind === listedKind;
    listedKind = kind;
    if (takeFileChange() || manual || (options && options.refresh)) assetsQueuedForce = true;
    if (!assetsQueued) assetsQueuedSilent = silent;
    else if (!silent) assetsQueuedSilent = false;
    assetsQueued = true;
    assetsRequested += 1;
    if (!assetsRunning) {
      assetsRunning = true;
      assetsPromise = runRefreshAssets();
    }
    return assetsPromise;
  }

  return { refresh: refresh, refreshAssets: refreshAssets, reset: reset, dispose: dispose };
}

module.exports = { createRefreshController: createRefreshController };
