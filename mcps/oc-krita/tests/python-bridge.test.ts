import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { findPython3 } from "./python-probe";

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../pykrita/oc_krita_bridge");
const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const pythonScript = String.raw`
import glob, json, os, sys, tempfile, threading, time, types, urllib.error, urllib.request

PLUGIN = os.environ["OC_KRITA_PLUGIN_DIR"]
sys.path.insert(0, PLUGIN)
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
SIGNAL_QUEUE, LOOP_ENABLED = [], [True]

class FakeSignal:
    def __init__(self): self.slots = []
    def connect(self, slot, *args): self.slots.append(slot)
    def emit(self, value): SIGNAL_QUEUE.append((list(self.slots), value))
class pyqtSignal:
    def __init__(self, *args): self.name = None
    def __set_name__(self, owner, name): self.name = "_sig_" + name
    def __get__(self, inst, owner=None):
        if inst is None: return self
        sig = inst.__dict__.get(self.name)
        if sig is None: sig = FakeSignal(); inst.__dict__[self.name] = sig
        return sig
def pump_signals():
    while SIGNAL_QUEUE:
        slots, value = SIGNAL_QUEUE.pop(0)
        for slot in slots: slot(value)

class FakeColor:
    def __init__(self, value="#000000", g=None, b=None, a=255):
        if isinstance(value, str):
            text = value.lstrip("#")
            if len(text) >= 6:
                self.r, self.g, self.b = int(text[0:2], 16), int(text[2:4], 16), int(text[4:6], 16)
                self.a = int(text[6:8], 16) if len(text) >= 8 else 255
            else: self.r = self.g = self.b = 0; self.a = 255
            self.label = value
        else:
            self.r, self.g, self.b, self.a = int(value), int(g), int(b), int(a); self.label = "#000000"
    def isValid(self): return True
    def name(self): return self.label
    def red(self): return self.r
    def green(self): return self.g
    def blue(self): return self.b
    def alpha(self): return self.a
    def bgra(self): return bytes([self.b, self.g, self.r, self.a])
class FakeBits:
    def __init__(self, raw): self.raw = raw
    def setsize(self, n): pass
    def asstring(self, n): return bytes(self.raw[:n])
class FakeRect:
    def __init__(self, x, y, w, h): self.x, self.y, self.w, self.h = x, y, w, h
    def x(self): return self.x
class FakeQImage:
    class Format: Format_ARGB32 = 4; Format_ARGB32_Premultiplied = 6
    def __init__(self, *args):
        if len(args) == 4 and isinstance(args[0], (bytes, bytearray, memoryview)):
            self.w, self.h, self.raw = int(args[1]), int(args[2]), bytearray(args[0])
        elif len(args) == 3:
            self.w, self.h, self.raw = int(args[0]), int(args[1]), bytearray(int(args[0]) * int(args[1]) * 4)
        else:
            self.w, self.h, self.raw = 0, 0, bytearray()
        need = self.w * self.h * 4
        if len(self.raw) < need: self.raw.extend(b"\x00" * (need - len(self.raw)))
    def copy(self): return FakeQImage(bytes(self.raw), self.w, self.h, self.Format.Format_ARGB32)
    def constBits(self): return FakeBits(self.raw)
    def byteCount(self): return len(self.raw)
    def sizeInBytes(self): return len(self.raw)
    def width(self): return self.w
    def height(self): return self.h
    def rect(self): return FakeRect(0, 0, self.w, self.h)
    def fill(self, color): self.raw[:] = color.bgra() * (self.w * self.h)
    def isNull(self): return self.w <= 0
    def scaled(self, *args): return self
    def convertToFormat(self, *args): return self
class FakePoint: 
    def __init__(self, x, y): self.x, self.y = float(x), float(y)
class FakeQRectF(FakeRect):
    def __init__(self, x, y, w, h): super().__init__(float(x), float(y), float(w), float(h))
class FakePolygon(list): pass
class FakePen:
    def __init__(self, color, width=1): self.color = color; self.width = width
    def setCapStyle(self, value): pass
    def setJoinStyle(self, value): pass
class FakeBrush:
    def __init__(self, value): self.value = value
class FakeGradient:
    def __init__(self, *args): self.colors = []
    def setColorAt(self, pos, color): self.colors.append((pos, color))
class FakePainter:
    class RenderHint: Antialiasing = 1
    class CompositionMode: CompositionMode_Lighten = 17
    def __init__(self, image): self.image = image; self.pen = FakePen(FakeColor()); self.opacity = 1.0
    def setCompositionMode(self, value): self.mode = value
    def setRenderHint(self, hint, enabled): pass
    def setPen(self, pen): self.pen = pen
    def setOpacity(self, value): self.opacity = value
    def setBrush(self, brush): self.brush = brush
    def end(self): self.ended = True
    def _px(self, x, y, color):
        x, y = int(round(x)), int(round(y))
        if 0 <= x < self.image.w and 0 <= y < self.image.h:
            i = (y * self.image.w + x) * 4; self.image.raw[i:i + 4] = color.bgra()
    def drawPoint(self, point): self._px(point.x, point.y, self.pen.color)
    def drawLine(self, a, b):
        steps = max(abs(b.x - a.x), abs(b.y - a.y), 1)
        for i in range(int(steps) + 1):
            self._px(a.x + (b.x - a.x) * i / steps, a.y + (b.y - a.y) * i / steps, self.pen.color)
    def fillRect(self, rect, color):
        if isinstance(color, FakeColor): fill = color
        elif isinstance(color, FakeBrush) and isinstance(color.value, FakeColor): fill = color.value
        else: fill = FakeColor()
        x0, y0 = int(rect.x), int(rect.y); x1, y1 = int(rect.x + rect.w), int(rect.y + rect.h)
        for y in range(max(0, y0), min(self.image.h, y1)):
            for x in range(max(0, x0), min(self.image.w, x1)): self._px(x, y, fill)
    def drawRect(self, *args): pass
    def drawEllipse(self, r):
        brush = getattr(self, "brush", None)
        if not isinstance(brush, FakeBrush): return
        for y in range(self.image.h):
            for x in range(self.image.w):
                if ((x + 0.5 - r.x - r.w / 2) / (r.w / 2)) ** 2 + ((y + 0.5 - r.y - r.h / 2) / (r.h / 2)) ** 2 <= 1: self._px(x, y, brush.value)
    def drawPolygon(self, *args): pass
    def drawPolyline(self, *args): pass

class FakeQt:
    class PenCapStyle: RoundCap = 1
    class PenJoinStyle: RoundJoin = 2
    class BrushStyle: NoBrush = 0
    class PenStyle: NoPen = 1
    class AspectRatioMode: KeepAspectRatio = 1
    class TransformationMode: SmoothTransformation = 1
class QObject:
    def __init__(self, *args, **kwargs): pass
class QCoreApplication:
    app = object()
    @classmethod
    def instance(cls): return cls.app if LOOP_ENABLED[0] else None

qtcore = types.ModuleType("PyQt5.QtCore")
qtcore.__dict__.update({"Qt": FakeQt, "QObject": QObject, "QCoreApplication": QCoreApplication, "pyqtSignal": pyqtSignal, "QByteArray": lambda value=b"": bytes(value), "QPointF": FakePoint, "QRectF": FakeQRectF})
qtgui = types.ModuleType("PyQt5.QtGui")
qtgui.__dict__.update({"Qt": FakeQt, "QImage": FakeQImage, "QPainter": FakePainter, "QColor": FakeColor, "QPen": FakePen, "QBrush": FakeBrush, "QLinearGradient": FakeGradient, "QRadialGradient": FakeGradient, "QPointF": FakePoint, "QRectF": FakeQRectF, "QPolygonF": FakePolygon})
pyqt5 = types.ModuleType("PyQt5"); pyqt5.QtCore = qtcore; pyqt5.QtGui = qtgui
sys.modules["PyQt5"] = pyqt5; sys.modules["PyQt5.QtCore"] = qtcore; sys.modules["PyQt5.QtGui"] = qtgui

class Selection:
    instances = []
    def __init__(self):
        self._x = self._y = self._w = self._h = 0; self._pixels = None; self.select_calls = []; Selection.instances.append(self)
    def width(self): return self._w
    def height(self): return self._h
    def x(self): return self._x
    def y(self): return self._y
    def select(self, x, y, w, h, value=255): self._x, self._y, self._w, self._h = int(x), int(y), int(w), int(h); self.select_calls.append((int(x), int(y), int(w), int(h), int(value))); self._pixels = None
    def clear(self): self._w = self._h = 0; self._pixels = None
    def pixelData(self, x, y, w, h):
        if self._pixels is not None: return bytes(self._pixels)
        return b"\xff" * (int(w) * int(h))
class FakeShape:
    def __init__(self, svg): self.svg = svg
    def toSvg(self): return self.svg
class FakeNode:
    def __init__(self, name, kind, doc=None, pixels=None):
        self._name, self._kind, self.doc = name, kind, doc; self.children = []; self._parent = None
        self._visible, self._opacity, self._blend = True, 255, "normal"; self._inherit, self._alpha_locked, self._locked, self._animated = False, False, False, False
        self._pixels = bytearray(pixels if pixels is not None else b""); self._shapes = []; self.set_pixel_result = True; self.last_svg = None
    def name(self): return self._name
    def type(self): return self._kind
    def visible(self): return self._visible
    def opacity(self): return self._opacity
    def blendMode(self): return self._blend
    def inheritAlpha(self): return self._inherit
    def alphaLocked(self): return self._alpha_locked
    def locked(self): return self._locked
    def animated(self): return self._animated
    def uuid(self): return "uuid-" + self._name
    def childNodes(self): return list(self.children)
    def parentNode(self): return self._parent
    def setName(self, value): self._name = str(value)
    def setOpacity(self, value): assert type(value) is int; self._opacity = value
    def setBlendMode(self, value): self._blend = str(value)
    def setVisible(self, value): self._visible = bool(value)
    def setInheritAlpha(self, value): self._inherit = bool(value)
    def setAlphaLocked(self, value): self._alpha_locked = bool(value)
    def setLocked(self, value): self._locked = bool(value)
    def setAnimated(self, value): self._animated = bool(value)
    # libkis: childNodes() is bottom-first; addChildNode inserts above "above", or on top when it is None.
    def addChildNode(self, child, above=None):
        if self.doc is not None and getattr(self.doc, "fail_add_child", False): raise RuntimeError("attach failed")
        if child._parent is not None: return False
        if above is not None and above not in self.children: return False
        self.children.insert(len(self.children) if above is None else self.children.index(above) + 1, child)
        child._parent = self; return True
    def removeChildNode(self, child):
        if child not in self.children: return False
        self.children.remove(child); child._parent = None; return True
    def duplicate(self):
        dup = FakeNode(self._name + " copy", self._kind, self.doc, bytes(self._pixels))
        dup._parent = None; return dup
    def _canvas(self): return self.doc.width(), self.doc.height()
    def pixelData(self, x, y, w, h):
        cw, ch = self._canvas()
        if self._pixels and len(self._pixels) < cw * ch * 4: return bytes(self._pixels)
        out = bytearray(w * h * 4)
        for j in range(h):
            for i in range(w):
                if self._pixels and 0 <= x + i < cw and 0 <= y + j < ch:
                    k = ((y + j) * cw + x + i) * 4; out[(j * w + i) * 4:(j * w + i) * 4 + 4] = self._pixels[k:k + 4]
        return bytes(out)
    def setPixelData(self, raw, x, y, w, h):
        if not self.set_pixel_result: return False
        cw, ch = self._canvas(); raw = bytes(raw); assert len(raw) == w * h * 4, "rect/buffer mismatch"
        if len(self._pixels) < cw * ch * 4: self._pixels = bytearray(cw * ch * 4)
        for j in range(h):
            for i in range(w):
                if 0 <= x + i < cw and 0 <= y + j < ch:
                    k = ((y + j) * cw + x + i) * 4; self._pixels[k:k + 4] = raw[(j * w + i) * 4:(j * w + i) * 4 + 4]
        return True
    def shapes(self): return list(self._shapes)
    def addShapesFromSvg(self, svg):
        self.last_svg = svg; self._shapes.append(FakeShape(svg)); return list(self._shapes)

class FakeFilter:
    def __init__(self, filter_id, behavior):
        self.id = filter_id; self.behavior = behavior; self.configs = []; self.applied = []
    def setConfiguration(self, info):
        if self.behavior.get("raise_config"): raise RuntimeError("bad filter config")
        self.configs.append(info)
    def apply(self, *args):
        self.applied.append(args)
        if self.behavior.get("apply_result") is False: return False
        if self.behavior.get("raise_apply"): raise RuntimeError("apply failed")
        return True
class InfoObject:
    def __init__(self): self.props = {}
    def setProperty(self, key, value): self.props[key] = value
class FakeDocument:
    def __init__(self, width, height, name="Untitled"):
        self._w, self._h, self.name = int(width), int(height), name
        self._model, self._depth, self.colorProfile = "RGBA", "U8", "sRGB"
        self._root = FakeNode("root", "root", self); self._sel = Selection(); self._active = None
        self.filter_layer_calls, self.group_layer_calls = [], []
        self.fail_add_child = False; self.save_empty = False
        bg = FakeNode("Background", "paintlayer", self); self._root.addChildNode(bg); self._active = bg
    def colorModel(self): return self._model
    def colorDepth(self): return self._depth
    def width(self): return self._w
    def height(self): return self._h
    def resolution(self): return 72.0
    def xRes(self): return 72.0
    def yRes(self): return 72.0
    def rootNode(self): return self._root
    def activeNode(self): return self._active
    def setActiveNode(self, node): self._active = node
    def selection(self): return self._sel
    fps, clip_start, clip_end, time_now = 12, 0, 100, 0
    def framesPerSecond(self): return self.fps
    def setFramesPerSecond(self, value): self.fps = value
    def fullClipRangeStartTime(self): return self.clip_start
    def fullClipRangeEndTime(self): return self.clip_end
    def setFullClipRangeStartTime(self, value):
        assert value <= self.clip_end, "inverted clip range"; self.clip_start = value
    def setFullClipRangeEndTime(self, value):
        assert value >= self.clip_start, "inverted clip range"; self.clip_end = value
    def currentTime(self): return self.time_now
    def setCurrentTime(self, value): self.time_now = value
    file_path, modified, closed = "", False, False
    def fileName(self): return self.file_path
    def setModified(self, value): self.modified = bool(value)
    def close(self):
        if self.modified: return False
        app = FakeKrita.instance(); self.closed = True
        if self in app.docs: app.docs.remove(self)
        if app.active is self: app.active = None
        return True
    def refreshProjection(self): pass
    def waitForDone(self): pass
    def setBatchmode(self, value): pass
    def createNode(self, name, kind): return FakeNode(name, kind, self)
    def createVectorLayer(self, name): return FakeNode(name, "vectorlayer", self)
    def createGroupLayer(self, name):
        node = FakeNode(name, "grouplayer", self); self.group_layer_calls.append((name, node)); return node
    def createFilterLayer(self, name, filt, selection=None):
        self.filter_layer_calls.append({"kind": "layer", "name": name, "filter": filt, "selection": selection}); return FakeNode(name, "filterlayer", self)
    def createFilterMask(self, name, filt, selection=None):
        self.filter_layer_calls.append({"kind": "mask", "name": name, "filter": filt, "selection": selection}); return FakeNode(name, "filtermask", self)
    def saveAs(self, path):
        data = b"" if self.save_empty else (b"KRA:" + json.dumps([n.name() for n in self._root.children]).encode("utf-8"))
        with open(path, "wb") as handle: handle.write(data)
        self.file_path = path; self.modified = False
        return True
    def exportImage(self, path, info):
        with open(path, "wb") as handle: handle.write(b"FRAME")
        delay = getattr(self, "export_delay", 0)
        if delay: time.sleep(delay)
        return True
class FakeKrita:
    _instance = None
    @classmethod
    def instance(cls):
        if cls._instance is None: cls._instance = cls()
        return cls._instance
    def __init__(self): self.docs = []; self.active = None; self.filter_lookup = []; self.filter_behaviors = {}
    def documents(self): return list(self.docs)
    def activeDocument(self): return self.active
    def version(self): return "5.2.9"
    def createDocument(self, width, height, name, model, depth, profile, dpi):
        doc = FakeDocument(width, height, name); self.docs.append(doc); self.active = doc; return doc
    def openDocument(self, path):
        with open(path, "rb") as handle: names = json.loads(handle.read()[4:])
        doc = FakeDocument(4, 4, path); doc._root.children = []; doc.file_path = path
        for name in names: doc._root.addChildNode(FakeNode(name, "paintlayer", doc))
        self.docs.append(doc); return doc
    def filter(self, filter_id):
        self.filter_lookup.append(filter_id)
        return FakeFilter(filter_id, dict(self.filter_behaviors.get(filter_id, {})))
    def activeWindow(self): return None
    def resources(self, kind="preset"): return []

krita = types.ModuleType("krita")
krita.__dict__.update({"Krita": FakeKrita, "Selection": Selection, "InfoObject": InfoObject, "Extension": object})
sys.modules["krita"] = krita
import ops, ops_extra, ops_filters, bridge_server

def make_doc(width=4, height=4, pixels=None):
    doc = FakeDocument(width, height, "test.kra"); krita.Krita.instance().docs.append(doc); krita.Krita.instance().active = doc; ops._remember(doc)
    node = doc._root.children[0]
    if pixels is not None: node._pixels = bytearray(pixels)
    return doc, node
def expect_error(code, fn):
    try: fn()
    except ops.OpError as exc:
        assert exc.code == code, (exc.code, code, str(exc)); return exc
    raise AssertionError("expected OpError " + code)

# 1. Filter registry IDs + PyQt5/PyQt6 scoped-enum helper.
assert ops.FILTER_IDS["unsharp_mask"] == "unsharp" and ops.FILTER_IDS["gaussian_blur"] == "gaussian blur"
assert ops_filters._filter_id({"filter": "unsharp_mask"}) == "unsharp"
assert ops_filters._filter_id({"filter": "gaussian_blur"}) == "gaussian blur"
assert ops_filters._filter_id({"filter": "unsharp"}) == "unsharp"
assert ops_filters._filter_id({"filter": "gaussian blur"}) == "gaussian blur"
assert ops._qt_enum(types.SimpleNamespace(Format_ARGB32=7), "Format", "Format_ARGB32") == 7
assert ops._qt_enum(types.SimpleNamespace(Format=types.SimpleNamespace(Format_ARGB32=8)), "Format", "Format_ARGB32") == 8

# 2. Explicit filter + full-canvas selection for filter layer/mask + filter apply/config checks.
doc, _ = make_doc(6, 5)
ops.dispatch_op("doc_filter_color", {"op": "gaussian_blur", "nonDestructive": True, "layer": "Background"})
assert doc.filter_layer_calls[-1]["filter"].id == "gaussian blur"
assert doc.filter_layer_calls[-1]["selection"].width() == 6 and doc.filter_layer_calls[-1]["selection"].height() == 5
assert doc.filter_layer_calls[-1]["selection"].select_calls[-1] == (0, 0, 6, 5, 255)
ops.dispatch_op("doc_filter_color", {"op": "unsharp_mask", "nonDestructive": True})
assert doc.filter_layer_calls[-1]["filter"].id == "unsharp"
ops.dispatch_op("doc_layer_ops", {"op": "add_filter_layer", "name": "ExplicitBlur", "filter": "gaussian_blur", "layer": "Background"})
assert doc.filter_layer_calls[-1]["filter"].id == "gaussian blur"
ops.dispatch_op("doc_layer_ops", {"op": "add_filter_mask", "name": "ExplicitUSM", "filter": "unsharp_mask", "layer": "Background"})
assert doc.filter_layer_calls[-1]["kind"] == "mask" and doc.filter_layer_calls[-1]["filter"].id == "unsharp"
krita.Krita.instance().filter_behaviors["levels"] = {"raise_config": True}
expect_error("FILTER_CONFIG_FAILED", lambda: ops.dispatch_op("doc_filter_color", {"op": "levels", "nonDestructive": False, "layer": "Background", "gamma": 1}))
krita.Krita.instance().filter_behaviors["levels"] = {"apply_result": False}
expect_error("OP_FAILED", lambda: ops.dispatch_op("doc_filter_color", {"op": "levels", "nonDestructive": False, "layer": "Background"}))
krita.Krita.instance().filter_behaviors.clear()

# 3. Selection-masked paint, alphaLocked fill, setPixelData false.
doc, node = make_doc(4, 4, bytes(64))
doc._sel = Selection(); doc._sel._x = doc._sel._y = 0; doc._sel._w = doc._sel._h = 4
doc._sel._pixels = bytes([255, 255, 0, 0] * 4)
ops.dispatch_op("doc_paint_ops", {"op": "paint_stroke", "layer": "Background", "points": [[0, 0], [3, 0]], "color": "#ff0000", "size": 1, "opacity": 1})
assert node._pixels[3] == 255 and node._pixels[2] == 255
assert node._pixels[8:12] == bytes(4) and node._pixels[12:16] == bytes(4)
doc, node = make_doc(4, 4, bytes([10, 20, 30, 128] * 16)); node.setAlphaLocked(True)
ops.dispatch_op("doc_paint_ops", {"op": "flood_fill", "layer": "Background", "color": "#00ff00"})
assert node._pixels[3::4] == bytes([128] * 16) and node._pixels[1] == 255
doc, node = make_doc(4, 4, bytes(64)); node.set_pixel_result = False
expect_error("OP_FAILED", lambda: ops.dispatch_op("doc_paint_ops", {"op": "paint_stroke", "layer": "Background", "points": [[0, 0], [1, 0]], "color": "#ffffff", "size": 1}))
doc, node = make_doc(4, 4, bytes(64)); doc._sel = Selection(); doc._sel._x = doc._sel._y = 0; doc._sel._w = doc._sel._h = 4; doc._sel._pixels = bytes([255, 255, 0, 0] * 4)
ops.dispatch_op("doc_paint_ops", {"op": "paint_shape", "layer": "Background", "shape": "line", "points": [[0, 0], [3, 0]], "stroke": "#ff0000", "strokeWidth": 1})
assert node._pixels[0:4] == bytes([0, 0, 255, 255]) and node._pixels[8:16] == bytes(8)
doc, node = make_doc(4, 4, bytes([10, 20, 30, 128] * 16)); doc._sel = Selection(); doc._sel._x = doc._sel._y = 0; doc._sel._w = doc._sel._h = 4; doc._sel._pixels = bytes([255, 255, 0, 0] * 4); node.setAlphaLocked(True)
ops.dispatch_op("doc_paint_ops", {"op": "clear_layer", "layer": "Background"})
assert node._pixels[0:4] == bytes([0, 0, 0, 128]) and node._pixels[4:8] == bytes([0, 0, 0, 128]) and node._pixels[8:12] == bytes([10, 20, 30, 128]) and node._pixels[3::4] == bytes([128] * 16)
doc, node = make_doc(4, 4, bytes([10, 20, 30, 128] * 16)); node.setAlphaLocked(True)
ops.dispatch_op("doc_paint_ops", {"op": "paint_shape", "layer": "Background", "shape": "line", "points": [[0, 0], [3, 0]], "stroke": "#ff0000", "strokeWidth": 1})
assert node._pixels[3::4] == bytes([128] * 16) and node._pixels[2] == 255
doc, node = make_doc(4, 4, bytearray(8))
expect_error("OP_FAILED", lambda: ops.dispatch_op("doc_paint_ops", {"op": "paint_stroke", "layer": "Background", "points": [[0, 0]]}))

# 4. 04-shading group layer + fontFamiliesReferenced extraction + doc_save non-empty + duplicate attach.
doc, _ = make_doc(4, 4)
vector = FakeNode("Headline", "vectorlayer", doc); vector._shapes.append(FakeShape('<text font-family="Brand Sans, Arial">Hi</text>')); doc._root.addChildNode(vector)
info = ops.dispatch_op("doc_inspect", {})
assert info.get("fontFamiliesReferenced") == ["Brand Sans", "Arial"], info
created = ops.dispatch_op("doc_create", {"width": 4, "height": 4, "name": "semantic"})
created_doc = krita.Krita.instance().active
shading = next(child for child in created_doc.rootNode().children if child.name() == "04-shading")
assert shading.type() == "grouplayer" and created_doc.group_layer_calls[0][0] == "04-shading"
assert next(child for child in created_doc.rootNode().children if child.name() == "06-vector-text").type() == "vectorlayer"
tmp = tempfile.mkdtemp()
ops._remember(created_doc); krita.Krita.instance().active = created_doc
saved = ops.dispatch_op("doc_save", {"path": "out.kra"}, allowed_root=tmp)
assert saved["sizeBytes"] > 0 and os.path.isfile(saved["path"])
created_doc.save_empty = True
expect_error("SAVE_FAILED", lambda: ops.dispatch_op("doc_save", {"path": "empty.kra"}, allowed_root=tmp))
dup = ops.dispatch_op("doc_layer_ops", {"op": "duplicate_layer", "layer": "Background"})
assert dup["op"] == "duplicate_layer"
created_doc.fail_add_child = True
expect_error("LAYER_ATTACH_FAILED", lambda: ops.dispatch_op("doc_layer_ops", {"op": "duplicate_layer", "layer": "Background"}))

# 5. Strict SVG href/src allowlist in Python sanitizer + vector op.
svg = '<svg><image href="local.png"/><image href="../../x.png"/><image href="/etc/passwd"/><image href="C:\\secret.png"/><image href="#frag"/><image href="data:image/png;base64,AAAA"/><image href="data:image/svg+xml;base64,AAAA"/><rect src="relative.png"/><rect src="#frag"/></svg>'
clean = ops._sanitize_svg(svg)
for banned in ("local.png", "../../x.png", "/etc/passwd", "C:\\secret.png", "data:image/svg+xml", "relative.png"):
    assert banned not in clean, (banned, clean)
assert "#frag" in clean and "data:image/png;base64,AAAA" in clean
doc, _ = make_doc(4, 4); layer = FakeNode("06-vector-text", "vectorlayer", doc); doc._root.addChildNode(layer)
ops.dispatch_op("doc_vector_text", {"svg": '<svg><image href="local.png"/><text>ok</text></svg>'})
assert "local.png" not in layer.last_svg and "<text>ok</text>" in layer.last_svg

# 5b. Parsed-tree sanitizer: quote-in-text, aliased prefixes and CSS bypasses.
X = 'xmlns:xlink="http://www.w3.org/1999/xlink"'
quoted = '<svg %s><desc> a="</desc><image xlink:href="/home/u/private.png" width="9" height="9"/></svg>' % X
clean = ops._sanitize_svg(quoted)
assert "private.png" not in clean and "<image" in clean, clean
expect_error("INVALID_ARGUMENT", lambda: ops._sanitize_svg('<svg><desc> a="</desc><image xlink:href="/home/u/private.png"/></svg>'))
aliased = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:x="http://www.w3.org/1999/xlink"><image x:href="/home/u/private.png"/><rect x:src="/a" x:data="/b" x:action="/c"/></svg>'
clean = ops._sanitize_svg(aliased)
assert 'xmlns="http://www.w3.org/2000/svg"' in clean and not any(v in clean for v in ("private.png", '"/a"', '"/b"', '"/c"')), clean
for css in ("u<!---->rl(/home/u/p.png)", "u\\72l(/home/u/p.png)", "u<![CDATA[rl(/home/u/p.png)]]>", "@imp<!---->ort '/home/u/p.css';", "url(/home/u/p.png", "ufile:rl(/home/u/p.png)"):
    clean = ops._sanitize_svg("<svg><style>a{fill:%s}</style></svg>" % css)
    assert "p.png" not in clean and "p.css" not in clean, (css, clean)
clean = ops._sanitize_svg('<svg><rect style="fill:u\\72l(/home/u/p.png)" fill="url(/home/u/p.png)" stroke="url(#g)"/><text>a<script>x</script>b</text></svg>')
assert "p.png" not in clean and "url(#g)" in clean and "<text>ab</text>" in clean, clean

# 5c. reorder_layer moves in the bottom-first libkis stack.
doc, _ = make_doc(4, 4); root = doc.rootNode(); root.children = []
for name in ("a", "b", "c", "d"): root.addChildNode(FakeNode(name, "paintlayer", doc))
def stack(): return "".join(child.name() for child in root.childNodes())
def reorder(layer, **args): ops.dispatch_op("doc_layer_ops", dict(args, op="reorder_layer", layer=layer)); return stack()
for args, expected in (
    (("b", "up"), "acbd"), (("b", "down"), "abcd"), (("c", "above"), "abdc"), (("c", "below"), "abcd"),
    (("d", "up"), "abcd"), (("a", "down"), "abcd"), (("b", "top"), "acdb"), (("b", "bottom"), "bacd"),
    (("b", "bottom"), "bacd"), (("d", "top"), "bacd"), (("d", "bottom"), "dbac"), (("d", "top"), "bacd"),
):
    got = reorder(args[0], direction=args[1]); assert got == expected, (args, got, expected)
assert reorder("b", target="c") == "acbd", stack()
expect_error("INVALID_ARGUMENT", lambda: reorder("a", direction="sideways"))
expect_error("INVALID_ARGUMENT", lambda: reorder("a", target="a"))
assert stack() == "acbd"

# 5d. Timeline uses the real libkis Document API and validates before mutating.
doc, _ = make_doc(4, 4)
def anim(**args): return ops.dispatch_op("doc_animation_ops", args)
info = anim(op="configure_timeline", fps=24, startFrame=0, endFrame=47)
assert (doc.fps, doc.clip_start, doc.clip_end) == (24, 0, 47) and (info["fps"], info["startFrame"], info["endFrame"]) == (24, 0, 47), info
anim(op="configure_timeline", startFrame=60, endFrame=90); assert (doc.clip_start, doc.clip_end) == (60, 90)
anim(op="configure_timeline", startFrame=0, endFrame=10); assert (doc.clip_start, doc.clip_end) == (0, 10)
for bad in ({"startFrame": 11}, {"startFrame": 5, "endFrame": 4}, {"endFrame": 10001}, {"animationLength": 0}):
    expect_error("INVALID_ARGUMENT", lambda: anim(op="configure_timeline", fps=30, **bad))
assert (doc.fps, doc.clip_start, doc.clip_end) == (24, 0, 10)
assert anim(op="set_current_frame", frame=7)["currentFrame"] == 7 and doc.time_now == 7
for gone in ("add_blank_frame", "duplicate_frame", "remove_frame", "toggle_onion_skin"):
    expect_error("UNSUPPORTED_OP", lambda: anim(op=gone))
created = ops.dispatch_op("doc_create", {"width": 4, "height": 4, "name": "fps", "fps": 8, "semanticLayers": False})
assert created["fps"] == 8

# 5e. reload_document discards the stale in-memory document after the file was restored on disk.
reload_root = os.path.realpath(tempfile.mkdtemp()); work = os.path.join(reload_root, "working.kra")
krita.Krita.instance().docs[:] = []; ops._OWNED_DOCS[:] = []; ops._ACTIVE["doc"] = None
ops.dispatch_op("doc_create", {"width": 4, "height": 4, "name": work, "semanticLayers": False})
krita.Krita.instance().docs[-1].file_path = work
def save(): ops.dispatch_op("doc_save", {"document": work, "path": work}, reload_root)
def add(name): ops.dispatch_op("doc_layer_ops", {"document": work, "op": "add_paint_layer", "name": name})
def on_disk():
    with open(work, "rb") as handle: return json.loads(handle.read()[4:])
save(); before = open(work, "rb").read()
add("undone"); save(); stale = krita.Krita.instance().docs[-1]; stale.modified = True
with open(work, "wb") as handle: handle.write(before)
assert ops.dispatch_op("reload_document", {"path": work}, reload_root) == {"reloaded": True, "path": work}
assert stale.closed and stale not in ops._OWNED_DOCS and len(krita.Krita.instance().docs) == 1
add("kept"); save(); assert on_disk() == ["Background", "kept"], on_disk()
# Documents the bridge does not own are never closed, and the fresh owned copy wins the lookup over them.
krita.Krita.instance().docs[:] = []; ops._OWNED_DOCS[:] = []; ops._ACTIVE["doc"] = None
assert ops.dispatch_op("reload_document", {"path": work}, reload_root)["reloaded"] is False and not krita.Krita.instance().docs
foreign = krita.Krita.instance().openDocument(work); foreign.rootNode().addChildNode(FakeNode("foreign-only", "paintlayer", foreign))
assert ops.dispatch_op("reload_document", {"path": work}, reload_root)["reloaded"] is True and not foreign.closed
add("after"); save(); assert on_disk() == ["Background", "kept", "after"], on_disk()
expect_error("PATH_OUTSIDE_ROOT", lambda: ops.dispatch_op("reload_document", {"path": "/etc/hosts"}, reload_root))

# 6. Origin rejection + timeout fencing + no permanent BRIDGE_BUSY lock wedge.
import socket
sock = socket.socket(); sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]; sock.close()
calls, seen_args = [], []
def handler(op, args, allowed_root): calls.append(op); seen_args.append(dict(args)); return {"pong": True}
bridge = bridge_server.BridgeServer(port_start=port, port_end=port, token="t" * 32, discovery_path=os.path.join(tempfile.mkdtemp(), "d.json"), handler=handler)
def _forbid_getfqdn(*args): raise AssertionError("socket.getfqdn must not be called during bridge bind")
orig_getfqdn = socket.getfqdn; socket.getfqdn = _forbid_getfqdn
try:
    bridge.start()
finally:
    socket.getfqdn = orig_getfqdn
try:
    url = "http://127.0.0.1:%d/v1/rpc" % port
    body = json.dumps({"op": "ping", "args": {}}).encode()
    req = urllib.request.Request(url, data=body, method="POST", headers={"Content-Type": "application/json", "X-OC-Krita-Token": bridge.token, "Origin": "https://evil.example"})
    try: OPENER.open(req, timeout=2); raise AssertionError("Origin request must be rejected")
    except urllib.error.HTTPError as exc:
        assert exc.code == 403 and json.loads(exc.read().decode())["code"] == "ORIGIN_NOT_ALLOWED"
    started = time.monotonic()
    req_timeout = urllib.request.Request(url, data=json.dumps({"op": "ping", "args": {}, "timeoutMs": 60}).encode(), method="POST", headers={"Content-Type": "application/json", "X-OC-Krita-Token": bridge.token})
    response = json.loads(OPENER.open(req_timeout, timeout=2).read().decode())
    assert response["code"] == "BRIDGE_TIMEOUT" and time.monotonic() - started < 2.0 and not calls
    pump_signals(); assert not calls, "timed-out envelope must never execute late"
    box = {}
    def run_second(): box["r"] = bridge.dispatcher.invoke({"op": "ping", "args": {}}, timeout=2.0)
    thread = threading.Thread(target=run_second); thread.start()
    deadline = time.time() + 2.0
    while thread.is_alive() and time.time() < deadline:
        pump_signals(); time.sleep(0.005)
    thread.join(1.0); pump_signals()
    assert box.get("r", {}).get("ok") is True and calls == ["ping"], (box, calls)
    assert "_oc_deadline_monotonic" in seen_args[-1], seen_args

    def post(path, request_id):
        headers = {"Content-Type": "application/json", "X-OC-Krita-Token": bridge.token, "X-OC-Request-Id": request_id}
        data = json.dumps({"op": "ping", "args": {}, "timeoutMs": 2000}).encode()
        return json.loads(OPENER.open(urllib.request.Request("http://127.0.0.1:%d%s" % (port, path), data=data, method="POST", headers=headers), timeout=3).read().decode())
    # Cancel of a queued request: it returns at once, never runs, and frees the single-flight lock.
    cancel_box = {}
    queued = threading.Thread(target=lambda: cancel_box.update(r=post("/v1/rpc", "req-queued"))); queued.start()
    deadline = time.time() + 2.0
    while "req-queued" not in bridge.dispatcher._active and time.time() < deadline: time.sleep(0.005)
    assert post("/v1/cancel", "req-queued")["data"]["cancelled"] is True
    queued.join(1.0); pump_signals()
    assert cancel_box["r"]["code"] == "BRIDGE_CANCELLED" and calls == ["ping"], (cancel_box, calls)
    # Cancel notice overtaking its request.
    assert post("/v1/cancel", "req-early")["data"]["cancelled"] is False
    assert post("/v1/rpc", "req-early")["code"] == "BRIDGE_CANCELLED" and calls == ["ping"], calls
    assert not bridge.dispatcher._active and bridge.dispatcher._lock.acquire(False)
    bridge.dispatcher._lock.release()
finally:
    bridge.stop()

# 6b. Frame-sequence export stops writing frames at its deadline.
doc, _ = make_doc(4, 4)
doc.export_delay = 0.25
frame_root = tempfile.mkdtemp()
try:
    ops_extra._export_frame_sequence(doc, {"outputDir": "frames", "pattern": "frame-{frame:04d}.png", "startFrame": 0, "endFrame": 5, "_oc_deadline_monotonic": time.monotonic() + 0.2}, frame_root)
    raise AssertionError("expected BRIDGE_TIMEOUT")
except ops.OpError as exc:
    assert exc.code == "BRIDGE_TIMEOUT", exc.code
written = os.listdir(os.path.join(frame_root, "frames"))
assert len(written) == 1, written
cancel_event = threading.Event(); cancel_event.set()
try:
    ops_extra._export_frame_sequence(doc, {"outputDir": "cancelled", "startFrame": 0, "endFrame": 5, "_oc_cancel_event": cancel_event}, frame_root)
    raise AssertionError("expected BRIDGE_CANCELLED")
except ops.OpError as exc:
    assert exc.code == "BRIDGE_CANCELLED", exc.code
assert not os.listdir(os.path.join(frame_root, "cancelled"))

# 6c. A .kra render export must not retarget the open document to the staged file.
class NamedDocument(FakeDocument):
    def __init__(self, file_name):
        super().__init__(4, 4); self._file_name = file_name; self.fail_save = False
    def fileName(self): return self._file_name
    def setFileName(self, value): self._file_name = value
    def saveAs(self, path):
        self._file_name = path
        if self.fail_save: raise RuntimeError("save failed")
        return super().saveAs(path)
kra_root = tempfile.mkdtemp()
original = os.path.join(kra_root, "original.kra")
named = NamedDocument(original); krita.Krita.instance().docs.append(named); krita.Krita.instance().active = named; ops._remember(named)
exported = ops.dispatch_op("doc_render_export", {"outputPath": "staged.tmp.kra", "format": "kra"}, allowed_root=kra_root)
assert exported["sizeBytes"] > 0 and named.fileName() == original, named.fileName()
named.fail_save = True
try:
    ops.dispatch_op("doc_render_export", {"outputPath": "failed.tmp.kra", "format": "kra"}, allowed_root=kra_root)
    raise AssertionError("expected saveAs failure")
except Exception as exc:
    assert "save failed" in str(exc), exc
assert named.fileName() == original, named.fileName()

# 7. PyQt6 fallback when PyQt5 is absent (Krita 6.x on Ubuntu 26.04).
class FakeQt6:
    class ConnectionType: QueuedConnection = 3
    class PenCapStyle: RoundCap = 1
    class PenJoinStyle: RoundJoin = 2
    class BrushStyle: NoBrush = 0
    class PenStyle: NoPen = 1
    class AspectRatioMode: KeepAspectRatio = 1
    class TransformationMode: SmoothTransformation = 1
qtcore6 = types.ModuleType("PyQt6.QtCore")
qtcore6.__dict__.update({"Qt": FakeQt6, "QObject": QObject, "QCoreApplication": QCoreApplication, "pyqtSignal": pyqtSignal, "QByteArray": lambda value=b"": bytes(value), "QPointF": FakePoint, "QRectF": FakeQRectF})
qtgui6 = types.ModuleType("PyQt6.QtGui")
qtgui6.__dict__.update({"Qt": FakeQt6, "QImage": FakeQImage, "QPainter": FakePainter, "QColor": FakeColor, "QPen": FakePen, "QBrush": FakeBrush, "QLinearGradient": FakeGradient, "QRadialGradient": FakeGradient, "QPointF": FakePoint, "QRectF": FakeQRectF, "QPolygonF": FakePolygon})
pyqt6 = types.ModuleType("PyQt6"); pyqt6.QtCore = qtcore6; pyqt6.QtGui = qtgui6
for mod_name in [name for name in list(sys.modules) if name in ("PyQt5", "PyQt6", "ops", "ops_extra", "ops_filters", "ops_paint", "ops_selection", "bridge_server") or name.startswith(("PyQt5.", "PyQt6."))]:
    del sys.modules[mod_name]
sys.modules["PyQt5"] = None
sys.modules["PyQt6"] = pyqt6; sys.modules["PyQt6.QtCore"] = qtcore6; sys.modules["PyQt6.QtGui"] = qtgui6
import ops as ops6, bridge_server as bridge6
assert ops6._qt() == (qtcore6, qtgui6)
assert ops6._qt_enum(FakeQt6, "PenCapStyle", "RoundCap") == 1
assert bridge6.Qt is FakeQt6
class FakeImage6:
    def constBits(self): return FakeBits(b"\x01\x02\x03\x04")
    def sizeInBytes(self): return 4
assert ops6._image_raw(FakeImage6(), qtcore6) == b"\x01\x02\x03\x04"
print("PYQT6_FALLBACK_OK")
assert not glob.glob(os.path.join(PLUGIN, "__pycache__"))
print("PYTHON_BRIDGE_BEHAVIOR_OK")
`;

describe("python bridge behavior", () => {
  it("executes real ops/bridge_server against fake krita/PyQt5 stubs", (ctx) => {
    const python = findPython3();
    if (!python) { ctx.skip("Python 3 is not available on this host."); return; }
    const temp = mkdtempSync(path.join(tmpdir(), "oc-krita-pyb-"));
    tempDirs.push(temp);
    const result = spawnSync(python, ["-B", "-"], {
      input: pythonScript,
      encoding: "utf8",
      timeout: 20000,
      env: {
        ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: temp,
        OC_KRITA_PLUGIN_DIR: pluginDir,
      },
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("PYTHON_BRIDGE_BEHAVIOR_OK");
    expect(result.stdout).toContain("PYQT6_FALLBACK_OK");
    expect(existsSync(path.join(pluginDir, "__pycache__"))).toBe(false);
  }, 25000);
});
