"use strict";

// Run graph for the Team tab: canvas connectors with pinned, pressable node
// cards in one shared point space. Zoom transforms coordinates, never paint.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var teamData = require("./team-data.js");
var teamInspector = require("./team-inspector.js");
var graphModel = require("./team-graph-model.js");
var geometry = require("./team-graph-layout.js");
var studioUi = require("../shell/studio-ui.js");

var ZOOM_FACTOR = 1.2;
var COMPACT_SCALE = 0.7;
var EDGES_PER_PATH = 100;
var MAX_NODES = 60;
var DIMMED = 0.35;
var WHEEL_ZOOM = 0.0015;
var PULSE = "blink:1.6:0.45";
var BAND_WIDTH = 440;
var SIDE_BREAKPOINT = 900;
// Below this card width there is no room for the status icon or a detail beside the status.
var NARROW_CARD = 168;
// Three badge rows need this height (12 padding + 3 × 18 + 2 gaps); shorter cards use text lines.
var BADGE_CARD_HEIGHT = 70;

/** Unknown counts as reduced: nothing animates. @param {any} host @returns {boolean} */
function reducedMotion(host) {
  try { return host.svc("App").ReducedMotion() !== false; } catch (ignored) { return true; }
}

/** @param {any} node @param {string} workerId @returns {boolean} */
function holds(node, workerId) { return Boolean(workerId) && node.runIds.indexOf(workerId) >= 0; }

/**
 * Status glyph that reads without color: ✕ interrupted, dashed ring waiting for a retry, dot otherwise.
 * @param {any} host @param {any} node @param {string} key @param {any} look @param {boolean} pulse @returns {any}
 */
function statusGlyph(host, node, key, look, pulse) {
  var worker = node.worker;
  if (worker && teamData.telemetryOf(worker).signal === "interrupted") {
    var stopped = teamCards.tr(host, "team.graph.interrupted", "Interrupted");
    return ui.box({ key: key, w: 12, h: 12, radius: 3, shrink: false, fill: look.dot, align: "center", justify: "center", label: stopped, help: stopped }, [
      ui.text("✕", { key: key + "-mark", size: 10, weight: "bold", color: "surface-1" })
    ]);
  }
  if (worker && teamCards.retryRemaining(worker)) {
    var waiting = teamCards.tr(host, "team.graph.retryWaiting", "Waiting for a provider retry");
    var ring = { key: key, w: 10, h: 10, shrink: false, label: waiting, help: waiting };
    if (typeof ui.canvas !== "function") return ui.box(/** @type {any} */ (Object.assign(ring, { radius: 5, border: "status-warning" })));
    return ui.canvas(/** @type {any} */ (Object.assign(ring, {
      viewBox: [10, 10], shapes: [{ kind: "circle", center: [5, 5], radius: 4, stroke: "status-warning", strokeWidth: 1.5, dash: [2, 2] }]
    })));
  }
  return ui.box({ key: key, w: 6, h: 6, radius: 3, shrink: false, fill: look.dot, loop: pulse ? PULSE : undefined });
}

/** @param {any} host @param {any} node @returns {any} ◆ when a live run of this node is on a fallback model */
function fallbackGlyph(host, node) {
  var fallback = host.state && host.state.fallback;
  var entry = fallback && node.phase === "running" && (fallback.fallbacks || []).filter(function (/** @type {any} */ row) {
    return node.worker && row.sessionID === node.worker.childSessionId && !(row.untilMs <= Date.now());
  })[0];
  if (!entry) return null;
  var text = teamCards.tr(host, "team.graph.onFallback", "On fallback model: {{model}}", { model: entry.activeModel || "—" });
  return ui.text("◆", { key: "team-graph-fallback-" + node.key, size: 10, color: "accent", shrink: false, label: text, help: text });
}

/**
 * Model and effort share their own row: only the model shrinks, so effort is never cut off.
 * @param {any} node @param {string} key @param {boolean} short @returns {any[]}
 */
function runConfig(node, key, short) {
  /** @type {any[]} */
  var out = [];
  if (node.model) {
    var model = teamCards.capText(teamCards.shortModel(node.model), 28);
    out.push(ui.box({ key: key + "-model-box", grow: 1, shrink: true, minW: 0, clip: true }, [short
      ? ui.text(model, { key: "team-graph-model-" + node.key, label: node.model, help: node.model, mono: true, size: 10, color: "text-weak", truncate: true })
      : ui.badge({ key: "team-graph-model-" + node.key, label: node.model, help: node.model, mono: true, text: model, variant: "subtle" })]));
  }
  if (node.variant) {
    var effort = teamCards.capText(node.variant, 16);
    out.push(short
      ? ui.text(effort, { key: "team-graph-variant-" + node.key, label: node.variant, mono: true, shrink: false, size: 10, color: "accent" })
      : ui.badge({ key: "team-graph-variant-" + node.key, label: node.variant, mono: true, shrink: false, text: effort, variant: "accent" }));
  }
  return out;
}

/**
 * @param {any} host @param {any} graph @param {any} node @param {any} rect
 * @param {{ dense: boolean, selected: boolean, dimmed: boolean, pulse: boolean, select: (id: string) => void }} view
 * @returns {any}
 */
function nodeCard(host, graph, node, rect, view) {
  var dense = view.dense, selected = view.selected;
  var look = teamCards.phaseAppearance(node.phase);
  var key = "team-graph-node-" + node.key;
  var worker = node.worker;
  var seat = node.kind === "seat";
  var narrow = rect.w < NARROW_CARD;
  var short = !dense && !seat && rect.h < BADGE_CARD_HEIGHT;
  var status = dense || short
    ? teamCards.clippedText(key + "-status", node.statusLabel, { size: 10, color: look.dot }, { grow: 0 })
    : ui.badge({ key: key + "-status", text: node.statusLabel, variant: look.badge, icon: narrow ? undefined : look.icon });
  /** @type {any[]} */
  var head = [
    statusGlyph(host, node, key + "-dot", look, view.pulse),
    teamCards.clippedText(key + "-label", node.label, { size: 11, weight: "semibold", color: "text-strong", help: node.label })
  ];
  var onFallback = fallbackGlyph(host, node);
  if (onFallback) head.push(onFallback);
  if (seat && !dense) head.push(status);
  var concurrent = node.runningCount > 1;
  if (concurrent) {
    var active = teamCards.tr(host, "worker.active", "{{count}} active", { count: node.runningCount });
    var count = node.runningCount + "×";
    head.push(short
      ? ui.text(count, { key: "team-graph-running-" + node.key, label: active, help: active, mono: true, shrink: false, size: 10, color: "accent" })
      : ui.badge({ key: "team-graph-running-" + node.key, text: count, label: active, help: active, variant: "accent", icon: dense ? undefined : "status-active", mono: true }));
  }
  /** @type {any[]} */
  var children = [ui.row({ key: key + "-head", gap: 4, align: "center", w: "full", minW: 0 }, head)];
  if (seat && !dense) {
    children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, worker, key, { role: true, model: true }));
  } else {
    /** @type {any[]} */
    var meta = [status];
    var role = !dense && node.kind === "custom" ? node.roleId : "";
    if (!dense) {
      if (!concurrent && node.attemptCount > 1) meta.push(ui.badge({ key: "team-graph-attempts-" + node.key, text: node.attemptCount + "×", variant: "subtle", mono: true }));
      if (role) {
        var roleText = teamCards.capText(role, 24);
        meta.push(ui.box({ key: key + "-role-box", shrink: true, minW: 0, clip: true }, [short
          ? ui.text(roleText, { key: key + "-role", label: role, help: role, size: 10, color: "text-weak", truncate: true })
          : ui.badge({ key: key + "-role", text: roleText, label: role, variant: "subtle" })
        ]));
      }
    }
    var config = dense ? [] : runConfig(node, key, short);
    var detail = "";
    var detailKey = key + "-worker";
    if (node.kind === "director") {
      detail = teamCards.tr(host, "worker.active", "{{count}} active", { count: graph.activeCount });
      detailKey = "team-graph-active-summary";
    } else if (worker && worker.label && worker.label.toLowerCase() !== String(node.label).toLowerCase()) {
      detail = worker.label;
    } else if (worker && worker.task) {
      detail = worker.task;
    }
    var detailProps = { size: 10, color: "text-weak", help: detail };
    // With model or effort taking the third row, the detail moves beside the status where it fits.
    var busyDirector = node.kind === "director" && graph.activeCount > 0;
    if (config.length && detail && (busyDirector || (!narrow && !role))) meta.push(teamCards.clippedText(detailKey, detail, detailProps));
    children.push(ui.row({ key: key + "-meta", gap: 3, align: "center", w: "full", minW: 0, clip: true }, meta));
    if (config.length) children.push(ui.row({ key: key + "-model-row", gap: 3, align: "center", w: "full", minW: 0, clip: true }, config));
    else if (!dense && detail) children.push(teamCards.clippedText(detailKey, detail, detailProps, { w: "full", grow: 0 }));
  }
  /** @type {any} */
  var props = {
    key: key, pin: { left: rect.x, top: rect.y }, w: rect.w, h: rect.h, minW: 0, clip: true,
    fill: look.fill, border: selected ? "accent" : look.border, radius: 8, pad: dense || short ? 2 : 6, gap: dense || short ? 0 : 2,
    label: node.label + " · " + node.statusLabel
  };
  if (view.dimmed) props.opacity = DIMMED;
  if (worker) {
    Object.assign(props, {
      focusable: true, role: "button", cursor: "pointer", hover: "surface-hover",
      onPress: function () { view.select(worker.id); }
    });
  }
  return ui.col(props, children);
}

/** Completed nodes with nothing unfinished below them. @param {any} graph @returns {{ nodes: any[], edges: any[], hidden: number }} */
function foldDone(graph) {
  var nodes = graph.nodes, edges = graph.edges;
  var hidden = 0;
  for (;;) {
    /** @type {Record<string, boolean>} */
    var parents = {};
    edges.forEach(function (/** @type {any} */ edge) { parents[edge.from] = true; });
    /** @type {Record<string, boolean>} */
    var gone = {};
    var found = 0;
    nodes.forEach(function (/** @type {any} */ node) {
      if (node.kind !== "director" && node.phase === "completed" && !parents[node.key]) { gone[node.key] = true; found += 1; }
    });
    if (!found) return { nodes: nodes, edges: edges, hidden: hidden };
    hidden += found;
    nodes = nodes.filter(function (/** @type {any} */ node) { return !gone[node.key]; });
    edges = edges.filter(function (/** @type {any} */ edge) { return !gone[edge.to]; });
  }
}

/**
 * Keep the Director, then the selected, running and failed nodes, each with its ancestors.
 * @param {{ nodes: any[], edges: any[] }} graph @param {string} selectedId
 * @returns {{ nodes: any[], edges: any[], overflow: number }}
 */
function capNodes(graph, selectedId) {
  if (graph.nodes.length <= MAX_NODES) return { nodes: graph.nodes, edges: graph.edges, overflow: 0 };
  /** @type {Record<string, any>} */
  var parent = Object.create(null);
  graph.edges.forEach(function (/** @type {any} */ edge) { parent[edge.to] = edge.from; });
  /** @param {any} node @returns {number} */
  function rank(node) {
    if (node.kind === "director") return 0;
    if (holds(node, selectedId)) return 1;
    return node.phase === "running" ? 2 : node.phase === "failed" ? 3 : 4;
  }
  /** @type {Record<string, boolean>} */
  var keep = Object.create(null);
  var count = 0;
  graph.nodes.slice().sort(function (/** @type {any} */ a, /** @type {any} */ b) { return rank(a) - rank(b); })
    .forEach(function (/** @type {any} */ node) {
      /** @type {string[]} */
      var chain = [];
      for (var at = node.key; at && !keep[at] && chain.length <= MAX_NODES; at = parent[at]) chain.push(at);
      if (count + chain.length > MAX_NODES) return;
      chain.forEach(function (key) { keep[key] = true; });
      count += chain.length;
    });
  return {
    nodes: graph.nodes.filter(function (/** @type {any} */ node) { return keep[node.key]; }),
    edges: graph.edges.filter(function (/** @type {any} */ edge) { return keep[edge.to]; }),
    overflow: graph.nodes.length - count
  };
}

/** @param {any} layout @param {Record<string, any>} rects @param {any} view @param {any} camera @returns {any[]} */
function canvasShapes(layout, rects, view, camera) {
  /** @type {any[]} */
  var shapes = [geometry.dotGrid(view.w, view.h)];
  if (layout.lab) {
    var frame = geometry.toScreen(layout.lab, camera);
    shapes.push({ kind: "rect", rect: [frame.x, frame.y, frame.w, frame.h], radius: 10, stroke: "border-base", strokeWidth: 1, dash: [4, 4] });
  }
  /** @type {Record<string, string[]>} */
  var byPhase = {};
  var phaseOf = view.phases;
  /** @type {string[]} */
  var faded = [];
  view.edges.forEach(function (/** @type {any} */ edge) {
    var phase = phaseOf[edge.to];
    var d = geometry.connectorPath(layout, rects[edge.from], rects[edge.to], edge.from === "director", camera);
    if (view.related && !(view.related[edge.from] && view.related[edge.to])) faded.push(d);
    else (byPhase[phase] = byPhase[phase] || []).push(d);
  });
  // Dimmed edges go first so the selected lineage paints over them.
  for (var from = 0; from < faded.length; from += EDGES_PER_PATH) {
    shapes.push({ kind: "path", d: faded.slice(from, from + EDGES_PER_PATH).join(" "), stroke: "border-weak", strokeWidth: 1, cap: "round", join: "round" });
  }
  Object.keys(byPhase).forEach(function (phase) {
    var look = teamCards.phaseAppearance(phase);
    for (var at = 0; at < byPhase[phase].length; at += EDGES_PER_PATH) {
      shapes.push({
        kind: "path", d: byPhase[phase].slice(at, at + EDGES_PER_PATH).join(" "), stroke: look.edge,
        strokeWidth: phase === "running" ? 2 : 1.4, cap: "round", join: "round"
      });
    }
  });
  return shapes;
}

/**
 * Drag on the canvas background pans (moves under 2pt are ignored); the wheel zooms at the pointer.
 * @param {any} host @param {any} camera @param {any} box @param {number} vw @param {number} vh
 * @param {(next: any) => void} commit stores a camera the user chose
 * @returns {any}
 */
function panHandlers(host, camera, box, vw, vh, commit) {
  var state = host.state;
  // Local cursor starts from the displayed (possibly auto-centered) camera so
  // consecutive wheel ticks zoom smoothly without snapping to a stale state camera.
  var wheelCamera = camera;
  return {
    onPointerDown: function (/** @type {any} */ event) {
      if (!event || !((event.buttons || 0) & 1)) return;
      state.teamGraphDrag = { x: event.x, y: event.y, camera: camera, moved: false };
    },
    onPointerMove: function (/** @type {any} */ event) {
      var drag = state.teamGraphDrag;
      if (!drag || !event) return;
      if (!((event.buttons || 0) & 1)) { state.teamGraphDrag = null; return; }
      var dx = event.x - drag.x, dy = event.y - drag.y;
      if (!drag.moved && Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
      drag.moved = true;
      wheelCamera = geometry.clampCamera({ scale: drag.camera.scale, x: drag.camera.x + dx, y: drag.camera.y + dy }, box, vw, vh);
      commit(wheelCamera);
      teamCards.safeFire(host);
    },
    onPointerUp: function () { state.teamGraphDrag = null; },
    onScroll: function (/** @type {any} */ event) {
      var dy = event ? Number(event.dy) || 0 : 0;
      if (!dy) return;
      wheelCamera = geometry.clampCamera(geometry.zoomCamera(wheelCamera, Math.exp(dy * WHEEL_ZOOM), vw, vh, event.x, event.y), box, vw, vh);
      commit(wheelCamera);
      teamCards.safeFire(host);
    }
  };
}

/** @param {any} host @param {string} key @param {any} props @param {() => void} run @returns {any} */
function control(host, key, props, run) {
  return ui.button(Object.assign({ key: key, size: "small", variant: "ghost", onPress: function () { run(); teamCards.safeFire(host); } }, props));
}

/**
 * One roving Tab stop for the node cards where the host has frames.
 * @param {any} host @param {number} height @param {boolean} selected @param {any[]} layers @returns {any}
 */
function viewport(host, height, selected, layers) {
  /** @type {any} */
  var props = { key: "team-graph-viewport", w: "full", h: height, minW: 0, clip: true, radius: 8, fill: "surface-2" };
  if (typeof ui.frame !== "function") return ui.box(props, layers);
  Object.assign(props, { direction: "box", focusGroup: true, label: teamCards.tr(host, "team.graph.canvasLabel", "Delegation graph") });
  if (selected) {
    props.keys = ["Escape"];
    props.onKey = function () {
      host.state.teamSelection = null;
      teamCards.safeFire(host);
    };
  }
  return ui.frame(props, layers);
}

/**
 * Narrow stand-in for the side Inspector; the full card opens below it on demand.
 * @param {any} host @param {any} worker @param {string} name @param {boolean} open @returns {any}
 */
function selectionBar(host, worker, name, open) {
  var phase = typeof worker.telemetryPhase === "string" ? worker.phase : teamData.workerPhase(worker.status, worker);
  var look = teamCards.phaseAppearance(phase);
  return teamCards.card("team-graph-selected", [
    ui.text(teamCards.tr(host, "team.graph.selected", "Selected specialist"), { key: "team-graph-selected-label", size: 10, color: "text-weak" }),
    ui.row({ key: "team-graph-selected-row", gap: 6, align: "center", w: "full", minW: 0 }, [
      teamCards.clippedText("team-graph-selected-name", name, { size: 12, weight: "semibold", color: "text-strong", help: name }),
      ui.badge({ key: "team-graph-selected-status", text: teamCards.tr(host, "team.graph.status." + phase, phase), variant: look.badge, shrink: false }),
      control(host, "team-graph-selected-inspect", {
        text: open ? teamCards.tr(host, "team.graph.hideDetails", "Hide details") : teamCards.tr(host, "team.graph.inspectMore", "Inspect ›"), shrink: false
      }, function () { host.state.teamSections = Object.assign({}, host.state.teamSections, { graphDetails: !open }); }),
      control(host, "team-graph-selected-close", { icon: "close", label: teamCards.tr(host, "team.inspector.close", "Close"), shrink: false },
        function () { host.state.teamSelection = null; })
    ])
  ], { gap: 4 });
}

/**
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layoutProps] responsive layout ({ contentWidth, width, height })
 * @returns {any}
 */
function renderTaskGraph(host, sessionId, layoutProps) {
  var state = host && host.state ? host.state : {};
  var graph = graphModel.buildRunGraph(host, state, sessionId);
  var folded = Boolean(state.teamGraphFoldDone);
  var shown = folded ? foldDone(graph) : { nodes: graph.nodes, edges: graph.edges, hidden: 0 };
  var selected = state.teamSelection && state.teamSelection.kind === "worker" ? teamInspector.selectedWorker(host, sessionId) : null;
  var capped = capNodes(shown, selected ? selected.id : "");
  var contentWidth = studioUi.usableWidth(layoutProps, 360);
  var mainWidth = selected && contentWidth >= SIDE_BREAKPOINT ? contentWidth - 308 : contentWidth;
  var vw = Math.max(160, Math.floor(mainWidth - 22));
  var freeHeight = layoutProps && layoutProps.height > 0 ? teamCards.clampNumber(layoutProps.height - 260, 280, 560, 380) : 380;
  // Narrow panes default to the band view; zooming or the toggle opens the pan/zoom graph.
  var band = state.teamGraphBand === true || (state.teamGraphBand !== false && contentWidth < BAND_WIDTH && !state.teamGraphCamera);
  var layout = geometry.computeLayout(capped.nodes, capped.edges, mainWidth, vw, band);
  var vh = band ? Math.ceil(layout.box.h + 16) : freeHeight;
  var selectedId = selected ? selected.id : "";
  var focus = capped.nodes.filter(function (/** @type {any} */ node) { return holds(node, selectedId); })[0];
  var base = band ? geometry.bandCamera(layout.box, vw) : state.teamGraphCamera
    ? geometry.clampCamera(state.teamGraphCamera, layout.box, vw, vh)
    : geometry.fitCamera(layout.box, vw, vh);
  // Follow a new selection until the user moves the camera; derived, so render writes nothing.
  var camera = !band && focus && state.teamGraphCentered !== selectedId ? geometry.panToShow(layout, base, focus.key, { w: vw, h: vh }) : base;
  var related = focus ? graphModel.relatedNodeIds(capped.edges, focus.key) : null;
  var animate = state.stale !== true && !reducedMotion(host);
  /** @param {any} next */
  function commit(next) {
    state.teamGraphCamera = next;
    state.teamGraphCentered = selectedId;
  }
  /** @param {string} id */
  function select(id) {
    if (camera !== base) state.teamGraphCamera = camera;
    state.teamGraphCentered = "";
    state.teamSelection = { kind: "worker", id: id };
    teamCards.safeFire(host);
  }
  var dense = camera.scale < COMPACT_SCALE;
  /** @type {Record<string, any>} */
  var rects = {};
  /** @type {Record<string, string>} */
  var phases = {};
  capped.nodes.forEach(function (/** @type {any} */ node) {
    rects[node.key] = geometry.toScreen(layout.rects[node.key], camera);
    phases[node.key] = node.phase;
  });

  /** @type {any[]} */
  var layers = [typeof ui.canvas === "function" ? ui.canvas(/** @type {any} */ (Object.assign({
    key: "team-graph-canvas", pin: { left: 0, top: 0 }, w: vw, h: vh, viewBox: [vw, vh],
    label: teamCards.tr(host, "team.graph.canvasLabel", "Delegation graph"),
    shapes: canvasShapes(layout, rects, { w: vw, h: vh, edges: capped.edges, phases: phases, related: related }, camera)
  }, band ? {} : Object.assign({ cursor: "grab", help: teamCards.tr(host, "team.graph.pan", "Drag to pan") }, panHandlers(host, camera, layout.box, vw, vh, commit))))) : null];
  if (layout.lab) {
    var frame = geometry.toScreen(layout.lab, camera);
    layers.push(ui.box({ key: "team-graph-lab-label", pin: { left: frame.x + 6, top: frame.y + 2 }, w: Math.max(40, frame.w - 12), minW: 0, clip: true }, [
      ui.text(teamCards.tr(host, "team.lab.title", "Creative Lab"), { key: "team-graph-lab-label-text", size: 10, color: "text-weak", truncate: true })
    ]));
  }
  capped.nodes.forEach(function (/** @type {any} */ node) {
    var stuck = Boolean(node.worker && teamData.telemetryOf(node.worker).signal);
    layers.push(nodeCard(host, graph, node, rects[node.key], {
      dense: dense, selected: holds(node, selectedId), dimmed: Boolean(related && !related[node.key]),
      pulse: animate && node.phase === "running" && !stuck, select: select
    }));
  });

  /** @param {number} factor */
  function zoom(factor) {
    var from = band ? geometry.fitCamera(layout.box, vw, freeHeight) : camera;
    var height = band ? freeHeight : vh;
    if (band) state.teamGraphBand = null;
    commit(geometry.clampCamera(geometry.zoomCamera(from, factor, vw, height), layout.box, vw, height));
  }
  /** @type {any[]} */
  var toolbar = [
    control(host, "team-graph-zoom-out", { text: "−", label: teamCards.tr(host, "team.graph.zoomOut", "Zoom -") }, function () { zoom(1 / ZOOM_FACTOR); }),
    ui.badge({ key: "team-graph-zoom-value", text: Math.round(camera.scale * 100) + "%", variant: "subtle", mono: true }),
    control(host, "team-graph-zoom-in", { text: "+", label: teamCards.tr(host, "team.graph.zoomIn", "Zoom +") }, function () { zoom(ZOOM_FACTOR); }),
    control(host, "team-graph-fit", { text: teamCards.tr(host, "team.graph.fit", "Fit"), icon: "expand" }, function () { commit(null); }),
    control(host, "team-graph-band", { text: teamCards.tr(host, "team.graph.band", "Compact"), icon: "task", variant: band ? "outline" : "ghost", pressed: band }, function () { state.teamGraphBand = !band; }),
    control(host, "team-graph-fold-done", { text: teamCards.tr(host, "team.graph.foldDone", "Fold done"), icon: "check", variant: folded ? "outline" : "ghost", pressed: folded }, function () { state.teamGraphFoldDone = !folded; })
  ];
  if (graph.idleRoleCount > 0) {
    toolbar.push(ui.badge({ key: "team-graph-idle-roles", text: teamCards.tr(host, "team.graph.idle", "Idle") + ": " + graph.idleRoleCount, variant: "subtle" }));
  }
  if (shown.hidden > 0) {
    toolbar.push(ui.badge({ key: "team-graph-folded-count", text: teamCards.tr(host, "team.graph.foldedCount", "{{count}} completed folded", { count: shown.hidden }), variant: "success" }));
  }

  /** @type {any[]} */
  var header = [
    teamCards.clippedText("team-graph-title", teamCards.tr(host, "team.graph.title", "Agency hierarchy"), { size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-graph-node-count", text: teamCards.tr(host, "team.graph.nodeCount", "{{count}} nodes", { count: capped.nodes.length }), variant: "subtle", shrink: false })
  ];
  if (capped.overflow > 0) {
    header.push(ui.badge({ key: "team-graph-overflow", text: teamCards.tr(host, "team.graph.overflow", "+{{count}} more not shown", { count: capped.overflow }), variant: "warning", shrink: false }));
  }

  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-graph-header", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, header),
    ui.row({ key: "team-graph-toolbar", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, toolbar),
    viewport(host, vh, Boolean(selected), layers)
  ];
  if (graph.empty) {
    children.push(ui.text(teamCards.tr(host, "team.graph.empty", "No delegated workers in this session."), { key: "team-graph-empty-hint", size: 11, color: "text-weak", wrap: true }));
  }
  var main = teamCards.card("team-graph-col", children);
  if (!selected) return main;
  var owner = graph.nodes.filter(function (/** @type {any} */ node) { return holds(node, selected.id); })[0];
  var wide = contentWidth >= SIDE_BREAKPOINT;
  var detailsOpen = Boolean(state.teamSections && state.teamSections.graphDetails);
  var panel = wide || detailsOpen ? teamInspector.renderInspector(host, selected, {
    sessionId: sessionId, attempts: owner ? owner.attemptCount : 1, runs: owner ? owner.runs : undefined
  }) : null;
  if (wide) return teamInspector.withInspector({ contentWidth: contentWidth }, main, panel);
  var name = owner ? owner.label : String(selected.label || selected.id);
  return ui.col({ key: "team-graph-layout", w: "full", minW: 0, gap: 8 }, [main, selectionBar(host, selected, name, detailsOpen), panel]);
}

module.exports = { renderTaskGraph: renderTaskGraph };
