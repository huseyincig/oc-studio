"use strict";

// Carousel slide naming shared by the Preview filmstrip and the Assets series cards.

var TRAILING = /^(.*?)[-_ ](\d{1,3}|[a-z])$/i;
var NUMBERED_TOPIC = /^(.*?)[-_ ](\d{1,3})[-_ ][^\d].*$/;
var LEADING = /^(\d{1,3})[-_ ][^\d].*$/;
var DATE_PREFIX = /(^|[-_ .])(19|20)\d{2}([-_ .]\d{1,2})?$/;

/** @typedef {{ prefix: string, tag: string, kind: "n" | "a", key: string }} Series */

/** @param {string} prefix @param {string} tag @returns {Series} */
function series(prefix, tag) {
  var kind = /\d/.test(tag) ? "n" : "a";
  return { prefix: prefix, tag: tag, kind: /** @type {"n" | "a"} */ (kind), key: prefix + "|" + kind };
}

/** `01-cover` or `slide-01-hook`: ambiguous alone, so it needs sibling evidence. @param {string} base @returns {Series | null} */
function sequenceCandidate(base) {
  var topic = NUMBERED_TOPIC.exec(base);
  if (topic && topic[1] && /[^\d\-_ .]/.test(topic[1]) && !DATE_PREFIX.test(topic[1])) return series(topic[1], String(topic[2]));
  var leading = LEADING.exec(base);
  return leading ? series("", String(leading[1])) : null;
}

/** One file per position, starting at 0 or 1, with at most one slide missing between neighbours. @param {{ tag: string }[]} members */
function isSequence(members) {
  var tags = members.map(function (member) { return Number(member.tag); }).sort(function (a, b) { return a - b; });
  return tags.length > 1 && Number(tags[0]) <= 1 && tags.every(function (tag, index) {
    var step = index ? tag - Number(tags[index - 1]) : 1;
    return step >= 1 && step <= 2;
  });
}

/**
 * Choose each name's series among the files of one folder and media kind: the
 * candidate shared by the most siblings wins, so a topic ending in a digit or
 * letter (`02-top-5`) does not split a carousel.
 * @param {string[]} bases lowercased file names without extension or version suffixes
 * @returns {Record<string, Series | null>} by base
 */
function seriesByBase(bases) {
  var unique = Array.from(new Set(bases));
  /** @type {Map<string, Series[]>} */
  var trailing = new Map();
  /** @type {Map<string, Series[]>} */
  var sequence = new Map();
  var candidates = unique.map(function (base) {
    var match = TRAILING.exec(base);
    var pair = { base: base, trail: match && match[1] ? series(match[1], String(match[2])) : null, seq: sequenceCandidate(base) };
    if (pair.trail) trailing.set(pair.trail.key, (trailing.get(pair.trail.key) || []).concat(pair.trail));
    if (pair.seq) sequence.set(pair.seq.key, (sequence.get(pair.seq.key) || []).concat(pair.seq));
    return pair;
  });
  /** @type {Record<string, Series | null>} */
  var chosen = Object.create(null);
  candidates.forEach(function (pair) {
    var members = pair.seq ? sequence.get(pair.seq.key) || [] : [];
    var shared = pair.trail ? (trailing.get(pair.trail.key) || []).length : 0;
    chosen[pair.base] = members.length > shared && isSequence(members) ? pair.seq : pair.trail;
  });
  return chosen;
}

module.exports = { seriesByBase: seriesByBase };
