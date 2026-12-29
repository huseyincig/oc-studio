import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, sep } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { extractClaimedPaths } from "./delegation-receipt.js";
import { realpathOrUndefined } from "./path-containment.js";
import { UNSAFE_CHARS } from "./result-excerpt.js";
import type { CreativeLabDecision } from "./rpc-creative-lab.js";
import { classifyAssetPath } from "./workspace-assets.js";

const MAX_READ_BYTES = 32 * 1024;
const MAX_HASH_BYTES = 4 * 1024 * 1024;
const MAX_EXCERPT_CHARS = 4_000;
const MAX_TITLE_CHARS = 160;
const MAX_MEDIA_PATHS = 6;
const RECOMMENDATION = /^#{2}\s+(?:\*\*)?(?:\d+[.)]\s*)?(?:recommendation|öner[iİ])(?=$|[\s:*(—–-])/i;
const MARKDOWN_LINK = /\]\(\s*(?:<([^<>\n]+)>|([^()\s]+))(?:\s+"[^"\n]*")?\s*\)/g;

/** A document's own council: a header line holding an HTML comment or `Council ID:`. */
const COUNCIL_ID =
  /^ {0,3}(?:<!--\s*oc-council:|(?:[-*][ \t]+)?(?:\*\*)?Council ID(?::\*\*|\*\*:|:))[ \t]*`?(council-[a-z0-9-]{1,80})(?![a-z0-9-])/i;
const HEADER_LINES = 5;

/** A decision with the internal identity that never leaves the server. */
export interface DecisionRecord {
  decision: CreativeLabDecision;
  /** SHA-256 of the whole normalized document; past the hash cap the size stands in for the rest. */
  contentHash: string;
  councilId?: string;
}

function cap(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trim();
}

/** True for a regular, non-symlink file reached without any symlinked parent. */
function containedFileSize(rootReal: string, path: string): number | undefined {
  const absolute = join(rootReal, path);
  try {
    const stat = lstatSync(absolute);
    if (!stat.isFile() || realpathOrUndefined(dirname(absolute)) !== dirname(absolute)) return undefined;
    return stat.size;
  } catch {
    return undefined;
  }
}

/** Hashes `head`, then the rest of `fd` in fixed-size chunks, normalized like the read text. */
function hashDocument(fd: number, head: Buffer, size: number): string {
  const hash = createHash("sha256");
  const decoder = new StringDecoder("utf8");
  let started = false;
  let afterReturn = false;
  const update = (decoded: string): void => {
    if (!decoded) return;
    let text = started ? decoded : decoded.replace(/^\uFEFF/, "");
    started = true;
    // A CRLF split between two chunks was already written as one newline.
    if (afterReturn && text.startsWith("\n")) text = text.slice(1);
    afterReturn = decoded.endsWith("\r");
    hash.update(text.replace(/\r\n?/g, "\n").replace(UNSAFE_CHARS, ""));
  };
  update(decoder.write(head));
  let remaining = Math.min(size, MAX_HASH_BYTES) - head.length;
  const chunk = Buffer.alloc(Math.max(0, Math.min(remaining, MAX_READ_BYTES)));
  while (remaining > 0) {
    const bytes = readSync(fd, chunk, 0, Math.min(chunk.length, remaining), null);
    if (bytes <= 0) break;
    update(decoder.write(chunk.subarray(0, bytes)));
    remaining -= bytes;
  }
  update(decoder.end());
  if (size > MAX_HASH_BYTES) hash.update(`:size=${size}`);
  return hash.digest("hex");
}

function readDocument(rootReal: string, path: string) {
  if (containedFileSize(rootReal, path) === undefined) return undefined;
  let fd: number | undefined;
  try {
    const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    fd = openSync(join(rootReal, path), flags);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return undefined;
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES));
    let offset = 0;
    while (offset < buffer.length) {
      const bytes = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (bytes <= 0) break;
      offset += bytes;
    }
    const truncated = stat.size > MAX_READ_BYTES;
    let text = buffer.subarray(0, offset).toString("utf8").replace(/^\uFEFF/, "");
    if (truncated) text = text.replace(/\uFFFD+$/, "");
    text = text.replace(/\r\n?/g, "\n").replace(UNSAFE_CHARS, "");
    const contentHash = hashDocument(fd, buffer.subarray(0, offset), stat.size);
    return { text, truncated, contentHash, updatedAt: stat.mtime.toISOString() };
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Best-effort close only. */ }
    }
  }
}

/** First heading, plus the recommendation section when it has a body. */
function outline(text: string): { title?: string; recommendation?: string } {
  let title: string | undefined;
  let section: string[] | undefined;
  let done = false;
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    const heading = fenced ? null : /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading && title === undefined) {
      title = cap(heading[2]!.replace(/\s+#+\s*$/, ""), MAX_TITLE_CHARS) || undefined;
    }
    if (section && !done && heading && heading[1]!.length <= 2) done = true;
    if (section && !done) section.push(line);
    else if (!section && !fenced && RECOMMENDATION.test(line)) section = [line];
  }
  const hasBody = section?.slice(1).some((line) => line.trim().length > 0);
  return {
    ...(title ? { title } : {}),
    ...(hasBody ? { recommendation: section!.join("\n") } : {}),
  };
}

/** Looks only at the first non-empty lines and skips fenced examples. */
function councilIdOf(text: string): string | undefined {
  let fence: string | undefined;
  let seen = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if ((seen += 1) > HEADER_LINES) break;
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = undefined;
    } else if (marker) {
      fence = marker;
    } else {
      const id = COUNCIL_ID.exec(line)?.[1];
      if (id) return id;
    }
  }
  return undefined;
}

/** Workspace-relative candidate inside `scope`, or undefined. */
function scopedPath(rootReal: string, scope: string, raw: string): string | undefined {
  let candidate = raw.trim().replace(/\\/g, "/");
  if (isAbsolute(candidate)) candidate = relative(rootReal, candidate).split(sep).join("/");
  else if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) return undefined;
  else if (scope && !candidate.startsWith(`${scope}/`)) candidate = `${scope}/${candidate}`;
  const normalized = posix.normalize(candidate);
  if (normalized === ".." || normalized.startsWith("../") || isAbsolute(normalized)) return undefined;
  return !scope || normalized.startsWith(`${scope}/`) ? normalized : undefined;
}

function mediaPathsOf(rootReal: string, scope: string, text: string): string[] {
  const links = [...text.matchAll(MARKDOWN_LINK)].map((match) => {
    const target = (match[1] ?? match[2])!;
    try { return decodeURIComponent(target); } catch { return target; }
  });
  const claims = extractClaimedPaths(text);
  const found = new Set<string>();
  for (const raw of [...links, ...claims.declared, ...claims.mentioned]) {
    if (found.size >= MAX_MEDIA_PATHS) break;
    const path = scopedPath(rootReal, scope, raw);
    if (!path) continue;
    const kind = classifyAssetPath(path);
    if ((kind === "image" || kind === "video") && (containedFileSize(rootReal, path) ?? 0) > 0) {
      found.add(path);
    }
  }
  return [...found];
}

/**
 * Reads the decision document for one project scope. The slug is only matched
 * against the listed projects, never joined into a path as given.
 */
export function readCreativeLabDecision(
  root: string,
  projects: ReadonlyArray<{ id: string; path?: string }>,
  projectSlug?: string,
): CreativeLabDecision | undefined {
  const project = projectSlug
    ? projects.find((entry) => entry.id === projectSlug)
    : projects.length === 1 ? projects[0] : undefined;
  if (!project && (projectSlug || projects.length > 0)) return undefined;
  const rootReal = realpathOrUndefined(root);
  if (!rootReal) return undefined;
  const scope = project ? project.path || `projects/${project.id}` : "";
  const path = scope ? `${scope}/concepts.md` : "concepts.md";
  return readDecisionFile(rootReal, scope, path, project?.id);
}

/** Summarizes one decision document; `scope` limits the media it may reference. */
export function readDecisionFile(
  rootReal: string,
  scope: string,
  path: string,
  projectId?: string,
): CreativeLabDecision | undefined {
  return readDecisionRecord(rootReal, scope, path, projectId)?.decision;
}

export function readDecisionRecord(
  rootReal: string,
  scope: string,
  path: string,
  projectId?: string,
): DecisionRecord | undefined {
  const document = readDocument(rootReal, path);
  if (!document) return undefined;
  const { title, recommendation } = outline(document.text);
  const source = (recommendation ?? document.text).trim();
  const excerpt = cap(source, MAX_EXCERPT_CHARS);
  if (!excerpt) return undefined;
  const mediaPaths = mediaPathsOf(rootReal, scope, document.text);
  const decision: CreativeLabDecision = {
    ...(projectId ? { projectId } : {}),
    path,
    ...(title ? { title } : {}),
    updatedAt: document.updatedAt,
    excerpt,
    hasRecommendation: recommendation !== undefined,
    ...(document.truncated || source.length > MAX_EXCERPT_CHARS ? { truncated: true } : {}),
    ...(mediaPaths.length > 0 ? { mediaPaths } : {}),
  };
  const councilId = councilIdOf(document.text);
  return { decision, contentHash: document.contentHash, ...(councilId ? { councilId } : {}) };
}
