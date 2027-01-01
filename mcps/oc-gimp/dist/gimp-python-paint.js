/**
 * Brush stroke helpers and dodge/burn, smudge and airbrush ops for the static oc-gimp script.
 * Emitted before GIMP_PYTHON_RETOUCH; names defined elsewhere are only resolved at call time.
 */
export const GIMP_PYTHON_PAINT = String.raw `
_PAINT_OPS = ("dodge_burn", "smudge_stroke", "airbrush_stroke")


def _stroke_points(layer, op, kind, minimum=1):
    points = op.get("points")
    if points is None and op.get("x") is not None:
        points = [{"x": op.get("x"), "y": op.get("y")}]
    if not isinstance(points, list) or not minimum <= len(points) <= 1024:
        raise ValueError("%s requires %d to 1024 target points (points, or x and y)" % (kind, minimum))
    limit = MAX_DIM * 2
    offset_x, offset_y = _offsets(layer)
    strokes = []
    for point in points:
        point = point if isinstance(point, dict) else {}
        strokes.extend((_finite(point, "x", -limit, limit) - offset_x, _finite(point, "y", -limit, limit) - offset_y))
    return strokes


def _brush_settings(op):
    return _finite(op, "brushSize", 1, 1000, 20), _finite(op, "hardness", 0, 1, 0.5), _finite(op, "opacity", 0, 100, 100)


def _set_brush(size, hardness, opacity):
    brush = _safe(lambda: Gimp.Brush.get_by_name("2. Hardness 050"), None)
    if brush is not None:
        _require(Gimp.context_set_brush(brush), "Set brush")
    _require(Gimp.context_set_brush_size(size), "Set brush size")
    _require(Gimp.context_set_brush_hardness(hardness), "Set brush hardness")
    _require(Gimp.context_set_opacity(opacity), "Set brush opacity")


def _paint_color(op):
    value = op.get("color", "#000000")
    color = _hex_color(value, None)
    if color is None:
        raise ValueError("color must be a hex or named color")
    return Gegl.Color.new(color)


def _choice(op, key, choices, default):
    value = op.get(key, default)
    if value not in choices:
        raise ValueError("%s must be one of %s" % (key, ", ".join(choices)))
    return value


def _apply_paint_op(img, layer, op, kind):
    strokes = _stroke_points(layer, op, kind, 2 if kind == "smudge_stroke" else 1)
    brush = _brush_settings(op)
    if kind == "dodge_burn":
        exposure = _finite(op, "exposure", 0, 100, 50)
        dodge_type = getattr(Gimp.DodgeBurnType, _choice(op, "mode", ("dodge", "burn"), "dodge").upper())
        tone = getattr(Gimp.TransferMode, _choice(op, "range", ("shadows", "midtones", "highlights"), "midtones").upper())
        call = lambda: Gimp.dodgeburn(layer, exposure, dodge_type, tone, strokes)
    else:
        pressure = _finite(op, "pressure", 0, 100, 50)
        procedure = Gimp.smudge if kind == "smudge_stroke" else Gimp.airbrush
        call = lambda: procedure(layer, pressure, strokes)
    color = _paint_color(op) if kind == "airbrush_stroke" else None
    Gimp.context_push()
    try:
        _set_brush(*brush)
        if color is not None:
            Gimp.context_set_foreground(color)
        _require(call(), kind)
    finally:
        Gimp.context_pop()
    return {"layerId": _lid(layer), "points": len(strokes) // 2, "destructive": True}
`;
//# sourceMappingURL=gimp-python-paint.js.map