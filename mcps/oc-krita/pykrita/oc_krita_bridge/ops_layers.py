"""Layer tree and canvas operations."""
import os

try:
    from . import ops as core, guides, images, ops_filters, ops_masks, raster, transform
except Exception:
    import ops as core
    import guides
    import images
    import ops_filters
    import ops_masks
    import raster
    import transform


def _canvas_op(doc, op, args):
    rect = {}
    for key in ("x", "y", "width", "height"):
        try: value = float(args[key])
        except (KeyError, TypeError, ValueError): value = None
        if value is None or not value.is_integer() or abs(value) > core.MAX_CANVAS_DIMENSION:
            raise core.OpError("%s requires integer x, y, width and height within %d." % (op, core.MAX_CANVAS_DIMENSION), "INVALID_ARGUMENT")
        rect[key] = int(value)
    width, height = rect["width"], rect["height"]
    if width <= 0 or height <= 0 or width * height > core.MAX_CANVAS_PIXELS:
        raise core.OpError("Canvas dimensions must be 1..%d per side and <= %d total pixels." % (core.MAX_CANVAS_DIMENSION, core.MAX_CANVAS_PIXELS), "INVALID_ARGUMENT")
    fn = getattr(doc, "crop" if op == "crop_canvas" else "resizeImage", None)
    if not callable(fn): raise core.OpError("Krita does not support %s." % op, "UNSUPPORTED_OP")
    try: fn(rect["x"], rect["y"], width, height)
    except Exception as exc: raise core.OpError("Krita %s failed: %s" % (op, exc), "OP_FAILED") from exc
    core._call(doc, "waitForDone"); core._refresh(doc)
    actual = (int(doc.width()), int(doc.height()))
    if actual != (width, height): raise core.OpError("Krita %s left the canvas at %dx%d." % ((op,) + actual), "OP_FAILED")
    return {"op": op, "x": rect["x"], "y": rect["y"], "width": width, "height": height}


def _shift_layer(parent, node, direction):
    # childNodes() is bottom-first and addChildNode(child, above) inserts directly above `above`.
    siblings = list(core._call(parent, "childNodes", default=[]) or [])
    if direction not in ("up", "above", "down", "below", "top", "bottom"):
        raise core.OpError("direction must be up, down, top or bottom.", "INVALID_ARGUMENT")
    if node not in siblings: return
    index, last = siblings.index(node), len(siblings) - 1
    if direction in ("up", "above"): wanted = min(last, index + 1)
    elif direction in ("down", "below"): wanted = max(0, index - 1)
    else: wanted = last if direction == "top" else 0
    if wanted == index: return
    others = siblings[:index] + siblings[index + 1:]
    def move(child, above):
        if parent.removeChildNode(child) is False or parent.addChildNode(child, above) is False:
            raise core.OpError("Krita could not reorder the layer.", "OP_FAILED")
    if wanted > 0: move(node, others[wanted - 1])
    else:
        # There is no "insert at bottom" call: go above the bottom layer, then lift that layer above this one.
        move(node, others[0]); move(others[0], node)


def _validate_props(doc, op, args):
    """Reject bad layer properties before anything is created or changed."""
    blend = core._arg(args, "blendMode", "blend_mode")
    if blend is not None: core._blend_mode(blend)
    new_name = core._arg(args, "newName")
    if new_name is not None and op in ("set_layer_props", "duplicate_layer"):
        source = core._layer_from_args(args, doc); prefix = guides.protected_prefix(core._call(source, "name", default=""))
        if prefix and not str(new_name).startswith(prefix):
            raise core.OpError("Renaming %s without the \"%s\" prefix would make it exportable." % (source.name(), prefix.strip()), "INVALID_OPERATION")
    if core._arg(args, "passThrough") is None or op in ("add_group_layer", "add_clipping_group"): return
    target = core._layer_from_args(args, doc) if op == "set_layer_props" else None
    if target is None or raster.node_type(target) != "grouplayer": raise core.OpError("passThrough applies to group layers only.", "INVALID_ARGUMENT")


def _refuse_baking_guides(doc, op, node=None):
    if op == "flatten": blocked = [n for n in guides.all_nodes(doc) if guides.is_non_exportable(n)]
    else:
        parent = core._call(node, "parentNode", default=None); siblings = list(core._call(parent, "childNodes", default=[]) or [])
        below = siblings[siblings.index(node) - 1] if node in siblings and siblings.index(node) > 0 else None
        blocked = [n for top in (node, below) if top is not None for n in guides.subtree(top) if guides.is_non_exportable(n)]
    if blocked: raise core.OpError("%s would bake non-exportable layer %s into the art; delete it first." % (op, blocked[0].name()), "INVALID_OPERATION")


def _import_file_layer(doc, args, parent, source, raw_name, name):
    qt, gui = core._qt(); raster.depth_bytes(doc); image = images.load_raster(source)
    try: image = raster.native_image(doc, gui, image)
    except core.OpError: raise
    except Exception as exc: raise core.OpError("Could not convert imported image: %s" % exc, "IMAGE_LOAD_FAILED") from exc
    node = core._call(doc, "createNode", name if raw_name else os.path.basename(source), "paintlayer", default=None)
    if node is None: raise core.OpError("Krita could not create the layer.", "LAYER_CREATE_FAILED")
    core._attach_node(doc, node, parent)
    raster.write_region(doc, node, raster.bgra_from_image(qt, image, raster.pixel_size(doc, node)), 0, 0, image.width(), image.height())
    core._layer_props(node, args)
    return {"op": "import_file_layer", "layer": core._node_info(node), "source": source}


def _op_doc_layer(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip()
    needs_path = op in ("import_file_layer", "import_reference_layer")
    pre_source = core.resolve_confined_path(str(core._arg(args, "path", "filePath", "file", default="")), allowed_root) if needs_path else None
    doc = core._active_document(args)
    if op in ("crop_canvas", "resize_canvas"): return _canvas_op(doc, op, args)
    if op == "add_guide_layer": return guides.add_guide_layer(doc, args)
    if op == "import_reference_layer": return guides.import_reference_layer(doc, args, pre_source)
    if op == "transform_layer": return transform.transform_layer(doc, args)
    _validate_props(doc, op, args)
    raw_name = core._arg(args, "name", "layerName", "newName")
    name = str(raw_name) if raw_name else "Layer"
    parent_name = core._arg(args, "parent", "parentName", "group")
    parent = core._find_node(doc, str(parent_name)) if parent_name else None
    if op == "add_paint_layer":
        node = core._call(doc, "createNode", name, "paintlayer", default=None)
    elif op == "add_vector_layer":
        node = core._call(doc, "createVectorLayer", name, default=None) or core._call(doc, "createNode", name, "vectorlayer", default=None)
    elif op == "add_group_layer":
        node = core._call(doc, "createGroupLayer", name, default=None) or core._call(doc, "createNode", name, "grouplayer", default=None)
    elif op == "add_clipping_group":
        return ops_masks.add_clipping_group(doc, str(core._arg(args, "name", default="Clipping group")), args, parent)
    elif op in ("add_filter_layer", "add_filter_mask"):
        kind = "layer" if op == "add_filter_layer" else "mask"
        filter_id, filt = ops_filters.layer_filter(args)
        node = core._create_filter_node(doc, kind, name, filter_id, filt)
        target = parent
        if kind == "mask":
            target_name = core._arg(args, "layer", "layerName"); target = core._find_node(doc, str(target_name)) if target_name else (parent or core._call(doc, "activeNode", default=None))
        core._attach_node(doc, node, target); core._layer_props(node, args)
        return {"op": op, "layer": core._node_info(node), "filter": filter_id}
    elif op == "add_transform_mask":
        return ops_masks.add_transform_mask(doc, name, args, parent)
    elif op in ops_masks.MASK_OPS:
        return ops_masks.add_mask(doc, op, name, args, parent)
    elif op == "import_file_layer":
        return _import_file_layer(doc, args, parent, pre_source, raw_name, name)
    elif op == "duplicate_layer":
        source = core._layer_from_args(args, doc)
        duplicate = getattr(source, "duplicate", None)
        if not callable(duplicate): raise core.OpError("Krita node cannot be duplicated.", "LAYER_DUPLICATE_FAILED")
        try: node = duplicate()
        except Exception as exc: raise core.OpError("Krita could not duplicate the layer: %s" % exc, "LAYER_DUPLICATE_FAILED") from exc
        if node is None: raise core.OpError("Krita could not duplicate the layer.", "LAYER_DUPLICATE_FAILED")
        if core._arg(args, "newName"): core._call(node, "setName", str(core._arg(args, "newName")))
        source_name = str(core._call(source, "name", default="")); prefix = guides.protected_prefix(source_name)
        if prefix and not str(core._call(node, "name", default="")).startswith(prefix): core._call(node, "setName", source_name)
        parent_node = core._call(source, "parentNode", default=None)
        if parent_node is None: raise core.OpError("Source layer has no parent container.", "LAYER_ATTACH_FAILED")
        try:
            try: parent_node.addChildNode(node, source)
            except TypeError: parent_node.addChildNode(node)
        except Exception as exc: raise core.OpError("Krita could not attach duplicated layer: %s" % exc, "LAYER_ATTACH_FAILED") from exc
        if core._call(node, "parentNode", default=None) is None:
            raise core.OpError("Duplicated layer was not attached to the document.", "LAYER_ATTACH_FAILED")
        core._call(doc, "setActiveNode", node); core._refresh(doc)
        return {"op": op, "layer": core._node_info(node)}
    elif op == "delete_layer":
        node = core._layer_from_args(args, doc); parent_node = node.parentNode() if hasattr(node, "parentNode") else None
        if parent_node is None: raise core.OpError("Refusing to delete the root layer.", "INVALID_OPERATION")
        parent_node.removeChildNode(node); core._refresh(doc); return {"op": op, "removed": str(node.name())}
    elif op == "reorder_layer":
        node = core._layer_from_args(args, doc); target_name = core._arg(args, "target", "targetLayer", "relativeTo")
        current_parent = core._call(node, "parentNode", default=None) or core._call(doc, "rootNode", default=None)
        if target_name:
            target = core._find_node(doc, str(target_name))
            if target == node: raise core.OpError("Cannot reorder a layer relative to itself.", "INVALID_ARGUMENT")
            parent_node = core._call(target, "parentNode", default=None) or core._call(doc, "rootNode", default=None)
            core._call(current_parent, "removeChildNode", node); core._call(parent_node, "addChildNode", node, target)
        else:
            _shift_layer(current_parent, node, str(core._arg(args, "direction", default="up")).lower())
        core._refresh(doc); return {"op": op, "layer": core._node_info(node)}
    elif op == "set_layer_props":
        node = core._layer_from_args(args, doc); core._layer_props(node, args); core._refresh(doc); return {"op": op, "layer": core._node_info(node)}
    elif op == "merge_down":
        node = core._layer_from_args(args, doc); _refuse_baking_guides(doc, op, node); result = node.mergeDown(); core._refresh(doc); return {"op": op, "merged": bool(result) if result is not None else True}
    elif op == "flatten":
        _refuse_baking_guides(doc, op); result = doc.flatten(); core._refresh(doc); return {"op": op, "flattened": bool(result) if result is not None else True, "layers": core._doc_info(doc)["layers"]}
    else: raise core.OpError("Unsupported layer operation: " + op, "UNSUPPORTED_OP")
    if node is None: raise core.OpError("Krita could not create the layer.", "LAYER_CREATE_FAILED")
    core._attach_node(doc, node, parent); core._layer_props(node, args); core._call(doc, "setActiveNode", node)
    return {"op": op, "layer": core._node_info(node)}
