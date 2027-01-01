"""Vector, animation and render/export ops split from ops.py to stay within module limits."""
import math, os, sys, time, unicodedata

try:
    from . import ops as core, guides, ops_keyframes
except Exception:
    import ops as core
    import guides
    import ops_keyframes


def _op_doc_vector(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", default="addShapesFromSvg")).strip()
    if op != "addShapesFromSvg": raise core.OpError("Unsupported vector operation: " + op, "UNSUPPORTED_OP")
    svg = core._arg(args, "svg", "markup", "shapes")
    if not isinstance(svg, str) or not svg.strip(): raise core.OpError("svg must be a non-empty string.", "INVALID_ARGUMENT")
    sanitized = core._sanitize_svg(svg)
    if not sanitized.strip(): raise core.OpError("SVG markup is empty after sanitization.", "INVALID_ARGUMENT")
    normalized = unicodedata.normalize("NFC", sanitized); doc = core._active_document(args)
    layer_name = core._arg(args, "layer", "layerName", "node")
    if layer_name:
        layer = core._find_node(doc, str(layer_name))
    else:
        layer = core._find_node_optional(doc, "06-vector-text")
        if layer is None:
            layer = core._call(doc, "createVectorLayer", "06-vector-text", default=None) or core._call(doc, "createNode", "06-vector-text", "vectorlayer", default=None)
            if layer is None: raise core.OpError("Krita could not create a vector layer.", "LAYER_CREATE_FAILED")
            core._attach_node(doc, layer)
    add_shapes = getattr(layer, "addShapesFromSvg", None)
    if add_shapes is None: raise core.OpError("Selected layer does not support addShapesFromSvg.", "NOT_VECTOR_LAYER")
    shapes = add_shapes(normalized); core._refresh(doc)
    return {"op": "addShapesFromSvg", "layer": str(layer.name()), "normalized": True, "svgLength": len(normalized), "shapeCount": len(shapes) if hasattr(shapes, "__len__") else None}


def _validate_frame_value(value, label):
    if not isinstance(value, int) or value < 0 or value > core.MAX_FRAME:
        raise core.OpError("%s must be an integer between 0 and %d." % (label, core.MAX_FRAME), "INVALID_ARGUMENT")


def _set_frame(doc, frame):
    _validate_frame_value(int(frame), "frame")
    if not hasattr(doc, "setCurrentTime"): return False
    doc.setCurrentTime(int(frame)); core._refresh(doc); return True


def _check_cancelled(args, label, count):
    is_set = getattr(core._arg(args, "_oc_cancel_event"), "is_set", None)
    if callable(is_set) and is_set():
        raise core.OpError("%s was cancelled after %d file(s)." % (label, count), "BRIDGE_CANCELLED")


def _export_frame_sequence(doc, args, allowed_root):
    target = core.resolve_confined_path(str(core._arg(args, "outputDir", "directory", "outputPath", "path", default="")), allowed_root)
    if os.path.splitext(target)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"):
        directory, pattern = os.path.dirname(target), os.path.basename(target)
    else:
        directory, pattern = target, str(core._arg(args, "pattern", "fileName", default="frame-%04d.png"))
    os.makedirs(directory, exist_ok=True); timeline = core._timeline_info(doc)
    start = core._int_arg(args, ("startFrame", "firstFrame", "start"), timeline["startFrame"])
    end = core._int_arg(args, ("endFrame", "lastFrame", "end"), timeline["endFrame"])
    _validate_frame_value(start, "startFrame"); _validate_frame_value(end, "endFrame")
    if end < start: raise core.OpError("endFrame must be greater than or equal to startFrame.", "INVALID_ARGUMENT")
    if end - start + 1 > core.MAX_FRAME: raise core.OpError("Frame sequence exceeds the %d frame limit." % core.MAX_FRAME, "INVALID_ARGUMENT")
    info = core._info_object(_export_config(doc, args, "png")); written = []
    deadline_raw = core._arg(args, "_oc_deadline_monotonic")
    try: deadline = float(deadline_raw) if deadline_raw is not None else None
    except (TypeError, ValueError): deadline = None
    def _check_deadline():
        _check_cancelled(args, "Frame sequence export", len(written))
        if deadline is not None and time.monotonic() >= deadline:
            raise core.OpError("Frame sequence export timed out at its deadline after %d frame(s)." % len(written), "BRIDGE_TIMEOUT")
    core._call(doc, "setBatchmode", True)
    try:
        for frame in range(start, end + 1):
            _check_deadline()
            _set_frame(doc, frame)
            _check_deadline()
            filename = pattern.replace("{frame:04d}", "%04d" % frame).replace("{frame}", str(frame))
            if "%" in filename:
                try: filename = filename % frame
                except Exception: pass
            output = core.resolve_confined_path(os.path.join(directory, filename), allowed_root)
            result = doc.exportImage(output, info); core._call(doc, "waitForDone")
            if result is False: raise core.OpError("Frame export failed: " + output, "EXPORT_FAILED")
            written.append({"frame": frame, "path": output, "sizeBytes": os.path.getsize(output) if os.path.isfile(output) else 0})
    finally:
        core._call(doc, "setBatchmode", False)
    return {"directory": directory, "pattern": pattern, "startFrame": start, "endFrame": end, "frames": written, "count": len(written)}


def _op_doc_animation(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip(); doc = core._active_document(args)
    if op in ops_keyframes.ACTIONS: return ops_keyframes.run(doc, op, args)
    if op == "configure_timeline":
        fps = core._arg(args, "fps", "playbackSpeed"); start_arg = core._arg(args, "startFrame", "startTime", "firstFrame")
        end_arg = core._arg(args, "endFrame", "lastFrame"); length_arg = core._arg(args, "animationLength", "frameCount", "length")
        start = core._int_arg(args, ("startFrame", "startTime", "firstFrame"), 0) if start_arg is not None else None
        if start is not None: _validate_frame_value(start, "startFrame")
        if end_arg is not None: end = core._int_arg(args, ("endFrame", "lastFrame"), 0); _validate_frame_value(end, "endFrame")
        else: end = None
        if length_arg is not None:
            length = core._int_arg(args, ("animationLength", "frameCount", "length"), 1)
            if length < 1 or length > core.MAX_FRAME: raise core.OpError("animationLength must be between 1 and %d." % core.MAX_FRAME, "INVALID_ARGUMENT")
        else: length = None
        fps_value = None
        if fps is not None:
            fps_value = core._int_round(fps)
            if fps_value < 1 or fps_value > core.MAX_FPS: raise core.OpError("fps must be between 1 and %d." % core.MAX_FPS, "INVALID_ARGUMENT")
        current = core._timeline_info(doc)
        if start is not None or end is not None or length is not None:
            new_start = start if start is not None else current["startFrame"]
            if end is None: end = new_start + length - 1 if length is not None else current["endFrame"]
            if end < new_start: raise core.OpError("endFrame must be greater than or equal to startFrame.", "INVALID_ARGUMENT")
            _validate_frame_value(end, "endFrame")
        changes = [("setFramesPerSecond", fps_value)] if fps_value is not None else []
        if end is not None:
            bounds = [("setFullClipRangeStartTime", new_start), ("setFullClipRangeEndTime", end)]
            # Widen first so Krita never sees an inverted range.
            changes += bounds[::-1] if new_start > current["endFrame"] else bounds
        if any(not callable(getattr(doc, name, None)) for name, _ in changes):
            raise core.OpError("Krita does not support configuring the timeline.", "UNSUPPORTED_OP")
        for name, value in changes:
            try: getattr(doc, name)(value)
            except Exception as exc: raise core.OpError("Krita %s failed: %s" % (name, exc), "OP_FAILED") from exc
        core._refresh(doc); info = core._timeline_info(doc); info["op"] = op; return info
    if op == "set_current_frame":
        frame = core._int_arg(args, ("frame", "currentFrame", "time"), 0); _validate_frame_value(frame, "frame")
        if not _set_frame(doc, frame): raise core.OpError("Krita does not support setCurrentTime.", "UNSUPPORTED_OP")
        info = core._timeline_info(doc); info.update({"op": op, "frame": frame, "applied": True}); return info
    if op == "export_frame_sequence":
        with guides.hidden_layers(doc): return _export_frame_sequence(doc, args, allowed_root)
    raise core.OpError("Unsupported animation operation: " + op, "UNSUPPORTED_OP")


def _parse_region(args):
    raw = core._arg(args, "region")
    if raw is None: return None
    try:
        if isinstance(raw, dict): region = (float(raw.get("x", 0)), float(raw.get("y", 0)), float(raw.get("width", 0)), float(raw.get("height", 0)))
        elif isinstance(raw, (list, tuple)) and len(raw) >= 4: region = (float(raw[0]), float(raw[1]), float(raw[2]), float(raw[3]))
        else: raise ValueError("shape")
    except (TypeError, ValueError) as exc: raise core.OpError("region must be an object with numeric x, y, width, height.", "INVALID_ARGUMENT") from exc
    if region[2] <= 0 or region[3] <= 0: raise core.OpError("region width and height must be positive.", "INVALID_ARGUMENT")
    return region


def _parse_max_dimension(args):
    raw = core._arg(args, "maxDimension", "max_dimension")
    if raw is None: return None
    try: value = int(round(float(raw)))
    except (TypeError, ValueError) as exc: raise core.OpError("maxDimension must be a positive number.", "INVALID_ARGUMENT") from exc
    if value < 1: raise core.OpError("maxDimension must be a positive number.", "INVALID_ARGUMENT")
    return min(core.MAX_CANVAS_DIMENSION, value)


def _parse_scale(args):
    raw = core._arg(args, "scale")
    if raw is None: return None
    try: value = float(raw)
    except (TypeError, ValueError) as exc: raise core.OpError("scale must be a number between 0 (exclusive) and 8.", "INVALID_ARGUMENT") from exc
    if not math.isfinite(value) or value <= 0 or value > 8: raise core.OpError("scale must be a number between 0 (exclusive) and 8.", "INVALID_ARGUMENT")
    return value


def _parse_dpi(args):
    raw = core._arg(args, "dpi")
    if raw is None: return None
    try: value = float(raw)
    except (TypeError, ValueError) as exc: raise core.OpError("dpi must be a positive number.", "INVALID_ARGUMENT") from exc
    if not math.isfinite(value) or value <= 0: raise core.OpError("dpi must be a positive number.", "INVALID_ARGUMENT")
    return int(value) if float(value).is_integer() else value


def _is_rgb_document(doc):
    model = str(core._call(doc, "colorModel", default="RGBA") or "RGBA").upper()
    return model.startswith("RGB")


def _export_config(doc, args, fmt):
    """Krita 5.3/6 InfoObject keys per format; JPEG-only `quality` never lands on PNG."""
    normalized = str(fmt or "").lower().lstrip("."); normalized = "jpg" if normalized == "jpeg" else normalized
    alpha = core._bool_arg(core._arg(args, "alpha", "transparency"), True)
    quality = core._arg(args, "quality", "compression")
    rgb = _is_rgb_document(doc)
    if normalized == "png":
        # Without saveSRGBProfile Krita leaves sRGB PNGs untagged; it embeds the written pixels' profile.
        config = {"alpha": alpha, "saveSRGBProfile": True}
        if rgb: config["forceSRGB"] = True
        return config
    if normalized == "jpg":
        config = {"alpha": alpha, "saveProfile": True}
        if rgb: config["forceSRGB"] = True
        if quality is not None: config["quality"] = quality
        return config
    config = {"alpha": alpha}
    if normalized == "webp" and quality is not None: config["quality"] = quality
    return config


def _document_resolution(doc):
    for name in ("resolution", "xRes"):
        fn = getattr(doc, name, None)
        if not callable(fn): continue
        try:
            value = float(fn())
            if math.isfinite(value) and value > 0: return int(value) if value.is_integer() else value
        except Exception: continue
    return None


def _set_document_resolution(doc, dpi):
    fn = getattr(doc, "setResolution", None)
    if not callable(fn): raise core.OpError("Krita does not support setResolution; dpi cannot be applied to this export.", "UNSUPPORTED_OP")
    try: fn(dpi)
    except Exception as exc: raise core.OpError("Krita setResolution failed: %s" % exc, "OP_FAILED") from exc


def _assert_scaled_within_limits(target_w, target_h):
    if target_w > core.MAX_CANVAS_DIMENSION or target_h > core.MAX_CANVAS_DIMENSION or target_w * target_h > core.MAX_CANVAS_PIXELS:
        raise core.OpError("Scaled dimensions %dx%d exceed the canvas limits (%dpx per side, %d pixels)." % (target_w, target_h, core.MAX_CANVAS_DIMENSION, core.MAX_CANVAS_PIXELS), "INVALID_ARGUMENT")


def _transform_exported_image(output, region, max_dimension, scale=None):
    if region is None and max_dimension is None and (scale is None or scale == 1): return False
    _core, gui = core._qt(); image = gui.QImage(output)
    if image.isNull(): raise core.OpError("Krita could not load the exported image for transformation: " + str(output), "OP_FAILED")
    if region is not None:
        x = max(0, min(image.width() - 1, int(round(region[0])))); y = max(0, min(image.height() - 1, int(round(region[1]))))
        w = max(1, min(image.width() - x, int(round(region[2])))); h = max(1, min(image.height() - y, int(round(region[3]))))
        image = image.copy(_core.QRect(x, y, w, h))
    if max_dimension is not None and max(image.width(), image.height()) > max_dimension:
        try:
            image = image.scaled(max_dimension, max_dimension, core._qt_enum(_core.Qt, "AspectRatioMode", "KeepAspectRatio"), core._qt_enum(_core.Qt, "TransformationMode", "SmoothTransformation"))
        except Exception:
            image = image.scaled(max_dimension, max_dimension, core._qt_enum(_core.Qt, "AspectRatioMode", "KeepAspectRatio"))
    if scale is not None and scale != 1:
        target_w = max(1, int(round(image.width() * scale))); target_h = max(1, int(round(image.height() * scale)))
        _assert_scaled_within_limits(target_w, target_h)
        try:
            image = image.scaled(target_w, target_h, core._qt_enum(_core.Qt, "AspectRatioMode", "KeepAspectRatio"), core._qt_enum(_core.Qt, "TransformationMode", "SmoothTransformation"))
        except Exception:
            image = image.scaled(target_w, target_h, core._qt_enum(_core.Qt, "AspectRatioMode", "KeepAspectRatio"))
    if not image.save(output): raise core.OpError("Krita could not save transformed preview: " + output, "EXPORT_FAILED")
    return True


def _export_layers_png(doc, args, allowed_root):
    if _parse_region(args) is not None or _parse_max_dimension(args) is not None or _parse_scale(args) is not None or _parse_dpi(args) is not None:
        raise core.OpError("`region`, `maxDimension`, `scale` and `dpi` are not supported with profile \"layers_png\".", "INVALID_ARGUMENT")
    raw = core._arg(args, "outputDir", "directory", "outputPath", "path", "output")
    if not isinstance(raw, str) or not raw.strip(): raise core.OpError("outputDir is required for layers_png export.", "INVALID_PATH")
    target = core.resolve_confined_path(raw, allowed_root); pattern = str(core._arg(args, "pattern", "fileName", default="{layer}.png"))
    if os.path.splitext(target)[1].lower() in (".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"):
        directory = os.path.dirname(target)
        if core._arg(args, "pattern", "fileName") is None: pattern = os.path.basename(target)
    else: directory = target
    os.makedirs(directory, exist_ok=True)
    root = core._call(doc, "rootNode", default=None); layers = [layer for layer in (core._call(root, "childNodes", default=[]) or []) if layer is not None]
    visible_layers = [layer for layer in layers if bool(core._call(layer, "visible", default=True))]
    saved = [(layer, bool(core._call(layer, "visible", default=True))) for layer in layers]
    info = core._info_object(_export_config(doc, args, "png")); written = []
    core._call(doc, "setBatchmode", True)
    try:
        for layer in visible_layers:
            _check_cancelled(args, "Layer export", len(written))
            for other in layers: core._call(other, "setVisible", other is layer)
            layer_name = str(core._call(layer, "name", default="layer")); safe_name = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in layer_name) or "layer"
            filename = pattern.replace("{layer}", safe_name).replace("{name}", safe_name)
            output = core.resolve_confined_path(os.path.join(directory, filename), allowed_root)
            result = doc.exportImage(output, info); core._call(doc, "waitForDone")
            if result is False: raise core.OpError("Layer export failed: " + output, "EXPORT_FAILED")
            relative = os.path.relpath(output, os.path.realpath(allowed_root)).replace(os.sep, "/")
            written.append({"layer": layer_name, "outputPath": output, "path": output, "relativePath": relative, "sizeBytes": os.path.getsize(output) if os.path.isfile(output) else 0})
    finally:
        for layer, visible in saved: core._call(layer, "setVisible", visible)
        core._call(doc, "setBatchmode", False)
    return {"directory": directory, "pattern": pattern, "outputs": written, "files": [item["outputPath"] for item in written], "layers": [item["layer"] for item in written], "count": len(written)}


def _op_doc_render_export(args, allowed_root=None):
    mode = str(core._arg(args, "mode", default="export")).lower()
    if mode not in ("preview", "export"): raise core.OpError("mode must be 'preview' or 'export'.", "INVALID_ARGUMENT")
    include = core._bool_arg(core._arg(args, "includeReferences"), False)
    if include and mode != "preview": raise core.OpError("includeReferences is preview-only; guides and references are never exported.", "INVALID_ARGUMENT")
    names = core._arg(args, "hideLayers", default=[])
    doc = core._active_document(args)
    raw_output = core._arg(args, "outputPath", "path", "output", "filePath")
    fmt = str(core._arg(args, "format", "type", default="")).lower().lstrip(".") or os.path.splitext(str(raw_output or ""))[1].lower().lstrip(".")
    # A .kra is the project master, so guides and references stay in it.
    keep = include or (mode == "export" and fmt == "kra")
    with guides.hidden_layers(doc, names, keep) as hidden:
        result = _render(doc, args, mode, allowed_root)
    if hidden: result["hiddenLayers"] = hidden
    return result


def _render(doc, args, mode, allowed_root):
    raw_output = core._arg(args, "outputPath", "path", "output", "filePath"); profile = str(core._arg(args, "profile", default="")).strip().lower()
    if profile == "layers_png" or core._bool_arg(core._arg(args, "layers"), False):
        result = _export_layers_png(doc, args, allowed_root); result.update({"mode": mode, "format": "png", "profile": "layers_png"}); return result
    if not isinstance(raw_output, str) or not raw_output.strip(): raise core.OpError("outputPath is required.", "INVALID_PATH")
    output = core.resolve_confined_path(raw_output, allowed_root); fmt = str(core._arg(args, "format", "type", default="")).lower().lstrip(".")
    fmt = fmt or os.path.splitext(output)[1].lower().lstrip(".") or "png"
    if mode == "preview": fmt = "png"
    region = _parse_region(args); max_dimension = _parse_max_dimension(args); scale = _parse_scale(args); dpi = _parse_dpi(args); parent = os.path.dirname(output)
    if fmt != "png" and (region is not None or max_dimension is not None):
        raise core.OpError("`region` and `maxDimension` are only supported for PNG exports; format \"%s\" would silently ignore them." % fmt, "INVALID_ARGUMENT")
    if fmt != "png" and scale is not None:
        raise core.OpError("`scale` is only supported for PNG exports; format \"%s\" would silently ignore it." % fmt, "INVALID_ARGUMENT")
    if parent: os.makedirs(parent, exist_ok=True)
    core._call(doc, "setBatchmode", True)
    transformed = False; previous_dpi = None
    try:
        try:
            if dpi is not None:
                previous_dpi = _document_resolution(doc)
                if previous_dpi is None: raise core.OpError("Krita does not expose the document resolution; dpi cannot be applied and restored safely.", "UNSUPPORTED_OP")
                _set_document_resolution(doc, dpi)
            if fmt == "kra":
                prev_name = core._call(doc, "fileName", default="")
                try: result = doc.saveAs(output) if hasattr(doc, "saveAs") else True
                finally:
                    # saveAs retargets the open document; a later manual Save must not hit the staged file.
                    if prev_name and hasattr(doc, "setFileName"): core._call(doc, "setFileName", prev_name)
            else:
                result = doc.exportImage(output, core._info_object(_export_config(doc, args, fmt))); core._call(doc, "waitForDone")
            if result is False: raise core.OpError("Krita export returned false.", "EXPORT_FAILED")
            if (mode == "preview" or fmt == "png") and (region is not None or max_dimension is not None or scale is not None):
                transformed = bool(_transform_exported_image(output, region, max_dimension, scale))
        finally:
            # Never leave the open master's resolution mutated by an export-only dpi,
            # but a restore failure must never mask an export exception already in flight.
            if previous_dpi is not None:
                active_exc = sys.exc_info()[0]
                try: _set_document_resolution(doc, previous_dpi)
                except Exception:
                    if active_exc is None: raise
    finally:
        core._call(doc, "setBatchmode", False)
    result = {"mode": mode, "format": fmt, "outputPath": output, "sizeBytes": os.path.getsize(output) if os.path.isfile(output) else 0}
    if region is not None: result["region"] = list(region)
    if max_dimension is not None: result["maxDimension"] = max_dimension
    if dpi is not None: result["dpi"] = dpi
    if scale is not None: result["scale"] = scale
    if region is not None or max_dimension is not None or scale is not None: result["transformed"] = transformed
    return result
