"use strict";

// Pure helpers for the server's QA proof annotation on qa-report.json asset rows.

var HASH_STATUSES = ["verified", "stale", "unverified", "unavailable"];
var FILE_STATUSES = ["match", "changed", "missing", "unchecked"];

/** @param {any} value @returns {string} */
function safePath(value) {
  if (typeof value !== "string" || !value.trim() || /[\u0000-\u001f\u007f]/.test(value)) return "";
  var path = value.replace(/\\/g, "/");
  return path.split("/").indexOf("..") >= 0 ? "" : path;
}

/** @param {any} value @returns {{ hashStatus: string, stale: boolean, outdated?: boolean, files: { path: string, hashStatus: string }[] } | null} */
function normalizeQa(value) {
  if (!value || typeof value !== "object" || HASH_STATUSES.indexOf(value.hashStatus) < 0) return null;
  /** @type {{ path: string, hashStatus: string }[]} */
  var files = [];
  (Array.isArray(value.files) ? value.files : []).forEach(function (/** @type {any} */ file) {
    var path = file ? safePath(file.path) : "";
    if (path && FILE_STATUSES.indexOf(file.hashStatus) >= 0) files.push({ path: path, hashStatus: file.hashStatus });
  });
  var out = { hashStatus: value.hashStatus, stale: value.stale === true, files: files };
  return value.outdated === true ? Object.assign(out, { outdated: true }) : out;
}

/** @param {string} path @returns {string} */
function projectRoot(path) {
  var found = /^projects\/[^/]+\//.exec(path);
  return found ? found[0] : "";
}

/**
 * Report entries may be workspace-, project- or report-directory-relative.
 * @param {any} entry
 * @param {string} selected workspace-relative path
 * @param {string} reportPath workspace-relative report path
 * @returns {boolean}
 */
function matchesPath(entry, selected, reportPath) {
  var path = safePath(entry).replace(/^(\.\/)+/, "");
  var bases = ["", projectRoot(reportPath), reportPath.slice(0, reportPath.lastIndexOf("/") + 1)];
  return Boolean(path) && bases.some(function (base) { return base + path === selected; });
}

/**
 * Whether a report's `checked` list includes the selected file. A legacy bare
 * file name counts only when no other listed file in that project shares it.
 * @param {any[]} checked
 * @param {string} selected
 * @param {string} reportPath
 * @param {string[]} listed workspace-relative asset paths
 * @returns {boolean}
 */
function coversPath(checked, selected, reportPath, listed) {
  var name = selected.slice(selected.lastIndexOf("/") + 1);
  var unique = !listed.some(function (path) {
    return path !== selected && projectRoot(path) === projectRoot(selected) && path.slice(path.lastIndexOf("/") + 1) === name;
  });
  return checked.some(function (entry) { return matchesPath(entry, selected, reportPath) || (unique && entry === name); });
}

/**
 * A selected file is judged by its own entry and never inherits the aggregate.
 * @param {any} qa
 * @param {string} selected workspace-relative preview path, or ""
 * @param {string} reportPath workspace-relative report path
 * @returns {"" | "verified" | "stale" | "unverified"} "" when there is no annotation
 */
function proofStatus(qa, selected, reportPath) {
  if (!qa) return "";
  // A changed brief outdates every file; `stale` alone may only mean a sibling changed.
  if (qa.outdated === true) return "stale";
  if (selected && selected !== reportPath && qa.files.length) {
    var own = qa.files.filter(function (/** @type {any} */ file) { return matchesPath(file.path, selected, reportPath); })[0];
    if (!own || own.hashStatus === "unchecked") return "unverified";
    return own.hashStatus === "match" ? "verified" : "stale";
  }
  if (qa.stale || qa.hashStatus === "stale") return "stale";
  return qa.hashStatus === "verified" ? "verified" : "unverified";
}

// Reviewer vocabulary. Keep in step with the server's src/qa/qa-verdict.ts.
var SYNONYMS = /** @type {Record<string, string>} */ ({
  pass: "pass", passed: "pass", approved: "pass", "approved with notes": "pass",
  fail: "fail", failed: "fail", blocked: "fail", rejected: "fail", "blocked pending specific corrections": "fail",
  incomplete: "incomplete"
});
var VERDICTS = ["pass", "fail", "incomplete"];
var ISSUES = ["conflict", "unrecognized"];
var CHECK_STATES = ["run", "not_run", "not_applicable"];
var VISUAL_MEDIA = /\.(mp4|webm|mov|mkv|avi|m4v|mpg|mpeg|png|jpe?g|webp|gif|bmp|tiff?|avif|apng|svg)$/i;

/** @param {any} value @returns {any} */
function record(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
/** @param {any} value @returns {string} */
function words(value) { return String(value).toLowerCase().replace(/[\s_-]+/g, " ").trim(); }

/** @param {any} value @returns {any} the known modality states, or undefined */
function checksOf(value) {
  /** @type {Record<string, string>} */
  var out = {};
  ["visual", "listening"].forEach(function (key) {
    var raw = record(value)[key];
    var state = typeof raw === "string" ? CHECK_STATES.filter(function (entry) { return words(entry) === words(raw); })[0] : "";
    if (state) out[key] = state;
  });
  return Object.keys(out).length ? out : undefined;
}

/** Copy a server judgement onto `target`; an issue never travels with a verdict. @param {any} target @param {any} source @returns {any} */
function judged(target, source) {
  var from = record(source);
  if (ISSUES.indexOf(from.verdictIssue) >= 0) target.verdictIssue = from.verdictIssue;
  else if (VERDICTS.indexOf(from.verdict) >= 0) target.verdict = from.verdict;
  var checks = checksOf(from.checks);
  if (checks) target.checks = checks;
  return target;
}

/** `status`, `verdict` and boolean `pass`; unknown words are null. @param {any} entry @returns {(string | null)[]} */
function signalsOf(entry) {
  /** @param {any} value */
  function given(value) { return value !== undefined && value !== null && value !== ""; }
  var named = [entry.status, entry.verdict].filter(given).map(function (/** @type {any} */ value) {
    var word = typeof value === "string" ? words(value) : "";
    return Object.prototype.hasOwnProperty.call(SYNONYMS, word) ? SYNONYMS[word] : null;
  });
  if (!given(entry.pass)) return named;
  return named.concat([typeof entry.pass === "boolean" ? (entry.pass ? "pass" : "fail") : null]);
}

/** @param {(string | null)[]} signals @param {any} technical @param {any} checks @param {boolean} visual @returns {any} */
function judge(signals, technical, checks, visual) {
  if (signals.indexOf(null) >= 0) return { verdictIssue: "unrecognized" };
  var verdict = signals[0];
  if (!verdict) return {};
  if (signals.some(function (signal) { return signal !== verdict; }) || (verdict === "pass" && technical === "fail")) return { verdictIssue: "conflict" };
  return { verdict: verdict === "pass" && visual && checks && checks.visual === "not_run" ? "incomplete" : verdict };
}

/**
 * Judgement of a parsed report as a whole (`selected` ""), or of one file in it.
 * @param {any} report @param {string} selected workspace-relative path @param {string} reportPath
 * @returns {any}
 */
function judgeReport(report, selected, reportPath) {
  var entries = (Array.isArray(report.files) ? report.files : []).filter(function (/** @type {any} */ entry) { return typeof record(entry).path === "string"; });
  var technical = record(report.technical);
  var checks = checksOf(report.checks);
  var signals = signalsOf(report);
  var result, status = technical.status, visual;
  if (selected) {
    var own = entries.filter(function (/** @type {any} */ entry) { return matchesPath(entry.path, selected, reportPath); });
    /** @type {(string | null)[]} */
    var ownSignals = [];
    own.forEach(function (/** @type {any} */ entry) {
      ownSignals = ownSignals.concat(signalsOf(entry));
      if (checksOf(entry.checks)) checks = Object.assign({}, checks, checksOf(entry.checks));
    });
    var files = record(technical.files);
    var key = Object.keys(files).filter(function (path) { return matchesPath(path, selected, reportPath); })[0];
    if (ownSignals.length) { signals = ownSignals; status = key ? files[key] : ""; }
    else if (status !== "fail") status = key ? files[key] : "";
    visual = VISUAL_MEDIA.test(selected);
  } else {
    var paths = [report.checked, report.fileHashes, entries].reduce(function (/** @type {any[]} */ all, /** @type {any} */ list) {
      return all.concat(Array.isArray(list) ? list.map(function (/** @type {any} */ item) { return typeof item === "string" ? item : record(item).path; }) : []);
    }, []);
    visual = paths.some(function (/** @type {any} */ path) { return typeof path === "string" && VISUAL_MEDIA.test(path); });
  }
  result = judge(signals, status, checks, visual);
  if (checks) result.checks = checks;
  return result;
}

/**
 * What to show for a report: the server annotation Assets uses wins; the parsed
 * JSON only fills in when the annotation carries no judgement.
 * @param {any} report parsed JSON
 * @param {any} qa the report row's annotation
 * @param {any} own the selected asset's annotation
 * @param {string} selected workspace-relative preview path, or ""
 * @param {string} reportPath
 * @returns {{ verdict?: string, verdictIssue?: string, checks?: any }}
 */
function reviewOf(report, qa, own, selected, reportPath) {
  var target = selected === reportPath ? "" : selected;
  var server = qa;
  if (target) {
    server = own && own.reportPath === reportPath ? own : qa && qa.files.filter(function (/** @type {any} */ file) {
      return matchesPath(file.path, target, reportPath);
    })[0];
  }
  var local = judgeReport(report, target, reportPath);
  var out = judged({}, server);
  if (!out.verdict && !out.verdictIssue) judged(out, local);
  if (!out.checks && local.checks) out.checks = local.checks;
  return out;
}

module.exports = { normalizeQa: normalizeQa, coversPath: coversPath, proofStatus: proofStatus, judged: judged, reviewOf: reviewOf };
