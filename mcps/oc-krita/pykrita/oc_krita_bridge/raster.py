"""Depth-aware layer pixel IO and compositing: RGBA/U8, RGBA/U16 (both BGRA) and 1-byte transparency masks."""
from array import array

try:
    from . import ops as core, budget, ops_selection as selections
except Exception:
    import ops as core
    import budget
    import ops_selection as selections

# Pixels one pure-Python loop may visit; covers a full 4K or A4 300dpi canvas.
MAX_PIXEL_WORK = 20000000
MASK_TYPES = ("transparencymask",)
UNPAINTABLE_TYPES = ("grouplayer", "vectorlayer", "filterlayer", "filtermask", "filllayer", "filelayer", "clonelayer", "transformmask", "colorizemask")


def depth_bytes(doc):
    model = str(core._call(doc, "colorModel", default="")).strip().upper(); depth = str(core._call(doc, "colorDepth", default="")).strip().upper()
    if model != "RGBA" or depth not in ("U8", "U16"):
        raise core.OpError("Pixel operations require an RGBA/U8 or RGBA/U16 document (current: %s/%s)." % (model or "unknown", depth or "unknown"), "UNSUPPORTED_COLOR_DEPTH")
    return 2 if depth == "U16" else 1


def node_type(node): return str(core._call(node, "type", default="")).lower()


def paint_target(args, doc):
    node = core._layer_from_args(args, doc); kind = node_type(node)
    if kind in UNPAINTABLE_TYPES: raise core.OpError("Layer %s is a %s and has no paintable pixels; target a paint layer or one of the group's children." % (node.name(), kind), "INVALID_ARGUMENT")
    if bool(core._call(node, "locked", default=False)): raise core.OpError("Layer is locked: %s. Unlock it with set_layer_props or target another layer." % node.name(), "LAYER_LOCKED")
    return node


def pixel_size(doc, node): return 1 if node_type(node) in MASK_TYPES else 4 * depth_bytes(doc)


def read_region(node, x, y, width, height, unit):
    need = width * height * unit; raw = core._node_pixel_bytes(node, (x, y, width, height))
    if len(raw) < need: raise core.OpError("Layer pixel buffer is shorter than the requested region.", "OP_FAILED")
    return bytearray(raw[:need])


def write_region(doc, node, raw, x, y, width, height):
    qt, _gui = core._qt(); setter = getattr(node, "setPixelData", None)
    if not callable(setter): raise core.OpError("Krita node cannot receive pixel data.", "OP_FAILED")
    try: result = setter(qt.QByteArray(bytes(raw)), x, y, width, height)
    except Exception as exc: raise core.OpError("Krita setPixelData failed: %s" % exc, "OP_FAILED") from exc
    if result is False: raise core.OpError("Krita setPixelData returned false.", "OP_FAILED")
    core._refresh(doc)


def selection_mask(doc):
    width, height = int(doc.width()), int(doc.height()); mask = selections._selection_mask(doc, width, height)
    return None if mask is None or mask.count(255) == width * height else mask


def alpha_bbox(alphas, width, height):
    left, top, right, bottom = width, None, 0, 0
    for row in range(height):
        line = alphas[row * width:(row + 1) * width]; tail = line.lstrip(b"\0")
        if not tail: continue
        top = row if top is None else top; bottom = row + 1
        left = min(left, width - len(tail)); right = max(right, len(line.rstrip(b"\0")))
    return None if top is None else (left, top, right, bottom)


def composite(doc, node, overlay, x, y, width, height, erase=False, use_selection=True, check=budget.unchecked):
    """Source-over (or erase) a straight-alpha BGRA8 overlay once, honouring selection and alpha lock. Returns changed-area flag."""
    check()
    alphas = bytes(overlay[3::4]); box = alpha_bbox(alphas, width, height)
    if box is None: return False
    left, top, right, bottom = box; bw, bh = right - left, bottom - top; unit = pixel_size(doc, node)
    mask = selection_mask(doc) if use_selection else None; canvas_w = int(doc.width()); canvas_h = int(doc.height())
    locked = bool(core._call(node, "alphaLocked", default=False))
    if not erase and not locked and mask is None and unit > 1 and (bw, bh) == (width, height) and alphas.count(255) == len(alphas):
        # Opaque full-region paint needs no blending; this keeps 4K fills out of the per-pixel loop.
        data = bytes(overlay)
        if unit == 8: data = bytearray(len(overlay) * 2); data[0::2] = overlay; data[1::2] = overlay
        write_region(doc, node, data, x, y, width, height)
        return True
    budget.require(len(alphas) - alphas.count(0), MAX_PIXEL_WORK, "Blending")
    target = read_region(node, x + left, y + top, bw, bh, unit)
    view = memoryview(target).cast("H") if unit == 8 else memoryview(target)
    limit = 65535 if unit == 8 else 255; scale = limit // 255
    for row in range(bh):
        if not row % 32: check()
        source_row = (row + top) * width + left; canvas_y = y + top + row
        for col in range(bw):
            a = alphas[source_row + col]
            if not a: continue
            if mask is not None:
                canvas_x = x + left + col
                if not (0 <= canvas_x < canvas_w and 0 <= canvas_y < canvas_h): continue
                a = (a * mask[canvas_y * canvas_w + canvas_x] + 127) // 255
                if not a: continue
            s = (source_row + col) * 4; color = overlay[s:s + 3]
            if unit == 1:
                i = row * bw + col
                gray = 0 if erase else (color[2] * 2126 + color[1] * 7152 + color[0] * 722 + 5000) // 10000
                view[i] = (view[i] * (255 - a) + gray * a + 127) // 255
                continue
            i = (row * bw + col) * 4; da = view[i + 3]
            if erase:
                if not locked: view[i + 3] = (da * (255 - a) + 127) // 255
            elif locked:
                if da:
                    for c in range(3): view[i + c] = (view[i + c] * (255 - a) + color[c] * scale * a + 127) // 255
            elif a == 255:
                view[i] = color[0] * scale; view[i + 1] = color[1] * scale; view[i + 2] = color[2] * scale; view[i + 3] = limit
            else:
                sa = a * scale; dw = da * (limit - sa) // limit; out = sa + dw
                for c in range(3): view[i + c] = (color[c] * scale * sa + view[i + c] * dw + out // 2) // out
                view[i + 3] = out
    view.release(); write_region(doc, node, target, x + left, y + top, bw, bh)
    return True


def solid_overlay(color, alphas):
    overlay = bytearray(bytes((color.blue(), color.green(), color.red(), 0)) * len(alphas)); overlay[3::4] = alphas
    return overlay


def scale_alpha(alphas, factor):
    return alphas if factor >= 1.0 else bytes(alphas).translate(bytes(int(v * factor + 0.5) for v in range(256)))


def image_from_bgra(gui, raw, width, height, unit):
    """Wrap native layer bytes in a QImage without losing 16-bit precision (QImage RGBA64 is R,G,B,A)."""
    if unit == 4: return gui.QImage(bytes(raw), width, height, core._qt_enum(gui.QImage, "Format", "Format_ARGB32")).copy()
    swapped = _swap_red_blue(raw)
    return gui.QImage(swapped, width, height, core._qt_enum(gui.QImage, "Format", "Format_RGBA64")).copy()


def bgra_from_image(qt, image, unit):
    raw = core._image_raw(image, qt)
    return raw if unit == 4 else _swap_red_blue(raw)


def _swap_red_blue(raw):
    words = array("H", bytes(raw))
    words[0::4], words[2::4] = words[2::4], words[0::4]
    return words.tobytes()


def native_image(doc, gui, image):
    """Convert a loaded 8-bit QImage to the layer layout of `doc`."""
    image = image.convertToFormat(core._qt_enum(gui.QImage, "Format", "Format_ARGB32"))
    return image if depth_bytes(doc) == 1 else image.convertToFormat(core._qt_enum(gui.QImage, "Format", "Format_RGBA64"))


def color_of(gui, value):
    color = gui.QColor(str(value))
    if not color.isValid(): raise core.OpError("Invalid color: %s" % value, "INVALID_ARGUMENT")
    return color
