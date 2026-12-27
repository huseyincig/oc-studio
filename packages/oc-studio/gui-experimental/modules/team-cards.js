"use strict";

// Framed card primitives and shared Team command-center helpers. Keeps
// section styling, worker normalization and translation fallbacks consistent
// across the Team views while staying pure CommonJS (contract 1.23).

var ui = require("@opencode/ui");
var teamData = require("./team-data.js");
var teamUiState = require("../shell/team-ui-state.js");
var formatCharCount = teamData.formatCharCount;
var telemetryOf = teamData.telemetryOf;

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function card(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 10,
    gap: 8,
    w: "full",
    minW: 0,
    clip: true
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {any[]} children
 * @param {any} [extra]
 * @returns {any}
 */
function miniCard(key, children, extra) {
  /** @type {any} */
  var props = {
    key: key,
    fill: "surface-2",
    border: "border-weak",
    radius: 8,
    pad: 8,
    w: "full",
    minW: 0,
    clip: true
  };
  if (extra && typeof extra === "object") {
    Object.keys(extra).forEach(function (/** @type {string} */ name) { props[name] = extra[name]; });
  }
  return ui.col(props, children);
}

/**
 * @param {string} key
 * @param {number} cols
 * @param {any[]} children
 * @returns {any}
 */
function grid(key, cols, children) {
  return ui.box({ key: key, cols: cols, gap: 6, w: "full", minW: 0 }, children);
}

/**
 * @param {any} host
 * @param {string} key
 * @param {string} fallback
 * @param {any} [args]
 * @returns {string}
 */
function tr(host, key, fallback, args) {
  var text = fallback !== undefined ? String(fallback) : String(key || "");
  try {
    var raw = host && typeof host.t === "function"
      ? String(args === undefined ? host.t(key) : host.t(key, args))
      : "";
    if (raw && raw !== key) text = raw;
  } catch (ignored) { /* fall back to English */ }
  if (!args || typeof args !== "object") return text;
  return text.replace(/\{\{(\w+)\}\}/g, function (/** @type {string} */ _match, /** @type {string} */ name) {
    return Object.prototype.hasOwnProperty.call(args, name) ? String(args[name]) : "{{" + name + "}}";
  });
}

/** @param {any} host @returns {void} */
function safeFire(host) {
  try { if (host && typeof host.fire === "function") host.fire(); } catch (ignored) { /* disposed host */ }
}

/**
 * Rune overflow rule: a truncating text always sits in its own shrinkable,
 * clipped box, never directly inside a row.
 * @param {string} key @param {string} text @param {any} [textProps] @param {any} [boxProps] @returns {any}
 */
function clippedText(key, text, textProps, boxProps) {
  return ui.box(Object.assign({ key: key + "-box", grow: 1, shrink: true, minW: 0, clip: true }, boxProps), [
    ui.text(text, Object.assign({ key: key, truncate: true }, textProps))
  ]);
}

/** @param {any} text @param {number} max @returns {string} */
function capText(text, max) {
  var value = String(text || "");
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}

/**
 * Collapsible card. The body is only built while open; the choice is kept in
 * state.teamSections.
 * @param {any} host
 * @param {any} state
 * @param {{ key: string, sectionId: string, icon: string, title: string, badgeText?: string, badgeVariant?: "accent" | "success" | "warning" | "subtle", defaultOpen?: boolean, renderBody: () => any[] }} opts
 * @returns {any}
 */
function disclosureCard(host, state, opts) {
  var chosen = state.teamSections ? state.teamSections[opts.sectionId] : undefined;
  var open = typeof chosen === "boolean" ? chosen : Boolean(opts.defaultOpen);
  var head = disclosureHead(host, state, opts, open);
  return card(opts.key, [head].concat(open ? opts.renderBody() : []));
}

/**
 * The pressable header of a disclosure; its chevron shows in both states.
 * @param {any} host @param {any} state
 * @param {{ key: string, sectionId: string, icon: any, title: string, badgeText?: string, badgeVariant?: "accent" | "success" | "warning" | "subtle" }} opts
 * @param {boolean} open @param {any} [extra] @returns {any}
 */
function disclosureHead(host, state, opts, open, extra) {
  var key = opts.key;
  return ui.row(Object.assign({
    key: key + "-head", role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", radius: 6,
    justify: "between", align: "center", gap: 6, w: "full", minW: 0, label: opts.title,
    onPress: function () {
      var next = Object.assign({}, state.teamSections);
      next[opts.sectionId] = !open;
      state.teamSections = next;
      safeFire(host);
    }
  }, extra), [
    ui.row({ key: key + "-head-main", gap: 6, align: "center", grow: 1, shrink: true, minW: 0 }, [
      ui.icon(open ? "chevron-down" : "chevron-right", { key: key + "-chevron", size: 14, color: "text-weak" }),
      ui.icon(opts.icon, { key: key + "-icon", size: 14 }),
      clippedText(key + "-title", opts.title, { size: 13, weight: "semibold", color: "text-strong" })
    ]),
    opts.badgeText ? ui.badge({ key: key + "-badge", text: opts.badgeText, variant: opts.badgeVariant || "subtle" }) : null
  ]);
}

/**
 * @param {any} value
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function clampNumber(value, min, max, fallback) {
  var n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) n = fallback;
  return Math.max(min, Math.min(max, n));
}

/** Time left, rounded up so a live wait never reads as zero. @param {any} host @param {number} ms @returns {string} */
function formatRemaining(host, ms) {
  var seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return tr(host, "team.time.seconds", "{{count}} s", { count: seconds });
  var minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return tr(host, "team.time.minutes", "{{count}} min", { count: minutes });
  return tr(host, "team.time.hours", "{{hours}} h {{minutes}} min", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/** @param {any} worker merged or normalized row @returns {number} ms until the provider retry, 0 when none is pending */
function retryRemaining(worker) {
  if (!worker || worker.endedAt || /complete|fail|interrupt|superseded/i.test(String(worker.status || ""))) return 0;
  var until = Number((worker.raw || worker).retryUntil);
  return Number.isFinite(until) ? Math.max(0, until - Date.now()) : 0;
}

/** Warning chip and sweep bar of a pending provider retry. @param {any} host @param {any} worker @param {string} key @returns {any} null when not waiting */
function retryNotice(host, worker, key) {
  var left = retryRemaining(worker);
  if (!left) return null;
  var text = tr(host, "team.worker.retryWait", "Waiting to retry · {{time}}", { time: formatRemaining(host, left) });
  return ui.col({ key: key, gap: 3, w: "full", minW: 0, clip: true }, [
    ui.row({ key: key + "-row", w: "full", minW: 0, clip: true }, [ui.badge({ key: key + "-chip", text: text, variant: "warning", icon: "clock" })]),
    typeof ui.progressBar === "function"
      ? ui.progressBar({ key: key + "-bar", indeterminate: true, tone: "warning", height: 3, w: "full", minW: 0, label: text })
      : null
  ]);
}

/**
 * Lazy disclosure section; the body is only built while open. Drawn here
 * because `ui.collapsible` shows no chevron while closed on Desktop.
 * @param {any} host @param {{ key: string, sectionId: string, icon: any, title: string, badge?: string, gap?: number, body: () => any[] }} opts
 * @returns {any}
 */
function drawer(host, opts) {
  var state = host.state;
  var open = Boolean(state.teamSections && state.teamSections[opts.sectionId]);
  var gap = opts.gap || 6;
  var head = disclosureHead(host, state, {
    key: opts.key, sectionId: opts.sectionId, icon: opts.icon, title: opts.title, badgeText: opts.badge
  }, open, { fill: "surface-2", border: "border-weak", radius: 8, px: 8, py: 6 });
  return ui.col({ key: opts.key, gap: gap, w: "full", minW: 0 }, [
    head,
    open ? ui.col({ key: opts.key + "-body", gap: gap, w: "full", minW: 0, clip: true }, opts.body()) : null
  ]);
}

/** @param {any} model @returns {string} the id without its `provider/` prefix */
function shortModel(model) {
  var value = String(model || "");
  return value.slice(value.indexOf("/") + 1) || value;
}

/** @param {any} host @param {any} ms @returns {string} "" when not measured */
function formatLatency(host, ms) {
  if (!(typeof ms === "number" && Number.isFinite(ms) && ms > 0)) return "";
  if (Math.round(ms) < 1000) return tr(host, "team.telemetry.milliseconds", "{{value}} ms", { value: Math.round(ms) });
  return tr(host, "team.telemetry.seconds", "{{value}} s", { value: Math.round(ms / 100) / 10 });
}

/** @param {any} host @param {any} tps @returns {string} "" when not measured */
function formatTps(host, tps) {
  if (!(typeof tps === "number" && Number.isFinite(tps) && tps > 0)) return "";
  return tr(host, "team.telemetry.tpsValue", "{{value}} tok/s", { value: tps < 10 ? Math.round(tps * 10) / 10 : Math.round(tps) });
}

/** Reported token and speed figures of one worker; merged rows keep them on `raw`. @param {any} host @param {any} worker */
function workerStats(host, worker) {
  var source = (worker && worker.raw) || worker || {};
  return {
    input: formatCharCount(source.inputTokens), output: formatCharCount(source.outputTokens),
    ttft: formatLatency(host, source.ttftMs), tps: formatTps(host, source.tps)
  };
}

/** @param {any} host @param {any} worker @returns {string} "" without reported figures */
function workerStatsLine(host, worker) {
  var stats = workerStats(host, worker);
  return [
    stats.input ? tr(host, "team.telemetry.inShort", "{{value}} in", { value: stats.input }) : "",
    stats.output ? tr(host, "team.telemetry.outShort", "{{value}} out", { value: stats.output }) : "",
    stats.ttft ? tr(host, "team.telemetry.ttftShort", "TTFT {{value}}", { value: stats.ttft }) : "",
    stats.tps
  ].filter(Boolean).join(" · ");
}

/**
 * Compact live status row for a worker card: phase, counters, watchdog health
 * badge and short stall reason. Returns null when no telemetry is present.
 * @param {any} host
 * @param {any} worker
 * @param {number} index
 * @returns {any}
 */
function workerTelemetryRow(host, worker, index) {
  var t = telemetryOf(worker);
  var statsLine = workerStatsLine(host, worker);
  var retry = retryNotice(host, worker, "worker-retry-" + index);
  if (!t.present && !statsLine && !retry) return null;
  /** @type {any[]} */
  var rows = [];
  /** @type {string[]} */
  var parts = [];
  var phaseLower = t.phase.toLowerCase();
  var toolShown = false;
  if (retry) rows.push(retry);
  if (t.phase && phaseLower !== "idle") {
    if (phaseLower === "tool" && t.lastTool) {
      parts.push(tr(host, "team.worker.tool", "tool: {{tool}}", { tool: t.lastTool }));
      toolShown = true;
    } else {
      parts.push(tr(host, "team.worker.phase." + phaseLower, t.phase));
    }
  }
  if (t.lastTool && !toolShown) parts.push(tr(host, "team.worker.tool", "tool: {{tool}}", { tool: t.lastTool }));
  if (t.toolCount > 0) parts.push(tr(host, "team.worker.tools", "{{count}} tools", { count: t.toolCount }));
  if (t.reasoningChars > 0) parts.push(tr(host, "team.worker.chars", "{{count}} chars", { count: formatCharCount(t.reasoningChars) }));
  if (t.outputChars > 0) parts.push(tr(host, "team.worker.output", "{{count}} output", { count: formatCharCount(t.outputChars) }));
  if (parts.length) {
    var live = parts.join(" · ");
    rows.push(ui.box({ key: "worker-live-box-" + index, shrink: true, minW: 0, clip: true }, [ui.badge({
      key: "worker-live-" + index, text: capText(live, 56), help: live,
      variant: t.signal === "interrupted" ? "danger" : t.signal ? "warning" : "subtle"
    })]));
  }
  if (t.signal) {
    var label = t.signal === "interrupted"
      ? tr(host, "team.worker.interrupted", "Interrupted")
      : t.signal === "loop"
        ? tr(host, "team.worker.loopDetected", "Loop detected")
        : tr(host, "team.worker.stalled", "Stalled");
    rows.push(ui.badge({
      key: "worker-health-" + index, text: label,
      variant: t.signal === "interrupted" ? "danger" : "warning", icon: "warning"
    }));
  }
  if (t.stallReason) {
    var reason = t.stallReason.length > 120 ? t.stallReason.slice(0, 119).trim() + "…" : t.stallReason;
    rows.push(clippedText("worker-stall-reason-" + index, reason, { size: 11, color: "text-weak", selectable: true, help: t.stallReason }, { w: "full", grow: 0 }));
  }
  if (statsLine) {
    rows.push(clippedText("worker-usage-" + index, statsLine, { size: 11, mono: true, color: "text-weak", help: statsLine }, { w: "full", grow: 0 }));
  }
  if (t.lastEventAt) {
    rows.push(clippedText("worker-last-event-" + index, tr(host, "team.worker.lastEvent", "last event {{time}}", { time: t.lastEventAt }),
      { size: 10, mono: true, color: "text-weak", selectable: true }, { w: "full", grow: 0 }));
  }
  if (!rows.length) return null;
  return ui.row({ key: "worker-telemetry-" + index, gap: 4, align: "center", wrap: true, w: "full", minW: 0 }, rows);
}

/** @param {any} host @param {string} childId @returns {any} */
function openSubagent(host, childId) {
  if (!childId) return null;
  if (host && typeof host.openSubagentSession === "function") {
    try { return host.openSubagentSession(childId); } catch (ignored) { /* fall through */ }
  }
  try {
    var tabs = host && typeof host.svc === "function" ? host.svc("Tabs") : null;
    if (tabs && typeof tabs.Open === "function") return tabs.Open({ sessionId: childId, focus: true });
  } catch (ignored) { /* Tabs unavailable */ }
  return null;
}

/** @param {any} host @param {string} workerId @param {string} label @returns {any} */
function openInspect(host, workerId, label) {
  if (!host || typeof host.openInspect !== "function") return null;
  try {
    return host.openInspect({ kind: "worker", workerId: String(workerId || ""), label: String(label || workerId || "") });
  } catch (ignored) { return null; }
}

var TEAM_VIEWS = ["overview", "graph", "timeline", "lab", "queue"];

/** @param {any} state @returns {string} one of TEAM_VIEWS */
function teamViewOf(state) {
  var value = String(state && state.teamView ? state.teamView : "").toLowerCase();
  return TEAM_VIEWS.indexOf(value) >= 0 ? value : "overview";
}

/**
 * Segmented Team view switcher stored on state.teamView.
 * @param {any} host @param {any} state @param {any} [layout] @returns {any}
 */
function viewSwitcher(host, state, layout) {
  /** @type {any} */
  var props = {
    key: "team-view-switcher",
    value: teamViewOf(state),
    label: tr(host, "team.view.label", "Team view"),
    showLabels: true,
    items: [
      { id: "overview", label: tr(host, "team.view.overview", "Overview"), icon: "brain" },
      { id: "graph", label: tr(host, "team.view.graph", "Graph"), icon: "branch" },
      { id: "timeline", label: tr(host, "team.view.timeline", "Timeline"), icon: "clock" },
      { id: "queue", label: tr(host, "team.view.queue", "Queue"), icon: "task" }
    ],
    onChange: function (/** @type {any} */ event) {
      teamUiState.setTeamView(state, teamViewOf({ teamView: event && event.value }));
      safeFire(host);
    }
  };
  props.items.splice(3, 0, { id: "lab", label: tr(host, "team.view.lab", "Creative Lab"), icon: "flask" });
  if (layout) {
    if (layout.isCompact || layout.width < 640) props.w = "full";
    // Five labels need a wide pane: narrow panes show icons, medium ones show text.
    if (layout.isCompact || layout.width < 460) props.showLabels = false;
    else if (layout.width < 640) props.items.forEach(function (/** @type {any} */ item) { delete item.icon; });
  }
  return ui.segmented(props);
}

module.exports = {
  card: card,
  miniCard: miniCard,
  grid: grid,
  clippedText: clippedText,
  capText: capText,
  disclosureCard: disclosureCard,
  tr: tr,
  safeFire: safeFire,
  clampNumber: clampNumber,
  parseTimestamp: teamData.parseTimestamp,
  formatDuration: teamData.formatDuration,
  workerPhase: teamData.workerPhase,
  phaseAppearance: teamData.phaseAppearance,
  formatCharCount: formatCharCount,
  telemetryOf: telemetryOf,
  workerTelemetryRow: workerTelemetryRow,
  formatLatency: formatLatency,
  formatTps: formatTps,
  workerStats: workerStats,
  formatRemaining: formatRemaining,
  retryRemaining: retryRemaining,
  retryNotice: retryNotice,
  drawer: drawer,
  shortModel: shortModel,
  mergeWorkers: teamData.mergeWorkers,
  sessionContext: teamData.sessionContext,
  durationFor: teamData.durationFor,
  openSubagent: openSubagent,
  openInspect: openInspect,
  teamViewOf: teamViewOf,
  viewSwitcher: viewSwitcher
};
