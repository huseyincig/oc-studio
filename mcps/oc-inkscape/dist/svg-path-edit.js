import { adjacentSegments, arcCenter, describeNode, distance, lerp, nodeCountOf, parsePathData, samePoint, segmentPoint, segmentStart, serializePath, toCubics, } from "./svg-path-model.js";
import { offsetSubpaths } from "./svg-path-offset.js";
const MAX_EDITS = 128;
function fail(message) { throw new Error(message); }
function index(value, count, label) {
    const resolved = value ?? 0;
    if (!Number.isInteger(resolved) || resolved < 0 || resolved >= count)
        fail(`${label} index ${resolved} is out of range (0..${count - 1}).`);
    return resolved;
}
function target(point, edit) {
    const next = { x: edit.x ?? point.x + (edit.dx ?? 0), y: edit.y ?? point.y + (edit.dy ?? 0) };
    if (![next.x, next.y].every(Number.isFinite))
        fail("Coordinates must be finite numbers.");
    return next;
}
/** Replace one segment by its cubic form; arcs may expand into several segments. */
function makeCubic(subpath, at) {
    const segment = subpath.segments[at];
    if (segment.type !== "C")
        subpath.segments.splice(at, 1, ...toCubics(segmentStart(subpath, at), segment));
}
/** Convert both neighbours of a node to cubics and return their refreshed positions. */
function cubicNeighbours(subpath, node) {
    let current = node;
    const before = adjacentSegments(subpath, current).into;
    if (before !== undefined) {
        const length = subpath.segments.length;
        makeCubic(subpath, before);
        if (before < current)
            current += subpath.segments.length - length;
    }
    const after = adjacentSegments(subpath, current).out;
    if (after !== undefined)
        makeCubic(subpath, after);
    return { node: current, ...adjacentSegments(subpath, current) };
}
function moveNode(subpath, node, next) {
    const point = segmentStart(subpath, node), dx = next.x - point.x, dy = next.y - point.y, { into, out } = adjacentSegments(subpath, node);
    const shift = (p) => ({ x: p.x + dx, y: p.y + dy });
    const incoming = into === undefined ? undefined : subpath.segments[into], outgoing = out === undefined ? undefined : subpath.segments[out];
    if (incoming) {
        if (incoming.type === "C")
            incoming.c2 = shift(incoming.c2);
        incoming.end = { ...next };
    }
    if (outgoing?.type === "C")
        outgoing.c1 = shift(outgoing.c1);
    if (node === 0)
        subpath.start = { ...next };
    if (incoming)
        delete incoming.implicit;
    if (outgoing)
        delete outgoing.implicit;
}
function splitSegment(subpath, at, t) {
    const segment = subpath.segments[at], from = segmentStart(subpath, at), mid = segmentPoint(from, segment, t);
    let parts;
    if (segment.type === "L")
        parts = [{ type: "L", end: mid }, { ...segment }];
    else if (segment.type === "A") {
        const center = arcCenter(from, segment), arc = segment.arc;
        const piece = (share, end) => ({ type: "A", end, arc: { ...arc, rx: center?.rx ?? arc.rx, ry: center?.ry ?? arc.ry, large: center && Math.abs(center.delta * share) > Math.PI ? 1 : 0 } });
        parts = [piece(t, mid), piece(1 - t, segment.end)];
    }
    else if (segment.type === "Q") {
        parts = [{ type: "Q", c1: lerp(from, segment.c1, t), end: mid }, { type: "Q", c1: lerp(segment.c1, segment.end, t), end: segment.end }];
    }
    else {
        const a = lerp(from, segment.c1, t), b = lerp(segment.c1, segment.c2, t), c = lerp(segment.c2, segment.end, t);
        parts = [{ type: "C", c1: a, c2: lerp(a, b, t), end: mid }, { type: "C", c1: lerp(b, c, t), c2: c, end: segment.end }];
    }
    subpath.segments.splice(at, 1, ...parts);
}
function deleteNode(subpath, node) {
    if (nodeCountOf(subpath) <= (subpath.closed ? 3 : 2))
        fail(`Cannot delete: a ${subpath.closed ? "closed subpath needs three" : "subpath needs two"} nodes.`);
    if (subpath.closed && node === 0) {
        const last = subpath.segments.pop();
        delete last.implicit;
        subpath.segments.unshift(last);
        subpath.start = { ...subpath.segments[subpath.segments.length - 1].end };
        node = 1;
    }
    if (node === 0) {
        subpath.start = { ...subpath.segments.shift().end };
        return;
    }
    if (node === subpath.segments.length) {
        subpath.segments.pop();
        return;
    }
    const first = subpath.segments[node - 1], second = subpath.segments[node];
    if (first.type === "L" && second.type === "L") {
        subpath.segments.splice(node - 1, 2, { type: "L", end: second.end });
        return;
    }
    const a = toCubics(segmentStart(subpath, node - 1), first), b = toCubics(first.end, second);
    subpath.segments.splice(node - 1, 2, { type: "C", c1: a[0].c1, c2: b[b.length - 1].c2, end: second.end });
}
function setNodeType(subpath, requested, type, retract) {
    const { node, into, out } = cubicNeighbours(subpath, requested);
    const point = { ...segmentStart(subpath, node) };
    const incoming = into === undefined ? undefined : subpath.segments[into], outgoing = out === undefined ? undefined : subpath.segments[out];
    if (incoming)
        delete incoming.implicit;
    if (outgoing)
        delete outgoing.implicit;
    if (type === "cusp") {
        if (retract && incoming)
            incoming.c2 = { ...point };
        if (retract && outgoing)
            outgoing.c1 = { ...point };
        return node;
    }
    if (!incoming || !outgoing)
        fail("An end node of an open subpath cannot be smooth.");
    const inLength = distance(incoming.c2, point), outLength = distance(outgoing.c1, point);
    const unit = (from, to) => { const length = distance(from, to); return length ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : { x: 0, y: 0 }; };
    const a = unit(inLength ? incoming.c2 : segmentStart(subpath, into), point), b = unit(point, outLength ? outgoing.c1 : outgoing.end);
    const length = Math.hypot(a.x + b.x, a.y + b.y);
    const tangent = length > 1e-9 ? { x: (a.x + b.x) / length, y: (a.y + b.y) / length } : b;
    const inSize = inLength || distance(point, segmentStart(subpath, into)) / 3, outSize = outLength || distance(point, outgoing.end) / 3;
    incoming.c2 = { x: point.x - tangent.x * inSize, y: point.y - tangent.y * inSize };
    outgoing.c1 = { x: point.x + tangent.x * outSize, y: point.y + tangent.y * outSize };
    return node;
}
function reverse(subpath) {
    const starts = subpath.segments.map((_segment, i) => ({ ...segmentStart(subpath, i) }));
    const end = subpath.segments.length ? { ...subpath.segments[subpath.segments.length - 1].end } : { ...subpath.start };
    subpath.segments = subpath.segments.map((segment, i) => ({
        type: segment.type, end: starts[i],
        ...(segment.type === "C" ? { c1: segment.c2, c2: segment.c1 } : segment.type === "Q" ? { c1: segment.c1 } : {}),
        ...(segment.arc ? { arc: { ...segment.arc, sweep: segment.arc.sweep ? 0 : 1 } } : {}),
    })).reverse();
    subpath.start = subpath.closed ? starts[0] ?? end : end;
    const last = subpath.segments[subpath.segments.length - 1];
    if (subpath.closed && last?.type === "L")
        last.implicit = true;
}
export function editPathData(d, edits) {
    if (!Array.isArray(edits) || edits.length === 0 || edits.length > MAX_EDITS)
        fail(`\`edits\` must be an array of 1..${MAX_EDITS} path edits.`);
    let subpaths = parsePathData(d).subpaths;
    const cusps = new Set();
    for (const edit of edits) {
        if (edit.op === "offset_path") {
            if (!Number.isFinite(edit.distance) || edit.distance === 0)
                fail("offset_path requires a non-zero finite `distance`.");
            subpaths = offsetSubpaths(subpaths, edit.distance, edit.subpath === undefined ? undefined : index(edit.subpath, subpaths.length, "Subpath"));
            continue;
        }
        const s = index(edit.subpath, subpaths.length, "Subpath"), subpath = subpaths[s];
        const node = (value) => index(value, nodeCountOf(subpath), "Node");
        if (edit.op === "move_node") {
            const at = node(edit.node);
            moveNode(subpath, at, target(segmentStart(subpath, at), edit));
        }
        else if (edit.op === "move_handle") {
            if (edit.handle !== "in" && edit.handle !== "out")
                fail('move_handle requires handle "in" or "out".');
            const neighbours = cubicNeighbours(subpath, node(edit.node));
            const at = edit.handle === "in" ? neighbours.into : neighbours.out;
            if (at === undefined)
                fail(`Node ${edit.node} has no "${edit.handle}" handle.`);
            const segment = subpath.segments[at], key = edit.handle === "in" ? "c2" : "c1";
            segment[key] = target(segment[key], edit);
            delete segment.implicit;
        }
        else if (edit.op === "insert_node") {
            const t = edit.t ?? 0.5;
            if (!(t > 0 && t < 1))
                fail("insert_node requires 0 < t < 1.");
            splitSegment(subpath, index(edit.segment, subpath.segments.length, "Segment"), t);
        }
        else if (edit.op === "delete_node")
            deleteNode(subpath, node(edit.node));
        else if (edit.op === "set_node_type") {
            if (edit.type !== "smooth" && edit.type !== "cusp")
                fail('set_node_type requires type "smooth" or "cusp".');
            const at = setNodeType(subpath, node(edit.node), edit.type, edit.retract === true);
            const key = subpath.segments[at] ?? subpath;
            if (edit.type === "cusp")
                cusps.add(key);
            else
                cusps.delete(key);
        }
        else if (edit.op === "reverse_subpath")
            reverse(subpath);
        else if (edit.op === "close_subpath") {
            const last = subpath.segments[subpath.segments.length - 1];
            if (!subpath.closed && last && !samePoint(last.end, subpath.start))
                subpath.segments.push({ type: "L", end: { ...subpath.start }, implicit: true });
            subpath.closed = true;
        }
        else if (edit.op === "join_subpaths") {
            const o = index(edit.other, subpaths.length, "Subpath"), other = subpaths[o];
            if (o === s || subpath.closed || other.closed)
                fail("join_subpaths needs two different open subpaths.");
            const end = segmentStart(subpath, subpath.segments.length);
            if (!samePoint(end, other.start))
                subpath.segments.push({ type: "L", end: { ...other.start } });
            subpath.segments.push(...other.segments);
            subpaths.splice(o, 1);
        }
        else
            fail(`Unsupported path edit "${String(edit.op)}".`);
    }
    const nodeTypes = subpaths.map((subpath) => {
        const letters = Array.from({ length: nodeCountOf(subpath) }, (_unused, at) => {
            const segment = subpath.segments[at];
            return !cusps.has(segment ?? subpath) && describeNode(subpath, at).type === "smooth" ? "s" : "c";
        }).join("");
        return subpath.closed ? letters + letters[0] : letters;
    }).join("");
    return { d: serializePath(subpaths), nodeTypes };
}
//# sourceMappingURL=svg-path-edit.js.map