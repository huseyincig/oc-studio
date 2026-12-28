/** Bounded structural checks for documents and layered masters. Nothing is rendered. */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { blocker, warning } from "./qa-media.js";
import type { QaFinding } from "./qa-types.js";

const PDF_HEAD_BYTES = 64 * 1024;
const PDF_TAIL_BYTES = 2 * 1024;
const MAX_SVG_BYTES = 8 * 1024 * 1024;
/** End-of-central-directory record plus the longest possible comment. */
const ZIP_TAIL_BYTES = 22 + 0xffff;
const MAX_ZIP_DIRECTORY_BYTES = 4 * 1024 * 1024;
const XCF_HEADER_BYTES = 26;

type Read = (position: number, length: number) => Buffer;
/** undefined: the file is too large to inspect. */
type Inspect = (read: Read, size: number) => boolean | undefined;

const pdf: Inspect = (read, size) => {
  const head = read(0, PDF_HEAD_BYTES).toString("latin1");
  const tail = read(Math.max(0, size - PDF_TAIL_BYTES), PDF_TAIL_BYTES).toString("latin1");
  return head.startsWith("%PDF-") && /(?<!\d)\d{1,10}\s{1,16}\d{1,5}\s{1,16}obj\b/.test(head) && tail.includes("startxref") && tail.includes("%%EOF");
};

// Every alternative also matches at end of input, so hostile markup cannot cause backtracking.
const SVG_NOISE = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<!DOCTYPE[^[>]*(?:\[[^\]]*\]?)?[^>]*>?/g;
const SVG_TAG = /<(\/?)(?:[\w-]+:)?svg(?=[\s/>]|$)(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^"'<>])*(>?)/g;

const svg: Inspect = (read, size) => {
  if (size > MAX_SVG_BYTES) return undefined;
  const markup = read(0, size).toString("utf8").replace(/^\uFEFF/, "").replace(SVG_NOISE, "").trim();
  let depth = 0;
  let closedAt = -1;
  for (const tag of markup.matchAll(SVG_TAG)) {
    const [text, closing, end] = tag;
    // The root must come first and nothing may follow its end.
    if (!end || closedAt >= 0 || (depth === 0 && tag.index !== 0)) return false;
    if (closing) depth -= 1;
    else if (!text.endsWith("/>")) depth += 1;
    if (depth < 0) return false;
    if (depth === 0) closedAt = tag.index + text.length;
  }
  return closedAt === markup.length && closedAt > 0;
};

const kra: Inspect = (read, size) => {
  if (read(0, 4).toString("latin1") !== "PK\x03\x04") return false;
  const start = Math.max(0, size - ZIP_TAIL_BYTES);
  const tail = read(start, ZIP_TAIL_BYTES);
  const at = tail.lastIndexOf("PK\x05\x06", tail.length - 22, "latin1");
  if (at < 0 || at + 22 + tail.readUInt16LE(at + 20) !== tail.length) return false;
  const length = tail.readUInt32LE(at + 12);
  const offset = tail.readUInt32LE(at + 16);
  // ZIP64 keeps the real values elsewhere; Krita stores `mimetype` as the first entry.
  if (offset === 0xffffffff || length === 0xffffffff || length > MAX_ZIP_DIRECTORY_BYTES) {
    return read(30, 8).toString("latin1") === "mimetype";
  }
  if (offset + length > start + at) return false;
  const directory = read(offset, length);
  let found = false;
  let entry = 0;
  while (entry + 46 <= directory.length && directory.readUInt32LE(entry) === 0x02014b50) {
    const nameLength = directory.readUInt16LE(entry + 28);
    const name = directory.toString("utf8", entry + 46, entry + 46 + nameLength);
    found ||= name === "maindoc.xml" || name === "mimetype";
    entry += 46 + nameLength + directory.readUInt16LE(entry + 30) + directory.readUInt16LE(entry + 32);
  }
  return found && entry === directory.length;
};

const xcf: Inspect = (read) => {
  const header = read(0, XCF_HEADER_BYTES);
  return header.length === XCF_HEADER_BYTES
    && /^gimp xcf (?:file|v\d{3})\0$/.test(header.toString("latin1", 0, 14))
    && header.readUInt32BE(14) > 0 && header.readUInt32BE(18) > 0 && header.readUInt32BE(22) <= 2;
};

const CONTAINERS = new Map<string, Inspect>(Object.entries({ pdf, svg, kra, xcf }));

const inspectorOf = (path: string): Inspect | undefined =>
  CONTAINERS.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase());

export const isContainer = (path: string): boolean => inspectorOf(path) !== undefined;

function inspect(absPath: string, check: Inspect): boolean | undefined {
  const fd = openSync(absPath, "r");
  try {
    const { size } = fstatSync(fd);
    const read: Read = (position, length) => {
      const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - position)));
      let filled = 0;
      let got = 0;
      do {
        got = readSync(fd, buffer, filled, buffer.length - filled, position + filled);
        filled += got;
      } while (got > 0 && filled < buffer.length);
      return buffer.subarray(0, filled);
    };
    return check(read, size);
  } finally {
    closeSync(fd);
  }
}

/** A sound container is still unverified: a signature is not a visual render. */
export function checkContainer(absPath: string, path: string): { findings: QaFinding[]; incomplete: boolean } {
  let sound: boolean | undefined;
  try {
    sound = inspect(absPath, inspectorOf(path)!);
  } catch {
    return { findings: [blocker(path, "unreadable", "File could not be read.")], incomplete: false };
  }
  if (sound === false) {
    const message = "The file structure is corrupt or truncated.";
    return { findings: [blocker(path, "corrupt-container", message)], incomplete: false };
  }
  const note = sound
    ? warning(path, "container-only", "Container signature checked, not rendered; review the content visually.")
    : warning(path, "too-large", "File is too large for the container check; it was not analyzed.");
  return { findings: [note], incomplete: true };
}
