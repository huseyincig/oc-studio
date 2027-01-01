"""Transparency masks, transform masks and clipping groups."""
import math

try:
    from . import ops as core, budget, fill, raster, transform
except Exception:
    import ops as core
    import budget
    import fill
    import raster
    import transform

MASK_OPS = ("add_transparency_mask", "mask_from_selection", "mask_gradient")
MAX_CLIP_CHILDREN = 32


def add_mask(doc, op, name, args, parent):
    selection = core._call(doc, "selection", default=None)
    has_selection = selection is not None and core._int_round(core._call(selection, "width", default=0)) > 0
    if op == "mask_from_selection" and not has_selection: raise core.OpError("mask_from_selection needs an active selection.", "NO_SELECTION")
    target_name = core._arg(args, "layer", "layerName")
    target = core._find_node(doc, str(target_name)) if target_name else (parent or core._call(doc, "activeNode", default=None))
    if target is None: raise core.OpError("No layer to mask.", "NO_ACTIVE_LAYER")
    if op == "mask_gradient": raster.depth_bytes(doc)
    node = core._call(doc, "createTransparencyMask", name, default=None) or core._call(doc, "createNode", name, "transparencymask", default=None)
    if node is None: raise core.OpError("Krita could not create transparency mask.", "LAYER_CREATE_FAILED")
    # A libkis mask has no paint device until it gets a selection, so always give it one.
    if not has_selection or op == "mask_gradient":
        from krita import Selection
        selection = Selection(); selection.select(0, 0, int(doc.width()), int(doc.height()), 255)
    setter = getattr(node, "setSelection", None)
    if callable(setter):
        try: setter(selection)
        except Exception as exc: raise core.OpError("Krita setSelection on the mask failed: %s" % exc, "OP_FAILED") from exc
    elif has_selection: raise core.OpError("Krita mask cannot receive a selection.", "UNSUPPORTED_OP")
    previous = core._call(doc, "activeNode", default=None)
    core._attach_node(doc, node, target)
    result = {"op": op}
    if op == "mask_gradient":
        try: result.update(_write_gradient(doc, node, args))
        except Exception:
            core._call(target, "removeChildNode", node)
            if previous is not None: core._call(doc, "setActiveNode", previous)
            raise
    core._layer_props(node, args); core._refresh(doc)
    result["layer"] = core._node_info(node)
    return result


AFFINE_ARGS = ("scaleX", "scaleY", "rotateDeg", "rotate", "translateX", "translateY", "shearX", "shearY")


def add_transform_mask(doc, name, args, parent):
    target_name = core._arg(args, "layer", "layerName")
    target = core._find_node(doc, str(target_name)) if target_name else (parent or core._call(doc, "activeNode", default=None))
    if target is None: raise core.OpError("No layer to mask.", "NO_ACTIVE_LAYER")
    xml = _transform_xml(doc, target, args) if any(core._arg(args, key) is not None for key in AFFINE_ARGS) else None
    create = getattr(doc, "createTransformMask", None)
    if not callable(create): raise core.OpError("This Krita version has no createTransformMask.", "UNSUPPORTED_OP")
    node = create(name)
    if node is None: raise core.OpError("Krita could not create the transform mask.", "LAYER_CREATE_FAILED")
    # Configure before attaching so a rejected transform leaves the document untouched.
    if xml is not None:
        load = getattr(node, "fromXML", None)
        if not callable(load) or load(xml) is False: raise core.OpError("Krita could not apply the transform mask parameters.", "UNSUPPORTED_OP")
    core._attach_node(doc, node, target); core._layer_props(node, args); core._refresh(doc)
    return {"op": "add_transform_mask", "layer": core._node_info(node)}


def _transform_xml(doc, target, args):
    def value(key, default, low, high): return transform._number(args, key, default, low, high)
    limit = 2.0 * core.MAX_CANVAS_DIMENSION
    sx, sy = value("scaleX", 1.0, 0.001, 100.0), value("scaleY", 1.0, 0.001, 100.0)
    angle = math.radians(value("rotateDeg" if core._arg(args, "rotateDeg") is not None else "rotate", 0.0, -3600.0, 3600.0))
    tx, ty = value("translateX", 0.0, -limit, limit), value("translateY", 0.0, -limit, limit)
    shear_x, shear_y = value("shearX", 0.0, -10.0, 10.0), value("shearY", 0.0, -10.0, 10.0)
    bounds = core._call(target, "bounds", default=None)
    bx, by, bw, bh = (core._rect_value(bounds, key) for key in ("x", "y", "width", "height"))
    if bw <= 0 or bh <= 0: bx, by, bw, bh = 0, 0, int(doc.width()), int(doc.height())
    cx, cy = bx + bw / 2.0, by + bh / 2.0

    def point(tag, x, y): return '<%s type="pointf" x="%r" y="%r"/>' % (tag, x, y)
    def scalar(tag, number): return '<%s type="value" value="%r"/>' % (tag, number)
    body = "".join([
        point("transformedCenter", cx + tx, cy + ty), point("originalCenter", cx, cy), point("rotationCenterOffset", 0.0, 0.0),
        scalar("transformAroundRotationCenter", 0), scalar("aX", 0.0), scalar("aY", 0.0), scalar("aZ", angle),
        '<cameraPos type="vector3d" x="0" y="0" z="1024"/>',
        scalar("scaleX", sx), scalar("scaleY", sy), scalar("shearX", shear_x), scalar("shearY", shear_y), scalar("keepAspectRatio", 0),
        '<flattenedPerspectiveTransform type="transform" m11="1" m12="0" m13="0" m21="0" m22="1" m23="0" m31="0" m32="0" m33="1"/>',
        '<filterId type="value" value="Bicubic"/>',
    ])
    return '<!DOCTYPE transform_params><transform_params><main id="tooltransformparams"/><data mode="0"><free_transform>%s</free_transform></data></transform_params>' % body


def _write_gradient(doc, node, args):
    """Gradient luminance becomes mask opacity: white shows, black hides; outside `bounds` stays visible."""
    qt, gui = core._qt(); width, height = int(doc.width()), int(doc.height())
    budget.require(width * height, raster.MAX_PIXEL_WORK, "mask_gradient")
    check = budget.checker(args); check()
    start = fill._point(core._arg(args, "from", "start"), (0.0, 0.0)); end = fill._point(core._arg(args, "to", "end"), (float(width), float(height)))
    kind = str(core._arg(args, "gradientType", default="linear")).lower()
    if kind not in ("linear", "radial"): raise core.OpError("gradientType must be linear or radial.", "INVALID_ARGUMENT")
    stops = fill.gradient_stops(dict({"colors": ["#ffffff", "#000000"]}, **args), gui); x, y, w, h = fill._rect(args, width, height)
    radius = max(1.0, ((end[0] - start[0]) ** 2 + (end[1] - start[1]) ** 2) ** 0.5)
    gradient = gui.QRadialGradient(qt.QPointF(*start), radius) if kind == "radial" else gui.QLinearGradient(qt.QPointF(*start), qt.QPointF(*end))
    for offset, color in stops: gradient.setColorAt(offset, color)
    image = fill._overlay_image(width, height); painter = gui.QPainter(image)
    try: painter.fillRect(qt.QRectF(x, y, w, h), gui.QBrush(gradient))
    finally: painter.end()
    pixels = core._image_raw(image, qt); gray = bytearray()
    for row in range(height):
        if not row % 32: check()
        gray.extend((pixels[i + 2] * 2126 + pixels[i + 1] * 7152 + pixels[i] * 722 + 5000) // 10000 if pixels[i + 3] else 255 for i in range(row * width * 4, (row + 1) * width * 4, 4))
    raster.write_region(doc, node, gray, 0, 0, width, height)
    return {"gradientType": kind, "stops": len(stops)}


def add_clipping_group(doc, name, args, parent):
    """Group of one base layer plus children that inherit its alpha."""
    base_name = core._arg(args, "layer", "layerName"); base = core._find_node(doc, str(base_name)) if base_name else None
    children = core._arg(args, "children", default=[name + " shade"])
    if not isinstance(children, list) or not 1 <= len(children) <= MAX_CLIP_CHILDREN or not all(isinstance(c, str) and c for c in children):
        raise core.OpError("children must be a list of 1..%d layer names." % MAX_CLIP_CHILDREN, "INVALID_ARGUMENT")
    if len(set(children)) != len(children) or base_name in children: raise core.OpError("children must be unique and exclude the base layer.", "INVALID_ARGUMENT")
    existing = {child: core._find_node_optional(doc, child) for child in children}
    group = core._call(doc, "createGroupLayer", name, default=None) or core._call(doc, "createNode", name, "grouplayer", default=None)
    if group is None: raise core.OpError("Krita could not create the group layer.", "LAYER_CREATE_FAILED")
    above = None
    if base is not None and parent is None: parent = core._call(base, "parentNode", default=None); above = base
    ancestor = parent
    moving = [node for node in [base] + list(existing.values()) if node is not None]
    while ancestor is not None:
        if any(ancestor == node for node in moving): raise core.OpError("A layer cannot be clipped inside itself.", "INVALID_ARGUMENT")
        ancestor = core._call(ancestor, "parentNode", default=None)
    core._attach_node(doc, group, parent, above)

    def move(node):
        old = core._call(node, "parentNode", default=None)
        if old is None or old.removeChildNode(node) is False: raise core.OpError("Krita could not move layer %s into the group." % node.name(), "LAYER_ATTACH_FAILED")
        core._attach_node(doc, node, group)

    def create(layer_name):
        node = core._call(doc, "createNode", layer_name, "paintlayer", default=None)
        core._attach_node(doc, node, group)
        return node

    if base is not None: move(base)
    else: create(name + " base")
    for child_name in children:
        node = existing[child_name]
        if node is None: node = create(child_name)
        else: move(node)
        node.setInheritAlpha(True)
    group.setPassThroughMode(False); core._layer_props(group, args); core._refresh(doc)
    return {"op": "add_clipping_group", "layer": core._node_info(group)}
