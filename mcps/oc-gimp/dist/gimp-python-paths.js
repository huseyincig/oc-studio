/**
 * Vector path import, stroke and path-to-selection ops for the static oc-gimp script.
 * Emitted before GIMP_PYTHON_RETOUCH; names defined elsewhere are only resolved at call time.
 */
export const GIMP_PYTHON_PATHS = String.raw `
_PATH_EDIT_OPS = ("import_svg_path", "stroke_path")


def _find_path(img, op):
    name = op.get("pathName")
    if not isinstance(name, str) or not name:
        raise ValueError("pathName is required")
    item = img.get_path_by_name(name)
    if item is None:
        raise ValueError("Path not found: " + name)
    return item


def _import_svg_path(img, op):
    # The MCP server validates the SVG and always passes its content, so no file is re-read here.
    svg = op.get("svg")
    if not isinstance(svg, str) or not svg:
        raise ValueError("import_svg_path requires svg content")
    name = str(op.get("name") or "")
    merge = bool(op.get("merge", bool(name)))
    before = {int(item.get_id()) for item in _seq(img.get_paths())}
    result = img.import_paths_from_string(svg, -1, merge, bool(op.get("scale", False)))
    _require(result[0] if isinstance(result, tuple) else result, "SVG path import")
    added = [item for item in _seq(img.get_paths()) if int(item.get_id()) not in before]
    if not added:
        raise ValueError("SVG contains no importable paths")
    if name:
        if len(added) > 1:
            raise ValueError("name applies to a single path; pass merge: true")
        added[0].set_name(name)
    return {"paths": [str(item.get_name()) for item in added]}


def _stroke_path(img, layer, op):
    item = _find_path(img, op)
    method = _choice(op, "strokeMethod", ("line", "paint"), "line")
    color = _paint_color(op)
    width = _finite(op, "lineWidth", 0.1, 1000, 2)
    brush = _brush_settings(op)
    Gimp.context_push()
    try:
        Gimp.context_set_foreground(color)
        Gimp.context_set_antialias(True)
        if method == "line":
            _require(Gimp.context_set_opacity(brush[2]), "Set opacity")
            _require(Gimp.context_set_stroke_method(Gimp.StrokeMethod.LINE), "Set stroke method")
            _require(Gimp.context_set_line_width(width), "Set line width")
        else:
            _set_brush(*brush)
            _require(Gimp.context_set_stroke_method(Gimp.StrokeMethod.PAINT_METHOD), "Set stroke method")
        _require(layer.edit_stroke_item(item), "stroke_path")
    finally:
        Gimp.context_pop()
    return {"layerId": _lid(layer), "pathName": str(item.get_name()), "destructive": True}


def _apply_path_edit_op(img, layer, op, kind):
    if kind == "import_svg_path":
        return _import_svg_path(img, op)
    return _stroke_path(img, layer, op)


def _apply_path_selection_op(img, operation, op):
    item = _find_path(img, op)
    _choice(op, "operation", ("replace", "add", "subtract", "intersect"), "replace")
    Gimp.context_push()
    try:
        Gimp.context_set_antialias(bool(op.get("antialias", True)))
        _require(img.select_item(operation, item), "path_to_selection")
    finally:
        Gimp.context_pop()
    return {"pathName": str(item.get_name()), "bounds": _selection_bounds(img)}
`;
//# sourceMappingURL=gimp-python-paths.js.map