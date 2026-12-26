const STEPS = 64;
const RELATIVE_TOLERANCE = 0.002;
function arcPoints([x1, y1], [rxIn, ryIn, rotation, large, sweep, x2, y2]) {
    let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
    if (!rx || !ry || (x1 === x2 && y1 === y2))
        return [[x2, y2]];
    const phi = rotation * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi);
    const px = (cos * (x1 - x2) + sin * (y1 - y2)) / 2, py = (-sin * (x1 - x2) + cos * (y1 - y2)) / 2;
    const scale = Math.max(1, Math.sqrt((px / rx) ** 2 + (py / ry) ** 2));
    rx *= scale;
    ry *= scale;
    const denominator = (rx * py) ** 2 + (ry * px) ** 2;
    const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 - denominator) / denominator);
    const cxp = factor * rx * py / ry, cyp = -factor * ry * px / rx;
    const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
    const start = Math.atan2((py - cyp) / ry, (px - cxp) / rx);
    let delta = Math.atan2((-py - cyp) / ry, (-px - cxp) / rx) - start;
    if (sweep && delta < 0)
        delta += 2 * Math.PI;
    if (!sweep && delta > 0)
        delta -= 2 * Math.PI;
    return Array.from({ length: STEPS }, (_, i) => {
        const t = start + delta * (i + 1) / STEPS;
        return [cx + rx * cos * Math.cos(t) - ry * sin * Math.sin(t), cy + rx * sin * Math.cos(t) + ry * cos * Math.sin(t)];
    });
}
function bezierPoints(controls) {
    return Array.from({ length: STEPS }, (_, i) => {
        const t = (i + 1) / STEPS;
        let level = controls;
        while (level.length > 1)
            level = level.slice(1).map(([x, y], k) => [level[k][0] + (x - level[k][0]) * t, level[k][1] + (y - level[k][1]) * t]);
        return level[0];
    });
}
function measure(points, closed) {
    let area = 0, length = 0;
    points.forEach(([x, y], i) => {
        const [nx, ny] = points[(i + 1) % points.length];
        area += x * ny - nx * y;
        if (closed || i < points.length - 1)
            length += Math.hypot(nx - x, ny - y);
    });
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    return { closed, measures: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), Math.abs(area) / 2, length] };
}
/** Per-subpath measures of canonical (absolute M/L/C/Q/A/Z) path data; `null` when not in that form. */
function outline(canonical) {
    const rings = [];
    let points = [];
    const flush = (closed) => { if (points.length > 1)
        rings.push(measure(points, closed)); };
    for (const segment of canonical.split(" ")) {
        const command = segment[0], values = segment.slice(1).split(",").map(Number);
        if (command === "Z") {
            flush(true);
            points = points.slice(0, 1);
            continue;
        }
        if (!"MLCQA".includes(command) || !values.every(Number.isFinite))
            return null;
        if (command === "M") {
            flush(false);
            points = [[values[0], values[1]]];
            continue;
        }
        const from = points.at(-1);
        if (!from)
            return null;
        if (command === "A")
            points.push(...arcPoints(from, values));
        else
            points.push(...bezierPoints([from, ...Array.from({ length: values.length / 2 }, (_, i) => [values[2 * i], values[2 * i + 1]])]));
    }
    flush(false);
    return rings.sort((a, b) => a.measures[0] - b.measures[0] || a.measures[1] - b.measures[1] || a.measures[4] - b.measures[4]);
}
export function sameOutline(a, b) {
    const left = outline(a), right = outline(b);
    if (!left || !right || left.length !== right.length)
        return false;
    return left.every((ring, i) => {
        const other = right[i], [minX, minY, maxX, maxY] = ring.measures;
        const slack = 0.01 + Math.max(maxX - minX, maxY - minY) * RELATIVE_TOLERANCE;
        return ring.closed === other.closed && ring.measures.every((value, k) => {
            const tolerance = k < 4 ? slack : 0.01 + Math.abs(value) * RELATIVE_TOLERANCE;
            return Math.abs(value - other.measures[k]) <= tolerance;
        });
    });
}
//# sourceMappingURL=svg-outline.js.map