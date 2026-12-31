"""Locked, non-exportable construction guides and reference layers, and temporary layer hiding for renders."""
import contextlib, math, os

try:
    from . import ops as core, images, raster, transform
except Exception:
    import ops as core
    import images
    import raster
    import transform

GUIDE_PREFIX = "[guide] "
REFERENCE_PREFIX = "[ref] "
GUIDES = ("perspective_1pt", "perspective_2pt", "head_proportions", "grid", "thirds")


def is_non_exportable(node):
    return str(core._call(node, "name", default="")).startswith((GUIDE_PREFIX, REFERENCE_PREFIX))


def subtree(node):
    stack = [node]
    while stack:
        current = stack.pop()
        yield current
        stack.extend(core._call(current, "childNodes", default=[]) or [])


def all_nodes(doc):
    for child in core._call(core._call(doc, "rootNode", default=None), "childNodes", default=[]) or []:
        yield from subtree(child)


def protected_prefix(name):
    return next((prefix for prefix in (GUIDE_PREFIX, REFERENCE_PREFIX) if str(name).startswith(prefix)), None)


@contextlib.contextmanager
def hidden_layers(doc, names=(), include_references=False):
    """Hide non-exportable and named layers for one render, then restore. Yields the hidden layer names."""
    if not isinstance(names, (list, tuple)) or not all(isinstance(item, str) for item in names):
        raise core.OpError("hideLayers must be a list of layer names.", "INVALID_ARGUMENT")
    targets = [core._find_node(doc, name) for name in names]
    if not include_references: targets += [node for node in all_nodes(doc) if is_non_exportable(node)]
    saved = [(node, True) for node in targets if bool(core._call(node, "visible", default=True))]
    try:
        for node, _visible in saved: node.setVisible(False)
        if saved: core._refresh(doc)
        yield sorted({str(node.name()) for node in targets})
    finally:
        for node, visible in saved: core._call(node, "setVisible", visible)
        if saved: core._refresh(doc)


def _unique_name(doc, base):
    name, index = base, 2
    while core._find_node_optional(doc, name) is not None: name, index = "%s %d" % (base, index), index + 1
    return name


def _attach_locked(doc, name, args, default_opacity, fill):
    """Create a top paint layer, let `fill(node)` write it, lock it and keep the artist's active layer."""
    previous = core._call(doc, "activeNode", default=None)
    node = core._call(doc, "createNode", _unique_name(doc, name), "paintlayer", default=None)
    core._attach_node(doc, node)
    try: fill(node)
    except Exception:
        core._call(core._call(node, "parentNode", default=None), "removeChildNode", node)
        raise
    finally:
        if previous is not None: core._call(doc, "setActiveNode", previous)
    core._set_opacity(node, core._arg(args, "opacity", default=default_opacity)); node.setLocked(True); core._refresh(doc)
    return node


def _point(value):
    try: point = (float(value["x"]), float(value["y"])) if isinstance(value, dict) else (float(value[0]), float(value[1]))
    except (TypeError, ValueError, KeyError, IndexError) as exc: raise core.OpError("A point is [x, y] or { x, y }.", "INVALID_ARGUMENT") from exc
    if not all(math.isfinite(v) and abs(v) <= 4 * core.MAX_CANVAS_DIMENSION for v in point): raise core.OpError("Point is out of range.", "INVALID_ARGUMENT")
    return point


def _count(args, name, default, low, high):
    value = core._int_arg(args, (name,), default)
    if not low <= value <= high: raise core.OpError("%s must be between %d and %d." % (name, low, high), "INVALID_ARGUMENT")
    return value


def _rays(point, count, width, height):
    reach = math.hypot(point[0] - width / 2.0, point[1] - height / 2.0) + width + height
    return [[point[0], point[1], point[0] + math.cos(2 * math.pi * i / count) * reach, point[1] + math.sin(2 * math.pi * i / count) * reach] for i in range(count)]


def guide_geometry(args, width, height):
    """(lines, metadata) in canvas coordinates for one guide kind."""
    kind = str(core._arg(args, "guide", default="")).strip().lower(); info = {}; lines = []
    if kind not in GUIDES: raise core.OpError("guide must be one of: %s." % ", ".join(GUIDES), "INVALID_ARGUMENT")
    horizon = core._float_arg(args, ("horizonY",), height / 2.0)
    if kind.startswith("perspective"):
        if kind == "perspective_1pt":
            points = [_point(core._arg(args, "vanishingPoint", default=[width / 2.0, horizon]))]
            horizon = points[0][1]; info["vanishingPoint"] = list(points[0])
        else:
            raw = core._arg(args, "vanishingPoints", default=[[-0.25 * width, horizon], [1.25 * width, horizon]])
            if not isinstance(raw, list) or len(raw) != 2: raise core.OpError("perspective_2pt needs exactly two vanishingPoints.", "INVALID_ARGUMENT")
            points = [_point(item) for item in raw]
            if abs(points[0][1] - points[1][1]) > 1e-6: info["tiltedHorizon"] = True
            horizon = points[0][1]; info["vanishingPoints"] = [list(p) for p in points]
        rays = _count(args, "rays", 24, 4, 180)
        for point in points: lines += _rays(point, rays, width, height)
        lines.append([points[0][0] if len(points) == 2 else 0, horizon, points[1][0] if len(points) == 2 else width, points[1][1] if len(points) == 2 else horizon])
        if len(points) == 2 and not info.get("tiltedHorizon"): lines[-1] = [0, horizon, width, horizon]
        info["horizonY"] = horizon
    elif kind == "head_proportions":
        heads = core._float_arg(args, ("heads",), 7.5); top = core._float_arg(args, ("y",), height * 0.05)
        total = core._float_arg(args, ("height",), height * 0.9); center = core._float_arg(args, ("x",), width / 2.0)
        if not (1 <= heads <= 20 and total > 0 and all(math.isfinite(v) for v in (heads, top, total, center))):
            raise core.OpError("heads must be 1..20 and height positive.", "INVALID_ARGUMENT")
        unit = total / heads; marks = [top + i * unit for i in range(int(math.floor(heads)) + 1)]
        if top + total - marks[-1] > 1e-6: marks.append(top + total)
        lines = [[center - unit, y, center + unit, y] for y in marks] + [[center, top, center, top + total]]
        info.update({"headHeight": unit, "heads": heads, "headLines": marks, "centerX": center})
    else:
        columns = 3 if kind == "thirds" else _count(args, "columns", 8, 1, 200); rows = 3 if kind == "thirds" else _count(args, "rows", 8, 1, 200)
        lines = [[width * i / columns, 0, width * i / columns, height] for i in range(1, columns)] + [[0, height * i / rows, width, height * i / rows] for i in range(1, rows)]
    info.update({"guide": kind, "lines": [[round(v, 2) for v in line] for line in lines]})
    return lines, info


def add_guide_layer(doc, args):
    qt, gui = core._qt(); raster.depth_bytes(doc); width, height = int(doc.width()), int(doc.height())
    lines, info = guide_geometry(args, width, height)
    color = raster.color_of(gui, core._arg(args, "color", default="#00a2ff")); stroke = core._float_arg(args, ("strokeWidth",), max(1.0, round(max(width, height) / 1500.0)))
    if not 0.5 <= stroke <= 64: raise core.OpError("strokeWidth must be between 0.5 and 64.", "INVALID_ARGUMENT")

    def draw(node):
        image = gui.QImage(width, height, core._qt_enum(gui.QImage, "Format", "Format_ARGB32")); image.fill(gui.QColor(0, 0, 0, 0))
        painter = gui.QPainter(image)
        try:
            painter.setRenderHint(core._qt_enum(gui.QPainter, "RenderHint", "Antialiasing"), True); painter.setPen(gui.QPen(color, stroke))
            for x0, y0, x1, y1 in lines: painter.drawLine(qt.QPointF(x0, y0), qt.QPointF(x1, y1))
        finally: painter.end()
        raster.composite(doc, node, bytearray(core._image_raw(image, qt)), 0, 0, width, height, use_selection=False)

    node = _attach_locked(doc, GUIDE_PREFIX + info["guide"], args, 0.6, draw)
    result = {"op": "add_guide_layer", "layer": core._node_info(node), "exportable": False}; result.update(info)
    return result


def import_reference_layer(doc, args, source):
    qt, gui = core._qt(); raster.depth_bytes(doc)
    image = images.load_raster(source)
    canvas_w, canvas_h = int(doc.width()), int(doc.height()); params, _fit = transform.parameters(args, image.width(), image.height(), canvas_w, canvas_h, "contain")
    width, height = params[3], params[4]; x, y = transform.origin(args, width, height, canvas_w / 2.0, canvas_h / 2.0)

    def load(node):
        placed = transform.render(raster.native_image(doc, gui, image), params)
        raster.write_region(doc, node, raster.bgra_from_image(qt, placed, raster.pixel_size(doc, node)), x, y, width, height)

    node = _attach_locked(doc, REFERENCE_PREFIX + os.path.basename(source), args, 0.5, load)
    return {"op": "import_reference_layer", "layer": core._node_info(node), "source": source, "exportable": False, "bounds": {"x": x, "y": y, "width": width, "height": height}}
