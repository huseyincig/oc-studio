"""Position, scale, rotate, flip and fit the pixels of one paint layer."""
import math

try:
    from . import ops as core, raster
except Exception:
    import ops as core
    import raster

FITS = ("contain", "cover")


def _number(args, name, default, low, high):
    value = core._float_arg(args, (name,), default)
    if not math.isfinite(value) or not low <= value <= high: raise core.OpError("%s must be between %g and %g." % (name, low, high), "INVALID_ARGUMENT")
    return value


def parameters(args, source_w, source_h, canvas_w, canvas_h, default_fit=None):
    """(scale_x, scale_y, degrees, width, height) of the transformed bounding box, plus the fit mode."""
    fit = core._arg(args, "fit", default=default_fit)
    if fit is not None and fit not in FITS: raise core.OpError("fit must be contain or cover.", "INVALID_ARGUMENT")
    degrees = _number(args, "rotate", 0.0, -3600.0, 3600.0); cos, sin = abs(math.cos(math.radians(degrees))), abs(math.sin(math.radians(degrees)))
    sx = _number(args, "scaleX", 1.0, 0.001, 100.0); sy = _number(args, "scaleY", 1.0, 0.001, 100.0)
    if fit:
        box_w = source_w * sx * cos + source_h * sy * sin; box_h = source_w * sx * sin + source_h * sy * cos
        factor = (min if fit == "contain" else max)(canvas_w / box_w, canvas_h / box_h); sx *= factor; sy *= factor
    width = max(1, int(math.ceil(source_w * sx * cos + source_h * sy * sin - 1e-6))); height = max(1, int(math.ceil(source_w * sx * sin + source_h * sy * cos - 1e-6)))
    if width > core.MAX_CANVAS_DIMENSION or height > core.MAX_CANVAS_DIMENSION or width * height > core.MAX_CANVAS_PIXELS:
        raise core.OpError("Transformed size %dx%d exceeds the canvas limits." % (width, height), "INVALID_ARGUMENT")
    if core._bool_arg(core._arg(args, "flipH")): sx = -sx
    if core._bool_arg(core._arg(args, "flipV")): sy = -sy
    return (sx, sy, degrees, width, height), fit


def render(source, params):
    qt, gui = core._qt(); sx, sy, degrees, width, height = params
    image = gui.QImage(width, height, source.format())
    image.fill(gui.QColor(0, 0, 0, 0)); painter = gui.QPainter(image)
    try:
        painter.setRenderHint(core._qt_enum(gui.QPainter, "RenderHint", "SmoothPixmapTransform"), True)
        painter.translate(width / 2.0, height / 2.0); painter.rotate(degrees); painter.scale(sx, sy)
        painter.drawImage(qt.QPointF(-source.width() / 2.0, -source.height() / 2.0), source)
    finally: painter.end()
    return image


def origin(args, width, height, center_x, center_y):
    """Explicit x/y are the new top-left corner; otherwise keep the given centre."""
    x = core._int_arg(args, ("x",), math.floor(center_x - width / 2.0)); y = core._int_arg(args, ("y",), math.floor(center_y - height / 2.0))
    if max(abs(x), abs(y)) > 2 * core.MAX_CANVAS_DIMENSION: raise core.OpError("x/y are out of range.", "INVALID_ARGUMENT")
    return x, y


def transform_layer(doc, args):
    qt, gui = core._qt(); raster.depth_bytes(doc); node = raster.paint_target(args, doc)
    if raster.node_type(node) != "paintlayer": raise core.OpError("transform_layer requires a paint layer.", "INVALID_ARGUMENT")
    bounds = core._call(node, "bounds", default=None)
    bx, by, bw, bh = (core._rect_value(bounds, name) for name in ("x", "y", "width", "height"))
    if bw <= 0 or bh <= 0: raise core.OpError("Layer %s has no pixels to transform." % node.name(), "INVALID_OPERATION")
    if bw * bh > core.MAX_CANVAS_PIXELS: raise core.OpError("Layer content is too large to transform.", "INVALID_ARGUMENT")
    canvas_w, canvas_h = int(doc.width()), int(doc.height()); params, fit = parameters(args, bw, bh, canvas_w, canvas_h); width, height = params[3], params[4]
    x, y = origin(args, width, height, *((canvas_w / 2.0, canvas_h / 2.0) if fit else (bx + bw / 2.0, by + bh / 2.0)))
    unit = raster.pixel_size(doc, node)
    source = raster.image_from_bgra(gui, raster.read_region(node, bx, by, bw, bh, unit), bw, bh, unit)
    pixels = raster.bgra_from_image(qt, render(source, params), unit)
    raster.write_region(doc, node, bytes(bw * bh * unit), bx, by, bw, bh)
    raster.write_region(doc, node, pixels, x, y, width, height)
    result = {"op": "transform_layer", "layer": core._node_info(node), "bounds": {"x": x, "y": y, "width": width, "height": height}}
    if core._call(node, "childNodes", default=[]): result["warnings"] = ["Masks on this layer were not transformed."]
    return result
