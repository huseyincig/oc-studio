import { computePathBounds } from "./svg-path-bounds.js";
import { describeNode, distance, flattenSubpath, formatCoordinate, nodeCountOf, parsePathData, segmentStart, serializePath, signedArea, } from "./svg-path-model.js";
const MAX_EDGES = 4000, MAX_REPORTED = 50;
const MAX_NODES = 2000, MAX_COMMANDS = 2000, MAX_SUBPATHS = 500, MAX_FLATTENED = 16_000;
const round = (value) => Number(formatCoordinate(value));
const roundPoint = (p) => ({ x: round(p.x), y: round(p.y) });
const winding = (area) => (Math.abs(area) < 1e-9 ? null : area > 0 ? "cw" : "ccw");
function crossing(a, b, c, d) {
    const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, denominator = rx * sy - ry * sx;
    if (Math.abs(denominator) < 1e-12)
        return null;
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator;
    return t >= -1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u < 1 - 1e-9 ? { x: a.x + t * rx, y: a.y + t * ry } : null;
}
export function inspectPathData(d) {
    const { subpaths, commands } = parsePathData(d);
    const bbox = computePathBounds(d) ?? { x: 0, y: 0, width: 0, height: 0 };
    const sliver = Math.max(0.05, Math.hypot(bbox.width, bbox.height) * 0.001);
    const microSlivers = [];
    const edges = [];
    // Coarser curve sampling for very long paths keeps flattening bounded.
    const totalSegments = subpaths.reduce((sum, subpath) => sum + subpath.segments.length, 0);
    const samples = Math.max(1, Math.min(16, Math.floor(MAX_FLATTENED / Math.max(1, totalSegments))));
    let largest = 0, truncated = samples < 16, nodeBudget = MAX_NODES, nodeCount = 0, openSubpaths = 0;
    const report = [];
    subpaths.forEach((subpath, index) => {
        subpath.segments.forEach((segment, segmentIndex) => {
            const from = segmentStart(subpath, segmentIndex);
            const hull = [from, segment.c1, segment.c2, segment.end].filter((p) => Boolean(p));
            const length = hull.slice(1).reduce((sum, p, i) => sum + distance(hull[i], p), 0);
            if (length < sliver && !(segment.type === "A" && segment.arc?.large))
                microSlivers.push({ subpath: index, segment: segmentIndex, length: round(length) });
        });
        const points = flattenSubpath(subpath, samples), count = subpath.closed ? points.length : points.length - 1;
        for (let i = 0; i < count; i += 1) {
            if (edges.length >= MAX_EDGES) {
                truncated = true;
                break;
            }
            edges.push({ a: points[i], b: points[(i + 1) % points.length], path: index, index: i, last: count - 1, closed: subpath.closed });
        }
        const area = subpath.closed ? signedArea(points) : 0;
        if (Math.abs(area) > Math.abs(largest))
            largest = area;
        const total = nodeCountOf(subpath);
        nodeCount += total;
        if (!subpath.closed)
            openSubpaths += 1;
        if (report.length >= MAX_SUBPATHS)
            return;
        const nodes = Array.from({ length: Math.min(total, nodeBudget) }, (_unused, node) => {
            const info = describeNode(subpath, node);
            return { index: node, ...roundPoint(info.point), type: info.type, ...(info.in ? { in: roundPoint(info.in) } : {}), ...(info.out ? { out: roundPoint(info.out) } : {}) };
        });
        const own = computePathBounds(serializePath([subpath])) ?? { x: subpath.start.x, y: subpath.start.y, width: 0, height: 0 };
        nodeBudget -= nodes.length;
        report.push({ index, closed: subpath.closed, nodeCount: total, windingOrder: winding(area), bbox: own, nodes });
    });
    const found = [];
    let intersections = 0;
    for (let i = 0; i < edges.length; i += 1) {
        for (let j = i + 1; j < edges.length; j += 1) {
            const a = edges[i], b = edges[j];
            if (a.path === b.path && (b.index - a.index === 1 || (a.closed && a.index === 0 && b.index === a.last)))
                continue;
            const point = crossing(a.a, a.b, b.a, b.b);
            if (!point)
                continue;
            intersections += 1;
            if (found.length < MAX_REPORTED)
                found.push(roundPoint(point));
        }
    }
    return {
        nodeCount, subpathCount: subpaths.length, openSubpaths, windingOrder: winding(largest), bbox, subpaths: report,
        commands: commands.slice(0, MAX_COMMANDS), commandCount: commands.length,
        truncated: report.length < subpaths.length || commands.length > MAX_COMMANDS || nodeCount > MAX_NODES,
        selfIntersections: { count: intersections, points: found, truncated }, microSlivers: microSlivers.slice(0, MAX_REPORTED),
    };
}
//# sourceMappingURL=svg-path-analyze.js.map