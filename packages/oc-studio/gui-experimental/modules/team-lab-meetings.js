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

/** @param {any} host @param {{ meeting: any, seats: any[], count: number }} group @param {number} cols @param {any} parts @returns {any} */
function meetingFrame(host, group, cols, parts) {
  var meeting = group.meeting, id = meeting.id;
  /** @type {any[]} */
  var head = [
    teamCards.clippedText("team-lab-meeting-date-" + id, meetingStamp(host, meeting), { size: 12, weight: "semibold", color: "text-strong" }),
    ui.badge({ key: "team-lab-meeting-count-" + id, text: countText(host, group.count), variant: "subtle", shrink: false })
  ];
  if (group.seats.length >= 2) head.push(labCompare.toggleButton(host, id));
  /** @type {any[]} */
  var children = [ui.row({ key: "team-lab-meeting-head-" + id, gap: 6, align: "center", wrap: true, w: "full", minW: 0 }, head)];
  if (meeting.decision) children.push(parts.decisionCard(host, meeting.decision, id, meeting.documentReplaced));
  if (group.seats.length) children = children.concat(foldSeats(host, group.seats, cols, id, parts.seatGrid));
  else children.push(ui.text(teamCards.tr(host, "team.lab.seatsUnavailable", "This meeting's participant cards are not available in this session."), {
    key: "team-lab-meeting-empty-" + id, size: 11, color: "text-weak", w: "full", minW: 0
  }));
  return teamCards.card("team-lab-meeting-" + id, children, { pad: 8, gap: 6 });
}

/** One archived meeting: a compact row, followed by its full frame while expanded. @param {any} host @param {any} group @param {number} cols @param {any} parts @returns {any[]} */
function archivedMeeting(host, group, cols, parts) {
  var meeting = group.meeting, id = meeting.id;
  var live = group.seats.some(function (/** @type {any} */ worker) { return worker.phase === "running"; });
  var expanded = live || host.state.labExpandedMeetingId === id;
  var stamp = meetingStamp(host, meeting);
  var name = (meeting.decision && meeting.decision.title) || stamp;
  var meta = [name === stamp ? "" : stamp, countText(host, group.count)].filter(Boolean).join(" · ");
  function toggle() {
    host.state.labExpandedMeetingId = host.state.labExpandedMeetingId === id ? "" : id;
    teamCards.safeFire(host);
  }
  var row = ui.row({
    key: "team-lab-previous-row-" + id, gap: 6, align: "center", w: "full", minW: 0, clip: true, pad: 4, radius: 6,
    role: "button", focusable: true, cursor: "pointer", hover: "surface-hover", label: name + " · " + meta, onPress: toggle
  }, [
    ui.icon(expanded ? "chevron-down" : "chevron-right", { key: "team-lab-previous-chevron-" + id, size: 14, color: "text-weak" }),
    ui.col({ key: "team-lab-previous-text-" + id, gap: 1, grow: 1, shrink: true, minW: 0, clip: true }, [
      teamCards.clippedText("team-lab-previous-name-" + id, name, { size: 12, weight: "semibold", color: "text-strong", help: name }, { w: "full", grow: 0 }),
      teamCards.clippedText("team-lab-previous-meta-" + id, meta, { size: 10, color: "text-weak", help: meta }, { w: "full", grow: 0 })
    ]),
    ui.button({
      key: "team-lab-previous-open-" + id, text: teamCards.tr(host, "team.lab.previous.open", "Open ›"), size: "small", variant: "ghost", shrink: false,
      onPress: function () {
        if (!meeting.decision) return toggle();
        host.state.labReturnId = "synthesis:" + id;
        host.state.labDetailId = "synthesis:" + id;
        host.state.labReturnView = "";
        teamCards.safeFire(host);
      }
    })
  ]);
  return expanded ? [row, meetingFrame(host, group, cols, parts)] : [row];
}

/**
 * The newest meeting in full, then older ones in a collapsed archive.
 * @param {any} host @param {any[]} meetings @param {any[]} seats @param {number} cols
 * @param {{ decisionCard: Function, seatGrid: Function }} parts
 * @returns {any[]}
 */
function renderMeetings(host, meetings, seats, cols, parts) {
  var grouped = groupSeats(meetings, seats);
  var frames = grouped.groups.slice(0, 1).map(function (group) { return meetingFrame(host, group, cols, parts); });
  if (grouped.others.length) {
    frames.push(teamCards.card("team-lab-others", [
      ui.text(teamCards.tr(host, "team.lab.others", "Other participants"), { key: "team-lab-others-title", size: 12, weight: "semibold", color: "text-strong", w: "full", minW: 0 }),
    ].concat(foldSeats(host, grouped.others, cols, "others", parts.seatGrid)), { pad: 8, gap: 6 }));
  }
  var older = grouped.groups.slice(1);
  if (older.length) {
    frames.push(teamCards.card("team-lab-previous", older.reduce(function (/** @type {any[]} */ all, group) {
      return all.concat(archivedMeeting(host, group, cols, parts));
    }, [ui.text(teamCards.tr(host, "team.lab.previous.title", "Previous meetings"), { key: "team-lab-previous-title", size: 12, weight: "semibold", color: "text-strong", w: "full", minW: 0 })]), { pad: 8, gap: 4 }));
  }
  return frames;
}

module.exports = { groupSeats: groupSeats, foldSeats: foldSeats, renderMeetings: renderMeetings };
