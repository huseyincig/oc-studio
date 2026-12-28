"use strict";

// Creative Lab meeting frames: one card per meeting with its own synthesis and
// seats. The synthesis and seat renderers come from team-lab.js.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");
var labCompare = require("./team-lab-compare.js");

/**
 * @param {any[]} meetings @param {any[]} seats merged seat rows
 * @returns {{ groups: { meeting: any, seats: any[], count: number }[], others: any[] }}
 */
function groupSeats(meetings, seats) {
  /** @type {Record<string, boolean>} */
  var claimed = Object.create(null);
  var groups = meetings.map(function (/** @type {any} */ meeting) {
    var own = seats.filter(function (worker) {
      return !claimed[worker.id] && (worker.councilId === meeting.id || meeting.seatIds.indexOf(worker.id) >= 0);
    });
    own.forEach(function (worker) { claimed[worker.id] = true; });
    var extra = own.filter(function (worker) { return meeting.seatIds.indexOf(worker.id) < 0; }).length;
    return { meeting: meeting, seats: own, count: meeting.seatIds.length + extra };
  });
  // A running seat whose meeting has not arrived yet must not disappear.
  var others = seats.filter(function (worker) { return !claimed[worker.id] && (!worker.councilId || worker.phase === "running"); });
  return { groups: groups, others: others };
}

/**
 * One group's seats. While some still run, three or more completed seats of a
 * group larger than four fold behind a disclosure row. A finished group never
 * folds. The choice applies to the session it was made in.
 * @param {any} host @param {any[]} seats @param {number} cols @param {string} groupId @param {Function} seatGrid
 * @returns {any[]}
 */
function foldSeats(host, seats, cols, groupId, seatGrid) {
  var settled = seats.filter(function (worker) { return worker.phase === "completed"; });
  var active = seats.some(function (worker) { return worker.phase === "running"; });
  if (!active || settled.length < 3 || seats.length <= 4) return [seatGrid(host, seats, cols, groupId)];

  var sessionId = String(host.state.sessionId || "");
  var shown = host.state.labShowSettledSeats === true && host.state.labShowSettledSession === sessionId;
  var suffix = groupId ? "-" + groupId : "";
  var label = shown
    ? teamCards.tr(host, "team.lab.seats.hideSettled", "Hide completed seats")
    : teamCards.tr(host, "team.lab.seats.showSettled", "+{{count}} completed seats", { count: settled.length });
  var nodes = [
    seatGrid(host, seats.filter(function (worker) { return worker.phase !== "completed"; }), cols, groupId),
    ui.row({
      key: "team-lab-settled-toggle" + suffix, role: "button", focusable: true, cursor: "pointer", hover: "surface-hover",
      radius: 6, pad: 4, gap: 6, align: "center", w: "full", minW: 0, label: label,
      onPress: function () {
        host.state.labShowSettledSeats = !shown;
        host.state.labShowSettledSession = sessionId;
        teamCards.safeFire(host);
      }
    }, [
      ui.icon(shown ? "chevron-down" : "chevron-right", { key: "team-lab-settled-chevron" + suffix, size: 14, color: "text-weak" }),
      teamCards.clippedText("team-lab-settled-label" + suffix, label, { size: 11, color: "text-weak" })
    ])
  ];
  if (shown) nodes.push(seatGrid(host, settled, cols, groupId ? groupId + "-settled" : "settled"));
  return nodes;
}

/** @param {any} host @param {any} meeting @returns {string} */
function meetingStamp(host, meeting) {
  return teamSeat.formatStamp(meeting.startedAt || meeting.updatedAt) || teamCards.tr(host, "team.lab.meeting", "Meeting");
}

/** @param {any} host @param {number} count @returns {string} */
function countText(host, count) {
  return teamCards.tr(host, "team.lab.seatCount", "Participants: {{count}}", { count: count });
}

/** @param {{ seats: any[] }} group @returns {boolean} */
function isRunning(group) {
  return group.seats.some(function (worker) { return worker.phase === "running"; });
}

/** Running meetings first, then the newest start; ties keep their order. @param {any} a @param {any} b @returns {number} */
function byPriority(a, b) {
  /** @param {any} group @returns {number} */
  function time(group) { return Date.parse(group.meeting.startedAt || group.meeting.updatedAt) || 0; }
  return Number(isRunning(b)) - Number(isRunning(a)) || time(b) - time(a);
}

/** @param {any} host @param {any} meeting @returns {any} the project badge, only while all projects are shown */
function projectBadge(host, meeting) {
  var active = host.state.activeProject;
  if ((active && active !== "all") || !meeting.projectId) return null;
  var project = (host.state.projects || []).filter(function (/** @type {any} */ entry) { return entry && entry.id === meeting.projectId; })[0];
  var label = (project && (project.title || project.label)) || meeting.projectId;
  return ui.badge({ key: "team-lab-meeting-project-" + meeting.id, text: teamCards.capText(label, 22), help: meeting.projectId, variant: "subtle", shrink: false });
}

/**
 * One meeting. An archived one shows its seats only while expanded from its
 * header; a running seat keeps them open and leaves nothing to toggle.
 * @param {any} host @param {{ meeting: any, seats: any[], count: number }} group @param {number} cols @param {any} parts
 * @param {boolean} [archived] @returns {any}
 */
function meetingFrame(host, group, cols, parts, archived) {
  var meeting = group.meeting, id = meeting.id;
  var running = isRunning(group);
  var collapsible = Boolean(archived) && group.seats.length > 0 && !running;
  var expanded = !collapsible || host.state.labExpandedMeetingId === id;
  var stamp = meetingStamp(host, meeting);
  var count = countText(host, group.count);
  var dateKey = "team-lab-meeting-date-" + id;
  var dateStyle = /** @type {const} */ ({ size: 12, weight: "semibold", color: "text-strong" });
  var badge = ui.badge({ key: "team-lab-meeting-count-" + id, text: count, variant: "subtle", shrink: false });
  // The toggle is sized by its content: a shrinking text box inside it
  // collapses to nothing in Rune's flex layout.
  /** @type {any[]} */
  var head = collapsible
    ? [ui.row({
        key: "team-lab-previous-row-" + id, gap: 6, align: "center", shrink: false, pad: 4, radius: 6,
        role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: stamp + " · " + count,
        onPress: function () {
          host.state.labExpandedMeetingId = expanded ? "" : id;
          teamCards.safeFire(host);
        }
      }, [
        ui.icon(expanded ? "chevron-down" : "chevron-right", { key: "team-lab-previous-chevron-" + id, size: 14, color: "text-weak" }),
        ui.text(stamp, Object.assign({ key: dateKey, noWrap: true, shrink: false }, dateStyle)),
        badge
      ])]
    : [teamCards.clippedText(dateKey, stamp, dateStyle), badge];
  var project = projectBadge(host, meeting);
  if (project) head.push(project);
  if (group.seats.length >= 2) head.push(labCompare.toggleButton(host, id));
  /** @type {any[]} */
  var children = [ui.row({ key: "team-lab-meeting-head-" + id, gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head)];
  if (meeting.decision) children.push(parts.decisionCard(host, meeting.decision, id, meeting.documentReplaced));
  else if (!running && (group.seats.length || archived)) {
    var note = group.seats.length
      ? teamCards.tr(host, "team.lab.synthesisPending", "Seats completed — Chair synthesis not written yet.")
      : teamCards.tr(host, "team.lab.noResult", "No Creative Lab result yet.");
    children.push(ui.text(note, { key: "team-lab-meeting-pending-" + id, size: 11, color: "text-weak", w: "full", minW: 0 }));
  }
  if (expanded && group.seats.length) children = children.concat(foldSeats(host, group.seats, cols, id, parts.seatGrid));
  return teamCards.card("team-lab-meeting-" + id, children, { pad: 8, gap: 6 });
}

/**
 * The running or newest meeting in full, then the others with their seats collapsed.
 * @param {any} host @param {any[]} meetings @param {any[]} seats @param {number} cols
 * @param {{ decisionCard: Function, seatGrid: Function }} parts
 * @returns {any[]}
 */
function renderMeetings(host, meetings, seats, cols, parts) {
  var grouped = groupSeats(meetings, seats);
  grouped.groups.sort(byPriority);
  var frames = grouped.groups.slice(0, 1).map(function (group) { return meetingFrame(host, group, cols, parts); });
  if (grouped.others.length) {
    frames.push(teamCards.card("team-lab-others", [
      ui.text(teamCards.tr(host, "team.lab.others", "Other participants"), { key: "team-lab-others-title", size: 12, weight: "semibold", color: "text-strong", w: "full", minW: 0 }),
    ].concat(foldSeats(host, grouped.others, cols, "others", parts.seatGrid)), { pad: 8, gap: 6 }));
  }
  var older = grouped.groups.slice(1);
  if (older.length) {
    frames.push(teamCards.card("team-lab-previous", [
      ui.text(teamCards.tr(host, "team.lab.previous.title", "Previous meetings"), { key: "team-lab-previous-title", size: 12, weight: "semibold", color: "text-strong", w: "full", minW: 0 })
    ].concat(older.map(function (group) { return meetingFrame(host, group, cols, parts, true); })), { pad: 8, gap: 6 }));
  }
  return frames;
}

module.exports = { groupSeats: groupSeats, foldSeats: foldSeats, renderMeetings: renderMeetings };
