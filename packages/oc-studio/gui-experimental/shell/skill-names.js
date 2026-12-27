"use strict";

// Loaded-skill names come from host events: sanitize them as the server's skill-names.ts does.

var MAX_SKILLS = 24;
var MAX_NAME_CHARS = 80;
var CONTROLS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|\udb40[\udc00-\udc7f]/g;

/** @param {any} values @returns {string[]} clean, unique, bounded names */
function normalizeSkillNames(values) {
  /** @type {string[]} */
  var names = [];
  (Array.isArray(values) ? values : []).forEach(function (/** @type {any} */ value) {
    if (typeof value !== "string" || names.length >= MAX_SKILLS) return;
    var name = value.replace(CONTROLS, "").trim().slice(0, MAX_NAME_CHARS).trim();
    if (name && names.indexOf(name) < 0) names.push(name);
  });
  return names;
}

module.exports = { normalizeSkillNames: normalizeSkillNames };
