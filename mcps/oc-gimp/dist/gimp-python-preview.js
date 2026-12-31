/**
 * Preview rendering (view modes, backdrops, magnified regions, before/after) for the static oc-gimp script.
 * Emitted before GIMP_PYTHON_OPS; names defined there are only resolved at call time.
 */
export const GIMP_PYTHON_PREVIEW = String.raw `
_BACKDROPS = {"checker": None, "black": "#000000", "white": "#ffffff", "magenta": "#ff00ff"}
_COMPARE_GAP = 8


def _preview_options(params):
    view = str(params.get("viewMode") or "composite").strip().lower()
    if view not in ("composite", "mask", "alpha"):
        raise ValueError("viewMode must be composite, mask or alpha")
    if view == "mask" and all(params.get(key) is None for key in ("layerId", "layerName", "layer")):
        raise ValueError("viewMode mask requires layer")
    backdrop = params.get("backdrop")
    if backdrop is not None and (backdrop not in _BACKDROPS or view != "composite"):
        raise ValueError("backdrop must be checker, black, white or magenta and requires viewMode composite")
    zoom = params.get("zoom")
    if zoom is not None:
        if isinstance(zoom, bool) or not isinstance(zoom, (int, float)) or not 1 <= zoom <= 4:
            raise ValueError("zoom must be a number from 1 to 4")
        if not isinstance(params.get("region"), dict):
            raise ValueError("zoom requires region")
    return view, backdrop, zoom


def _view_image(preview, keep, view):
    canvas_width, canvas_height = _check_dims(int(preview.get_width()), int(preview.get_height()), "Preview")
    if view == "mask":
        drawable, source, fmt = keep, _ensure_mask(keep), _MASK_FORMAT
    else:
        drawable = preview.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
        source, fmt = drawable, "R'G'B'A u8"
    width, height = _check_dims(int(drawable.get_width()), int(drawable.get_height()), "Preview layer")
    data = _pixels(source, _rect(width, height), fmt)
    if view == "alpha":
        data = data[3::4]
    offset_x, offset_y = _offsets(drawable)
    return _gray_image(canvas_width, canvas_height, _paste_gray(canvas_width, canvas_height, data, width, height, offset_x, offset_y))


def _checker_bytes(width, height, tile=16):
    light, dark = bytes((204, 204, 204, 255)), bytes((153, 153, 153, 255))
    rows = []
    for phase in (0, 1):
        rows.append(b"".join(light if (x // tile + phase) % 2 == 0 else dark for x in range(width)))
    return b"".join(rows[(y // tile) % 2] for y in range(height))


def _add_backdrop(preview, backdrop):
    Gimp.Selection.none(preview)
    preview.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
    width, height = int(preview.get_width()), int(preview.get_height())
    layer = Gimp.Layer.new(preview, "__preview_backdrop__", width, height, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL)
    preview.insert_layer(layer, None, len(_seq(preview.get_layers())))
    if backdrop == "checker":
        _put_pixels(layer, _rect(width, height), "R'G'B'A u8", _checker_bytes(width, height))
    else:
        _fill(layer, "fg", _BACKDROPS[backdrop])


def _scale_preview(preview, width, height, interpolation):
    _safe(lambda: Gimp.context_set_interpolation(interpolation), None)
    preview.scale(width, height)


def _tree_path(img, layer):
    path = []
    while layer is not None:
        path.insert(0, _layer_index(img, layer))
        layer = _layer_parent(img, layer)
    return path


def _layer_at(img, path):
    items, layer = _seq(_safe(lambda: img.get_layers(), None)), None
    for index in path:
        if index >= len(items):
            return None
        layer = items[index]
        items = _children(layer)
    return layer


def _match_layer(img, identity):
    name, path = identity
    candidate = _layer_at(img, path)
    if candidate is not None and _lname(candidate) == name:
        return candidate
    named = [layer for layer in _all_layers(img) if _lname(layer) == name]
    if len(named) != 1:
        raise ValueError("Cannot match layer %r in the comparison snapshot (%d layers have that name)" % (name, len(named)))
    return named[0]


def _render_view(xcf_path, params, holder, identity=None):
    view, backdrop, zoom = _preview_options(params)
    img = _load_image(xcf_path)
    holder.append(img)
    target = params.get("layerId", params.get("layerName", params.get("layer")))
    keep = None
    # Layer ids change on duplicate() and between files, so resolve on the loaded image and carry name + tree path.
    if params.get("layerOnly") or target is not None:
        source = _find_layer(img, target) if identity is None else _match_layer(img, identity)
        identity = (_lname(source), _tree_path(img, source))
    preview = img.duplicate()
    holder.append(preview)
    if identity is not None:
        keep = _layer_at(preview, identity[1])
        if keep is None:
            raise RuntimeError("Unable to locate the target layer in the preview copy")
        if view != "mask":
            keep_ids = {_lid(keep)}
            parent = _layer_parent(preview, keep)
            while parent is not None:
                keep_ids.add(_lid(parent))
                parent = _layer_parent(preview, parent)
            for layer in _seq(_safe(lambda: preview.get_layers(), None)):
                if _lid(layer) not in keep_ids:
                    preview.remove_layer(layer)
    if view != "composite":
        preview = _view_image(preview, keep, view)
        holder.append(preview)
    region, effective = params.get("region"), None
    if isinstance(region, dict):
        effective = _preview_region(region, int(preview.get_width()), int(preview.get_height()))
        _check_dims(effective["width"], effective["height"], "Preview region")
        preview.crop(effective["width"], effective["height"], effective["x"], effective["y"])
    original_width, original_height = int(preview.get_width()), int(preview.get_height())
    overlay_preset = _resolve_preview_preset(params, original_width, original_height)
    scale_x = scale_y = 1.0
    max_dim = params.get("maxDimension", params.get("maxDim"))
    new_size = None
    if zoom is not None:
        new_size = (int(round(original_width * zoom)), int(round(original_height * zoom)))
        interpolation = Gimp.InterpolationType.NONE
    elif max_dim is not None and int(max_dim) > 0:
        max_dim = int(max_dim)
        if max_dim > MAX_DIM:
            raise ValueError("Preview maxDimension exceeds limit: %d" % max_dim)
        longest = max(original_width, original_height)
        if longest > max_dim:
            ratio = float(max_dim) / float(longest)
            new_size = (max(1, int(round(original_width * ratio))), max(1, int(round(original_height * ratio))))
            interpolation = Gimp.InterpolationType.CUBIC
    if new_size is not None and new_size != (original_width, original_height):
        _check_dims(new_size[0], new_size[1], "Preview")
        _scale_preview(preview, new_size[0], new_size[1], interpolation)
        scale_x = float(int(preview.get_width())) / float(original_width or 1)
        scale_y = float(int(preview.get_height())) / float(original_height or 1)
    _check_dims(int(preview.get_width()), int(preview.get_height()), "Preview")
    if backdrop is not None:
        _add_backdrop(preview, backdrop)
    if params.get("grid") or params.get("safeZone") or params.get("preset"):
        _add_preview_overlay(preview, params, overlay_preset, scale_x, scale_y)
    return preview, effective, identity


def _side_by_side(before, after, view, holder):
    before_width, after_width = int(before.get_width()), int(after.get_width())
    width, height = _check_dims(before_width + _COMPARE_GAP + after_width, max(int(before.get_height()), int(after.get_height())), "Comparison preview")
    base = Gimp.ImageBaseType.RGB if view == "composite" else Gimp.ImageBaseType.GRAY
    canvas = Gimp.Image.new(width, height, base)
    holder.append(canvas)
    for source, left in ((before, 0), (after, before_width + _COMPARE_GAP)):
        merged = source.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
        layer = Gimp.Layer.new_from_drawable(merged, canvas)
        canvas.insert_layer(layer, None, 0)
        offset_x, offset_y = _offsets(merged)
        layer.set_offsets(left + offset_x, offset_y)
    return canvas


def _act_render_preview(job):
    params = job.get("params") or {}
    out = job.get("outputPath") or params.get("outputPath")
    if not out:
        raise ValueError("render_preview requires outputPath")
    view = _preview_options(params)[0]
    holder = []
    try:
        preview, effective, identity = _render_view(job.get("workingXcfPath"), params, holder)
        compare = job.get("compareXcfPath")
        if compare:
            before = _render_view(compare, params, holder, identity)[0]
            preview = _side_by_side(before, preview, view, holder)
        fmt = str(params.get("format") or os.path.splitext(str(out))[1].lstrip(".") or "png").lower()
        _export_image(preview, str(out), fmt, {"quality": params.get("quality", 0.9)})
        result = {"outputPath": str(out), "format": "jpg" if fmt == "jpeg" else fmt, "width": int(preview.get_width()), "height": int(preview.get_height()), "sizeBytes": _file_size(str(out))}
        if effective:
            result["effectiveRegion"] = effective
        return result
    finally:
        for image in reversed(holder):
            _safe(lambda: image.delete(), None)
`;
//# sourceMappingURL=gimp-python-preview.js.map