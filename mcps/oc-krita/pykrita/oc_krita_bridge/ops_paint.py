"""Paint op dispatch: raster brush/fill handlers and the opt-in native brush stroke."""
import hashlib, math, os

try:
    from . import ops as core, ops_selection as selections, brush, fill, raster
except Exception:
    import ops as core
    import ops_selection as selections
    import brush
    import fill
    import raster


def _parse_points(args):
    raw = core._arg(args, "points", "path", "stroke", default=[]); raw = raw if isinstance(raw, (list, tuple)) else []
    if len(raw) > core.MAX_STROKE_POINTS: raise core.OpError("Stroke exceeds the %d point limit." % core.MAX_STROKE_POINTS, "INVALID_ARGUMENT")
    try: points = [(float(p.get("x", 0)), float(p.get("y", 0)), float(p.get("pressure", 1.0))) if isinstance(p, dict) else (float(p[0]), float(p[1]), float(p[2]) if len(p) > 2 else 1.0) for p in raw if isinstance(p, dict) or (isinstance(p, (list, tuple)) and len(p) >= 2)]
    except (TypeError, ValueError) as exc: raise core.OpError("Stroke points must be numeric.", "INVALID_ARGUMENT") from exc
    if not points: raise core.OpError("At least one stroke point is required.", "INVALID_ARGUMENT")
    if not all(math.isfinite(v) and abs(v) <= 4 * core.MAX_CANVAS_DIMENSION for p in points for v in p): raise core.OpError("Stroke points are out of range.", "INVALID_ARGUMENT")
    return points


def _raster_stroke(args, erase=False): return brush.stroke(args, _parse_points(args), erase)


def _preset_resources(app):
    resources = core._call(app, "resources", "preset", default=None) or []
    return list(resources.values() if isinstance(resources, dict) else resources)


def _find_preset(app, wanted):
    selected = next((r for r in _preset_resources(app) if str(core._call(r, "name", default="")) == wanted), None)
    if selected is None: raise core.OpError("Brush preset not found: " + wanted, "BRUSH_NOT_FOUND")
    return selected


def _op_brush_list(args):
    query = str(core._arg(args, "query", "search", default="")).lower(); presets = []
    for resource in _preset_resources(core._krita()):
        name = str(core._call(resource, "name", default="")); filename = str(core._call(resource, "filename", default=""))
        if query and query not in name.lower() and query not in filename.lower(): continue
        presets.append({"name": name, "fileName": filename})
    presets.sort(key=lambda item: item["name"].lower()); limit = max(1, min(1000, core._int_arg(args, ("limit",), 200))); return {"presets": presets[:limit], "count": len(presets[:limit]), "total": len(presets)}


def _find_view(doc):
    """Return (window, view) showing `doc`, preferring the active window and view."""
    app = core._krita(); active = core._call(app, "activeWindow", default=None)
    for window in [active] + list(core._call(app, "windows", default=[]) or []):
        if window is None: continue
        for view in [core._call(window, "activeView", default=None)] + list(core._call(window, "views", default=[]) or []):
            if view is not None and core._call(view, "document", default=None) == doc: return window, view
    return None, None


def _brush_values(args):
    values = []
    if core._arg(args, "size", "brushSize", "width") is not None: values.append(("setBrushSize", max(1.0, core._float_arg(args, ("size", "brushSize", "width"), 8.0))))
    for key, setter in (("opacity", "setPaintingOpacity"), ("flow", "setPaintingFlow")):
        if core._arg(args, key) is not None: values.append((setter, max(0.0, min(1.0, core._float_arg(args, (key,), 1.0)))))
    return values


def _view_set(view, setter, value):
    fn = getattr(view, setter, None)
    if not callable(fn): raise core.OpError("Krita View.%s is unavailable." % setter, "UNSUPPORTED_OP")
    try: fn(value)
    except Exception as exc: raise core.OpError("Krita View.%s failed: %s" % (setter, exc), "OP_FAILED") from exc


def _op_set_brush(args):
    wanted = str(core._arg(args, "name", "preset", "brush", default="")).strip()
    if not wanted: raise core.OpError("Brush preset name is required.", "INVALID_ARGUMENT")
    app = core._krita(); selected = _find_preset(app, wanted)
    view = _find_view(core._active_document(args))[1] or core._call(core._call(app, "activeWindow", default=None), "activeView", default=None)
    if view is None: raise core.OpError("No Krita view is available to receive the brush preset.", "NO_ACTIVE_VIEW")
    _view_set(view, "setCurrentBrushPreset", selected)
    for setter, value in _brush_values(args): _view_set(view, setter, value)
    return {"name": wanted, "selected": True}


def _managed_color_class():
    try:
        from krita import ManagedColor
        return ManagedColor
    except Exception:
        return None


def _managed_color(color_class, value):
    _qt_core, gui = core._qt(); color = gui.QColor(value)
    if not color.isValid(): color = gui.QColor("#000000")
    if hasattr(color_class, "fromQColor"): return color_class.fromQColor(color)
    managed = color_class("RGBA", "U8", "")
    managed.setComponents([color.blueF(), color.greenF(), color.redF(), 1.0])
    return managed


def _native_blocker(doc, node):
    """Reason native brush strokes cannot run on this host/layer, or None."""
    if not hasattr(node, "paintLine"): return "Node.paintLine is unavailable (requires Krita 6.0+)."
    # Live Krita 6.0.1 (Linux) and 6.0.5 (macOS) segfaulted in paintLine from the background bridge.
    if os.environ.get("OC_KRITA_EXPERIMENTAL_NATIVE_STROKE", "").strip() != "1":
        return "Native Krita 6.x paintLine is disabled by default (background Krita 6.0.x segfaults on it); omit preset, pass fallback: 'raster', or set OC_KRITA_EXPERIMENTAL_NATIVE_STROKE=1 to opt in."
    if hasattr(node, "paintAbility"):
        ability = str(core._call(node, "paintAbility", default="UNKNOWN"))
        if ability != "PAINT": return "Layer cannot be painted with a brush (paintAbility: %s)." % ability
    view = _find_view(doc)[1]
    if view is None: return "No Krita view is attached to the target document; open it in a Krita window."
    # paintLine segfaults Krita without a real canvas; Qt also accepts "offscreen:<options>".
    platform = os.environ.get("QT_QPA_PLATFORM", "").strip().lower().split(":")[0]
    if platform in ("offscreen", "minimal") or core._call(view, "canvas", default=None) is None:
        return "Native brush strokes cannot run under offscreen/minimal Qt platform; open Krita on a desktop display or pass fallback: 'raster'."
    if not hasattr(view, "setCurrentBrushPreset"): return "View.setCurrentBrushPreset is unavailable."
    if _managed_color_class() is None or not hasattr(view, "setForeGroundColor"): return "The Krita foreground color API is unavailable."
    return None


def _pixel_digest(doc, node):
    raw = core._node_pixel_bytes(node, (0, 0, int(doc.width()), int(doc.height())))
    return hashlib.sha256(raw).hexdigest()


def _native_stroke(args, doc, node, preset):
    points = _parse_points(args); values = _brush_values(args); color = str(core._arg(args, "color", "hex", default="#000000"))
    selected = _find_preset(core._krita(), preset); qt, _gui = core._qt(); foreground = _managed_color(_managed_color_class(), color)
    window, view = _find_view(doc); previous_view = core._call(window, "activeView", default=None)
    # libkis paints with the active view's resources, so the target view has to be the active one.
    if previous_view is not None and previous_view != view: core._call(window, "showView", view)
    # Preset goes first on restore too: selecting it resets size, opacity and flow.
    saved = [(setter, core._call(view, getter, default=None)) for getter, setter in (("currentBrushPreset", "setCurrentBrushPreset"), ("brushSize", "setBrushSize"), ("paintingOpacity", "setPaintingOpacity"), ("paintingFlow", "setPaintingFlow"), ("foregroundColor", "setForeGroundColor"), ("eraserMode", "setEraserMode"))]
    warnings = []; core._call(doc, "waitForDone"); before = _pixel_digest(doc, node)
    try:
        _view_set(view, "setCurrentBrushPreset", selected)
        for setter, value in values: _view_set(view, setter, value)
        _view_set(view, "setForeGroundColor", foreground)
        if hasattr(view, "setEraserMode"): _view_set(view, "setEraserMode", False)
        size = core._call(view, "brushSize", default=None)
        for index in range(max(1, len(points) - 1)):
            start = points[index]; end = points[index + 1] if index + 1 < len(points) else start
            try: node.paintLine(qt.QPoint(core._int_round(start[0]), core._int_round(start[1])), qt.QPoint(core._int_round(end[0]), core._int_round(end[1])), max(0.0, min(1.0, start[2])), max(0.0, min(1.0, end[2])))
            except Exception as exc: raise core.OpError("Krita paintLine failed: %s" % exc, "OP_FAILED") from exc
        core._refresh(doc)
    finally:
        core._call(doc, "waitForDone")
        for setter, value in saved:
            if value is None: continue
            try: getattr(view, setter)(value)
            except Exception as exc: warnings.append("Could not restore View.%s: %s" % (setter, exc))
        if previous_view is not None and previous_view != view: core._call(window, "showView", previous_view)
    changed = _pixel_digest(doc, node) != before
    if not changed: warnings.append("The stroke changed no pixels; check layer visibility/lock, selection, brush size/opacity and coordinates.")
    result = {"op": "paint_stroke", "layer": str(node.name()), "points": len(points), "color": color, "size": size, "preset": preset, "engine": "native", "pixelsChanged": changed}
    if warnings: result["warnings"] = warnings
    return result


def _paint_stroke(args):
    preset = str(core._arg(args, "preset", default="")).strip()
    if not preset: return _raster_stroke(args)
    fallback = core._arg(args, "fallback")
    if fallback not in (None, "raster"): raise core.OpError("fallback must be \"raster\" when provided.", "INVALID_ARGUMENT")
    doc = core._active_document(args); node = core._layer_from_args(args, doc); reason = _native_blocker(doc, node)
    if reason is None: return _native_stroke(args, doc, node, preset)
    if fallback != "raster": raise core.OpError("%s Pass fallback: \"raster\" to paint without the brush preset." % reason, "NATIVE_STROKE_UNAVAILABLE")
    result = _raster_stroke(args); result.update({"preset": preset, "fallbackReason": reason})
    return result


def _paint_shape(args):
    return fill.paint_shape(args, _parse_points(args) if core._arg(args, "points") is not None else [])


def _clear_layer(args):
    doc = core._active_document(args); raster.depth_bytes(doc); node = raster.paint_target(args, doc)
    width, height = int(doc.width()), int(doc.height()); result = {"op": "clear_layer", "layer": str(node.name())}
    locked = bool(core._call(node, "alphaLocked", default=False))
    if not locked and raster.selection_mask(doc) is None:
        raster.write_region(doc, node, bytes(width * height * raster.pixel_size(doc, node)), 0, 0, width, height)
    else:
        # Alpha-locked pixels keep their alpha and lose their colour; otherwise the selected area is erased.
        _qt_core, gui = core._qt()
        raster.composite(doc, node, raster.solid_overlay(gui.QColor(0, 0, 0, 255), b"\xff" * (width * height)), 0, 0, width, height, erase=not locked)
    return result


def _op_doc_paint(args):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip()
    handlers = {"list_brush_presets": _op_brush_list, "set_brush": _op_set_brush, "paint_stroke": _paint_stroke, "erase_stroke": lambda a: _raster_stroke(a, True), "smudge": lambda a: brush.smudge(a, _parse_points(a)), "paint_shape": _paint_shape, "flood_fill": fill.flood_fill, "gradient_fill": fill.gradient_fill, "clear_layer": _clear_layer, "set_selection": selections._set_selection, "clear_selection": selections._clear_selection}
    for name in ("invert_selection", "grow_selection", "shrink_selection", "feather_selection"):
        handlers[name] = lambda a, selection_op=name: selections._modify_selection(a, selection_op)
    handler = handlers.get(op)
    if handler is None: raise core.OpError("Unsupported paint operation: " + op, "UNSUPPORTED_OP")
    return handler(args)
