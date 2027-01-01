/** Behaviour of the raster brush, fill, mask, filter, guide and transform ops against tests/fake_libkis.py. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { findPython3 } from "./python-probe";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const pluginDir = path.resolve(testDir, "../pykrita/oc_krita_bridge");
const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const cases: Array<[string, string]> = [
  ["normalises real composite-op ids and rejects unknown blend modes before mutating", String.raw`
doc, node = setup()
for given, wanted in (("Multiply", "multiply"), ("Addition", "add"), ("Soft Light", "soft_light"), ("soft-light-svg", "soft_light_svg"), ("Color Dodge", "dodge"), ("luminosity", "luminize"), ("erase", "erase")):
    layer(op="set_layer_props", layer="Paint", blendMode=given); assert node.blendingMode() == wanted, (given, node.blendingMode())
expect_error("INVALID_ARGUMENT", lambda: layer(op="set_layer_props", layer="Paint", blendMode="sparkle"))
expect_error("INVALID_ARGUMENT", lambda: layer(op="add_paint_layer", name="bad", blendMode="sparkle"))
assert [c.name() for c in doc.root.children] == ["Paint"] and node.blendingMode() == "erase"
`],
  ["builds semantic layers whose shading clips to the flats in the same group", String.raw`
ops.dispatch_op("doc_create", {"width": 8, "height": 8, "name": "s"})
doc = Krita.docs[-1]
assert [c.name() for c in doc.root.children] == ["01-background", "02-sketch", "04-shading", "05-lineart", "06-vector-text", "07-effects"]
group = find(doc, "04-shading")
assert [c.name() for c in group.children] == ["03-flats", "04-shade"]
assert [c.inheritAlpha() for c in group.children] == [False, True] and group.pass_through is False
assert doc.active.name() != "04-shading"
`],
  ["creates clipping groups and toggles pass-through", String.raw`
doc, node = setup()
result = layer(op="add_clipping_group", name="skin", layer="Paint", children=["shadow", "light"])
group = find(doc, "skin")
assert [c.name() for c in group.children] == ["Paint", "shadow", "light"], [c.name() for c in group.children]
assert [c.inheritAlpha() for c in group.children] == [False, True, True] and result["layer"]["name"] == "skin"
layer(op="set_layer_props", layer="skin", passThrough=True); assert group.pass_through is True
layer(op="add_group_layer", name="g2", passThrough=True); assert find(doc, "g2").pass_through is True
expect_error("INVALID_ARGUMENT", lambda: layer(op="set_layer_props", layer="Paint", passThrough=True))
expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", layer="skin", points=[[1, 1]]))
`],
  ["maps curves to perchannel with nTransfers and configures gradientmap, noise, parent and masks", String.raw`
doc, node = setup()
result = filt(op="curves", nonDestructive=True, curves={"master": "0,0;0.5,0.7;1,1;"}, red="0,0;1,0.9;")
assert result["filter"] == "perchannel"
props = doc.root.children[-1].filter.config.props
assert props["nTransfers"] == 8 and props["curve0"] == "0,0;0.5,0.7;1,1;" and props["curve1"] == "0,0;1,0.9;" and props["curve2"] == "0,0;1,1;", props
assert "curves" not in props and "master" not in props
layer(op="add_group_layer", name="g")
filt(op="noise", parent="g", config={"level": 30, "outputPath": "/etc/x"})
made = find(doc, "g").children[-1]
assert made.filter.id == "noise" and made.filter.config.props == {"level": 30}, made.filter.config.props
filt(op="gradientmap", layer="Paint", config={"gradientXML": "<g/>"})
assert node.children[-1].kind == "filtermask" and node.children[-1].filter.config.props == {"gradientXML": "<g/>"}
expect_error("INVALID_ARGUMENT", lambda: filt(op="noise", parent="g", layer="Paint"))
layer(op="add_filter_layer", name="lv", filter="levels", config={"gamma": 1.4})
assert find(doc, "lv").filter.config.props == {"gamma": 1.4}
layer(op="add_filter_mask", name="cm", filter="curves", layer="Paint", config={"curve0": "0,0;1,0.5;"})
assert find(doc, "cm").filter.id == "perchannel" and find(doc, "cm").filter.config.props["nTransfers"] == 8
`],
  ["copies the selection into transparency masks and paints 1-byte masks", String.raw`
doc, node = setup()
expect_error("NO_SELECTION", lambda: layer(op="mask_from_selection", layer="Paint"))
doc.sel = Selection(); doc.sel.select(2, 2, 4, 4, 255)
layer(op="mask_from_selection", layer="Paint", name="m")
mask = find(doc, "m"); assert mask.parent is node and mask.selection.px == doc.sel.px
layer(op="add_transparency_mask", layer="Paint", name="m2"); assert find(doc, "m2").selection.px == doc.sel.px
doc.sel = None
layer(op="mask_gradient", layer="Paint", name="fade", colors=["#000000", "#ffffff"], **{"from": [0, 0], "to": [15, 0]})
fade = find(doc, "fade")
assert rgba(fade, 0, 5) < 20 and rgba(fade, 15, 5) > 240 and 100 < rgba(fade, 8, 5) < 160
paint(op="paint_stroke", layer="fade", color="#000000", size=4, points=[[14, 8]])
assert rgba(fade, 14, 8) == 0
paint(op="paint_stroke", layer="fade", color="#ffffff", size=4, opacity=0.5, points=[[1, 8]])
assert 120 < rgba(fade, 1, 8) < 150
`],
  ["tapers to a minimum tip at zero pressure with separate size and opacity response", String.raw`
doc, node = setup(64, 32)
paint(op="paint_stroke", points=[[4, 16, 0.0], [60, 16, 1.0]], size=12, color="#ff0000")
column = lambda x: sum(1 for y in range(32) if alpha(node, x, y))
assert column(5) <= 2 and column(58) >= 10 and column(5) < column(30) < column(58), (column(5), column(30), column(58))
doc, node = setup(64, 32)
paint(op="paint_stroke", points=[[4, 16, 0.0], [60, 16, 1.0]], size=12, sizePressure=0, opacityPressure=1)
assert column(10) >= 10 and alpha(node, 10, 16) < 60 < 200 < alpha(node, 56, 16)
`],
  ["composites a translucent stroke once so joints and overlaps never bead", String.raw`
doc, node = setup(32, 32)
paint(op="paint_stroke", points=[[4, 8], [20, 8], [20, 24], [4, 8], [20, 8]], size=6, opacity=0.5, smoothing=False)
values = {alpha(node, x, y) for x in range(32) for y in range(32)}
assert values == {0, 128}, values
`],
  ["honours hardness, spacing, scatter, tips, seeded grain and mirroring", String.raw`
doc, node = setup(32, 32)
paint(op="paint_stroke", points=[[16, 16]], size=20, hardness=0.0)
assert alpha(node, 16, 16) > 220 and 60 < alpha(node, 21, 16) < 200
doc, node = setup(64, 16)
paint(op="paint_stroke", points=[[4, 8], [60, 8]], size=4, spacing=3.0)
assert any(not alpha(node, x, 8) for x in range(8, 56))
def render(**kw):
    doc, node = setup(64, 32)
    paint(op="paint_stroke", points=[[8, 16], [56, 16]], size=10, **kw)
    return dict(node.px)
assert render(tip="chalk", seed=7) == render(tip="chalk", seed=7)
assert render(tip="chalk", seed=7) != render(tip="chalk", seed=8)
assert render(tip="bristle", seed=1) != render(tip="round")
assert render(scatter=1.0, seed=3) != render(seed=3)
assert len(set(render(grain=1.0, seed=2).values())) > 4
assert render(tip="soft") != render(tip="round")
doc, node = setup(32, 32)
paint(op="paint_stroke", points=[[6, 6]], size=4, mirror="x")
assert alpha(node, 6, 6) and alpha(node, 25, 6) and not alpha(node, 6, 25)
paint(op="paint_stroke", points=[[6, 6]], size=4, mirror="both", axis={"x": 10, "y": 12})
assert alpha(node, 13, 6) and alpha(node, 6, 18) and alpha(node, 13, 18)
for bad in ({"tip": "laser"}, {"mirror": "z"}, {"hardness": 2}, {"spacing": 0}, {"size": 100000}):
    expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", points=[[1, 1]], **bad))
`],
  ["paints U16 layers without disturbing untouched 16-bit pixels", String.raw`
doc, node = setup(16, 16, "U16")
put(node, 15, 15, (1001, 2002, 3003, 40004))
put(node, 4, 4, (0, 0, 65535, 65535))
result = paint(op="paint_stroke", points=[[4, 4]], size=3, color="#ff0000", opacity=0.5)
assert result["engine"] == "raster"
r, g, b, a = rgba(node, 4, 4); assert a == 65535 and 32000 < r < 34000 and 31000 < b < 34000, (r, g, b, a)
assert rgba(node, 15, 15) == (1001, 2002, 3003, 40004)
paint(op="erase_stroke", points=[[15, 15]], size=1); assert alpha(node, 15, 15) == 0
paint(op="paint_shape", shape="line", points=[[0, 10], [8, 10]], stroke="#00ff00", strokeWidth=1); assert rgba(node, 2, 10) == (0, 65535, 0, 65535)
paint(op="flood_fill", color="#0000ff", x=12, y=2); assert rgba(node, 12, 2) == (0, 0, 65535, 65535)
paint(op="gradient_fill", colors=["#000000", "#ffffff"], **{"from": [0, 0], "to": [15, 0]}); assert rgba(node, 15, 3)[0] > 60000
paint(op="clear_layer"); assert not node.px
doc, node = setup(8, 8, "F32")
expect_error("UNSUPPORTED_COLOR_DEPTH", lambda: paint(op="paint_stroke", points=[[1, 1]]))
`],
  ["smudges pixels as an honestly labelled raster approximation", String.raw`
doc, node = setup(32, 16)
paint(op="paint_stroke", points=[[6, 8]], size=8, color="#ff0000")
assert not alpha(node, 16, 8)
result = paint(op="smudge", points=[[6, 8], [20, 8]], size=8, strength=0.9)
assert alpha(node, 16, 8) > 0 and rgba(node, 16, 8)[0] == 255
assert result["engine"] == "raster-smudge-approximation" and "Color Smudge" in result["note"]
doc, node = setup(32, 16); put(node, 6, 8, (255, 0, 0, 255)); node.setAlphaLocked(True)
paint(op="smudge", points=[[6, 8], [20, 8]], size=8)
assert list(node.px) == [(6, 8)] and alpha(node, 6, 8) == 255
`],
  ["flood fills from a seed with tolerance, sample layer and gap closing", String.raw`
def ring(gap):
    doc, node = setup(24, 24)
    lines = doc.createNode("lines", "paintlayer"); doc.root.addChildNode(lines)
    for i in range(4, 20):
        for x, y in ((i, 4), (i, 19), (4, i), (19, i)):
            if not (gap and y == 4 and 11 <= x <= 12): put(lines, x, y, (0, 0, 0, 255))
    return doc, node
doc, node = ring(False)
result = paint(op="flood_fill", x=10, y=10, color="#ff0000", sampleLayer="lines")
assert alpha(node, 10, 10) and alpha(node, 5, 5) and not alpha(node, 2, 2) and not alpha(node, 4, 10) and result["pixels"] == 196, result
doc, node = ring(True)
paint(op="flood_fill", x=10, y=10, color="#ff0000", sampleLayer="lines"); assert alpha(node, 1, 1)
doc, node = ring(True)
paint(op="flood_fill", x=10, y=10, color="#ff0000", sampleLayer="lines", gapClose=2)
assert alpha(node, 10, 10) and alpha(node, 5, 5) and alpha(node, 18, 18) and not alpha(node, 1, 1), result
doc, node = setup(8, 8)
put(node, 0, 0, (100, 100, 100, 255)); put(node, 1, 0, (110, 100, 100, 255)); put(node, 2, 0, (200, 100, 100, 255))
paint(op="flood_fill", x=0, y=0, color="#00ff00", tolerance=12)
assert rgba(node, 1, 0) == (0, 255, 0, 255) and rgba(node, 2, 0) == (200, 100, 100, 255)
doc, node = setup(8, 8); node.setAlphaLocked(True)
expect_error("EMPTY_ALPHA_LOCKED", lambda: paint(op="flood_fill", x=1, y=1, color="#00ff00"))
expect_error("EMPTY_ALPHA_LOCKED", lambda: paint(op="flood_fill", color="#00ff00"))
expect_error("INVALID_ARGUMENT", lambda: paint(op="flood_fill", x=99, y=0))
`],
  ["renders multi-stop gradients inside bounds and selection, and shapes with opacity and antialiasing", String.raw`
doc, node = setup(16, 4)
paint(op="gradient_fill", stops=[{"offset": 0, "color": "#ff0000"}, {"offset": 0.5, "color": "#00ff00"}, {"offset": 1, "color": "#0000ff"}], bounds=[0, 0, 16, 2], **{"from": [0, 0], "to": [16, 0]})
assert rgba(node, 0, 0)[0] > 220 and rgba(node, 8, 0)[1] > 220 and rgba(node, 15, 0)[2] > 220 and not alpha(node, 0, 3)
doc, node = setup(16, 4); doc.sel = Selection(); doc.sel.select(0, 0, 4, 4, 255)
paint(op="gradient_fill", colors=["#ffffff", "#ffffff"]); assert alpha(node, 3, 0) and not alpha(node, 4, 0)
expect_error("INVALID_ARGUMENT", lambda: paint(op="gradient_fill", colors=["banana", "#ffffff"]))
doc, node = setup(8, 8)
paint(op="paint_shape", shape="ellipse", x=0, y=0, width=8, height=8, fill="#ff0000", opacity=0.5)
assert rgba(node, 4, 4) == (255, 0, 0, 128) and ("hint", 1, True) in QPainter.log
`],
  ["adds locked non-exportable guides and references and hides them only while exporting", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(64, 64)
one = layer(op="add_guide_layer", guide="perspective_1pt", vanishingPoint={"x": 20, "y": 30}, rays=8)
assert one["horizonY"] == 30 and all(line[:2] == [20, 30] or line[1] == line[3] == 30 for line in one["lines"]), one
two = layer(op="add_guide_layer", guide="perspective_2pt", vanishingPoints=[[-40, 32], [100, 32]], rays=4)
assert two["vanishingPoints"] == [[-40, 32], [100, 32]] and two["horizonY"] == 32
heads = layer(op="add_guide_layer", guide="head_proportions", heads=8, y=0, height=64, x=32)
assert heads["headLines"] == [0, 8, 16, 24, 32, 40, 48, 56, 64] and heads["headHeight"] == 8
thirds = layer(op="add_guide_layer", guide="thirds"); assert len(thirds["lines"]) == 4
grid = layer(op="add_guide_layer", guide="grid", columns=4, rows=2); assert len(grid["lines"]) == 4
expect_error("INVALID_ARGUMENT", lambda: layer(op="add_guide_layer", guide="spiral"))
guides = [c for c in doc.root.children if c.name().startswith("[guide] ")]
assert len(guides) == 5 and all(g.locked() and g.px for g in guides) and doc.active is node
expect_error("LAYER_LOCKED", lambda: paint(op="paint_stroke", layer=guides[0].name(), points=[[1, 1]]))
write_image(os.path.join(root, "ref.png"), 4, 2)
made = ops.dispatch_op("doc_layer_ops", {"op": "import_reference_layer", "path": "ref.png"}, root)
ref = find(doc, made["layer"]["name"])
assert ref.name().startswith("[ref] ") and ref.locked() and doc.active is node
assert (ref.bounds().width(), ref.bounds().height()) == (64, 32) and ref.bounds().y() == 16
expect_error("PATH_OUTSIDE_ROOT", lambda: ops.dispatch_op("doc_layer_ops", {"op": "import_reference_layer", "path": "../x.png"}, root))
expect_error("INVALID_OPERATION", lambda: layer(op="flatten"))
def export(**kw):
    ops.dispatch_op("doc_render_export", dict({"outputPath": "o.png"}, **kw), root); return doc.exports[-1]
assert export(mode="export") == ["Paint"]
assert export(mode="preview") == ["Paint"]
assert len(export(mode="preview", includeReferences=True)) == 7
assert export(mode="preview", includeReferences=True, hideLayers=["Paint"]) != [] and "Paint" not in doc.exports[-1]
assert all(c.visible() for c in doc.root.children)
expect_error("LAYER_NOT_FOUND", lambda: export(hideLayers=["nope"]))
ops.dispatch_op("doc_animation_ops", {"op": "export_frame_sequence", "outputDir": "f", "startFrame": 0, "endFrame": 0}, root)
assert doc.exports[-1] == ["Paint"] and all(c.visible() for c in doc.root.children)
`],
  ["transforms paint layers by position, scale, rotation, flip and fit", String.raw`
def two(depth="U8"):
    doc, node = setup(16, 8, depth)
    top = 65535 if depth == "U16" else 255
    put(node, 2, 2, (top, 0, 0, top)); put(node, 3, 2, (0, 0, top, top))
    return doc, node, (top, 0, 0, top), (0, 0, top, top)
for depth in ("U8", "U16"):
    doc, node, red, blue = two(depth)
    layer(op="transform_layer", layer="Paint", flipH=True)
    assert rgba(node, 2, 2) == blue and rgba(node, 3, 2) == red and len(node.px) == 2, node.px
    layer(op="transform_layer", layer="Paint", x=10, y=5)
    assert rgba(node, 10, 5) == blue and rgba(node, 11, 5) == red and len(node.px) == 2
doc, node, red, blue = two()
layer(op="transform_layer", layer="Paint", scaleX=2, scaleY=2, x=0, y=0)
assert len(node.px) == 8 and rgba(node, 1, 1) == red and rgba(node, 2, 0) == blue
doc, node, red, blue = two()
layer(op="transform_layer", layer="Paint", rotate=90, x=0, y=0)
assert rgba(node, 0, 0) == red and rgba(node, 0, 1) == blue and len(node.px) == 2, node.px
doc, node, red, blue = two()
result = layer(op="transform_layer", layer="Paint", fit="contain")
assert result["bounds"] == {"x": 0, "y": 0, "width": 16, "height": 8} and len(node.px) == 128
doc, node, red, blue = two()
assert layer(op="transform_layer", layer="Paint", fit="cover")["bounds"]["width"] == 16
expect_error("INVALID_ARGUMENT", lambda: layer(op="transform_layer", layer="Paint", scaleX=0))
node.setLocked(True); expect_error("LAYER_LOCKED", lambda: layer(op="transform_layer", layer="Paint", flipV=True))
`],
  ["keeps alpha when a full-strength smudge drags transparency over an alpha-locked layer", String.raw`
for depth in ("U8", "U16"):
    doc, node = setup(32, 16, depth); top = 65535 if depth == "U16" else 255
    for x in range(14, 24):
        for y in range(4, 12): put(node, x, y, (top, 0, 0, top))
    node.setAlphaLocked(True); before = set(node.px)
    paint(op="smudge", points=[[6, 8], [20, 8]], size=8, strength=1.0, hardness=1.0)
    assert set(node.px) == before and all(alpha(node, x, y) == top for x, y in before), sorted(before - set(node.px))[:4]
`],
  ["budgets stroke work after mirroring and pure-Python pixel loops", String.raw`
import brush, fill, raster
doc, node = setup(64, 64)
brush.MAX_STROKE_WORK = 150
paint(op="paint_stroke", points=[[10, 10]], size=10)
node.px.clear()
expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", points=[[10, 10]], size=10, mirror="both"))
assert not node.px
paint(op="paint_stroke", points=[[-500, -500]], size=10, mirror="x")
brush.MAX_STROKE_WORK = 10 ** 9
raster.MAX_PIXEL_WORK = 100
expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", points=[[20, 20]], size=30))
expect_error("INVALID_ARGUMENT", lambda: paint(op="gradient_fill", colors=["#000000", "#ffffff"], opacity=0.5))
expect_error("INVALID_ARGUMENT", lambda: paint(op="flood_fill", x=1, y=1))
expect_error("INVALID_ARGUMENT", lambda: layer(op="mask_gradient", layer="Paint", name="g"))
assert not node.px and find_optional(doc, "g") is None and doc.active is node
paint(op="gradient_fill", colors=["#000000", "#ffffff"]); assert len(node.px) == 4096
`],
  ["aborts brush, fill, composite and mask loops on deadline or cancellation without writing", String.raw`
import time, brush
doc, node = setup(96, 96)
class Later:
    def __init__(self, after): self.calls, self.after = 0, after
    def is_set(self): self.calls += 1; return self.calls > self.after
ops_list = [dict(op="paint_stroke", points=[[2, 2], [90, 90]], size=6, grain=0.5), dict(op="gradient_fill", colors=["#000000", "#ffffff"], opacity=0.5),
            dict(op="flood_fill", x=1, y=1), dict(op="flood_fill", x=1, y=1, gapClose=1), dict(op="paint_shape", shape="ellipse", x=0, y=0, width=96, height=96, fill="#ff0000", opacity=0.5)]
for args in ops_list:
    expect_error("BRIDGE_TIMEOUT", lambda: paint(_oc_deadline_monotonic=time.monotonic() - 1, **args))
    event = Later(2); expect_error("BRIDGE_CANCELLED", lambda: paint(_oc_cancel_event=event, **args))
    assert not node.px, args
event = Later(2); expect_error("BRIDGE_CANCELLED", lambda: layer(op="mask_gradient", layer="Paint", name="g", _oc_cancel_event=event))
assert find_optional(doc, "g") is None and doc.active is node
paint(op="paint_stroke", points=[[2, 2], [90, 90]], size=6); before = dict(node.px)
event = Later(2); expect_error("BRIDGE_CANCELLED", lambda: paint(op="smudge", points=[[2, 2], [90, 90]], size=12, _oc_cancel_event=event))
assert node.px == before
paint(op="flood_fill", x=1, y=90, _oc_deadline_monotonic=time.monotonic() + 60)
`],
  ["bounds the flood-fill match cache and closes gaps on U16", String.raw`
import fill
fill.MAX_MATCH_CACHE = 8
match = fill._Match(0, 1, 16)
assert [match[v] for v in range(100)] == [1] * 17 + [0] * 83 and len(match) <= 8
doc, node = setup(32, 32, "U16")
for x in range(32):
    for y in range(32):
        if x != 16: put(node, x, y, (x * 2000, y * 2000, 0, 65535))
result = paint(op="flood_fill", x=2, y=2, color="#00ff00", tolerance=254, gapClose=1)
assert result["pixels"] == 16 * 32, result
`],
  ["loads only bounded raster images and checks the header size before decoding", String.raw`
import tempfile, images
root = os.path.realpath(tempfile.mkdtemp()); doc, node = setup(32, 32)
with open(os.path.join(root, "evil.png"), "w") as handle: handle.write('<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///etc/passwd"/></svg> IMG 4 4 0 0 0 255')
write_image(os.path.join(root, "huge.png"), 20000, 20000)
write_image(os.path.join(root, "area.png"), 16000, 16000)
write_image(os.path.join(root, "ok.png"), 4, 4)
for op in ("import_file_layer", "import_reference_layer"):
    load = lambda name: ops.dispatch_op("doc_layer_ops", {"op": op, "path": name}, root)
    for bad in ("evil.png", "huge.png", "area.png"):
        expect_error("IMAGE_LOAD_FAILED", lambda: load(bad))
    images.MAX_IMAGE_BYTES = 10; expect_error("IMAGE_LOAD_FAILED", lambda: load("ok.png")); images.MAX_IMAGE_BYTES = 10 ** 6
    assert not QImageReader.reads and len(doc.root.children) == 1
    load("ok.png"); assert QImageReader.reads.pop()[1] == b"png"
    doc.root.removeChildNode(doc.root.children[-1])
`],
  ["refuses renames that unprotect guides and merge_down over nested guides", String.raw`
doc, node = setup(16, 16)
guide = layer(op="add_guide_layer", guide="thirds")["layer"]["name"]
find(doc, guide).setLocked(False)
for bad in ("plain", "[ref] thirds"):
    expect_error("INVALID_OPERATION", lambda: layer(op="set_layer_props", layer=guide, newName=bad))
    expect_error("INVALID_OPERATION", lambda: layer(op="duplicate_layer", layer=guide, newName=bad))
assert [c.name() for c in doc.root.children] == ["Paint", guide]
layer(op="set_layer_props", layer=guide, newName="[guide] mine", opacity=0.5); assert find(doc, "[guide] mine")
class Dup(Node):
    def duplicate(self):
        copy = Dup(self.doc, "Copy of " + self._name, self.kind); return copy
made = Dup(doc, "[ref] a", "paintlayer"); doc.root.addChildNode(made)
assert layer(op="duplicate_layer", layer="[ref] a")["layer"]["name"] == "[ref] a"
for place in ("upper", "lower"):
    doc, node = setup(16, 16)
    group = doc.createGroupLayer("group"); deep = doc.createGroupLayer("deep"); group.addChildNode(deep)
    deep.addChildNode(doc.createNode("[guide] nested", "paintlayer"))
    top = doc.createNode("top", "paintlayer"); top.mergeDown = lambda: True
    group.mergeDown = lambda: True
    doc.root.addChildNode(group); doc.root.addChildNode(top)
    target = "top" if place == "lower" else "group"
    expect_error("INVALID_OPERATION", lambda: layer(op="merge_down", layer=target))
`],
  ["emits brace-wrapped layer ids for PyQt5, PyQt6 and plain values", String.raw`
ID = "{3f2b8c1a-0000-4000-8000-000000000001}"
class PyQt6Uuid:
    def toString(self): return ID
    def __str__(self): return "PyQt6.QtCore.QUuid('%s')" % ID
doc, node = setup()
for value in (PyQt6Uuid(), ID):
    node.uniqueId = lambda: value
    assert ops._node_info(node)["uuid"] == ID, ops._node_info(node)["uuid"]
`],
  ["binds the Windows bridge socket exclusively", String.raw`
import socket, socketserver, bridge_server
calls = []
class Sock:
    def setsockopt(self, *args): calls.append(args)
socket.SO_EXCLUSIVEADDRUSE = -5
socketserver.TCPServer.server_bind = lambda self: calls.append(("bind", self.allow_reuse_address))
for platform, expected in (("win32", [(socket.SOL_SOCKET, -5, 1), ("bind", False)]), ("linux", [("bind", True)])):
    server = object.__new__(bridge_server._BridgeHTTPServer); server.socket = Sock(); server.server_address = ("127.0.0.1", 1); calls.clear()
    bridge_server.sys.platform = platform
    server.server_bind()
    assert calls == expected, (platform, calls)
`],
  ["exports PNG with Krita 5.3/6 sRGB config and scales 2x without resizing the master", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(16, 16)
result = ops.dispatch_op("doc_render_export", {"outputPath": "out.png", "format": "png", "scale": 2, "quality": 80}, root)
assert result["scale"] == 2 and result["format"] == "png", result
assert image_header(os.path.join(root, "out.png"))[:2] == [32, 32], image_header(os.path.join(root, "out.png"))
assert (doc.w, doc.h) == (16, 16)
props = doc.exports_info[-1]["props"]
assert props.get("saveSRGBProfile") is True and props.get("forceSRGB") is True and props.get("alpha") is True, props
assert "quality" not in props and "storeColorSpaceInfo" not in props, props
`],
  ["embeds the sRGB profile in layers_png and frame sequence PNG exports", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(16, 16)
ops.dispatch_op("doc_render_export", {"outputDir": "layers", "profile": "layers_png", "format": "png"}, root)
layers = len(doc.exports_info)
assert layers >= 1, doc.exports_info
ops.dispatch_op("doc_animation_ops", {"op": "export_frame_sequence", "outputDir": "frames", "startFrame": 0, "endFrame": 1}, root)
assert len(doc.exports_info) == layers + 2, doc.exports_info
for item in doc.exports_info:
    assert item["props"].get("saveSRGBProfile") is True and item["props"].get("forceSRGB") is True, item
    assert "storeColorSpaceInfo" not in item["props"], item
`],
  ["embeds the written profile for non-RGB PNG exports without overriding forceSRGB", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
for model in ("GRAYA", "CMYKA"):
    doc, node = setup(16, 16); doc._model = model
    ops.dispatch_op("doc_render_export", {"outputPath": model + ".png", "format": "png"}, root)
    props = doc.exports_info[-1]["props"]
    assert props.get("saveSRGBProfile") is True and "forceSRGB" not in props, props
`],
  ["exports JPEG with saveProfile/forceSRGB and quality", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(16, 16)
result = ops.dispatch_op("doc_render_export", {"outputPath": "out.jpg", "format": "jpg", "quality": 80}, root)
assert result["format"] == "jpg", result
props = doc.exports_info[-1]["props"]
assert props.get("saveProfile") is True and props.get("forceSRGB") is True and props.get("quality") == 80, props
assert "storeColorSpaceInfo" not in props and "saveSRGBProfile" not in props, props
`],
  ["applies dpi only during TIFF export and restores the master resolution, even on failure", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(16, 16)
assert doc.resolution() == 72.0
result = ops.dispatch_op("doc_render_export", {"outputPath": "out.tiff", "format": "tiff", "dpi": 300}, root)
assert result["dpi"] == 300, result
assert doc.exports_info[-1]["dpi"] == 300 and doc.exports_info[-1]["props"].get("alpha") is True, doc.exports_info
assert doc.resolution() == 72.0
doc.fail_export = True
try:
    ops.dispatch_op("doc_render_export", {"outputPath": "fail.tiff", "format": "tiff", "dpi": 300}, root)
    raise AssertionError("expected export failure")
except RuntimeError:
    pass
assert doc.resolution() == 72.0
`],
  ["rejects region/maxDimension/scale on non-PNG exports and region/maxDimension on layers_png", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(16, 16)
region = {"x": 0, "y": 0, "width": 4, "height": 4}
expect_error("INVALID_ARGUMENT", lambda: ops.dispatch_op("doc_render_export", {"outputPath": "x.tiff", "format": "tiff", "region": region}, root))
expect_error("INVALID_ARGUMENT", lambda: ops.dispatch_op("doc_render_export", {"outputPath": "x.jpg", "format": "jpg", "maxDimension": 100}, root))
expect_error("INVALID_ARGUMENT", lambda: ops.dispatch_op("doc_render_export", {"outputPath": "x.jpg", "format": "jpg", "scale": 2}, root))
expect_error("INVALID_ARGUMENT", lambda: ops.dispatch_op("doc_render_export", {"outputDir": "layers", "profile": "layers_png", "format": "png", "region": region}, root))
expect_error("INVALID_ARGUMENT", lambda: ops.dispatch_op("doc_render_export", {"outputDir": "layers", "profile": "layers_png", "format": "png", "maxDimension": 100}, root))
assert doc.exports_info == [], doc.exports_info
`],
  ["reports the actual color profile after conversion and fails when setColorSpace returns false", String.raw`
doc, node = setup()
doc.profile_fallback = "sRGB-elle-V2-srgbtrc.icc"
result = filt(op="convert_color_space", colorModel="RGBA", colorDepth="U16", colorProfile="Custom.icc")
assert result["colorProfile"] == "sRGB-elle-V2-srgbtrc.icc", result
assert result["requestedColorProfile"] == "Custom.icc" and result["profileFallback"] is True, result
assert result["colorModel"] == "RGBA" and result["colorDepth"] == "U16", result
doc.profile_fallback = None
result = filt(op="convert_color_space", colorModel="RGBA", colorDepth="U8", colorProfile="sRGB-elle-V2-srgbtrc.icc")
assert result["colorProfile"] == "sRGB-elle-V2-srgbtrc.icc" and result["profileFallback"] is False, result
doc.set_color_space_result = False
expect_error("OP_FAILED", lambda: filt(op="convert_color_space", colorModel="RGBA", colorDepth="U8", colorProfile="Custom.icc"))
`],
  ["enforces canvas dimension/pixel limits on scaled targets before scaling", String.raw`
import tempfile
import ops_extra
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(9000, 10)
expect_error("INVALID_ARGUMENT", lambda: ops.dispatch_op("doc_render_export", {"outputPath": "big.png", "format": "png", "scale": 2}, root))
assert (doc.w, doc.h) == (9000, 10)
expect_error("INVALID_ARGUMENT", lambda: ops_extra._assert_scaled_within_limits(16385, 1))
expect_error("INVALID_ARGUMENT", lambda: ops_extra._assert_scaled_within_limits(9000, 8000))
ops_extra._assert_scaled_within_limits(8000, 8000)
expect_error("INVALID_ARGUMENT", lambda: ops_extra._assert_scaled_within_limits(16384, 3907))
`],
  ["fails loudly when the exported image cannot be loaded for scaling", String.raw`
import tempfile
import ops_extra
root = os.path.realpath(tempfile.mkdtemp())
missing = os.path.join(root, "missing.png")
expect_error("OP_FAILED", lambda: ops_extra._transform_exported_image(missing, None, None, 2))
`],
  ["does not let a DPI restore failure mask the primary export failure", String.raw`
import tempfile
root = os.path.realpath(tempfile.mkdtemp())
doc, node = setup(16, 16)
doc.fail_export = True
doc.fail_resolution_restore = True
try:
    ops.dispatch_op("doc_render_export", {"outputPath": "fail.tiff", "format": "tiff", "dpi": 300}, root)
    raise AssertionError("expected export failure")
except RuntimeError as exc:
    assert "export boom" in str(exc) and "restore boom" not in str(exc), exc
doc, node = setup(16, 16)
doc.fail_resolution_restore = True
expect_error("OP_FAILED", lambda: ops.dispatch_op("doc_render_export", {"outputPath": "ok.tiff", "format": "tiff", "dpi": 300}, root))
`],
  ["reports unknown color readback as None instead of the requested profile", String.raw`
doc, node = setup()
def broken_profile(): raise RuntimeError("getter boom")
doc.colorProfile = broken_profile
result = filt(op="convert_color_space", colorModel="RGBA", colorDepth="U8", colorProfile="Custom.icc")
assert result["colorProfile"] is None and result["profileFallback"] is None, result
assert result["requestedColorProfile"] == "Custom.icc", result
assert result["colorModel"] == "RGBA" and result["colorDepth"] == "U8", result
doc.colorProfile = None
result = filt(op="convert_color_space", colorModel="RGBA", colorDepth="U8", colorProfile="Custom.icc")
assert result["colorProfile"] is None and result["profileFallback"] is None, result
`],
];

describe("painting ops (python)", () => {
  const python = findPython3();
  it.skipIf(!python).each(cases)("%s", (_name, body) => {
    const temp = mkdtempSync(path.join(tmpdir(), "oc-krita-paint-"));
    tempDirs.push(temp);
    const result = spawnSync(python!, ["-B", "-"], {
      input: `import os, sys\nsys.path.insert(0, os.environ["OC_KRITA_TEST_DIR"])\nfrom fake_libkis import *\n${body}\nprint("PAINT_OK")\n`,
      encoding: "utf8", timeout: 20000,
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONPYCACHEPREFIX: temp, OC_KRITA_PLUGIN_DIR: pluginDir, OC_KRITA_TEST_DIR: testDir },
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain("PAINT_OK");
  }, 25000);
});
