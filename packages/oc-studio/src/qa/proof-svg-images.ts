/** The raster behind an SVG `<image>`: where it comes from and its pixel size. */
import { lstatSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { resolveWorkspacePath } from "../path-containment.js";
import { readPrintMeta } from "./proof-meta.js";
import { pngChunks } from "./proof-png.js";

const MAX_LINKED_BYTES = 64 * 1024 * 1024;
const MAX_LINKED_FILES = 64;
const MAX_LINKED_TOTAL = 128 * 1024 * 1024;

export interface ImageSource {
  info: Record<string, unknown>;
  size?: { width: number; height: number };
}

/** Header only for PNG, so embedded profiles are never inflated here. */
function sizeOf(bytes: Buffer): ImageSource["size"] {
  for (const { type, data } of pngChunks(bytes)) {
    return type === "IHDR" && data.length >= 8 ? { width: data.readUInt32BE(0), height: data.readUInt32BE(4) } : undefined;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  const meta = readPrintMeta(bytes);
  return meta?.width && meta.height ? { width: meta.width, height: meta.height } : undefined;
}

const sized = (info: ImageSource["info"], bytes: Buffer): ImageSource => {
  const size = sizeOf(bytes);
  return size?.width && size.height ? { info, size } : { info };
};

/** Links are only followed inside the workspace, once per file and within a total budget. */
export function createImageReader(svgPath: string, workspaceRoot: string): {
  read: (href: string) => ImageSource;
  limited: () => boolean;
} {
  const cache = new Map<string, ImageSource>();
  let total = 0;
  let limited = false;
  const linked = (href: string): ImageSource => {
    let path = href;
    try {
      path = decodeURIComponent(href.replace(/^file:(?:\/\/)?/i, ""));
    } catch {
      // A literal percent sign: use the text as written.
    }
    const wanted = relative(resolve(workspaceRoot), resolve(dirname(svgPath), path));
    const target = resolveWorkspacePath(workspaceRoot, wanted);
    if (target === undefined) return { info: { source: "outside-workspace" } };
    const known = cache.get(target);
    if (known) return known;
    const stat = lstatSync(target, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > MAX_LINKED_BYTES) return { info: { source: "linked-unavailable" } };
    if (cache.size >= MAX_LINKED_FILES || total + stat.size > MAX_LINKED_TOTAL) {
      limited = true;
      return { info: { source: "linked-skipped" } };
    }
    total += stat.size;
    const found = sized({ source: "linked", bytes: stat.size }, readFileSync(target));
    cache.set(target, found);
    return found;
  };
  return {
    read: (href) => {
      if (href.startsWith("data:")) {
        const comma = href.indexOf(",");
        const base64 = href.slice(0, comma).endsWith(";base64");
        const bytes = Buffer.from(href.slice(comma + 1), base64 ? "base64" : "latin1");
        const mediaType = href.slice(5, Math.max(5, href.indexOf(";")));
        return sized({ source: "embedded", bytes: bytes.length, mediaType }, bytes);
      }
      if (/^(?!file:)[a-z][a-z0-9+.-]+:|^\/\//i.test(href)) return { info: { source: "remote" } };
      return linked(href);
    },
    limited: () => limited,
  };
}
