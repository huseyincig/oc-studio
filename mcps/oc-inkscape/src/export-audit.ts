/** Audit of one exported SVG: live Inkscape geometry when available, scoped to what the export renders. */
import type { BoundingBox, BoxRect, CanvasPresetName, ExportFormat, InkscapeBinary } from "./types.js";
import { queryAllGeometry, type ExportSpec, type InkscapeRunOptions } from "./inkscape-runner.js";
import type { ExportAudit } from "./export-audit-receipt.js";
import { analyticalBoxes } from "./svg-boxes.js";
import { listPages } from "./svg-pages.js";
import { auditSvgDocument, type AuditSvgOptions } from "./svg-audit.js";
import { findById, getCanvasMetrics, walkNodes, type SvgNode } from "./svg-xml.js";

/** The canvas preset with exactly these dimensions, if any. */
export function inferPreset(width: number, height: number): CanvasPresetName | undefined {
  const entries: Array<[CanvasPresetName, number, number]> = [["ig_post_4x5", 1080, 1350], ["ig_square_1x1", 1080, 1080], ["ig_story_9x16", 1080, 1920], ["facebook_feed_ad", 1200, 628], ["youtube_thumb", 1280, 720], ["a4_portrait", 794, 1123], ["a4_landscape", 1123, 794], ["hd_16x9", 1920, 1080]];
  return entries.find(([, w, h]) => w === width && h === height)?.[0];
}
type Scope = NonNullable<AuditSvgOptions["scope"]>;
function parseAreaString(value: string): BoxRect | undefined {
  const [x0, y0, x1, y1, ...rest] = value.split(":").map(Number);
  return !rest.length && [x0, y0, x1, y1].every(Number.isFinite) && x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : undefined;
}
/** What the export leaves out; undefined when the whole document is delivered. */
function exportScope(root: SvgNode, format: ExportFormat, spec: ExportSpec, boxes: Record<string, { user: BoxRect }>): Scope | undefined {
  if (spec.exportId && spec.exportIdOnly === true) return { subtreeId: spec.exportId };
  // SVG output keeps every object regardless of the export area or page.
  if (format === "svg" || format === "plain-svg") return undefined;
  if (typeof spec.page === "number") {
    const page = listPages(root)[spec.page - 1];
    if (page) return { area: page };
  }
  if (spec.area === "page") {
    const metrics = getCanvasMetrics(root);
    return { area: { x: metrics.viewBoxX, y: metrics.viewBoxY, width: metrics.viewBoxWidth, height: metrics.viewBoxHeight } };
  }
  if (spec.area && typeof spec.area === "object") return { area: spec.area };
  if (typeof spec.area === "string") { const area = parseAreaString(spec.area); return area ? { area } : undefined; }
  const target = spec.area === undefined && spec.exportId ? boxes[spec.exportId] : undefined;
  return target ? { area: target.user } : undefined;
}
export interface AuditExportOptions {
  binary: InkscapeBinary | null; root: SvgNode; svgXml: string; svgPath: string; format: ExportFormat; spec: ExportSpec; run: InkscapeRunOptions;
}
/** Best effort: an audit failure must not cost the user the export. */
export async function auditExport(options: AuditExportOptions): Promise<ExportAudit | undefined> {
  const { binary, root, svgXml, svgPath, format, spec, run } = options;
  try {
    const metrics = getCanvasMetrics(root), preset = inferPreset(metrics.width, metrics.height);
    // Only what Inkscape reports counts as measured; `loadBoxes` would mix in character-count estimates.
    let live: Record<string, BoundingBox> = {}, queried = false;
    if (binary) {
      try { live = await queryAllGeometry(binary, svgPath, metrics.viewBox, run); queried = Object.keys(live).length > 0; }
      catch (error) { console.error(`[oc-inkscape] geometry query failed: ${error instanceof Error ? error.message : String(error)}`); }
    }
    const scope = exportScope(root, format, spec, { ...analyticalBoxes(svgXml), ...live });
    const report = auditSvgDocument({ svgXml, boxes: live, downgradeEstimated: true, ...(preset ? { preset } : {}), ...(scope ? { scope } : {}) });
    let measured = queried;
    const audited = scope?.subtreeId ? findById(root, scope.subtreeId) ?? root : root;
    walkNodes(audited, (node) => { if (node.name.split(":").pop() === "text" && !(node.attrs.id && live[node.attrs.id])) measured = false; });
    return { report, geometrySource: measured ? "inkscape" : "estimated", scope: scope ? "partial" : "full" };
  } catch (error) {
    console.error(`[oc-inkscape] export audit failed: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}
