/** Representation-independent geometry digest used to verify that a path operation really changed artwork. */
import { multiplyMatrix, parseTransform } from "./svg-matrix.js";
import { sameOutline } from "./svg-outline.js";
import { parseSvg, type SvgNode } from "./svg-xml.js";

const SKIPPED = new Set(["defs", "metadata", "namedview", "title", "desc", "style"]);
const SHAPE_ATTRS: Record<string, string[]> = {
  path: ["d"], rect: ["x", "y", "width", "height", "rx", "ry"], circle: ["cx", "cy", "r"], ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"], polyline: ["points"], polygon: ["points"], text: ["x", "y"], image: ["x", "y", "width", "height"], use: ["x", "y", "href", "xlink:href"],
};
const PARAM_COUNT: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const NUMBER = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;

const round = (value: number): number => Math.round(value * 1000) / 1000 || 0;
const roundAll = (text: string): string => text.replace(NUMBER, (match) => String(round(Number(match))));

/** Rewrite path data to absolute M/L/C/Q/A/Z so that syntax-only rewrites compare equal. */
function canonicalPath(d: string): string {
  const tokens = d.match(new RegExp(`[A-Za-z]|${NUMBER.source}`, "g")) ?? [], out: string[] = [];
  let index = 0, command = "", x = 0, y = 0, startX = 0, startY = 0, cubic: number[] | null = null, quad: number[] | null = null;
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index])) command = tokens[index++];
    const code = command.toUpperCase(), count = PARAM_COUNT[code];
    if (count === undefined) return d.trim();
    if (code === "Z") { out.push("Z"); x = startX; y = startY; cubic = quad = null; command = ""; continue; }
    const values = tokens.slice(index, index + count).map(Number);
    if (values.length < count || !values.every(Number.isFinite)) return d.trim();
    index += count;
    const dx = command === code ? 0 : x, dy = command === code ? 0 : y;
    const points = values.map((value, i) => value + (i % 2 === 0 ? dx : dy));
    let segment = code, params = points, nextCubic: number[] | null = null, nextQuad: number[] | null = null;
    if (code === "H") { segment = "L"; params = [values[0] + dx, y]; }
    else if (code === "V") { segment = "L"; params = [x, values[0] + dy]; }
    else if (code === "A") params = [...values.slice(0, 5), values[5] + dx, values[6] + dy];
    else if (code === "S") { segment = "C"; params = [cubic ? 2 * x - cubic[0] : x, cubic ? 2 * y - cubic[1] : y, ...points]; }
    else if (code === "T") { segment = "Q"; params = [quad ? 2 * x - quad[0] : x, quad ? 2 * y - quad[1] : y, ...points]; }
    if (segment === "C") nextCubic = params.slice(2, 4);
    if (segment === "Q") nextQuad = params.slice(0, 2);
    out.push(`${segment}${params.map(round).join(",")}`);
    [x, y] = params.slice(-2);
    cubic = nextCubic; quad = nextQuad;
    if (code === "M") { startX = x; startY = y; command = command === "m" ? "l" : "L"; }
  }
  return out.join(" ");
}

function primitiveAsPath(tag: string, attrs: Record<string, string>): string | null {
  if (tag === "polygon" || tag === "polyline") return `M ${attrs.points ?? ""}${tag === "polygon" ? " Z" : ""}`;
  const num = (key: string): number => Number.parseFloat(attrs[key] ?? "") || 0;
  if (tag === "line") return `M ${num("x1")} ${num("y1")} L ${num("x2")} ${num("y2")}`;
  const ring = (cx: number, cy: number, rx: number, ry: number): string => `M ${cx + rx} ${cy} A ${rx} ${ry} 0 0 1 ${cx - rx} ${cy} A ${rx} ${ry} 0 0 1 ${cx + rx} ${cy} Z`;
  if (tag === "circle") return ring(num("cx"), num("cy"), num("r"), num("r"));
  if (tag === "ellipse") return ring(num("cx"), num("cy"), num("rx"), num("ry"));
  if (tag !== "rect") return null;
  const x = num("x"), y = num("y"), w = num("width"), h = num("height");
  const rx = Math.min(num("rx") || num("ry"), w / 2), ry = Math.min(num("ry") || num("rx"), h / 2);
  if (!rx || !ry) return `M ${x} ${y} h ${w} v ${h} h ${-w} Z`;
  const arc = (toX: number, toY: number): string => `A ${rx} ${ry} 0 0 1 ${toX} ${toY}`;
  return `M ${x + rx} ${y} H ${x + w - rx} ${arc(x + w, y + ry)} V ${y + h - ry} ${arc(x + w - rx, y + h)} H ${x + rx} ${arc(x, y + h - ry)} V ${y + ry} ${arc(x + rx, y)} Z`;
}

const isCurvedPrimitive = (tag: string, attrs: Record<string, string>): boolean => tag === "circle" || tag === "ellipse" || (tag === "rect" && Boolean(Number.parseFloat(attrs.rx ?? "") || Number.parseFloat(attrs.ry ?? "")));

/** `exact` covers the whole element; `outline` is kept for paths so curved conversions can be compared tolerantly. */
interface Entry { exact: string; placement: string; outline?: string; curved?: boolean; }

function sameEntry(a: Entry, b: Entry | undefined): boolean {
  if (!b) return false;
  if (a.exact === b.exact) return true;
  return Boolean(a.curved || b.curved) && a.placement === b.placement && a.outline !== undefined && b.outline !== undefined && sameOutline(a.outline, b.outline);
}

const textOf = (node: SvgNode): string => node.type === "text" ? node.text : node.children.map(textOf).join("");

/** Geometry verdict for a path operation, with a note whenever a rewritten file cannot be trusted by hash alone. */
export function comparePathOpGeometry(before: string, after: string, shapesAsPaths: boolean, fileChanged: boolean): { geometryChanged: boolean; warning?: string } {
  if (!fileChanged) return { geometryChanged: false };
  const previous = geometryDigest(before, shapesAsPaths), next = geometryDigest(after, shapesAsPaths);
  if (previous === null || next === null) return { geometryChanged: false, warning: "The file was rewritten but its geometry could not be compared. Inspect the result visually (doc_render_preview)." };
  if (previous.length !== next.length || !previous.every((entry, i) => sameEntry(entry, next[i]))) return { geometryChanged: true };
  return { geometryChanged: false, warning: "The file was rewritten but no geometry change was detected; the operation may have been a no-op. Inspect the result visually (doc_render_preview)." };
}

/**
 * Digest page size plus every drawable element's geometry and effective transform; `null` when unparseable.
 * `shapesAsPaths` ignores the object-to-path conversion that precedes boolean operations.
 */
function geometryDigest(svgXml: string, shapesAsPaths: boolean): Entry[] | null {
  let root: SvgNode;
  try { root = parseSvg(svgXml); } catch { return null; }
  const entries: Entry[] = [{ exact: ["viewBox", "width", "height"].map((key) => roundAll(root.attrs[key] ?? "")).join("|"), placement: "" }];
  const visit = (node: SvgNode, parent: ReturnType<typeof parseTransform>): void => {
    if (node.type !== "element") return;
    let tag = node.name.split(":").pop() ?? node.name;
    if (SKIPPED.has(tag)) return;
    const matrix = multiplyMatrix(parent, parseTransform(node.attrs.transform));
    if (SHAPE_ATTRS[tag]) {
      let attrs = node.attrs;
      const curved = shapesAsPaths && isCurvedPrimitive(tag, attrs);
      const converted = shapesAsPaths ? primitiveAsPath(tag, attrs) : null;
      if (converted !== null) { tag = "path"; attrs = { d: converted }; }
      const values = SHAPE_ATTRS[tag].map((key) => key === "d" ? canonicalPath(attrs.d ?? "") : roundAll(attrs[key] ?? ""));
      const placement = Object.values(matrix).map(round).join(",");
      entries.push({ exact: [tag, ...values, placement, tag === "text" ? textOf(node) : ""].join("|"), placement, ...(tag === "path" ? { outline: values[0], curved } : {}) });
    }
    for (const child of node.children) visit(child, matrix);
  };
  visit(root, parseTransform(undefined));
  return entries;
}
