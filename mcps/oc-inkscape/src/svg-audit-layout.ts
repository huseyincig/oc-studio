/** Layout collision checks: leaders over text, labels spilling out of their pills and callout leaders crossing each other. */
import type { AuditSeverity, BoxRect, JsonObject, Point } from "./types.js";
import { findById, getEffectiveStyle, walkNodes, type SvgNode } from "./svg-xml.js";
import { tracePathSubpaths } from "./svg-path-bounds.js";
import { parseColor } from "./svg-color.js";
import { applyMatrix, invertMatrix, multiplyMatrix, transformRect, type Matrix } from "./svg-matrix.js";
import { capPoints, isPaintNone, leaderSegments, localName, matrixScale, parsePointList, type BoxRecord, type LeaderGeometry, type LeaderSegment } from "./svg-audit-records.js";

export interface WorkBudget {
  /** Consume `units` of work; false once the budget is exhausted. */
  spend: (units?: number) => boolean;
  /** Record that the check had to approximate or skip something. */
  incomplete: () => void;
}
export interface LayoutAuditContext {
  root: SvgNode;
  records: BoxRecord[];
  addIssue: (code: string, severity: AuditSeverity, message: string, elementId?: string, details?: JsonObject) => void;
  /** Blocking findings that rest on estimated text geometry are reported as warnings. */
  downgradeEstimated: boolean;
}
type Leader = LeaderGeometry & { record: BoxRecord };
const COVER_TAGS = new Set(["rect", "circle", "ellipse", "polygon", "path"]);
const OPAQUE_ALPHA = 0.95, FAINT_ALPHA = 0.25, COVER_SAMPLES = 16, ENDPOINT_TOLERANCE = 1.5, MAX_SEGMENT_CHECKS = 200_000, MAX_CROSSING_FINDINGS = 8;
/** Widest stroke, relative to the font size, still read as an underline or strikethrough. */
const MAX_RULE_WIDTH = 0.25;

export function intersection(a: BoxRect, b: BoxRect): BoxRect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}
export function coversMost(shape: BoxRect, textBox: BoxRect): boolean {
  const cx = textBox.x + textBox.width / 2, cy = textBox.y + textBox.height / 2;
  if (cx >= shape.x && cx <= shape.x + shape.width && cy >= shape.y && cy <= shape.y + shape.height) return true;
  const overlap = intersection(shape, textBox);
  return !!overlap && overlap.width * overlap.height >= textBox.width * textBox.height * 0.5;
}
/** Liang-Barsky: parameter range of the segment inside the rect (boundaries included), or null. */
function clipSegment(a: Point, b: Point, rect: BoxRect): [number, number] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  const clips: Array<[number, number]> = [[-dx, a.x - rect.x], [dx, rect.x + rect.width - a.x], [-dy, a.y - rect.y], [dy, rect.y + rect.height - a.y]];
  for (const [p, q] of clips) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}
function safeInverse(matrix: Matrix): Matrix | undefined { try { return invertMatrix(matrix); } catch { return undefined; } }
const isRotated = (matrix: Matrix): boolean => Math.abs(matrix.b) > 1e-9 || Math.abs(matrix.c) > 1e-9;
const grown = (box: BoxRect, by: number): BoxRect => ({ x: box.x - by, y: box.y - by, width: box.width + by * 2, height: box.height + by * 2 });

/** Lowest alpha the paint can have; 0 when it cannot be proven (patterns, broken references). */
function paintAlpha(root: SvgNode, value: string): number {
  const direct = parseColor(value);
  if (direct) return direct.a;
  let id = value.match(/url\(\s*['"]?#([^)'"\s]+)/)?.[1];
  const seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id);
    const def = findById(root, id);
    if (!def || !/gradient$/i.test(localName(def.name))) return 0;
    const alphas: number[] = [];
    walkNodes(def, (node) => {
      if (node.type !== "element" || localName(node.name) !== "stop") return;
      const opacity = Number.parseFloat(getEffectiveStyle(node, "stop-opacity") ?? "1");
      alphas.push((parseColor(getEffectiveStyle(node, "stop-color") ?? "#000000")?.a ?? 0) * (Number.isFinite(opacity) ? opacity : 1));
    });
    if (alphas.length) return Math.min(...alphas);
    id = (def.attrs.href ?? def.attrs["xlink:href"])?.replace(/^#/, "");
  }
  return 0;
}
/** Point-in-fill across all subpaths, honouring the nonzero (default) and evenodd rules. */
function insidePolygons(point: Point, polygons: Point[][], evenOdd: boolean): boolean {
  let winding = 0, crossings = 0;
  for (const polygon of polygons) for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
      crossings += 1;
      winding += b.y > a.y ? 1 : -1;
    }
  }
  return evenOdd ? crossings % 2 === 1 : winding !== 0;
}
interface Containment { contains: (point: Point) => boolean; cost: number; capped: boolean }
/** A point-in-filled-shape test in root coordinates. */
function containment(record: BoxRecord): Containment | null {
  const inverse = safeInverse(record.matrix), box = record.localBox;
  if (!inverse || !(box.width > 0 && box.height > 0)) return null;
  let local: (p: Point) => boolean, cost = 1, capped = false;
  const inBox = (p: Point): boolean => p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
  if (record.tag === "rect") {
    const raw = (key: string, other: string): number => Number.parseFloat(record.node.attrs[key] ?? record.node.attrs[other] ?? "") || 0;
    const rx = Math.min(raw("rx", "ry"), box.width / 2), ry = Math.min(raw("ry", "rx"), box.height / 2);
    local = (p) => {
      if (!inBox(p)) return false;
      const dx = Math.max(box.x + rx - p.x, p.x - (box.x + box.width - rx), 0), dy = Math.max(box.y + ry - p.y, p.y - (box.y + box.height - ry), 0);
      return !(dx > 0 && dy > 0) || (dx / rx) ** 2 + (dy / ry) ** 2 <= 1;
    };
  } else if (record.tag === "circle" || record.tag === "ellipse") {
    local = (p) => ((p.x - box.x) / (box.width / 2) - 1) ** 2 + ((p.y - box.y) / (box.height / 2) - 1) ** 2 <= 1;
  } else {
    const raw = record.tag === "polygon" ? [parsePointList(record.node.attrs.points)] : tracePathSubpaths(record.node.attrs.d ?? "").map((subpath) => subpath.points);
    const limited = capPoints(raw), evenOdd = record.fillRule === "evenodd";
    capped = limited.capped;
    cost = Math.max(1, limited.runs.reduce((sum, run) => sum + run.length, 0));
    local = (p) => insidePolygons(p, limited.runs, evenOdd);
  }
  return { contains: (point) => local(applyMatrix(inverse, point)), cost, capped };
}

/** Text and stroke measures expressed in the space the two are compared in (root, or text-local when rotated). */
interface TextFrame { box: BoxRect; fontSize: number; strokeWidth: number }
/**
 * Judge the whole stroke: underlines, strikethroughs and highlighter strokes stay inside the label's
 * horizontal span. Returns "exempt", "ambiguous" (warn only) or null for a leader crossing the label.
 */
function decorativeStroke(shape: Leader, points: Point[], frame: TextFrame, behind: boolean): "exempt" | "ambiguous" | null {
  if (shape.closed || !points.length) return null;
  const { box, fontSize, strokeWidth } = frame, xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const left = xs.reduce((a, b) => Math.min(a, b)), right = xs.reduce((a, b) => Math.max(a, b));
  const top = ys.reduce((a, b) => Math.min(a, b)), bottom = ys.reduce((a, b) => Math.max(a, b));
  const width = right - left, height = bottom - top, depth = (top - box.y) / box.height, pad = Math.max(4, box.height * 0.2);
  const within = (sidePad: number): boolean => left >= box.x - sidePad && right <= box.x + box.width + sidePad;
  const floor = box.y + box.height + box.height * 0.35;
  if (strokeWidth <= fontSize * MAX_RULE_WIDTH) {
    // Underline band: may be curved or hand drawn.
    if (depth >= 0.78 && bottom <= floor && width >= height * 2 && within(Math.max(4, box.height * 0.35))) return "exempt";
    // Strikethrough: one straight horizontal segment.
    if (shape.segments.length === 1 && height <= Math.max(1, width * 0.02) && depth >= 0.3 && bottom <= floor && within(pad)) return "exempt";
  }
  if (!behind || !within(pad) || width < height * 2 || top < box.y - pad || bottom > box.y + box.height + pad) return null;
  return height <= fontSize * MAX_RULE_WIDTH ? "exempt" : "ambiguous";
}

export function auditTextLeaders(context: LayoutAuditContext, texts: BoxRecord[], leaders: Leader[], budget: WorkBudget): void {
  const { root, records, addIssue, downgradeEstimated } = context;
  if (!leaders.length) return;
  const covers = records.filter((record) => !record.hidden && !record.clipped && COVER_TAGS.has(record.tag)
    && !isPaintNone(record.fill) && paintAlpha(root, record.fill) * record.fillOpacity * record.effectiveOpacity >= OPAQUE_ALPHA);
  const tests = new Map<BoxRecord, Containment | null>();
  /** True when the union of opaque covers between the leader and the text hides the whole overlap. */
  const covered = (segment: LeaderSegment, [t0, t1]: [number, number], after: number, before: number): boolean => {
    const at = (t: number): Point => ({ x: segment.a.x + (segment.b.x - segment.a.x) * t, y: segment.a.y + (segment.b.y - segment.a.y) * t });
    const from = at(t0), to = at(t1);
    const bounds: BoxRect = { x: Math.min(from.x, to.x) - 0.01, y: Math.min(from.y, to.y) - 0.01, width: Math.abs(to.x - from.x) + 0.02, height: Math.abs(to.y - from.y) + 0.02 };
    const near: Containment[] = [];
    for (const cover of covers) {
      if (cover.order <= after || cover.order >= before) continue;
      if (!budget.spend()) return false;
      if (!intersection(cover.box, bounds)) continue;
      if (!tests.has(cover)) tests.set(cover, containment(cover));
      const test = tests.get(cover);
      if (!test) continue;
      if (test.capped) budget.incomplete();
      near.push(test);
    }
    if (!near.length) return false;
    for (let i = 0; i <= COVER_SAMPLES; i += 1) {
      const point = at(t0 + ((t1 - t0) * i) / COVER_SAMPLES);
      if (!near.some((test) => budget.spend(test.cost) && test.contains(point))) return false;
    }
    return true;
  };
  for (const text of texts) {
    // Rotated/skewed text (e.g. a slanted dimension label) must be tested in text-local
    // coordinates: its root-space AABB would falsely catch the very line the label sits beside.
    const inverse = isRotated(text.matrix) ? safeInverse(text.matrix) : undefined, box = inverse ? text.localBox : text.box;
    const textScale = matrixScale(text.matrix) || 1, textArea = text.box.width * text.box.height;
    const estimated = text.real ? !!inverse && text.estimated : true;
    for (const shape of leaders) {
      if (!budget.spend()) return;
      const { record } = shape;
      // Filled outlines behind the text (cards, pills) are backdrops, not leaders crossing it.
      if (shape.closedFilled && (record.box.width * record.box.height > textArea * 3 || (record.order < text.order && coversMost(record.box, text.box)))) continue;
      const alpha = record.effectiveOpacity * record.strokeOpacity;
      if (alpha === 0) continue;
      const rootWidth = Math.max(0, record.strokeWidth) * (record.nonScalingStroke ? 1 : matrixScale(record.matrix));
      // Cheap rejection on the leader's own bounds before touching its segments.
      if (!intersection(grown(record.box, rootWidth / 2 + 0.01), grown(text.box, rootWidth / 2))) continue;
      if (shape.capped) budget.incomplete();
      const frame: TextFrame = { box, fontSize: inverse ? text.fontSize : text.fontSize * textScale, strokeWidth: inverse ? rootWidth / textScale : rootWidth };
      const target = grown(box, frame.strokeWidth / 2);
      const inTextSpace = (p: Point): Point => (inverse ? applyMatrix(inverse, p) : p);
      let decoration: ReturnType<typeof decorativeStroke> | undefined;
      const hit = shape.segments.some((segment) => {
        if (!budget.spend()) return false;
        const range = clipSegment(inTextSpace(segment.a), inTextSpace(segment.b), target);
        if (!range) return false;
        if (decoration === undefined) {
          const points = shape.segments.flatMap((s, i) => (i ? [inTextSpace(s.b)] : [inTextSpace(s.a), inTextSpace(s.b)]));
          budget.spend(points.length);
          decoration = decorativeStroke(shape, points, frame, record.order < text.order);
        }
        return decoration !== "exempt" && !covered(segment, range, record.order, text.order);
      });
      if (!hit) continue;
      const textName = text.id ?? `text "${text.text.slice(0, 24)}"`, shapeName = record.id ?? `<${record.tag}>`;
      const soft = alpha < FAINT_ALPHA || decoration === "ambiguous" || (downgradeEstimated && estimated);
      addIssue("text_leader_overlap", soft ? "warning" : "error",
        `Leader/shape "${shapeName}" crosses text "${textName}" ("${text.text.slice(0, 24)}"); move the leader or the text so the stroke does not cross the text box`,
        text.id ?? record.id,
        { pair: [text.id ?? null, record.id ?? null], textId: text.id ?? null, leaderId: record.id ?? null, shape: record.tag, text: text.text.slice(0, 40) });
    }
  }
}

export function auditTextContainers(context: LayoutAuditContext, texts: BoxRecord[], budget: WorkBudget): void {
  const { records, addIssue, downgradeEstimated } = context;
  const shapes = records.filter((record) => {
    if (record.hidden || record.background || record.effectiveOpacity === 0) return false;
    const filled = !isPaintNone(record.fill) && record.fillOpacity > 0;
    if (record.tag === "rect") return filled || (!isPaintNone(record.stroke) && record.strokeWidth > 0 && record.strokeOpacity > 0);
    return record.tag === "path" && filled && leaderSegments(record).closed;
  });
  for (const text of texts) {
    if (text.flowed) continue;
    const inverse = isRotated(text.matrix) ? safeInverse(text.matrix) : undefined, box = inverse ? text.localBox : text.box;
    const estimated = text.real ? !!inverse && text.estimated : true;
    let container: { record: BoxRecord; box: BoxRect } | undefined;
    for (const record of shapes) {
      if (record.order >= text.order) break;
      if (!budget.spend()) return;
      const outline = inverse ? transformRect(record.localBox, multiplyMatrix(inverse, record.matrix)) : record.box;
      const compact = outline.width * outline.height <= box.width * box.height * 15 && outline.height <= box.height * 4
        // Highlighter stripes and accent bars are too thin to be holding the label.
        && outline.height >= box.height * 0.75 && outline.width >= box.width * 0.5;
      // Records are in paint order, so the last match is the surface directly under the text.
      if (compact && coversMost(outline, box)) container = { record, box: outline };
    }
    if (!container) continue;
    const outer = container.box, clearance = {
      left: box.x - outer.x, right: outer.x + outer.width - (box.x + box.width),
      top: box.y - outer.y, bottom: outer.y + outer.height - (box.y + box.height),
    };
    const overflows = Object.entries(clearance).some(([side, value]) => -value > Math.min(2, (side === "left" || side === "right" ? outer.width : outer.height) * 0.04));
    if (!overflows && Object.values(clearance).every((value) => value >= 2)) continue;
    const containerName = container.record.id ?? `<${container.record.tag}>`;
    addIssue("text_container_overflow", overflows && !(downgradeEstimated && estimated) ? "error" : "warning",
      `Text "${text.text.slice(0, 40)}" ${overflows ? "overflows" : "has less than 2px padding inside"} its container "${containerName}"; widen the container, shorten the text or reduce its size`,
      text.id ?? container.record.id, { textId: text.id ?? null, containerId: container.record.id ?? null, clearance });
  }
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const side = (a: Point, b: Point, p: Point): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
/** Intersection point when both segments pass strictly through each other. */
function properCrossing(s: LeaderSegment, t: LeaderSegment): Point | null {
  const d1 = side(s.a, s.b, t.a), d2 = side(s.a, s.b, t.b), d3 = side(t.a, t.b, s.a), d4 = side(t.a, t.b, s.b);
  if (!(d1 * d2 < -1e-9 && d3 * d4 < -1e-9)) return null;
  const k = d3 / (d3 - d4);
  return { x: s.a.x + (s.b.x - s.a.x) * k, y: s.a.y + (s.b.y - s.a.y) * k };
}
/** Callouts are tagged by `create_callout`, marker-ended, or end next to a label; hatching and grids are not. */
function isCallout(leader: Leader, texts: BoxRecord[], budget: WorkBudget): boolean {
  const { record } = leader;
  for (let node: SvgNode | null = record.node; node; node = node.parent) if (node.attrs["inkscape:label"] === "callout") return true;
  for (let node: SvgNode | null = record.node; node; node = node.parent) {
    if (["marker", "marker-start", "marker-end"].some((prop) => (getEffectiveStyle(node!, prop) ?? "none") !== "none")) return true;
  }
  return texts.some((text) => budget.spend() && leader.ends.some((end) => {
    const dx = Math.max(text.box.x - end.x, 0, end.x - text.box.x - text.box.width), dy = Math.max(text.box.y - end.y, 0, end.y - text.box.y - text.box.height);
    return Math.hypot(dx, dy) <= Math.max(16, text.fontSize * matrixScale(text.matrix) * 1.5);
  }));
}
export function auditLeaderCrossings(context: LayoutAuditContext, leaders: Leader[], texts: BoxRecord[], pairs: WorkBudget, segments: WorkBudget): void {
  const open = leaders.filter((leader) => !leader.closed && isCallout(leader, texts, pairs));
  let found = 0;
  const summarize = (): void => {
    const additional = found - MAX_CROSSING_FINDINGS;
    if (additional > 0) context.addIssue("leader_leader_crossing", "warning", `${additional} more leader crossings not listed individually`, undefined, { additional });
  };
  for (let i = 0; i < open.length; i += 1) for (let j = i + 1; j < open.length; j += 1) {
    if (!pairs.spend()) return summarize();
    const a = open[i], b = open[j], ends = [...a.ends, ...b.ends];
    if (a.ends.some((p) => b.ends.some((q) => distance(p, q) <= ENDPOINT_TOLERANCE))) continue;
    if (!intersection(grown(a.record.box, 0.01), grown(b.record.box, 0.01))) continue;
    let point: Point | null = null;
    search: for (const s of a.segments) for (const t of b.segments) {
      if (!segments.spend()) return summarize();
      const candidate = properCrossing(s, t);
      if (candidate && ends.every((end) => distance(end, candidate) > ENDPOINT_TOLERANCE)) { point = candidate; break search; }
    }
    if (!point || (found += 1) > MAX_CROSSING_FINDINGS) continue;
    context.addIssue("leader_leader_crossing", "warning",
      `Leaders "${a.record.id ?? `<${a.record.tag}>`}" and "${b.record.id ?? `<${b.record.tag}>`}" cross each other; reorder the labels or reroute one leader`,
      a.record.id ?? b.record.id, { pair: [a.record.id ?? null, b.record.id ?? null], point: { x: point.x, y: point.y } });
  }
  summarize();
}
export const CROSSING_SEGMENT_BUDGET = MAX_SEGMENT_CHECKS;

export function collectLeaders(records: BoxRecord[]): Leader[] {
  return records.flatMap((record) => {
    if (record.hidden || record.background || !(record.tag === "line" || record.tag === "polyline" || record.tag === "path")) return [];
    if (isPaintNone(record.stroke) || !(record.strokeWidth > 0) || record.opacity === 0 || record.strokeOpacity === 0) return [];
    const geometry = leaderSegments(record);
    return geometry.segments.length ? [{ record, ...geometry }] : [];
  });
}
