/**
 * Pixel buffer, layer-mask and selection/channel I/O helpers for the static oc-gimp script.
 * Emitted before GIMP_PYTHON_OPS; names defined there are only resolved at call time.
 */
export const GIMP_PYTHON_MASKS = String.raw `
# GIMP 3 stores layer masks linearly; gray image layers are perceptual ("Y' u8"). Never convert between them.
_MASK_FORMAT = "Y u8"


def _rect(width, height):
    return Gegl.Rectangle.new(0, 0, width, height)


def _pixels(drawable, rect, fmt):
    src = drawable.get_buffer()
    return bytes(_try_calls([lambda: src.get(rect, 1.0, fmt, Gegl.AbyssPolicy.NONE), lambda: src.get(rect, fmt)]))


def _put_pixels(drawable, rect, fmt, data):
    dst = drawable.get_buffer()
    _try_calls([lambda: dst.set(rect, fmt, data), lambda: dst.set(rect, 1.0, fmt, data)])
    dst.flush()
    _safe(lambda: drawable.update(0, 0, rect.width, rect.height), None)


def _paste_gray(out_width, out_height, data, width, height, offset_x, offset_y):
    out = bytearray(out_width * out_height)
    left, right = max(0, offset_x), min(out_width, offset_x + width)
    if right > left:
        for row in range(max(0, -offset_y), min(height, out_height - offset_y)):
            start = (offset_y + row) * out_width
            out[start + left:start + right] = data[row * width + left - offset_x:row * width + right - offset_x]
    return bytes(out)


def _gray_image(width, height, data):
    width, height = _check_dims(width, height, "Grayscale image")
    img = Gimp.Image.new(width, height, Gimp.ImageBaseType.GRAY)
    layer = Gimp.Layer.new(img, "gray", width, height, Gimp.ImageType.GRAY_IMAGE, 100.0, Gimp.LayerMode.NORMAL)
    img.insert_layer(layer, None, 0)
    _put_pixels(layer, _rect(width, height), "Y' u8", data)
    return img


def _offsets(drawable):
    values = _tail(_safe(lambda: drawable.get_offsets(), (0, 0)), 2)
    return int(round(float(values[0]))), int(round(float(values[1])))


def _mask_target(layer, op, had_mask):
    explicit = any(op.get(key) is not None for key in ("layerId", "layerName", "layer"))
    return {"target": _lid(layer), "targetName": _lname(layer), "targetExplicit": explicit, "replacedExisting": bool(had_mask)}


def _has_mask(layer):
    return _safe(lambda: layer.get_mask(), None) is not None


def _writable_mask(layer):
    mask = _safe(lambda: layer.get_mask(), None)
    return mask if mask is not None else _add_layer_mask(layer, Gimp.AddMaskType.WHITE)


def _luminosity_mask(layer, tone, feather=0.0, intersect=False, replace=True):
    previous = _safe(lambda: layer.get_mask(), None)
    if previous is not None and not replace:
        raise ValueError("Layer %r already has a mask; pass replaceExisting: true to discard it" % _lname(layer))
    try:
        width, height = _check_dims(int(layer.get_width()), int(layer.get_height()), "Luminosity mask")
        rect = _rect(width, height)
        raw = _pixels(layer, rect, "R'G'B'A u8")
        if len(raw) < width * height * 4:
            raise RuntimeError("Unexpected GEGL buffer size")
        existing = _pixels(previous, rect, _MASK_FORMAT) if intersect and previous is not None else None
        tone_key = str(tone or "lights").lower()
        out = bytearray(width * height)
        for i in range(width * height):
            p = i * 4
            lum = (0.2126 * raw[p] + 0.7152 * raw[p + 1] + 0.0722 * raw[p + 2]) / 255.0
            if tone_key in ("lights", "luminosity_lights", "highlights"):
                value = max(0.0, min(1.0, (lum - 0.5) * 2.0))
            elif tone_key in ("darks", "luminosity_darks", "shadows"):
                value = max(0.0, min(1.0, (0.5 - lum) * 2.0))
            else:
                value = max(0.0, min(1.0, 1.0 - abs(lum - 0.5) * 2.0))
            if intersect:
                value *= raw[p + 3] / 255.0
                if existing is not None:
                    value *= existing[i] / 255.0
            out[i] = int(round(value * 255.0))
        mask = _add_layer_mask(layer, Gimp.AddMaskType.WHITE, replace)
        _put_pixels(mask, rect, _MASK_FORMAT, bytes(out))
    except Exception as exc:
        raise RuntimeError("Luminosity mask failed: %s: %s" % (type(exc).__name__, exc))
    if feather and float(feather) > 0:
        _feather_mask(mask, float(feather))
    return mask, existing is not None


def _mask_from_file(img, layer, op):
    source_path = op.get("path")
    if not source_path:
        raise ValueError("mask_from_file requires path")
    channel = str(op.get("maskChannel") or "auto").strip().lower()
    if channel not in ("auto", "alpha", "luminance"):
        raise ValueError("maskChannel must be auto, alpha or luminance")
    had_mask, replace = _has_mask(layer), bool(op.get("replaceExisting", True))
    source = Gimp.file_load_layer(Gimp.RunMode.NONINTERACTIVE, img, Gio.File.new_for_path(str(source_path)))
    if source is None:
        raise RuntimeError("Unable to load mask file: " + str(source_path))
    try:
        width, height = int(layer.get_width()), int(layer.get_height())
        source_width, source_height = int(source.get_width()), int(source.get_height())
        canvas = (int(img.get_width()), int(img.get_height()))
        _check_dims(source_width, source_height, "Mask file")
        if (source_width, source_height) not in ((width, height), canvas):
            raise ValueError("Mask file is %dx%d; expected the layer size %dx%d or the canvas size %dx%d" % ((source_width, source_height, width, height) + canvas))
        source_rect = _rect(source_width, source_height)
        if channel != "luminance":
            alpha = _pixels(source, source_rect, "R'G'B'A u8")[3::4]
            if channel == "auto":
                channel = "alpha" if alpha.count(255) != len(alpha) else "luminance"
        values = alpha if channel == "alpha" else _pixels(source, source_rect, "Y' u8")
    finally:
        _safe(lambda: source.delete(), None)
    if (source_width, source_height) != (width, height):
        offset_x, offset_y = _offsets(layer)
        values = _paste_gray(width, height, values, source_width, source_height, -offset_x, -offset_y)
    mask = _add_layer_mask(layer, Gimp.AddMaskType.WHITE, replace)
    _put_pixels(mask, _rect(width, height), _MASK_FORMAT, values)
    return dict(_mask_target(layer, op, had_mask), channelUsed=channel)


def _gradient_mask(img, layer, op):
    width, height = _check_dims(int(layer.get_width()), int(layer.get_height()), "Gradient mask")
    offset_x, offset_y = _offsets(layer)

    def point(key, default, offset):
        if op.get(key) is None:
            return default
        value = float(op.get(key))
        if not math.isfinite(value):
            raise ValueError(key + " must be a finite number")
        return value - offset

    coords = [point("x1", width / 2.0, offset_x), point("y1", 0.0, offset_y), point("x2", width / 2.0, offset_x), point("y2", float(height), offset_y)]
    shape = str(op.get("gradientType") or "linear").strip().lower()
    if shape not in ("linear", "radial"):
        raise ValueError("gradientType must be linear or radial")
    had_mask = _has_mask(layer)
    mask = _writable_mask(layer)
    Gimp.context_push()
    try:
        Gimp.context_set_foreground(_gegl_color(op.get("startColor"), "#ffffff"))
        Gimp.context_set_background(_gegl_color(op.get("endColor"), "#000000"))
        Gimp.context_set_gradient_fg_bg_rgb()
        _require(mask.edit_gradient_fill(getattr(Gimp.GradientType, shape.upper()), 0.0, False, 1, 0.0, True, *coords), "Gradient mask")
    finally:
        Gimp.context_pop()
    return dict(_mask_target(layer, op, False), createdMask=not had_mask)


def _act_export_mask(job):
    params = job.get("params") or {}
    out = job.get("outputPath")
    if not out:
        raise ValueError("export_mask requires outputPath")
    img = _load_image(job.get("workingXcfPath"))
    gray = None
    try:
        layer = _find_layer(img, params.get("layerId", params.get("layerName", params.get("layer"))))
        mask = _ensure_mask(layer)
        width, height = _check_dims(int(layer.get_width()), int(layer.get_height()), "Mask export")
        gray = _gray_image(width, height, _pixels(mask, _rect(width, height), _MASK_FORMAT))
        _export_image(gray, str(out), "png", {})
        offset_x, offset_y = _offsets(layer)
        return {"outputPath": str(out), "target": _lid(layer), "targetName": _lname(layer), "width": width, "height": height, "offsetX": offset_x, "offsetY": offset_y}
    finally:
        if gray is not None:
            _safe(lambda: gray.delete(), None)
        _safe(lambda: img.delete(), None)


_SELECTION_IO = ("selection_from", "selection_border", "save_channel", "load_channel")


def _channels(img):
    return _seq(_safe(lambda: img.get_channels(), None))


def _channel_name(op):
    name = str(op.get("channelName") or op.get("name") or "").strip()
    if not name:
        raise ValueError("channelName is required")
    return name


def _find_channel(img, name):
    for channel in _channels(img):
        if str(channel.get_name()) == name:
            return channel
    raise ValueError("Channel not found: %s" % name)


def _require_selection(img, label):
    if Gimp.Selection.is_empty(img):
        raise ValueError(label + " requires a non-empty selection")


def _apply_selection_io(img, layer, operation, op, kind):
    if kind == "selection_from":
        source = str(op.get("source") or "alpha").strip().lower()
        if source == "alpha":
            item = layer
        elif source == "mask":
            item = _ensure_mask(layer)
        elif source == "channel":
            item = _find_channel(img, _channel_name(op))
        else:
            raise ValueError("selection_from source must be alpha, mask or channel")
        _require(img.select_item(operation, item), "selection_from")
        return {"source": source, "bounds": _selection_bounds(img)}
    if kind == "selection_border":
        _require_selection(img, "selection_border")
        radius = int(op.get("radius", 4))
        if not 1 <= radius <= 1000:
            raise ValueError("selection_border radius must be from 1 to 1000")
        _require(Gimp.Selection.border(img, radius), "selection_border")
        feather = float(op.get("feather") or 0.0)
        if feather > 0:
            _require(Gimp.Selection.feather(img, feather), "selection_border feather")
        return {"bounds": _selection_bounds(img)}
    name = _channel_name(op)
    if kind == "save_channel":
        _require_selection(img, "save_channel")
        if any(str(channel.get_name()) == name for channel in _channels(img)):
            raise ValueError("Channel already exists: " + name)
        channel = Gimp.Selection.save(img)
        if channel is None:
            raise RuntimeError("Unable to save selection to channel")
        channel.set_name(name)
        return {"channelName": str(channel.get_name())}
    _require(img.select_item(operation, _find_channel(img, name)), "load_channel")
    return {"channelName": name, "bounds": _selection_bounds(img)}
`;
//# sourceMappingURL=gimp-python-masks.js.map