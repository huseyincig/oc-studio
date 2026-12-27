"use strict";

// Team status queue: four side-by-side lanes on wide panes, a lane switcher
// below that. Cards select into the shared Inspector.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var teamInspector = require("./team-inspector.js");
var model = require("./team-queue-model.js");
var studioUi = require("../shell/studio-ui.js");

var LANES = model.LANES;
var COLUMNS_BREAKPOINT = 760;
// Columns keep their own breakpoint beside the 300px Inspector and its gap.
var SIDE_BREAKPOINT = COLUMNS_BREAKPOINT + 308;
var PINNED_ITEMS = 2;
// Below this the four pill tabs overflow, so the lanes become wrapping buttons.
var WRAP_BREAKPOINT = 460;
var DEFAULT_ORDER = ["running", "attention", "review", "done"];

/** @param {any} host @param {string} id @returns {string} */
function laneLabel(host, id) {
  if (id === "running") return teamCards.tr(host, "team.queue.running", "Running");
  if (id === "review") return teamCards.tr(host, "team.queue.review", "Review / QA");
  if (id === "attention") return teamCards.tr(host, "team.queue.attention", "Attention");
  return teamCards.tr(host, "team.queue.done", "Done");
}

/** @param {string} id @returns {string} */
function laneIcon(id) {
  if (id === "running") return "status-active";
  if (id === "review") return "shield";
  if (id === "attention") return "warning";
  return "check";
}

/** @param {any} state @returns {string} the session and project a lane choice belongs to */
function pickScope(state) {
  return String(state.sessionId || "") + "|" + String(state.activeProject || "all");
}

/** @param {any} host @param {string} lane */
function pickLane(host, lane) {
  host.state.teamQueueLane = lane;
  host.state.teamQueueLanePicked = pickScope(host.state);
  teamCards.safeFire(host);
}

/**
 * The stored "running" is also the reset default, so it only counts as a choice
 * when pressed here; otherwise the first lane with something in it opens.
 * @param {any} state @param {Record<string, any[]>} lanes @returns {string}
 */
function laneOf(state, lanes) {
  var stored = String(state.teamQueueLane || "");
  if (LANES.indexOf(stored) >= 0 && (stored !== "running" || state.teamQueueLanePicked === pickScope(state))) return stored;
  return DEFAULT_ORDER.filter(function (lane) { return lanes[lane].length > 0; })[0] || "running";
}

/** @param {any} host @param {Record<string, any[]>} lanes @param {string} active @returns {any} */
function laneButtons(host, lanes, active) {
  return ui.row({ key: "team-queue-tabs", gap: 4, wrap: true, w: "full", minW: 0 }, LANES.map(function (lane) {
    var key = "team-queue-lane-" + lane;
    var label = laneLabel(host, lane);
    var count = String(lanes[lane].length);
    var selected = lane === active;
    return ui.row({
      key: key, gap: 4, px: 8, py: 4, radius: 8, align: "center", minW: 0,
      fill: selected ? "surface-selected" : "surface-2", border: selected ? "accent" : "border-weak",
      role: "button", focusable: true, cursor: "pointer", hover: "surface-hover",
      label: label + ", " + itemsText(host, lanes[lane].length),
      onPress: function () { pickLane(host, lane); }
    }, [
      ui.icon(laneIcon(lane), { key: key + "-icon", size: 12 }),
      ui.text(label, { key: key + "-label", size: 11, weight: selected ? "semibold" : "medium", color: "text-strong", noWrap: true }),
      ui.badge({ key: key + "-count", text: count, variant: "subtle" })
    ]);
  }));
}

/** @param {any} host @param {number} count @returns {string} */
function itemsText(host, count) {
  return teamCards.tr(host, "team.queue.items", "{{count}} items", { count: count });
}

/** @param {any} item @returns {string} the recorded time of the item, or "" */
function stampOf(item) {
  return teamSeat.formatStamp(item.timestamp || item.endedAt || item.startedAt);
}

/** @param {any} state @param {any} item @returns {boolean} */
function isSelected(state, item) {
  var selected = state.teamSelection;
  if (!selected) return false;
  return item.kind === "worker"
    ? selected.kind === "worker" && selected.id === item.id
    : selected.kind === "event" && selected.id === item.key;
}

/** @param {any} host @param {any} item */
function selectItem(host, item) {
  host.state.teamSelection = item.kind === "worker" ? { kind: "worker", id: item.id } : { kind: "event", id: item.key };
  teamCards.safeFire(host);
}

/** @param {any} host @param {any} item @param {number} index @param {boolean} wide columns layout @returns {any} */
function queueCard(host, item, index, wide) {
  var look = teamCards.phaseAppearance(item.phase || "running");
  var selected = isSelected(host.state, item);
  var warning = item.badge === "warning";
  /** @type {any[]} */
  var head = [
    ui.icon(warning ? "warning" : look.icon, { key: "queue-icon-" + index, size: 14, color: warning ? "status-warning" : look.dot, help: item.statusText || "" }),
    teamCards.clippedText("queue-label-" + index, item.label, { size: 12, weight: "medium", color: "text-strong", help: item.label })
  ];
  var duration = teamCards.formatDuration(item.durationMs);
  var durationNode = duration ? ui.text(duration, { key: "queue-duration-" + index, size: 10, mono: true, color: "text-weak", noWrap: true, shrink: false }) : null;
  if (!wide) {
    if (item.badge) head.push(ui.badge({ key: "queue-status-" + index, text: item.statusText, variant: item.badge }));
    if (durationNode) head.push(durationNode);
  }

  var role = item.seat ? "" : teamSeat.roleLabel(host.t, item.role);
  var reason = studioUi.plainExcerpt(item.reason, 120);
  var task = item.task !== item.label ? studioUi.plainExcerpt(item.task, 120) : "";
  var summary = (wide ? [reason, task || role] : [reason, role, task]).filter(Boolean).join(" · ");
  var stamp = stampOf(item);
  var stampNode = stamp ? ui.text(stamp, { key: "queue-time-" + index, size: 10, mono: true, color: "text-weak", noWrap: true, shrink: false }) : null;
  /** @type {any[]} */
  var children = [ui.row({ key: "queue-head-" + index, gap: 4, align: "center", w: "full", minW: 0 }, head)];
  if (summary || (stamp && !wide)) {
    children.push(ui.row({ key: "queue-line-" + index, gap: 6, align: "center", w: "full", minW: 0 }, [
      teamCards.clippedText("queue-summary-" + index, summary, { size: 11, color: reason ? "status-warning" : "text-weak", help: summary }),
      wide ? null : stampNode
    ]));
  }
  var retry = teamCards.retryNotice(host, item, "queue-retry-" + index);
  if (retry) children.push(retry);
  if (item.seat) children.push.apply(children, teamSeat.seatNodes(ui, teamCards.clippedText, host.t, item.seat, "queue-" + index, { role: true, model: true }));
  if (wide) {
    var status = item.kind === "worker" && !item.badge ? teamCards.tr(host, "team.graph.status." + item.phase, item.statusText) : item.statusText;
    children.push(ui.row({ key: "queue-foot-" + index, gap: 6, align: "center", wrap: true, w: "full", minW: 0, clip: true }, [
      ui.badge({ key: "queue-status-" + index, text: teamCards.capText(status, 24), help: status, variant: item.badge || look.badge }),
      durationNode, stampNode
    ]));
  }
  return teamCards.miniCard("queue-item-" + index, children, {
    gap: 4, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: item.label + ", " + (item.statusText || ""),
    fill: selected ? "surface-selected" : "surface-2", border: selected ? "border-strong" : "border-weak",
    onPress: function () { selectItem(host, item); }
  });
}

/** Arrow keys move between a lane's cards where the host has frames. @param {any} host @param {string} key @param {any[]} items @param {boolean} [wide] @returns {any} */
function laneList(host, key, items, wide) {
  var list = laneRows(host, key, items, Boolean(wide));
  if (!items.length || typeof ui.frame !== "function") return list;
  return ui.frame(/** @type {any} */ ({ key: key + "-roving", focusGroup: true, role: "list", w: "full", minW: 0 }), [list]);
}

/** @param {any} host @param {string} key @param {any[]} items @param {boolean} wide @returns {any} */
function laneRows(host, key, items, wide) {
  if (!items.length) {
    return ui.text(teamCards.tr(host, "team.queue.emptyLane", "Nothing in this lane yet."), { key: key.replace("team-queue-list", "team-queue-empty"), size: 12, color: "text-weak", w: "full", minW: 0 });
  }
  /** @param {number} index @returns {any} */
  function renderRow(index) { return queueCard(host, items[index], index, wide); }
  if (typeof ui.virtualList !== "function") {
    return ui.col({ key: key, gap: 4, w: "full", minW: 0 }, items.map(function (/** @type {any} */ _item, /** @type {number} */ index) { return renderRow(index); }));
  }
  return ui.virtualList({
    key: key, w: "full", minW: 0, count: items.length, estimatedRowHeight: 58, scrollY: false, gap: 4,
    version: JSON.stringify([host.state.teamSelection, host.state.refreshedAt, wide, items.map(function (item) {
      return [item.key, item.label, item.statusText, item.task, item.durationMs, item.reason, Math.ceil(teamCards.retryRemaining(item) / 1000)];
    })]),
    rowKey: function (/** @type {number} */ index) { var item = items[index]; return item ? item.key : "queue-item-" + index; },
    renderRow: renderRow
  });
}

/** Attention items stay visible while another lane is open. @param {any} host @param {any[]} items @returns {any} */
function pinnedStrip(host, items) {
  var title = teamCards.tr(host, "team.queue.needAttention", "{{count}} need attention", { count: items.length });
  /** @type {any[]} */
  var children = [ui.row({ key: "team-queue-pinned-head", gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, [
    ui.icon("warning", { key: "team-queue-pinned-icon", size: 14, color: "status-warning" }),
    teamCards.clippedText("team-queue-pinned-title", title, { size: 12, weight: "semibold", color: "text-strong" }),
    ui.button({
      key: "team-queue-pinned-view", text: teamCards.tr(host, "team.queue.viewAttention", "View attention"), size: "small", variant: "ghost",
      onPress: function () { pickLane(host, "attention"); }
    })
  ])];
  items.slice(0, PINNED_ITEMS).forEach(function (item, index) {
    var key = "team-queue-pinned-item-" + index;
    var text = [item.label, teamSeat.clip(item.reason, 120)].filter(Boolean).join(" · ");
    children.push(ui.row({
      key: key, w: "full", minW: 0, clip: true, pad: 4, radius: 6,
      role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: text, help: text,
      onPress: function () { selectItem(host, item); }
    }, [teamCards.clippedText(key + "-text", text, { size: 11, color: "text-strong" })]));
  });
  return teamCards.miniCard("team-queue-pinned", children, { gap: 2, border: "status-warning" });
}

/** Detail of a selected activity row, which has no worker to inspect. @param {any} host @param {string} sessionId @param {any} item @returns {any} */
function eventDetail(host, sessionId, item) {
  /** @param {string} key @param {string} value @returns {any} */
  function text(key, value) { return ui.text(value, { key: key, size: 12, color: "text-weak", selectable: true, w: "full", minW: 0 }); }
  var meta = [item.statusText, teamSeat.roleLabel(host.t, item.role), stampOf(item)].filter(Boolean).join(" · ");
  /** @type {any[]} */
  var actions = [ui.button({
    key: "team-queue-event-close", text: teamCards.tr(host, "team.inspector.close", "Close"), icon: "close", size: "small", variant: "ghost",
    onPress: function () {
      host.state.teamSelection = null;
      teamCards.safeFire(host);
    }
  })];
  if (item.path) {
    actions.push(ui.button({
      key: "team-queue-event-preview", text: teamCards.tr(host, "team.queue.preview", "Preview"), icon: "eye", size: "small", variant: "ghost", help: item.path,
      onPress: function () {
        if (typeof host.requestOpen !== "function") return;
        try {
          var result = host.requestOpen({ sessionId: String(sessionId || ""), path: item.path, mode: "studio" });
          if (result && typeof result.catch === "function") result.catch(function () { /* open failed */ });
        } catch (ignored) { /* open failed */ }
      }
    }));
  }
  return teamCards.card("team-queue-event", [
    ui.text(item.label, { key: "team-queue-event-title", size: 13, weight: "semibold", color: "text-strong", selectable: true, w: "full", minW: 0 }),
    text("team-queue-event-meta", meta),
    item.task ? text("team-queue-event-task", item.task) : null,
    ui.row({ key: "team-queue-event-actions", gap: 4, wrap: true, w: "full", minW: 0 }, actions)
  ]);
}

/** @param {any} host @param {string} sessionId @param {Record<string, any[]>} lanes @returns {any} */
function selectionPanel(host, sessionId, lanes) {
  var selected = host.state.teamSelection;
  if (!selected) return null;
  var worker = teamInspector.selectedWorker(host, sessionId);
  if (worker) return teamInspector.renderInspector(host, worker, { sessionId: sessionId });
  var item = LANES.reduce(function (/** @type {any[]} */ all, lane) { return all.concat(lanes[lane]); }, [])
    .filter(function (/** @type {any} */ entry) { return entry.kind === "activity" && isSelected(host.state, entry); })[0];
  return item ? eventDetail(host, sessionId, item) : null;
}

/**
 * Render the status-lane queue view.
 * @param {any} host studio host from studio-host.createHost
 * @param {string} sessionId routed session id
 * @param {any} [layout] responsive layout ({ contentWidth })
 * @returns {any}
 */
function renderQueue(host, sessionId, layout) {
  var state = host && host.state ? host.state : {};
  var lanes = model.collectQueue(state, host, sessionId);
  // 0 stands for an unmeasured pane.
  var width = layout ? studioUi.usableWidth(layout) : 0;
  var total = LANES.reduce(function (sum, lane) { return sum + lanes[lane].length; }, 0);
  var stale = state.stale === true;
  /** @type {any[]} */
  var header = [
    ui.icon("task", { key: "team-queue-icon", size: 14 }),
    ui.text(teamCards.tr(host, "team.queue.title", "Status queue"), { key: "team-queue-title", size: 13, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-queue-total", text: itemsText(host, total), variant: "subtle" })
  ];
  if (stale) header.push(ui.badge({ key: "team-queue-stale", text: teamCards.tr(host, "team.toolHealth.stale", "Stale"), variant: "warning", icon: "warning" }));
  /** @type {any[]} */
  var children = [
    ui.row({ key: "team-queue-head", gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, header),
    teamCards.clippedText("team-queue-subtitle", teamCards.tr(host, "team.queue.subtitle", "Live worker and activity lanes"), { size: 11, color: "text-weak" }, { w: "full", grow: 0 })
  ];
  if (stale) children.push(ui.text(teamCards.tr(host, "team.queue.staleNote", "Showing last known snapshot while server data is stale."), { key: "team-queue-stale-note", size: 11, color: "text-weak", w: "full", minW: 0 }));

  if (width >= COLUMNS_BREAKPOINT) {
    children.push(teamCards.grid("team-queue-columns", LANES.length, LANES.map(function (lane) {
      var key = "team-queue-column-" + lane;
      return ui.col({ key: key, gap: 4, w: "full", minW: 0, clip: true }, [
        ui.row({ key: key + "-head", gap: 4, align: "center", w: "full", minW: 0 }, [
          ui.icon(laneIcon(lane), { key: key + "-icon", size: 14 }),
          teamCards.clippedText(key + "-title", laneLabel(host, lane), { size: 12, weight: "semibold", color: "text-strong" })
        ]),
        ui.text(itemsText(host, lanes[lane].length), { key: key + "-count", size: 10, mono: true, color: "text-weak" }),
        laneList(host, "team-queue-list-" + lane, lanes[lane], true)
      ]);
    })));
  } else {
    var activeLane = laneOf(state, lanes);
    if (activeLane !== "attention" && lanes.attention.length) children.push(pinnedStrip(host, lanes.attention));
    // An unmeasured pane (width 0) keeps the tabs.
    children.push(width > 0 && width < WRAP_BREAKPOINT ? laneButtons(host, lanes, activeLane) : ui.tabs(/** @type {any} */ ({
      key: "team-queue-tabs", variant: "pill", size: "small", value: activeLane,
      items: LANES.map(function (lane) { return { id: lane, label: laneLabel(host, lane), icon: laneIcon(lane), badge: String(lanes[lane].length) }; }),
      onChange: function (/** @type {any} */ event) {
        var next = event && event.value ? String(event.value) : "";
        pickLane(host, LANES.indexOf(next) >= 0 ? next : "running");
      }
    })));
    children.push(laneList(host, "team-queue-list", lanes[activeLane]));
  }

  var main = teamCards.card("team-queue-col", children);
  var panel = selectionPanel(host, sessionId, lanes);
  if (!panel) return main;
  if (width >= SIDE_BREAKPOINT) return teamInspector.withInspector(layout, main, panel);
  // Lanes are unbounded, so a stacked panel goes on top to stay in view.
  return ui.col({ key: "team-queue-layout", w: "full", minW: 0, gap: 8 }, [panel, main]);
}

module.exports = { renderQueue: renderQueue, collectQueue: model.collectQueue };
