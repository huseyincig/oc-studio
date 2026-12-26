"use strict";

// Creative Lab meeting frames: one card per meeting with its own synthesis and
// seats. The synthesis and seat renderers come from team-lab.js.

var ui = require("@opencode/ui");
var teamCards = require("./team-cards.js");
var teamSeat = require("./team-seat.js");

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
 * @param {any} host @param {any[]} meetings @param {any[]} seats @param {number} cols
 * @param {{ decisionCard: Function, seatGrid: Function }} parts
 * @returns {any[]}
 */
function renderMeetings(host, meetings, seats, cols, parts) {
  var grouped = groupSeats(meetings, seats);
  var frames = grouped.groups.map(function (group) {
    var meeting = group.meeting, id = meeting.id;
    var title = teamSeat.formatStamp(meeting.startedAt || meeting.updatedAt) || teamCards.tr(host, "team.lab.meeting", "Meeting");
    /** @type {any[]} */
    var children = [ui.row({ key: "team-lab-meeting-head-" + id, gap: 6, align: "center", w: "full", minW: 0 }, [
      teamCards.clippedText("team-lab-meeting-date-" + id, title, { size: 12, weight: "semibold", color: "text-strong" }),
      ui.badge({ key: "team-lab-meeting-count-" + id, text: teamCards.tr(host, "team.lab.seatCount", "Participants: {{count}}", { count: group.count }), variant: "subtle", shrink: false })
    ])];
    if (meeting.decision) children.push(parts.decisionCard(host, meeting.decision, id));
    if (group.seats.length) children.push(parts.seatGrid(host, group.seats, cols, id));
    else children.push(ui.text(teamCards.tr(host, "team.lab.seatsUnavailable", "This meeting's participant cards are not available in this session."), {
      key: "team-lab-meeting-empty-" + id, size: 11, color: "text-weak", w: "full", minW: 0
    }));
    return teamCards.card("team-lab-meeting-" + id, children, { pad: 8, gap: 6 });
  });
  if (grouped.others.length) {
    frames.push(teamCards.card("team-lab-others", [
      ui.text(teamCards.tr(host, "team.lab.others", "Other participants"), { key: "team-lab-others-title", size: 12, weight: "semibold", color: "text-strong", w: "full", minW: 0 }),
      parts.seatGrid(host, grouped.others, cols, "others")
    ], { pad: 8, gap: 6 }));
  }
  return frames;
}

module.exports = { groupSeats: groupSeats, renderMeetings: renderMeetings };
