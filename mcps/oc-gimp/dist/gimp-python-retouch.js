/**
 * User filter options, transforms, layer groups, heal/clone retouch and color profile helpers for the static
 * oc-gimp script. Emitted before GIMP_PYTHON_OPS; names defined there are only resolved at call time.
 */
export const GIMP_PYTHON_RETOUCH = String.raw `
_AUX_PADS = {"gegl:displace": ("aux", "aux2"), "gegl:variable-blur": ("aux",), "gegl:lens-blur": ("aux",)}
_AUX_REQUIRED = ("gegl:displace", "gegl:variable-blur")


def _require_operation(operation):
    has_operation = getattr(Gegl, "has_operation", None)
    if operation.startswith("gegl:") and has_operation is not None and not has_operation(operation):
        raise ValueError("Filter operation %s is not available in this GIMP/GEGL build" % operation)


def _require_mode(name):
    mode = _layer_mode(name)
    if mode is None:
        raise ValueError("Unknown blendMode: %s" % (name,))
    return mode


def _filter_blend_options(op):
    blend, opacity = op.get("blendMode"), op.get("opacity")
    if blend is not None:
        blend = _require_mode(blend)
    if opacity is not None and (isinstance(opacity, bool) or not isinstance(opacity, (int, float)) or not 0 <= opacity <= 1):
        raise ValueError("Filter opacity must be a number from 0 to 1")
    return blend, opacity


def _add_user_filter(img, layer, operation, op):
    props = op.get("properties", op.get("props", op.get("settings", {}))) or {}
    aux_ref = op.get("auxInputLayer")
    merge = bool(op.get("merge", False))
    if operation == "gimp:curves":
        if props or any(op.get(key) is not None for key in ("blendMode", "opacity", "auxInputLayer")) or op.get("merge") is False:
            raise ValueError("gimp:curves is applied destructively from points (and channel) only")
        _fallback_grade(layer, "curves", op)
        return {"ok": True, "target": _lid(layer), "operation": operation, "merged": True, "destructive": True}
    blend, opacity = _filter_blend_options(op)
    aux = []
    if aux_ref is None:
        if operation in _AUX_REQUIRED:
            raise ValueError(operation + " requires auxInputLayer")
    else:
        if operation not in _AUX_PADS:
            raise ValueError("auxInputLayer is not supported by " + operation)
        if op.get("merge") is False:
            raise ValueError("Filters with auxInputLayer cannot stay non-destructive; omit merge or pass merge: true")
        source = _find_layer(img, aux_ref)
        aux = [(pad, source) for pad in _AUX_PADS[operation]]
        merge = True
    flt = _add_filter(layer, operation, str(op.get("name") or operation), props, merge=merge, blend=blend, opacity=opacity, aux=aux)
    return {"ok": True, "target": _lid(layer), "filter": _filter_info(flt), "merged": merge, "destructive": merge}


_COMPOSITE_MODES = ("auto", "union", "clip_to_backdrop", "clip_to_layer", "intersection")


def _apply_layer_extras(layer, op):
    if op.get("compositeMode") is not None:
        key = str(op.get("compositeMode")).strip().lower().replace("-", "_")
        if key not in _COMPOSITE_MODES:
            raise ValueError("compositeMode must be one of " + ", ".join(_COMPOSITE_MODES))
        layer.set_composite_mode(getattr(Gimp.LayerCompositeMode, key.upper()))
    if op.get("lockAlpha") is not None:
        layer.set_lock_alpha(bool(op.get("lockAlpha")))


_PRO_EDIT = ("add_group_layer", "transform_perspective", "shear_layer", "heal_spot", "clone_stroke")


def _finite(op, key, low, high, default=None):
    value = op.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError("%s must be a number from %s to %s" % (key, low, high))
    return float(value)


def _transform(img, label, call):
    if not Gimp.Selection.is_empty(img):
        raise ValueError(label + " transforms the whole layer; run select_none first")
    Gimp.context_push()
    try:
        Gimp.context_set_transform_resize(Gimp.TransformResize.ADJUST)
        result = call()
        if result is None or result is False:
            raise RuntimeError(label + " failed")
        return result
    finally:
        Gimp.context_pop()


def _perspective(img, layer, op):
    limit = MAX_DIM * 2
    values = [_finite(op, "%s%d" % (axis, index), -limit, limit) for index in range(4) for axis in ("x", "y")]
    corners = [(values[i], values[i + 1]) for i in (0, 2, 6, 4)]
    turns = []
    for index in range(4):
        (ax, ay), (bx, by), (cx, cy) = corners[index], corners[(index + 1) % 4], corners[(index + 2) % 4]
        turns.append((bx - ax) * (cy - by) - (by - ay) * (cx - bx))
    if not (all(turn > 0 for turn in turns) or all(turn < 0 for turn in turns)):
        raise ValueError("Degenerate perspective quad: corners are top-left, top-right, bottom-left, bottom-right and must form a convex shape")
    xs, ys = values[0::2], values[1::2]
    _check_dims(max(1, int(math.ceil(max(xs) - min(xs)))), max(1, int(math.ceil(max(ys) - min(ys)))), "Perspective result")
    result = _transform(img, "transform_perspective", lambda: layer.transform_perspective(*values))
    return {"layerId": _lid(result), "destructive": True}


def _shear(img, layer, op):
    axis = str(op.get("axis") or "").strip().lower()
    if axis not in ("horizontal", "vertical"):
        raise ValueError("shear_layer axis must be horizontal or vertical")
    magnitude = _finite(op, "magnitude", -MAX_DIM, MAX_DIM)
    extra = int(math.ceil(abs(magnitude)))
    horizontal = axis == "horizontal"
    _check_dims(int(layer.get_width()) + (extra if horizontal else 0), int(layer.get_height()) + (0 if horizontal else extra), "Shear result")
    orientation = getattr(Gimp.OrientationType, axis.upper())
    result = _transform(img, "shear_layer", lambda: layer.transform_shear(orientation, magnitude))
    return {"layerId": _lid(result), "destructive": True}


def _add_group_layer(img, op):
    members = [_find_layer(img, reference) for reference in (op.get("layers") or [])]
    mode = None
    if op.get("passThrough"):
        if op.get("blendMode") is not None:
            raise ValueError("Use either passThrough or blendMode on a group layer")
        mode = Gimp.LayerMode.PASS_THROUGH
    elif op.get("blendMode") is not None:
        mode = _require_mode(op.get("blendMode"))
    group = Gimp.GroupLayer.new(img, str(op.get("name") or "Group"))
    if group is None:
        raise RuntimeError("Unable to create group layer")
    img.insert_layer(group, None, _insert_position(img, op, 0))
    if mode is not None:
        group.set_mode(mode)
    if op.get("opacity") is not None:
        group.set_opacity(float(op.get("opacity")))
    for index, member in enumerate(members):
        _require(img.reorder_item(member, group, index), "Move layer into group")
    return {"layerId": _lid(group), "name": _lname(group), "children": [_lid(member) for member in members]}


def _retouch(img, layer, op, kind):
    points = op.get("points")
    if points is None and op.get("x") is not None:
        points = [{"x": op.get("x"), "y": op.get("y")}]
    if not isinstance(points, list) or not 1 <= len(points) <= 1024:
        raise ValueError(kind + " requires 1 to 1024 target points (points, or x and y)")
    limit = MAX_DIM * 2
    reference = op.get("sourceLayer", op.get("sourceLayerId"))
    source = layer if reference is None else _find_layer(img, reference)
    target_x, target_y = _offsets(layer)
    source_x, source_y = _offsets(source)
    start_x = _finite(op, "sourceX", -limit, limit) - source_x
    start_y = _finite(op, "sourceY", -limit, limit) - source_y
    strokes = []
    for point in points:
        point = point if isinstance(point, dict) else {}
        strokes.extend((_finite(point, "x", -limit, limit) - target_x, _finite(point, "y", -limit, limit) - target_y))
    size = _finite(op, "brushSize", 1, 1000, 20)
    hardness = _finite(op, "hardness", 0, 1, 0.5)
    opacity = _finite(op, "opacity", 0, 100, 100)
    Gimp.context_push()
    try:
        brush = _safe(lambda: Gimp.Brush.get_by_name("2. Hardness 050"), None)
        if brush is not None:
            _require(Gimp.context_set_brush(brush), "Set brush")
        _require(Gimp.context_set_brush_size(size), "Set brush size")
        _require(Gimp.context_set_brush_hardness(hardness), "Set brush hardness")
        _require(Gimp.context_set_opacity(opacity), "Set brush opacity")
        if kind == "heal_spot":
            _require(Gimp.heal(layer, source, start_x, start_y, strokes), "Heal")
        else:
            _require(Gimp.clone(layer, source, Gimp.CloneType.IMAGE, start_x, start_y, strokes), "Clone")
    finally:
        Gimp.context_pop()
    return {"layerId": _lid(layer), "sourceLayerId": _lid(source), "points": len(points), "destructive": True}


def _apply_pro_edit(img, layer, op, kind):
    if kind == "add_group_layer":
        return _add_group_layer(img, op)
    if kind == "transform_perspective":
        return _perspective(img, layer, op)
    if kind == "shear_layer":
        return _shear(img, layer, op)
    return _retouch(img, layer, op, kind)


def _convert_color_profile(img, op):
    profile = str(op.get("profile") or "srgb").strip().lower()
    if profile != "srgb":
        raise ValueError("convert_color_profile supports only the srgb profile")
    _require(img.convert_color_profile(Gimp.ColorProfile.new_rgb_srgb(), Gimp.ColorRenderingIntent.RELATIVE_COLORIMETRIC, True), "convert_color_profile")
    return {"ok": True, "profile": profile, "destructive": True}
`;
//# sourceMappingURL=gimp-python-retouch.js.map