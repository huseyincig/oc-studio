/** Compares the proofs stored in qa-report.json rows with the files on disk now. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { resolve } from "node:path";
import { resolveWorkspacePath } from "../path-containment.js";
import { hashFile } from "./qa-hash.js";
import { MAX_QA_REPORT_BYTES, QA_REPORT_NAME, checkedOf, entryBases, isRecord, mediaMetadataOf, proofsOf, statusOf, } from "./qa-report.js";
const MAX_CACHE_ENTRIES = 128;
const MAX_LISTING_BYTES = 512 * 1024 * 1024;
const cache = new Map();
const inFlight = new Map();
// Windows callers pass both separator styles for the same file.
const cacheKey = (absPath, stat) => JSON.stringify([resolve(absPath.replace(/\\/g, "/")), stat.size, stat.mtimeMs, stat.ctimeMs, stat.ino]);
function remember(key, sha256) {
    cache.delete(key);
    cache.set(key, sha256);
    if (cache.size > MAX_CACHE_ENTRIES)
        cache.delete(cache.keys().next().value);
}
/** Records a hash already taken for these exact bytes, so listings need not read them again. */
export function seedHashCache(absPath, stat, sha256) {
    remember(cacheKey(absPath, stat), sha256);
}
/** A regular, contained, non-symlink file, or undefined. */
function containedFile(workspaceRoot, path) {
    try {
        const absPath = resolveWorkspacePath(workspaceRoot, path);
        const stat = absPath === undefined ? undefined : lstatSync(absPath);
        return absPath !== undefined && stat?.isFile() ? { absPath, stat } : undefined;
    }
    catch {
        return undefined;
    }
}
async function cachedHash(absPath, stat, listing) {
    const key = cacheKey(absPath, stat);
    const hit = cache.get(key);
    if (hit !== undefined) {
        remember(key, hit);
        return hit;
    }
    const pending = inFlight.get(key);
    // Another caller's abort or failure is not ours; fall through and hash again.
    if (pending) {
        const shared = await pending.catch(() => undefined);
        if (shared !== undefined)
            return shared;
    }
    listing.signal?.throwIfAborted();
    if (stat.size > listing.remaining)
        return undefined;
    listing.remaining -= stat.size;
    const run = listing.hash(absPath, listing.signal).then(({ sha256 }) => sha256);
    inFlight.set(key, run);
    try {
        const sha256 = await run;
        remember(key, sha256);
        return sha256;
    }
    finally {
        if (inFlight.get(key) === run)
            inFlight.delete(key);
    }
}
async function fileStatus(proof, listing) {
    const found = containedFile(listing.workspaceRoot, proof.path);
    if (!found)
        return "missing";
    if (typeof proof.sizeBytes === "number" && proof.sizeBytes !== found.stat.size)
        return "changed";
    try {
        const sha256 = await cachedHash(found.absPath, found.stat, listing);
        return sha256 === undefined ? "unchecked" : sha256 === proof.sha256 ? "match" : "changed";
    }
    catch {
        listing.signal?.throwIfAborted();
        return "unchecked";
    }
}
const unavailable = () => ({
    qa: { hashStatus: "unavailable", stale: false, files: [] }, files: new Map(), mtimeMs: 0,
});
const withVerdict = (verdict) => verdict ? { verdict } : {};
/** `files[].status` entries as written by the reviewer. */
const reviewedOf = (report) => Array.isArray(report.files)
    ? report.files.flatMap((entry) => isRecord(entry) && typeof entry.path === "string" ? [{ path: entry.path, verdict: statusOf(entry.status) }] : [])
    : [];
/** Reads through one descriptor, so a file swapped or grown after the check is refused. */
function readBounded(absPath) {
    // Windows has no O_NOFOLLOW; the earlier lstat check is all it gets there.
    const fd = openSync(absPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > MAX_QA_REPORT_BYTES)
            return undefined;
        const buffer = Buffer.alloc(MAX_QA_REPORT_BYTES + 1);
        let length = 0;
        let read = 0;
        do {
            read = readSync(fd, buffer, length, buffer.length - length, null);
            length += read;
        } while (read > 0 && length < buffer.length);
        if (length > MAX_QA_REPORT_BYTES)
            return undefined;
        return { content: buffer.toString("utf8", 0, length), mtimeMs: stat.mtimeMs };
    }
    finally {
        closeSync(fd);
    }
}
/** Report paths are untrusted text: only plain workspace-relative ones are published. */
const isRelativePath = (path) => !/^(?:[\\/]|[a-z]:)/i.test(path) && !path.split(/[\\/]/).includes("..");
async function readReportStatus(reportPath, listing, rowPaths) {
    const found = containedFile(listing.workspaceRoot, reportPath);
    if (!found)
        return unavailable();
    let report;
    let mtimeMs;
    try {
        const read = readBounded(found.absPath);
        if (!read)
            return unavailable();
        mtimeMs = read.mtimeMs;
        report = JSON.parse(read.content.replace(/^\uFEFF/, ""));
    }
    catch {
        return unavailable();
    }
    if (!isRecord(report))
        return unavailable();
    const proofs = new Map(proofsOf(report).map((proof) => [proof.path, proof]));
    const bases = entryBases(reportPath);
    const proven = (entry) => bases.map((base) => base + entry).find((path) => proofs.has(path));
    const listed = (entry) => proven(entry) ?? bases.map((base) => base + entry).find((path) => rowPaths.has(path)) ?? entry;
    const checked = checkedOf(report).map((entry) => proven(entry) ?? entry);
    const reviewed = new Map(reviewedOf(report).map((entry) => [listed(entry.path), entry.verdict]));
    const verdict = statusOf(report.status);
    const statuses = new Map();
    let overBudget = false;
    for (const path of new Set([...checked, ...proofs.keys()].filter(isRelativePath))) {
        listing.signal?.throwIfAborted();
        const proof = proofs.get(path);
        const status = proof ? await fileStatus(proof, listing) : "unchecked";
        if (proof && status === "unchecked")
            overBudget = true;
        statuses.set(path, status);
    }
    const hasUnsafeProof = [...proofs.keys()].some((path) => !isRelativePath(path));
    const stale = hasUnsafeProof || [...statuses.values()].some((status) => status === "changed" || status === "missing");
    const verified = checked.length > 0 && checked.every((path) => statuses.get(path) === "match");
    const entry = (path, hashStatus, proof = proofs.get(path)) => ({
        path,
        hashStatus,
        ...withVerdict(reviewed.get(path) ?? verdict),
        ...(hashStatus === "match" && proof ? mediaMetadataOf(proof) : {}),
    });
    const files = new Map();
    for (const [path, hashStatus] of statuses)
        files.set(listed(path), entry(listed(path), hashStatus, proofs.get(path)));
    for (const path of reviewed.keys()) {
        if (isRelativePath(path) && !files.has(path))
            files.set(path, entry(path, "unchecked"));
    }
    return {
        qa: {
            hashStatus: stale ? "stale" : overBudget ? "unavailable" : verified ? "verified" : "unverified",
            stale,
            ...withVerdict(verdict),
            files: [...statuses].map(([path, hashStatus]) => entry(path, hashStatus)),
        },
        files,
        mtimeMs,
    };
}
function deliverableStatus(reportPath, file) {
    const stale = file.hashStatus === "changed" || file.hashStatus === "missing";
    return {
        hashStatus: file.hashStatus === "match" ? "verified" : stale ? "stale" : "unverified",
        stale,
        ...withVerdict(file.verdict),
        reportPath,
        files: [file],
    };
}
const isReportPath = (path) => path.slice(path.lastIndexOf("/") + 1) === QA_REPORT_NAME;
export async function annotateQaStatus(workspaceRoot, rows, signal, options = {}) {
    const listing = {
        workspaceRoot, signal, hash: options.hash ?? hashFile, remaining: options.maxBytes ?? MAX_LISTING_BYTES,
    };
    const paths = rows.map((row) => (typeof row.path === "string" ? row.path : ""));
    const rowPaths = new Set(paths);
    const reports = new Map();
    // Sequential, so one listing never hashes many large files at once.
    for (const path of paths.filter(isReportPath)) {
        signal?.throwIfAborted();
        reports.set(path, await readReportStatus(path, listing, rowPaths));
    }
    const deliverables = new Map();
    const oldestFirst = [...reports].sort(([a, left], [b, right]) => left.mtimeMs - right.mtimeMs || a.localeCompare(b));
    for (const [reportPath, report] of oldestFirst) {
        for (const [path, file] of report.files)
            deliverables.set(path, deliverableStatus(reportPath, file));
    }
    return rows.map((row, index) => {
        const path = paths[index];
        const report = reports.get(path)?.qa;
        if (report)
            return { ...row, qa: report };
        const qa = deliverables.get(path);
        if (!qa)
            return row;
        const file = qa.files[0];
        return { ...(file.hashStatus === "match" ? mediaMetadataOf(file) : {}), ...row, qa };
    });
}
//# sourceMappingURL=qa-status.js.map