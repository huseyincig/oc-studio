"""Strict in-memory libkis + Qt fake: rect-accurate pixel IO, U8/U16 layers, 1-byte masks, pixel-centre rasteriser."""
import math, os, sys, types

sys.path.insert(0, os.environ["OC_KRITA_PLUGIN_DIR"])


class QColor:
    def __init__(self, value="#000000", g=None, b=None, a=255):
        self.ok = True
        if g is not None:
            self.r, self.g, self.b, self.a = int(value), int(g), int(b), int(a)
            return
        text = str(value).lstrip("#")
        try:
            if not str(value).startswith("#") or len(text) != 6:
                raise ValueError(value)
            self.r, self.g, self.b, self.a = int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16), 255
        except ValueError:
            self.ok, self.r, self.g, self.b, self.a = False, 0, 0, 0, 255

    def isValid(self): return self.ok
    def red(self): return self.r
    def green(self): return self.g
    def blue(self): return self.b
    def alpha(self): return self.a
    def setAlpha(self, value): self.a = int(value)
    def name(self): return "#%02x%02x%02x" % (self.r, self.g, self.b)
    def bgra(self): return bytes([self.b, self.g, self.r, self.a])


UNIT = {5: 4, 6: 4, 24: 1, 26: 8}


class Bits:
    def __init__(self, raw): self.raw = raw
    def setsize(self, n): pass
    def asstring(self, n): return bytes(self.raw[:n])


class QImage:
    class Format:
        Format_ARGB32, Format_ARGB32_Premultiplied, Format_Grayscale8, Format_RGBA64 = 5, 6, 24, 26

    def __init__(self, *args):
        if len(args) == 1:
            self.w = self.h = 0; self.fmt = 5; self.raw = bytearray()
            if os.path.isfile(args[0]):
                w, h, r, g, b, a = image_header(args[0])
                assert w * h <= 10 ** 6, "decoded an oversized image"
                self.w, self.h, self.raw = w, h, bytearray(bytes([b, g, r, a]) * (w * h))
            return
        raw = args[0] if len(args) == 4 else None
        self.w, self.h, self.fmt = args[-3:]
        size = self.w * self.h * UNIT[self.fmt]
        self.raw = bytearray(raw[:size]) if raw is not None else bytearray(size)
        assert len(self.raw) == size, "short QImage buffer"

    def width(self): return self.w
    def height(self): return self.h
    def format(self): return self.fmt
    def bytesPerLine(self): return self.w * UNIT[self.fmt]
    def sizeInBytes(self): return len(self.raw)
    def constBits(self): return Bits(self.raw)
    def isNull(self): return self.w <= 0
    def copy(self, rect=None):
        if rect is None: return QImage(bytes(self.raw), self.w, self.h, self.fmt)
        return QImage(rect.width(), rect.height(), self.fmt)

    def scaled(self, w, h, *args): return QImage(int(w), int(h), self.fmt)

    def save(self, path, *args):
        write_image(path, self.w, self.h); return True
    def fill(self, value):
        self.raw[:] = value.bgra() * (self.w * self.h) if isinstance(value, QColor) and value.a else bytes(len(self.raw))

    def convertToFormat(self, fmt):
        if fmt == self.fmt: return self.copy()
        assert self.fmt == 5 and fmt == 26, (self.fmt, fmt)
        out = bytearray()
        for i in range(0, len(self.raw), 4):
            b, g, r, a = self.raw[i:i + 4]
            for v in (r, g, b, a): out += (v * 257).to_bytes(2, "little")
        return QImage(bytes(out), self.w, self.h, 26)


PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


def image_header(path):
    with open(path, "rb") as handle:
        return [int(v) for v in handle.read().split(b"IMG ", 1)[1].split()]


def write_image(path, w, h, rgba=(10, 20, 30, 255)):
    with open(path, "wb") as handle:
        handle.write(PNG_MAGIC + ("IMG %d %d %d %d %d %d" % ((w, h) + tuple(rgba))).encode())


class QSize:
    def __init__(self, w, h): self.w, self.h = w, h
    def width(self): return self.w
    def height(self): return self.h
    def isValid(self): return self.w > 0 and self.h > 0


class QImageReader:
    reads = []
    def __init__(self, path, fmt=b""): self.path, self.fmt = path, bytes(fmt)
    def size(self): return QSize(*image_header(self.path)[:2])
    def read(self):
        QImageReader.reads.append((self.path, self.fmt)); return QImage(self.path)


class QPointF:
    def __init__(self, x, y): self.x, self.y = float(x), float(y)


class QRectF:
    def __init__(self, x, y, w, h): self.x, self.y, self.w, self.h = float(x), float(y), float(w), float(h)


class QPolygonF(list): pass


class Gradient:
    def __init__(self): self.stops = []
    def setColorAt(self, pos, color): self.stops.append((float(pos), color))

    def at(self, t):
        stops = sorted(self.stops, key=lambda s: s[0])
        if t <= stops[0][0]: return stops[0][1]
        for (p0, a), (p1, b) in zip(stops, stops[1:]):
            if t <= p1:
                f = 0.0 if p1 == p0 else (t - p0) / (p1 - p0)
                return QColor(*(round(x + (y - x) * f) for x, y in zip((a.r, a.g, a.b, a.a), (b.r, b.g, b.b, b.a))))
        return stops[-1][1]


class QRadialGradient(Gradient):
    def __init__(self, center, radius): super().__init__(); self.c, self.radius = center, radius
    def color(self, x, y): return self.at(math.hypot(x - self.c.x, y - self.c.y) / self.radius)


class QLinearGradient(Gradient):
    def __init__(self, a, b): super().__init__(); self.a, self.b = a, b
    def color(self, x, y):
        dx, dy = self.b.x - self.a.x, self.b.y - self.a.y
        length = dx * dx + dy * dy
        return self.at(((x - self.a.x) * dx + (y - self.a.y) * dy) / length if length else 0.0)


class QBrush:
    def __init__(self, value): self.value = value


class QPen:
    def __init__(self, color, width=1): self.color, self.width = color, width
    def setCapStyle(self, value): pass
    def setJoinStyle(self, value): pass


class QPainter:
    class RenderHint: Antialiasing, SmoothPixmapTransform = 1, 4
    class CompositionMode: CompositionMode_SourceOver, CompositionMode_Lighten = 0, 17
    log = []

    def __init__(self, image):
        self.image, self.brush, self.pen, self.mode, self.opacity = image, None, None, 0, 1.0
        self.matrix = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)

    def setRenderHint(self, hint, on=True): QPainter.log.append(("hint", hint, on))
    def setPen(self, pen): self.pen = pen if isinstance(pen, QPen) else None
    def setBrush(self, brush): self.brush = brush if isinstance(brush, QBrush) else None
    def setCompositionMode(self, mode): self.mode = mode
    def setOpacity(self, value): self.opacity = value
    def end(self): pass

    def _put(self, x, y, color):
        image = self.image
        if not (0 <= x < image.w and 0 <= y < image.h): return
        i = (y * image.w + x) * UNIT[image.fmt]
        if self.mode == 17:
            image.raw[i:i + 4] = bytes(max(a, b) for a, b in zip(image.raw[i:i + 4], color.bgra()))
        elif color.a:
            image.raw[i:i + 4] = color.bgra()

    def drawEllipse(self, r):
        if self.brush is None: return
        cx, cy, rx, ry = r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2
        QPainter.log.append(("ellipse", cx, cy, rx))
        for y in range(max(0, int(r.y) - 1), min(self.image.h, int(r.y + r.h) + 2)):
            for x in range(max(0, int(r.x) - 1), min(self.image.w, int(r.x + r.w) + 2)):
                if ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1.0:
                    value = self.brush.value
                    self._put(x, y, value.color(x + 0.5, y + 0.5) if isinstance(value, Gradient) else value)

    def fillRect(self, rect, brush):
        value = brush.value if isinstance(brush, QBrush) else brush
        for y in range(max(0, int(rect.y)), min(self.image.h, int(rect.y + rect.h))):
            for x in range(max(0, int(rect.x)), min(self.image.w, int(rect.x + rect.w))):
                self._put(x, y, value.color(x + 0.5, y + 0.5) if isinstance(value, Gradient) else value)

    def drawLine(self, a, b):
        QPainter.log.append(("line", a.x, a.y, b.x, b.y))
        steps = int(max(abs(b.x - a.x), abs(b.y - a.y), 1))
        for i in range(steps + 1):
            self._put(int(round(a.x + (b.x - a.x) * i / steps)), int(round(a.y + (b.y - a.y) * i / steps)), self.pen.color)

    def drawPoint(self, p): self._put(int(p.x), int(p.y), self.pen.color)
    def drawRect(self, r): pass
    def drawPolygon(self, p): pass
    def drawPolyline(self, p): pass

    def _mul(self, m):
        a, b, c, d, e, f = self.matrix; g, h, i, j, k, l = m
        self.matrix = (a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f)

    def translate(self, x, y): self._mul((1, 0, 0, 1, x, y))
    def scale(self, x, y): self._mul((x, 0, 0, y, 0, 0))
    def rotate(self, degrees):
        r = math.radians(degrees); self._mul((math.cos(r), math.sin(r), -math.sin(r), math.cos(r), 0, 0))

    def drawImage(self, point, source):
        a, b, c, d, e, f = self.matrix; det = a * d - b * c; unit = UNIT[source.fmt]
        assert unit == UNIT[self.image.fmt]
        for y in range(self.image.h):
            for x in range(self.image.w):
                px, py = x + 0.5 - e, y + 0.5 - f
                sx = math.floor((d * px - c * py) / det - point.x + 1e-9); sy = math.floor((-b * px + a * py) / det - point.y + 1e-9)
                if 0 <= sx < source.w and 0 <= sy < source.h:
                    i = (y * self.image.w + x) * unit; j = (sy * source.w + sx) * unit
                    self.image.raw[i:i + unit] = source.raw[j:j + unit]


class Qt:
    class PenCapStyle: RoundCap = 32
    class PenJoinStyle: RoundJoin = 128
    class PenStyle: NoPen = 0
    class BrushStyle: NoBrush = 0
    class AspectRatioMode: KeepAspectRatio = 1
    class TransformationMode: SmoothTransformation = 1


class QRect:
    def __init__(self, x, y, w, h): self._v = (x, y, w, h)
    def x(self): return self._v[0]
    def y(self): return self._v[1]
    def width(self): return self._v[2]
    def height(self): return self._v[3]


qtcore = types.ModuleType("PyQt6.QtCore")
qtcore.__dict__.update(Qt=Qt, QPointF=QPointF, QRectF=QRectF, QByteArray=bytes, QRect=QRect)
qtgui = types.ModuleType("PyQt6.QtGui")
qtgui.__dict__.update(QImage=QImage, QImageReader=QImageReader, QPainter=QPainter, QColor=QColor, QPen=QPen, QBrush=QBrush, QPolygonF=QPolygonF, QLinearGradient=QLinearGradient, QRadialGradient=QRadialGradient)
pyqt6 = types.ModuleType("PyQt6"); pyqt6.QtCore = qtcore; pyqt6.QtGui = qtgui
sys.modules.update({"PyQt5": None, "PyQt6": pyqt6, "PyQt6.QtCore": qtcore, "PyQt6.QtGui": qtgui})


class Selection:
    def __init__(self): self.px = {}
    def _box(self):
        if not self.px: return (0, 0, 0, 0)
        xs, ys = [p[0] for p in self.px], [p[1] for p in self.px]
        return (min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1)
    def x(self): return self._box()[0]
    def y(self): return self._box()[1]
    def width(self): return self._box()[2]
    def height(self): return self._box()[3]
    def select(self, x, y, w, h, value): self.px = {(i, j): value for i in range(x, x + w) for j in range(y, y + h)}
    def pixelData(self, x, y, w, h): return bytes(self.px.get((x + i, y + j), 0) for j in range(h) for i in range(w))
    def duplicate(self): copy = Selection(); copy.px = dict(self.px); return copy


class Node:
    def __init__(self, doc, name, kind):
        self.doc, self._name, self.kind = doc, name, kind
        self.unit = 1 if kind.endswith("mask") else (8 if doc.depth == "U16" else 4)
        self.px, self.children, self.parent = {}, [], None
        self._visible, self._opacity, self._blend = True, 255, "normal"
        self._inherit, self._alpha_locked, self._locked, self.pass_through, self.selection = False, False, False, False, None
        self.filter = None; self._animated = False; self.keyframes = set()

    def enableAnimation(self): self._animated = True
    def animated(self): return self._animated
    def hasKeyframeAtTime(self, frame): return int(frame) in self.keyframes
    def name(self): return self._name
    def setName(self, value): self._name = str(value)
    def type(self): return self.kind
    def childNodes(self): return list(self.children)
    def parentNode(self): return self.parent
    def visible(self): return self._visible
    def setVisible(self, value): self._visible = bool(value)
    def opacity(self): return self._opacity
    def setOpacity(self, value): assert type(value) is int; self._opacity = value
    def blendingMode(self): return self._blend
    def setBlendingMode(self, value): self._blend = value
    def inheritAlpha(self): return self._inherit
    def setInheritAlpha(self, value): self._inherit = bool(value)
    def alphaLocked(self): return self._alpha_locked
    def setAlphaLocked(self, value): self._alpha_locked = bool(value)
    def locked(self): return self._locked
    def setLocked(self, value): self._locked = bool(value)

    def addChildNode(self, child, above=None):
        if child.parent is not None: return False
        self.children.insert(len(self.children) if above is None else self.children.index(above) + 1, child)
        child.parent = self; return True

    def removeChildNode(self, child):
        if child not in self.children: return False
        self.children.remove(child); child.parent = None; return True

    def pixelData(self, x, y, w, h):
        zero = bytes(self.unit)
        return b"".join(self.px.get((x + i, y + j), zero) for j in range(h) for i in range(w))

    def setPixelData(self, raw, x, y, w, h):
        raw = bytes(raw); assert len(raw) == w * h * self.unit, (len(raw), w, h, self.unit)
        for j in range(h):
            for i in range(w):
                value = raw[(j * w + i) * self.unit:(j * w + i + 1) * self.unit]
                if any(value): self.px[(x + i, y + j)] = value
                else: self.px.pop((x + i, y + j), None)
        return True

    def bounds(self):
        if not self.px: return QRect(0, 0, 0, 0)
        xs, ys = [p[0] for p in self.px], [p[1] for p in self.px]
        return QRect(min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1)


class GroupNode(Node):
    def setPassThroughMode(self, value): self.pass_through = bool(value)
    def passThroughMode(self): return self.pass_through


class MaskNode(Node):
    """Like libkis, a mask has no paint device until it is given a selection."""
    def setSelection(self, selection):
        self.selection = selection.duplicate(); self.px = {k: bytes([v]) for k, v in selection.px.items() if v}

    def setPixelData(self, raw, x, y, w, h):
        return False if self.selection is None else super().setPixelData(raw, x, y, w, h)


class TransformMaskNode(Node):
    xml = None
    accept_xml = True

    def fromXML(self, xml):
        if not self.accept_xml: return False
        self.xml = str(xml); return True


class Action:
    def __init__(self, fn): self.fn = fn
    def trigger(self): self.fn()


class View:
    def __init__(self, doc): self.doc = doc
    def document(self): return self.doc


class Window:
    def __init__(self, doc): self.view = View(doc)
    def activeView(self): return self.view
    def views(self): return [self.view]


class Document:
    time = 0

    def currentTime(self): return self.time
    def setCurrentTime(self, value): self.time = int(value)
    def createTransformMask(self, name): return TransformMaskNode(self, name, "transformmask")

    def __init__(self, width, height, depth="U8"):
        self.w, self.h, self.depth, self.sel = width, height, depth, None
        self.root = GroupNode(self, "root", "grouplayer"); self.active = None; self.exports = []
        self.exports_info = []; self.fail_export = False; self.fail_resolution_restore = False
        self._dpi = 72.0; self._model = "RGBA"; self._profile = "sRGB-elle-V2-srgbtrc.icc"
        self.set_color_space_result = True; self.profile_fallback = None

    def width(self): return self.w
    def height(self): return self.h
    def colorModel(self): return self._model
    def colorDepth(self): return self.depth
    def colorProfile(self): return self._profile
    def resolution(self): return self._dpi
    def xRes(self): return self._dpi
    def yRes(self): return self._dpi
    def setResolution(self, dpi):
        if self.fail_resolution_restore and float(dpi) == 72.0: raise RuntimeError("restore boom")
        self._dpi = float(dpi); return True
    def setColorSpace(self, model, depth, profile):
        if not self.set_color_space_result: return False
        self._model = model; self.depth = depth
        self._profile = self.profile_fallback if self.profile_fallback is not None else profile
        return True
    def convertColorSpace(self, info):
        props = info.properties() if hasattr(info, "properties") else dict(info)
        return self.setColorSpace(props.get("colorModel", self._model), props.get("colorDepth", self.depth), props.get("colorProfile", self._profile))
    def rootNode(self): return self.root
    def activeNode(self): return self.active
    def setActiveNode(self, node): self.active = node
    def selection(self): return None if self.sel is None else self.sel.duplicate()
    def refreshProjection(self): pass
    def waitForDone(self): pass
    def setBatchmode(self, value): pass
    def flatten(self): return True
    def createNode(self, name, kind):
        return {"grouplayer": GroupNode, "transparencymask": MaskNode}.get(kind, Node)(self, name, kind)
    def createGroupLayer(self, name): return GroupNode(self, name, "grouplayer")
    def createVectorLayer(self, name): return Node(self, name, "vectorlayer")
    def createTransparencyMask(self, name): return MaskNode(self, name, "transparencymask")
    def createFilterLayer(self, name, filt, selection):
        node = Node(self, name, "filterlayer"); node.filter = filt; return node
    def createFilterMask(self, name, filt, selection):
        node = Node(self, name, "filtermask"); node.filter = filt; return node

    def exportImage(self, path, info):
        def visible(node):
            out = []
            for child in node.children:
                if child.visible(): out += [child.name()] + visible(child)
            return out
        self.exports.append(visible(self.root))
        props = info.properties() if hasattr(info, "properties") else dict(info) if isinstance(info, dict) else {}
        self.exports_info.append({"props": props, "dpi": self._dpi, "path": path})
        if self.fail_export: raise RuntimeError("export boom")
        write_image(path, self.w, self.h)
        return True


class InfoObject:
    def __init__(self): self.props = {}
    def setProperty(self, key, value): self.props[key] = value
    def properties(self): return dict(self.props)


class Filter:
    def __init__(self, filter_id):
        self.id = filter_id; self.config = InfoObject()
        if filter_id == "perchannel":
            self.config.props = {"nTransfers": 8, **{"curve%d" % i: "0,0;1,1;" for i in range(8)}}
    def configuration(self): return self.config
    def setConfiguration(self, config): self.config = config
    def apply(self, *args): return True


class Krita:
    docs = []
    actions = {}
    window = None
    @classmethod
    def instance(cls): return cls()
    def documents(self): return list(Krita.docs)
    def activeDocument(self): return Krita.docs[-1]
    def activeWindow(self): return Krita.window
    def action(self, name): return Krita.actions.get(name)
    def filter(self, name): return Filter(name) if name in ("perchannel", "levels", "gradientmap", "noise") else None
    def createDocument(self, width, height, name, model, depth, profile, dpi):
        doc = Document(width, height, depth); Krita.docs.append(doc); return doc


krita = types.ModuleType("krita")
krita.__dict__.update(Krita=Krita, Selection=Selection, InfoObject=InfoObject, Extension=object)
sys.modules["krita"] = krita
import ops


def setup(width=16, height=16, depth="U8", name="Paint"):
    doc = Document(width, height, depth); Krita.docs[:] = [doc]; ops._ACTIVE.clear(); ops._OWNED_DOCS[:] = []; Krita.actions.clear(); Krita.window = None
    node = doc.createNode(name, "paintlayer"); doc.root.addChildNode(node); doc.active = node; QPainter.log[:] = []
    return doc, node


def paint(**args): return ops.dispatch_op("doc_paint_ops", args)
def layer(**args): return ops.dispatch_op("doc_layer_ops", args)
def filt(**args): return ops.dispatch_op("doc_filter_color", args)
def find(doc, name): return ops._find_node(doc, name)
def find_optional(doc, name): return ops._find_node_optional(doc, name)


def rgba(node, x, y):
    """Pixel as (r, g, b, a) in native channel units; an int for masks."""
    raw = node.pixelData(x, y, 1, 1)
    if node.unit == 1: return raw[0]
    size = node.unit // 4
    b, g, r, a = (int.from_bytes(raw[i * size:(i + 1) * size], "little") for i in range(4))
    return (r, g, b, a)


def alpha(node, x, y): return rgba(node, x, y)[3]


def put(node, x, y, color):
    r, g, b, a = color; size = node.unit // 4
    node.setPixelData(b"".join(int(v).to_bytes(size, "little") for v in (b, g, r, a)), x, y, 1, 1)


def expect_error(code, fn):
    try: fn()
    except ops.OpError as exc:
        assert exc.code == code, (exc.code, code, str(exc)); return str(exc)
    raise AssertionError("expected " + code)
