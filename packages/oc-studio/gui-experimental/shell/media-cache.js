"use strict";

// Dual-tier bounded LRU cache for memoized Images handles. Thumbnails use a
// small downscale budget (maxSize 256, capped at 96 entries); full previews use
// maxSize 2048, capped at 24 entries. The same source may be deduped by the
// host across tiers, so release/eviction never frees a handle still referenced
// by another cached entry.

var helpers = require("./rpc-helpers.js");
var tasks = require("./studio-task.js");

/** @type {Record<string, { maxSize: number, cap: number }>} */
var TIERS = {
  thumb: { maxSize: 256, cap: 96 },
  full: { maxSize: 2048, cap: 24 }
};

/** @type {Record<string, Map<string, any>>} */
var caches = {
  thumb: new Map(),
  full: new Map()
};

/** @type {Set<string>} */
var pending = new Set();
/** @type {Set<string>} */
var failed = new Set();
// Bumped on release so a load queued before it can never re-allocate a handle.
var epoch = 0;
var FAILED_LIMIT = 256;
/** Host budget evictions seen per tier|key since the last release. @type {Map<string, number>} */
var evictions = new Map();
// Bounds reloading when the host budget cannot hold what is on screen.
var MAX_EVICTION_RETRIES = 1;
/** Handles owned by host loaders that never entered the tier caches. @type {Map<string, any>} */
var hosted = new Map();

/** @param {any} tier @returns {string} */
function normalizeTier(tier) {
  return tier === "thumb" ? "thumb" : "full";
}

/** @param {(name: string) => any} svc @returns {any} */
function imagesService(svc) {
  if (typeof svc !== "function") return null;
  try {
    return svc("Images") || null;
  } catch (ignored) {
    return null;
  }
}

/** @param {any} images @param {any} handle */
function releaseHandle(images, handle) {
  if (!images || handle === null || handle === undefined) return;
  try {
    if (typeof images.Release === "function") images.Release(handle);
  } catch (ignored) { /* already released */ }
}

/**
 * True when any cache entry still holds this handle (including other tiers).
 * @param {any} handle
 * @returns {boolean}
 */
function isReferenced(handle) {
  if (handle === null || handle === undefined) return false;
  var names = Object.keys(caches);
  for (var index = 0; index < names.length; index += 1) {
    var map = caches[names[index]];
    var found = false;
    map.forEach(function (/** @type {any} */ cached) {
      if (cached === handle) found = true;
    });
    if (found) return true;
  }
  return false;
}

/**
 * Evict oldest entries in a tier until it fits its cap. A shared handle is
 * left for the other tier to release when that entry leaves the cache.
 * @param {string} tier
 * @param {any} images
 */
function evictOverflow(tier, images) {
  var map = caches[tier];
  var cap = TIERS[tier].cap;
  while (map.size > cap) {
    var oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    var evicted = map.get(oldestKey);
    map.delete(oldestKey);
    if (!isReferenced(evicted)) releaseHandle(images, evicted);
  }
}

/** @param {any} scope @param {string} src @returns {string} */
function cacheKey(scope, src) {
  if (scope === null || scope === undefined) return src;
  var prefix = String(scope).trim();
  return prefix ? prefix + "::" + src : src;
}

/**
 * Load and memoize an image handle for a workspace path or http(s) URL.
 * Legacy `imageFor(svc, path)` maps to the full tier; optional scope
 * namespaces entries by workspace directory.
 * @param {(name: string) => any} svc
 * @param {string} path
 * @param {"thumb" | "full"} [tier]
 * @param {string} [scope]
 * @returns {any}
 */
function imageFor(svc, path, tier, scope) {
  var src = String(path || "");
  if (!src) return null;
  var key = cacheKey(scope, src);
  var which = normalizeTier(tier);
  var map = caches[which];
  if (map.has(key)) {
    var cached = map.get(key);
    if (cached === null || cached === undefined) {
      map.delete(key);
    } else {
      map.delete(key);
      map.set(key, cached);
      return cached;
    }
  }
  var images = imagesService(svc);
  if (!images) return null;
  var options = { maxSize: TIERS[which].maxSize };
  var handle = null;
  try {
    if (helpers.isUrlLike(src) || helpers.isRasterDataUrl(src)) {
      handle = typeof images.Load === "function" ? images.Load(src, options) : null;
    } else {
      handle = typeof images.LoadWorkspace === "function" ? images.LoadWorkspace(src, options) : null;
    }
  } catch (ignored) {
    handle = null;
  }
  if (handle === null || handle === undefined) return null;
  map.set(key, handle);
  evictOverflow(which, images);
  return handle;
}

/**
 * @param {(name: string) => any} svc
 * @param {string} path
 * @param {string} [scope]
 * @returns {any}
 */
function thumbFor(svc, path, scope) {
  return imageFor(svc, path, "thumb", scope);
}

/**
 * Read the current Images.State for a handle without throwing.
 * @param {(name: string) => any} svc
 * @param {any} handle
 * @returns {any}
 */
function peekState(svc, handle) {
  if (handle === null || handle === undefined) return null;
  var images = imagesService(svc);
  if (!images || typeof images.State !== "function") return null;
  try {
    return images.State(handle) || null;
  } catch (ignored) {
    return null;
  }
}

/**
 * Prefer the full image; while it is loading, show the thumbnail tier instead.
 * Tolerates hosts that dedupe both tiers to the same handle.
 * @param {(name: string) => any} svc
 * @param {string} path
 * @param {string} [scope]
 * @returns {any}
 */
function progressiveImage(svc, path, scope) {
  var full = imageFor(svc, path, "full", scope);
  if (full === null || full === undefined) return full;
  var state = peekState(svc, full);
  if (state && state.status === "loading") {
    var thumb = imageFor(svc, path, "thumb", scope);
    if (thumb !== null && thumb !== undefined) return thumb;
  }
  return full;
}

/** Cache-only lookup that refreshes LRU order; never allocates. @param {string} tier @param {string} key @returns {any} */
function peek(tier, key) {
  var map = caches[tier];
  var handle = map.get(key);
  if (handle === null || handle === undefined) return null;
  map.delete(key);
  map.set(key, handle);
  return handle;
}

/** @param {any} host @returns {boolean} */
function loadsWorkspace(host) {
  var images = imagesService(host.svc);
  return Boolean(images && typeof images.LoadWorkspace === "function");
}

/** Data URLs decode through Images.Load, so they never need the host's workspace loaders. @param {any} host @param {string} src */
function usesHostLoaders(host, src) {
  return !helpers.isRasterDataUrl(src) && !loadsWorkspace(host);
}

/** @param {any} host @param {string} path @param {string} mode @param {string} key @returns {any} */
function hostImage(host, path, mode, key) {
  var loaders = mode === "thumb" ? ["thumbFor", "progressiveImage", "imageFor"] : ["progressiveImage", "imageFor", "thumbFor"];
  for (var i = 0; i < loaders.length; i += 1) {
    try {
      var own = typeof host[loaders[i]] === "function" ? host[loaders[i]](path) : null;
      if (own === null || own === undefined) continue;
      if (caches.thumb.get(key) !== own && caches.full.get(key) !== own) {
        if (hosted.size >= TIERS.full.cap + TIERS.thumb.cap) hosted.clear();
        hosted.set(mode + "|" + key, own);
      }
      return own;
    } catch (ignored) { /* unavailable image */ }
  }
  return null;
}

/**
 * Load after the current render and redraw once the outcome changes. A repeated
 * failure stays silent, so a missing file cannot cause a redraw loop.
 * @param {any} host @param {string} path @param {string} mode @param {string} key
 */
function deferLoad(host, path, mode, key) {
  var ticket = mode + "|" + key;
  if (pending.has(ticket)) return;
  pending.add(ticket);
  var queuedEpoch = epoch;
  var state = host.state || {};
  var session = String(state.sessionId || "");
  var scope = helpers.workspaceScopeKey(state);
  tasks.defer(function () {
    if (queuedEpoch !== epoch) return;
    pending.delete(ticket);
    var fresh = host.state || {};
    if (String(fresh.sessionId || "") !== session || helpers.workspaceScopeKey(fresh) !== scope) return;
    var handle = usesHostLoaders(host, path) ? hostImage(host, path, mode, key)
      : mode === "progressive" ? progressiveImage(host.svc, path, scope) : imageFor(host.svc, path, mode === "thumb" ? "thumb" : "full", scope);
    if (handle === null || handle === undefined) {
      if (failed.has(ticket)) return;
      if (failed.size >= FAILED_LIMIT) failed.clear();
      failed.add(ticket);
    } else {
      failed.delete(ticket);
    }
    try { if (typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed */ }
  });
}

/**
 * Reading the state subscribes the render to the async decode outcome.
 * @param {any} host @param {any} handle @returns {boolean}
 */
function decodeFailed(host, handle) {
  var state = peekState(host.svc, handle);
  return Boolean(state && state.status === "failed");
}

/** @param {any} status @returns {boolean} the host dropped the handle, which is not a decode failure */
function isEvicted(status) {
  return Boolean(status && status.status === "failed" && /no such image/i.test(String(status.error || "")));
}

/**
 * Forget a handle the host evicted. It is already gone there, so nothing is released.
 * @param {string} tier @param {string} key @param {string} mode @param {any} handle
 */
function dropEvicted(tier, key, mode, handle) {
  Object.keys(caches).forEach(function (name) {
    if (caches[name].get(key) === handle) caches[name].delete(key);
  });
  hosted.delete(mode + "|" + key);
  var ticket = tier + "|" + key;
  if (!evictions.has(ticket) && evictions.size >= FAILED_LIMIT) evictions.delete(String(evictions.keys().next().value));
  evictions.set(ticket, (evictions.get(ticket) || 0) + 1);
}

/** @param {string} tier @param {string} key @returns {boolean} */
function retriesSpent(tier, key) {
  return (evictions.get(tier + "|" + key) || 0) > MAX_EVICTION_RETRIES;
}

/** Cached thumbnail the host still holds. @param {any} host @param {string} key @returns {any} */
function liveThumb(host, key) {
  var handle = peek("thumb", key);
  if (handle === null || !isEvicted(peekState(host.svc, handle))) return handle;
  dropEvicted("thumb", key, "thumb", handle);
  return null;
}

/**
 * Render-safe image access: returns a cached handle and queues any missing load.
 * A host that cannot load workspace images stays the only source through its own loaders.
 * @param {any} host
 * @param {string} path
 * @param {"thumb" | "full" | "progressive"} mode
 * @returns {{ handle: any, loading: boolean }}
 */
function viewImage(host, path, mode) {
  var src = String(path || "");
  if (!host || !src) return { handle: null, loading: false };
  var key = cacheKey(helpers.workspaceScopeKey(host.state), src);
  var slot = mode === "thumb" ? "thumb" : "full";
  if (usesHostLoaders(host, src)) {
    var cached = peek(slot, key);
    if (cached === null && mode === "thumb") cached = peek("full", key);
    if (cached === null && hosted.has(mode + "|" + key)) cached = hosted.get(mode + "|" + key);
    if (cached !== null) {
      var held = peekState(host.svc, cached);
      if (!isEvicted(held)) return { handle: held && held.status === "failed" ? null : cached, loading: false };
      dropEvicted(slot, key, mode, cached);
    }
    if (retriesSpent(slot, key)) return { handle: null, loading: false };
    deferLoad(host, src, mode, key);
    return { handle: null, loading: !failed.has(mode + "|" + key) };
  }
  var handle = peek(slot, key);
  if (handle !== null) {
    var status = peekState(host.svc, handle);
    if (isEvicted(status)) {
      dropEvicted(slot, key, mode, handle);
    } else {
      if (status && status.status === "failed") return { handle: null, loading: false };
      if (mode !== "progressive" || !status || status.status !== "loading") return { handle: handle, loading: false };
      var small = liveThumb(host, key);
      if (small === null && !failed.has("thumb|" + key) && !retriesSpent("thumb", key)) deferLoad(host, src, "thumb", key);
      return { handle: small === null || decodeFailed(host, small) ? handle : small, loading: false };
    }
  }
  var spent = retriesSpent(slot, key);
  if (!spent) deferLoad(host, src, mode, key);
  var standIn = mode === "progressive" ? liveThumb(host, key) : null;
  if (standIn !== null && decodeFailed(host, standIn)) standIn = null;
  return { handle: standIn, loading: standIn === null && !spent && !failed.has(mode + "|" + key) };
}

/**
 * Release memoized handles for one tier (or every tier when omitted) and clear
 * those cache entries. Handles still referenced by another tier stay alive.
 * @param {(name: string) => any} svc
 * @param {"thumb" | "full"} [tier]
 */
function release(svc, tier) {
  var names = tier === "thumb" || tier === "full" ? [tier] : ["full", "thumb"];
  /** @type {any[]} */
  var removed = [];
  epoch += 1;
  pending.clear();
  failed.clear();
  evictions.clear();
  hosted.clear();
  names.forEach(function (name) {
    var map = caches[name];
    map.forEach(function (/** @type {any} */ handle) {
      removed.push(handle);
    });
    map.clear();
  });
  if (!removed.length) return;
  var images = imagesService(svc);
  /** @type {any[]} */
  var alreadyReleased = [];
  removed.forEach(function (/** @type {any} */ handle) {
    if (handle === null || handle === undefined) return;
    if (isReferenced(handle)) return;
    if (alreadyReleased.some(function (seen) { return seen === handle; })) return;
    alreadyReleased.push(handle);
    releaseHandle(images, handle);
  });
}

/**
 * Release every memoized image handle and clear both tiers.
 * @param {(name: string) => any} svc
 */
function releaseAll(svc) {
  release(svc);
}

module.exports = {
  TIERS: TIERS,
  imageFor: imageFor,
  thumbFor: thumbFor,
  progressiveImage: progressiveImage,
  peekState: peekState,
  viewImage: viewImage,
  release: release,
  releaseAll: releaseAll
};
