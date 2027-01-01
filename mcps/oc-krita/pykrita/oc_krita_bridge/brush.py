"""Stamp-based raster brush and raster smudge built on QPainter/QImage. Not Krita's native brush engine."""
import math, random

try:
    from . import ops as core, brush_textures, budget, raster
except Exception:
    import ops as core
    import brush_textures
    import budget
    import raster

TIPS = {"round": {"hardness": 1.0, "spacing": 0.1, "scatter": 0.0, "grain": 0.0},
        "soft": {"hardness": 0.0, "spacing": 0.08, "scatter": 0.0, "grain": 0.0},
        "chalk": {"hardness": 0.8, "spacing": 0.15, "scatter": 0.04, "grain": 0.65},
        "bristle": {"hardness": 0.9, "spacing": 0.08, "scatter": 0.0, "grain": 0.2},
        "charcoal": {"hardness": 0.85, "spacing": 0.12, "scatter": 0.02, "grain": 0.5},
        "watercolor": {"hardness": 1.0, "spacing": 0.08, "scatter": 0.0, "grain": 0.0},
        "dry_brush": {"hardness": 0.95, "spacing": 0.04, "scatter": 0.0, "grain": 0.45},
        "ink": {"hardness": 1.0, "spacing": 0.05, "scatter": 0.0, "grain": 0.0}}
MIRRORS = ("x", "y", "both")
MAX_BRUSH_SIZE = 2000
MAX_DABS = 60000
MAX_PATH_LENGTH = 200000
MAX_SMUDGE_WORK = 6000000
# Clipped dab area rasterised natively by QPainter, so it is far above the Python loop limits.
MAX_STROKE_WORK = 500000000


def number(args, names, default, low, high):
    value = core._float_arg(args, names, default)
    if not math.isfinite(value) or value < low or value > high: raise core.OpError("%s must be between %g and %g." % (names[0], low, high), "INVALID_ARGUMENT")
    return value


def _catmull_rom(p0, p1, p2, p3, t):
    """Centripetal Catmull-Rom position between p1 and p2."""
    def knot(previous, a, b): return previous + max(1e-4, math.hypot(b[0] - a[0], b[1] - a[1])) ** 0.5
    k0 = 0.0; k1 = knot(k0, p0, p1); k2 = knot(k1, p1, p2); k3 = knot(k2, p2, p3); u = k1 + (k2 - k1) * t
    def mix(a, b, ka, kb): return tuple(a[i] + (b[i] - a[i]) * (u - ka) / (kb - ka) for i in range(2))
    a1, a2, a3 = mix(p0, p1, k0, k1), mix(p1, p2, k1, k2), mix(p2, p3, k2, k3)
    return mix(mix(a1, a2, k0, k2), mix(a2, a3, k1, k3), k1, k2)


def densify(points, smooth):
    """Polyline of (x, y, pressure) samples roughly one pixel apart."""
    path = [points[0]]; total = 0.0
    for index in range(len(points) - 1):
        p1, p2 = points[index], points[index + 1]
        p0 = points[index - 1] if index else p1; p3 = points[index + 2] if index + 2 < len(points) else p2
        length = math.hypot(p2[0] - p1[0], p2[1] - p1[1]); total += length
        if total > MAX_PATH_LENGTH: raise core.OpError("Stroke path is longer than %d px; split it." % MAX_PATH_LENGTH, "INVALID_ARGUMENT")
        steps = max(1, int(math.ceil(length)))
        for step in range(1, steps + 1):
            t = step / steps
            x, y = _catmull_rom(p0, p1, p2, p3, t) if smooth and len(points) > 2 else (p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t)
            path.append((x, y, p1[2] + (p2[2] - p1[2]) * t))
    return path


def walk(path, step_for):
    """Yield (x, y, pressure, tangent_x, tangent_y) spaced by step_for(pressure) along the path."""
    carry, started = 0.0, False
    for a, b in zip(path, path[1:]):
        length = math.hypot(b[0] - a[0], b[1] - a[1])
        if length <= 0: continue
        tangent = ((b[0] - a[0]) / length, (b[1] - a[1]) / length)
        if not started: started = True; yield (a[0], a[1], a[2]) + tangent
        travelled = 0.0
        while True:
            pressure = a[2] + (b[2] - a[2]) * travelled / length; need = step_for(pressure) - carry
            if travelled + need > length + 1e-9: carry += length - travelled; break
            travelled += max(need, 1e-6); carry = 0.0; f = min(1.0, travelled / length)
            yield (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f) + tangent
    if not started: yield (path[0][0], path[0][1], path[0][2], 1.0, 0.0)


def settings(args):
    tip = str(core._arg(args, "tip", default="round")).lower()
    if tip not in TIPS: raise core.OpError("tip must be one of: %s." % ", ".join(TIPS), "INVALID_ARGUMENT")
    preset = TIPS[tip]; size = max(1.0, number(args, ("size", "brushSize", "width"), 8.0, 0.0, MAX_BRUSH_SIZE))
    return {"tip": tip, "size": size, "hardness": number(args, ("hardness",), preset["hardness"], 0.0, 1.0),
            "spacing": number(args, ("spacing",), preset["spacing"], 0.01, 10.0), "scatter": number(args, ("scatter",), preset["scatter"], 0.0, 5.0),
            "grain": number(args, ("grain",), preset["grain"], 0.0, 1.0), "seed": core._int_arg(args, ("seed",), 0),
            "sizePressure": number(args, ("sizePressure",), 1.0, 0.0, 1.0), "opacityPressure": number(args, ("opacityPressure",), 0.0, 0.0, 1.0),
            "minSize": number(args, ("minSize",), 0.0, 0.0, 1.0), "smoothing": core._bool_arg(core._arg(args, "smoothing"), True),
            "wetEdge": number(args, ("wetEdge",), 0.8, 0.0, 1.0)}


def diameter_for(brush, pressure):
    factor = 1.0 - brush["sizePressure"] * (1.0 - max(0.0, min(1.0, pressure)))
    return max(1.0, brush["size"] * max(brush["minSize"], factor))


def mirror_axis(args, doc):
    mode = core._arg(args, "mirror")
    if mode is None: return None, 0.0, 0.0
    mode = str(mode).lower()
    if mode not in MIRRORS: raise core.OpError("mirror must be \"x\", \"y\" or \"both\".", "INVALID_ARGUMENT")
    axis = core._arg(args, "axis"); ax, ay = doc.width() / 2.0, doc.height() / 2.0
    try:
        if isinstance(axis, dict): ax, ay = float(axis.get("x", ax)), float(axis.get("y", ay))
        elif axis is not None:
            if mode == "both": raise ValueError("both needs an object")
            ax = ay = float(axis)
    except (TypeError, ValueError) as exc: raise core.OpError("axis must be a number, or { x, y } for mirror \"both\".", "INVALID_ARGUMENT") from exc
    return mode, ax, ay


def stroke_work(dabs, canvas_w, canvas_h):
    return sum(int(max(0.0, min(canvas_w, cx + d / 2) - max(0.0, cx - d / 2)) * max(0.0, min(canvas_h, cy + d / 2) - max(0.0, cy - d / 2))) for cx, cy, d, _a in dabs)


def build_dabs(points, brush, mirror=(None, 0.0, 0.0), check=budget.unchecked):
    """Deterministic list of (cx, cy, diameter, alpha 0..1) stamps."""
    rng = random.Random(brush["seed"]); bristles = []
    if brush["tip"] == "bristle":
        count = max(5, min(20, int(brush["size"] / 3)))
        bristles = [((i + rng.random()) / count - 0.5, 0.55 + 0.45 * rng.random()) for i in range(count)]
    dabs = []; path = densify(points, brush["smoothing"])
    textured = brush_textures.Tip(brush, path) if brush["tip"] in brush_textures.TIPS else None
    for x, y, pressure, tx, ty in walk(path, lambda p: max(0.5, brush["spacing"] * diameter_for(brush, p))):
        if not len(dabs) % budget.CHECK_EVERY_DABS: check()
        diameter = diameter_for(brush, pressure); alpha = 1.0 - brush["opacityPressure"] * (1.0 - max(0.0, min(1.0, pressure)))
        if brush["scatter"]:
            angle = rng.random() * 2 * math.pi; radius = math.sqrt(rng.random()) * brush["scatter"] * diameter
            x += math.cos(angle) * radius; y += math.sin(angle) * radius
        if bristles:
            for offset, strength in bristles: dabs.append((x - ty * offset * diameter, y + tx * offset * diameter, max(1.0, diameter / 7.0), alpha * strength))
        elif textured: dabs += textured.dabs(x, y, tx, ty, diameter, alpha)
        else: dabs.append((x, y, diameter, alpha))
        if len(dabs) > MAX_DABS: raise core.OpError("Stroke needs more than %d dabs; increase spacing or split the stroke." % MAX_DABS, "INVALID_ARGUMENT")
    mode, ax, ay = mirror
    if mode in ("x", "both"): dabs += [(2 * ax - cx, cy, d, a) for cx, cy, d, a in dabs]
    if mode in ("y", "both"): dabs += [(cx, 2 * ay - cy, d, a) for cx, cy, d, a in dabs]
    # Hairlines snap to pixel centres so a 1px pencil stays crisp instead of smearing over 2x2.
    return [(math.floor(cx) + 0.5, math.floor(cy) + 0.5, d, a) if d <= 1.5 else (cx, cy, d, a) for cx, cy, d, a in dabs]


def bounds_of(dabs, canvas_w, canvas_h):
    if not dabs: return None
    x0 = max(0, int(math.floor(min(cx - d / 2 for cx, _cy, d, _a in dabs))) - 1); y0 = max(0, int(math.floor(min(cy - d / 2 for _cx, cy, d, _a in dabs))) - 1)
    x1 = min(canvas_w, int(math.ceil(max(cx + d / 2 for cx, _cy, d, _a in dabs))) + 1); y1 = min(canvas_h, int(math.ceil(max(cy + d / 2 for _cx, cy, d, _a in dabs))) + 1)
    return (x0, y0, x1 - x0, y1 - y0) if x1 > x0 and y1 > y0 else None


def coverage(dabs, hardness, x0, y0, width, height, check=budget.unchecked, inner=()):
    """Single stroke buffer: dabs accumulate with per-pixel max (Lighten on opaque gray), so overlaps never bead."""
    qt, gui = core._qt()
    image = gui.QImage(width, height, core._qt_enum(gui.QImage, "Format", "Format_ARGB32_Premultiplied")); image.fill(gui.QColor(0, 0, 0, 255))
    painter = gui.QPainter(image)
    try:
        painter.setRenderHint(core._qt_enum(gui.QPainter, "RenderHint", "Antialiasing"), True)
        painter.setCompositionMode(core._qt_enum(gui.QPainter, "CompositionMode", "CompositionMode_Lighten"))
        painter.setPen(core._qt_enum(qt.Qt, "PenStyle", "NoPen"))
        for index, (cx, cy, diameter, alpha) in enumerate(dabs):
            if not index % budget.CHECK_EVERY_DABS: check()
            level = int(alpha * 255 + 0.5); radius = diameter / 2.0; center = qt.QPointF(cx - x0, cy - y0)
            color = gui.QColor(level, level, level, 255)
            if hardness < 0.999 and diameter > 1.5:
                gradient = gui.QRadialGradient(center, radius); gradient.setColorAt(0.0, color)
                if hardness > 0: gradient.setColorAt(hardness, color)
                gradient.setColorAt(1.0, gui.QColor(0, 0, 0, 255)); painter.setBrush(gui.QBrush(gradient))
            else: painter.setBrush(gui.QBrush(color))
            painter.drawEllipse(qt.QRectF(cx - x0 - radius, cy - y0 - radius, diameter, diameter))
        if inner:
            painter.setCompositionMode(core._qt_enum(gui.QPainter, "CompositionMode", "CompositionMode_SourceOver"))
            for index, (cx, cy, diameter, alpha) in enumerate(inner):
                if not index % budget.CHECK_EVERY_DABS: check()
                level = int(alpha * 255 + 0.5); painter.setBrush(gui.QBrush(gui.QColor(level, level, level, 255)))
                painter.drawEllipse(qt.QRectF(cx - x0 - diameter / 2.0, cy - y0 - diameter / 2.0, diameter, diameter))
    finally: painter.end()
    return core._image_raw(image, qt)[0::4]


def apply_grain(alphas, grain, seed, x0, y0, width, check=budget.unchecked):
    """Canvas-anchored seeded paper tooth, identical for identical input."""
    out = bytearray(alphas)
    budget.require(len(out) - out.count(0), raster.MAX_PIXEL_WORK, "Grain")
    for index, value in enumerate(out):
        if not index % 65536: check()
        if not value: continue
        x = x0 + index % width; y = y0 + index // width
        h = (x * 374761393 + y * 668265263 + seed * 2246822519) & 0xffffffff
        h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
        out[index] = int(value * (1.0 - grain * (((h ^ (h >> 16)) & 255) / 255.0)) + 0.5)
    return out


def stroke(args, points, erase=False):
    doc = core._active_document(args); raster.depth_bytes(doc); node = raster.paint_target(args, doc); _qt, gui = core._qt()
    color_name = str(core._arg(args, "color", "hex", default="#000000")); color = raster.color_of(gui, color_name)
    brush = settings(args); opacity = number(args, ("opacity",), 1.0, 0.0, 1.0) * number(args, ("flow",), 1.0, 0.0, 1.0)
    check = budget.checker(args); check()
    dabs = build_dabs(points, brush, mirror_axis(args, doc), check); box = bounds_of(dabs, int(doc.width()), int(doc.height())); changed = False
    inner = brush_textures.wash_dabs(dabs, brush["wetEdge"]) if brush["tip"] == "watercolor" else ()
    budget.require(stroke_work(dabs, int(doc.width()), int(doc.height())) + stroke_work(inner, int(doc.width()), int(doc.height())), MAX_STROKE_WORK, "Stroke")
    if box:
        x0, y0, width, height = box
        alphas = coverage(dabs, brush["hardness"], x0, y0, width, height, check, inner)
        if brush["tip"] in brush_textures.TIPS: alphas = brush_textures.apply_texture(alphas, brush["tip"], brush["seed"], brush["size"], x0, y0, width, height, check)
        if brush["grain"]: alphas = apply_grain(alphas, brush["grain"], brush["seed"], x0, y0, width, check)
        changed = raster.composite(doc, node, raster.solid_overlay(color, raster.scale_alpha(alphas, opacity)), x0, y0, width, height, erase, check=check)
    result = {"op": "erase_stroke" if erase else "paint_stroke", "layer": str(node.name()), "points": len(points), "color": color_name, "size": brush["size"], "engine": "raster", "tip": brush["tip"], "dabs": len(dabs)}
    if not changed: result["warnings"] = ["The stroke painted nothing; check coordinates, opacity, pressure and selection."]
    return result


def smudge(args, points):
    doc = core._active_document(args); raster.depth_bytes(doc); node = raster.paint_target(args, doc)
    unit = raster.pixel_size(doc, node)
    if unit == 1: raise core.OpError("smudge requires a paint layer, not a mask.", "INVALID_ARGUMENT")
    brush = settings(args); strength = number(args, ("strength",), 0.5, 0.0, 1.0)
    check = budget.checker(args); check()
    dabs = build_dabs(points, dict(brush, tip="round", scatter=0.0, spacing=max(0.05, min(brush["spacing"], 0.25))), mirror=(None, 0.0, 0.0), check=check)
    if sum((d + 2) ** 2 for _x, _y, d, _a in dabs) > MAX_SMUDGE_WORK: raise core.OpError("Smudge is too large; reduce size or split the stroke.", "INVALID_ARGUMENT")
    canvas_w, canvas_h = int(doc.width()), int(doc.height()); box = bounds_of(dabs, canvas_w, canvas_h); changed = False
    if box:
        x0, y0, width, height = box; target = raster.read_region(node, x0, y0, width, height, unit); before = bytes(target)
        view = memoryview(target).cast("H") if unit == 8 else memoryview(target); limit = 65535 if unit == 8 else 255
        mask = raster.selection_mask(doc); locked = bool(core._call(node, "alphaLocked", default=False))
        last_x, last_y = int(round(dabs[0][0])), int(round(dabs[0][1]))
        for dab in dabs[1:]:
            here_x, here_y = int(round(dab[0])), int(round(dab[1])); dx, dy = here_x - last_x, here_y - last_y; cx, cy, radius = dab[0], dab[1], dab[2] / 2.0
            if not (dx or dy): continue
            check()
            last_x, last_y = here_x, here_y
            columns = range(max(x0, int(cx - radius)), min(x0 + width, int(cx + radius) + 1)); rows = range(max(y0, int(cy - radius)), min(y0 + height, int(cy + radius) + 1))
            if not columns or not rows: continue
            # Copy only the footprint and the pixels it pulls from, taken before this dab writes.
            left, right = max(x0, min(columns[0], columns[0] - dx)), min(x0 + width, max(columns[-1], columns[-1] - dx) + 1)
            source = {line: view[((line - y0) * width + left - x0) * 4:((line - y0) * width + right - x0) * 4].tolist()
                      for line in range(max(y0, min(rows[0], rows[0] - dy)), min(y0 + height, max(rows[-1], rows[-1] - dy) + 1))}
            for y in rows:
                for x in columns:
                    distance = math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius
                    sx, sy = x - dx, y - dy
                    if distance > 1.0 or not (x0 <= sx < x0 + width and y0 <= sy < y0 + height): continue
                    falloff = 1.0 if distance <= brush["hardness"] else (1.0 - distance) / (1.0 - brush["hardness"])
                    amount = strength * falloff * dab[3] * (mask[y * canvas_w + x] / 255.0 if mask is not None else 1.0)
                    i = ((y - y0) * width + (x - x0)) * 4; own, taken = source[y], source[sy]; k, j = (x - left) * 4, (sx - left) * 4
                    da, sa = own[k + 3], taken[j + 3]; out = da + (sa - da) * amount
                    if locked and not da: continue
                    if out <= 0:
                        if not locked: view[i + 3] = 0
                        continue
                    # Premultiplied mix so transparent neighbours never drag black into the colour.
                    weight_d, weight_s = da * (1.0 - amount), sa * amount
                    if weight_d + weight_s > 0:
                        for c in range(3): view[i + c] = int((own[k + c] * weight_d + taken[j + c] * weight_s) / (weight_d + weight_s) + 0.5)
                    if not locked: view[i + 3] = min(limit, int(out + 0.5))
        view.release(); changed = bytes(target) != before
        if changed: raster.write_region(doc, node, target, x0, y0, width, height)
    result = {"op": "smudge", "layer": str(node.name()), "size": brush["size"], "strength": strength, "engine": "raster-smudge-approximation",
              "note": "Raster blending approximation; this is not Krita's native Color Smudge engine."}
    if not changed: result["warnings"] = ["Smudge changed no pixels; it needs at least two distinct points over painted pixels."]
    return result
