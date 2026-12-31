"""Seeded flood fill, multi-stop gradients and antialiased shapes composited through raster.py."""
import math

try:
    from . import ops as core, budget, raster
except Exception:
    import ops as core
    import budget
    import raster

MAX_GAP_CLOSE = 32
MAX_MATCH_CACHE = 65536


def _point(value, default):
    if value is None: return default
    try: return (float(value.get("x", default[0])), float(value.get("y", default[1]))) if isinstance(value, dict) else (float(value[0]), float(value[1]))
    except (TypeError, ValueError, IndexError, AttributeError) as exc: raise core.OpError("from/to must be [x, y] or { x, y }.", "INVALID_ARGUMENT") from exc


def _rect(args, width, height):
    """Integer (x, y, w, h) of `bounds`/`rect` clipped to the canvas; the whole canvas by default."""
    bounds = core._arg(args, "bounds", "rect")
    if bounds is None: return 0, 0, width, height
    try: x, y, w, h = (int(round(float(v))) for v in ((bounds.get("x", 0), bounds.get("y", 0), bounds.get("width", width), bounds.get("height", height)) if isinstance(bounds, dict) else bounds[:4]))
    except (TypeError, ValueError) as exc: raise core.OpError("bounds requires numeric x, y, width, height.", "INVALID_ARGUMENT") from exc
    x0, y0, x1, y1 = max(0, x), max(0, y), min(width, x + w), min(height, y + h)
    if x1 <= x0 or y1 <= y0: raise core.OpError("bounds lies outside the canvas.", "INVALID_ARGUMENT")
    return x0, y0, x1 - x0, y1 - y0


def _opacity(args):
    value = core._float_arg(args, ("opacity",), 1.0)
    if not 0.0 <= value <= 1.0: raise core.OpError("opacity must be between 0 and 1.", "INVALID_ARGUMENT")
    return value


def _overlay_image(width, height):
    _qt, gui = core._qt()
    image = gui.QImage(width, height, core._qt_enum(gui.QImage, "Format", "Format_ARGB32")); image.fill(gui.QColor(0, 0, 0, 0))
    return image


def _commit_overlay(doc, node, image, opacity, check):
    qt, _gui = core._qt(); overlay = bytearray(core._image_raw(image, qt))
    if opacity < 1.0: overlay[3::4] = raster.scale_alpha(overlay[3::4], opacity)
    return raster.composite(doc, node, overlay, 0, 0, image.width(), image.height(), check=check)


class _Match(dict):
    """Per-unique-pixel tolerance test against the seed, compared premultiplied so hidden colour is ignored."""
    def __init__(self, seed, unit, tolerance):
        super().__init__(); self.unit, self.tolerance = unit, tolerance; self.seed = self._premultiplied(seed)

    def _premultiplied(self, value):
        if self.unit == 1: return (value, value, value, value)
        raw = value.to_bytes(self.unit, "little"); b, g, r, a = (raw if self.unit == 4 else raw[1::2])
        return (b * a // 255, g * a // 255, r * a // 255, a)

    def __missing__(self, value):
        result = 1 if all(abs(x - y) <= self.tolerance for x, y in zip(self._premultiplied(value), self.seed)) else 0
        if len(self) < MAX_MATCH_CACHE: self[value] = result
        return result


def _dilate(mask, width, height, radius, check):
    """Square dilation of a 0/1 byte map: run extension horizontally, big-integer OR vertically."""
    rows = []
    for y in range(height):
        if not y % 64: check()
        row = bytearray(mask[y * width:(y + 1) * width]); line = bytes(row); start = line.find(1)
        while start >= 0:
            end = line.find(0, start); end = width if end < 0 else end
            left, right = max(0, start - radius), min(width, end + radius); row[left:right] = b"\x01" * (right - left)
            start = line.find(1, end)
        rows.append(int.from_bytes(row, "little"))
    out = bytearray()
    for y in range(height):
        if not y % 64: check()
        merged = 0
        for value in rows[max(0, y - radius):y + radius + 1]: merged |= value
        out += merged.to_bytes(width, "little")
    return out


def _scanline(open_at, width, height, seed_x, seed_y, check):
    filled = bytearray(width * height); stack = [(seed_x, seed_y)]; spans = 0
    while stack:
        if not spans % 64: check()
        spans += 1; x, y = stack.pop(); base = y * width
        if filled[base + x] or not open_at(base + x): continue
        left = x
        while left > 0 and not filled[base + left - 1] and open_at(base + left - 1): left -= 1
        right = x + 1
        while right < width and not filled[base + right] and open_at(base + right): right += 1
        filled[base + left:base + right] = b"\x01" * (right - left)
        for next_y in (y - 1, y + 1):
            if not 0 <= next_y < height: continue
            next_base = next_y * width; inside = False
            for nx in range(left, right):
                free = not filled[next_base + nx] and open_at(next_base + nx)
                if free and not inside: stack.append((nx, next_y))
                inside = free
    return filled


def _region_map(doc, node, args, width, height, check):
    budget.require(width * height, raster.MAX_PIXEL_WORK, "Seeded flood fill")
    seed_x, seed_y = core._int_arg(args, ("x",), 0), core._int_arg(args, ("y",), 0)
    tolerance = core._float_arg(args, ("tolerance",), 16.0); radius = core._int_arg(args, ("gapClose",), 0)
    if not 0 <= tolerance <= 255: raise core.OpError("tolerance must be between 0 and 255.", "INVALID_ARGUMENT")
    if not 0 <= radius <= MAX_GAP_CLOSE: raise core.OpError("gapClose must be between 0 and %d." % MAX_GAP_CLOSE, "INVALID_ARGUMENT")
    sample_name = core._arg(args, "sampleLayer"); sample = core._find_node(doc, str(sample_name)) if sample_name else node
    unit = raster.pixel_size(doc, sample)
    if raster.node_type(sample) == "grouplayer": raw = bytearray(bytes(sample.projectionPixelData(0, 0, width, height))[:width * height * unit])
    else: raw = raster.read_region(sample, 0, 0, width, height, unit)
    pixels = memoryview(raw).cast({1: "B", 4: "I", 8: "Q"}[unit])
    match = _Match(pixels[seed_y * width + seed_x], unit, tolerance); seed_index = seed_y * width + seed_x
    if not radius: return _scanline(lambda i: match[pixels[i]], width, height, seed_x, seed_y, check)
    matches = bytearray()
    for y in range(height):
        if not y % 32: check()
        matches.extend(map(match.__getitem__, pixels[y * width:(y + 1) * width]))
    barrier = _dilate(matches.translate(bytes([1, 0]) + bytes(254)), width, height, radius, check)
    if barrier[seed_index]: raise core.OpError("Seed is within gapClose of a boundary; move the seed or lower gapClose.", "INVALID_ARGUMENT")
    core_region = _scanline(lambda i: not barrier[i], width, height, seed_x, seed_y, check)
    grown = _dilate(core_region, width, height, radius, check)
    return bytearray(a & b for a, b in zip(grown, matches))


def flood_fill(args):
    doc = core._active_document(args); raster.depth_bytes(doc); node = raster.paint_target(args, doc); _qt, gui = core._qt()
    color = raster.color_of(gui, core._arg(args, "color", "fill", default="#ffffff")); width, height = int(doc.width()), int(doc.height())
    check = budget.checker(args); check()
    seeded = core._arg(args, "x") is not None or core._arg(args, "y") is not None
    if seeded and (core._arg(args, "x") is None or core._arg(args, "y") is None): raise core.OpError("flood_fill needs both x and y.", "INVALID_ARGUMENT")
    if seeded and not (0 <= core._int_arg(args, ("x",), 0) < width and 0 <= core._int_arg(args, ("y",), 0) < height):
        raise core.OpError("flood_fill seed (x, y) lies outside the canvas.", "INVALID_ARGUMENT")
    if bool(core._call(node, "alphaLocked", default=False)) and raster.node_type(node) not in raster.MASK_TYPES:
        unit = raster.pixel_size(doc, node); raw = raster.read_region(node, 0, 0, width, height, unit)
        visible = raw[3::4] if unit == 4 else raw[6::8] + raw[7::8]
        if not any(visible): raise core.OpError("Layer %s is alpha locked and empty, so a fill would change nothing. Unlock alpha or paint the silhouette first." % node.name(), "EMPTY_ALPHA_LOCKED")
    if seeded:
        x0, y0, w, h = 0, 0, width, height
        alphas = _region_map(doc, node, args, width, height, check).translate(bytes([0, 255]) + bytes(254))
    else:
        x0, y0, w, h = _rect(args, width, height); alphas = bytearray(b"\xff") * (w * h)
    changed = raster.composite(doc, node, raster.solid_overlay(color, raster.scale_alpha(alphas, _opacity(args))), x0, y0, w, h, check=check)
    result = {"op": "flood_fill", "layer": str(node.name()), "color": color.name(), "pixels": w * h - alphas.count(0), "seeded": seeded}
    if not changed: result["warnings"] = ["The fill changed no pixels."]
    return result


def gradient_stops(args, gui):
    raw = core._arg(args, "stops", "colors")
    if raw is None: raw = [core._arg(args, "startColor", "colorFrom", default="#ffffff"), core._arg(args, "endColor", "colorTo", "color", default="#000000")]
    if not isinstance(raw, list) or not 1 <= len(raw) <= 64: raise core.OpError("colors/stops must be a list of 1..64 entries.", "INVALID_ARGUMENT")
    stops = []
    for index, item in enumerate(raw):
        offset = index / (len(raw) - 1) if len(raw) > 1 else 0.0; opacity = 1.0; value = item
        try:
            if isinstance(item, dict): value, offset, opacity = item.get("color"), float(item.get("offset", offset)), float(item.get("opacity", 1.0))
            elif isinstance(item, (list, tuple)): offset, value = float(item[0]), item[1]
        except (TypeError, ValueError, IndexError) as exc: raise core.OpError("Invalid gradient stop.", "INVALID_ARGUMENT") from exc
        if not (0.0 <= offset <= 1.0 and 0.0 <= opacity <= 1.0): raise core.OpError("Gradient stop offset and opacity must be between 0 and 1.", "INVALID_ARGUMENT")
        color = raster.color_of(gui, value)
        if opacity < 1.0: color.setAlpha(int(color.alpha() * opacity + 0.5))
        stops.append((offset, color))
    return stops


def paint_gradient(doc, node, args):
    qt, gui = core._qt(); width, height = int(doc.width()), int(doc.height())
    start = _point(core._arg(args, "from", "start"), (0.0, 0.0)); end = _point(core._arg(args, "to", "end"), (float(width), float(height)))
    kind = str(core._arg(args, "gradientType", "type", default="linear")).lower()
    if kind not in ("linear", "radial"): raise core.OpError("gradientType must be linear or radial.", "INVALID_ARGUMENT")
    stops = gradient_stops(args, gui); x, y, w, h = _rect(args, width, height); opacity = _opacity(args)
    check = budget.checker(args); check()
    gradient = gui.QRadialGradient(qt.QPointF(*start), max(1.0, math.hypot(end[0] - start[0], end[1] - start[1]))) if kind == "radial" else gui.QLinearGradient(qt.QPointF(*start), qt.QPointF(*end))
    for offset, color in stops: gradient.setColorAt(offset, color)
    image = _overlay_image(width, height); painter = gui.QPainter(image)
    try: painter.fillRect(qt.QRectF(x, y, w, h), gui.QBrush(gradient))
    finally: painter.end()
    _commit_overlay(doc, node, image, opacity, check)
    return {"gradientType": kind, "stops": len(stops)}


def gradient_fill(args):
    doc = core._active_document(args); depth = raster.depth_bytes(doc); node = raster.paint_target(args, doc)
    result = {"op": "gradient_fill", "layer": str(node.name())}; result.update(paint_gradient(doc, node, args))
    if depth == 2: result["note"] = "Gradient is rendered from an 8-bit source onto the 16-bit layer."
    return result


def paint_shape(args, points):
    doc = core._active_document(args); raster.depth_bytes(doc); node = raster.paint_target(args, doc); qt, gui = core._qt()
    shape = str(core._arg(args, "shape", "kind", default="rect")).lower(); fill = core._arg(args, "fill", "fillColor", "color"); stroke = core._arg(args, "stroke", "strokeColor", "borderColor")
    width = max(1.0, core._float_arg(args, ("strokeWidth", "lineWidth", "width") if shape == "line" else ("strokeWidth", "lineWidth"), 4.0)); opacity = _opacity(args)
    if shape == "line" and not stroke: stroke = fill or "#000000"
    fill_color = raster.color_of(gui, fill) if fill else None; stroke_color = raster.color_of(gui, stroke) if stroke else None
    check = budget.checker(args); check()
    image = _overlay_image(int(doc.width()), int(doc.height())); painter = gui.QPainter(image)
    try:
        painter.setRenderHint(core._qt_enum(gui.QPainter, "RenderHint", "Antialiasing"), True)
        painter.setBrush(gui.QBrush(fill_color) if fill_color else core._qt_enum(qt.Qt, "BrushStyle", "NoBrush"))
        painter.setPen(gui.QPen(stroke_color, width) if stroke_color else core._qt_enum(qt.Qt, "PenStyle", "NoPen"))
        if shape in ("rect", "rectangle", "ellipse", "circle"):
            if len(points) >= 2: x0, y0 = points[0][0], points[0][1]; x1, y1 = points[1][0], points[1][1]; rect = qt.QRectF(min(x0, x1), min(y0, y1), abs(x1 - x0), abs(y1 - y0))
            else: rect = qt.QRectF(core._float_arg(args, ("x", "left"), 0.0), core._float_arg(args, ("y", "top"), 0.0), core._float_arg(args, ("width", "w"), 100.0), core._float_arg(args, ("height", "h"), 100.0))
            painter.drawEllipse(rect) if shape in ("ellipse", "circle") else painter.drawRect(rect)
        elif shape == "line" and len(points) >= 2: painter.drawLine(qt.QPointF(points[0][0], points[0][1]), qt.QPointF(points[1][0], points[1][1]))
        elif shape in ("polygon", "polyline", "path") and points:
            polygon = gui.QPolygonF([qt.QPointF(p[0], p[1]) for p in points]); painter.drawPolygon(polygon) if shape == "polygon" else painter.drawPolyline(polygon)
        else: raise core.OpError("Unsupported shape: " + shape, "INVALID_ARGUMENT")
    finally: painter.end()
    _commit_overlay(doc, node, image, opacity, check)
    return {"op": "paint_shape", "shape": shape, "layer": str(node.name())}
