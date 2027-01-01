"""Painterly brush tips, keyframe ops and transform masks against fake_libkis.py (stdlib unittest)."""
import math, os, re, sys, unittest

TEST_DIR = os.path.dirname(os.path.abspath(__file__))
os.environ["OC_KRITA_PLUGIN_DIR"] = os.path.join(TEST_DIR, "..", "pykrita", "oc_krita_bridge")
sys.path.insert(0, TEST_DIR)
from fake_libkis import *  # noqa: E402,F403

NEW_TIPS = ("charcoal", "watercolor", "dry_brush", "ink")


def render(tip, seed=5, points=((10, 24), (86, 24)), size=20, **kw):
    doc, node = setup(96, 48)
    paint(op="paint_stroke", tip=tip, seed=seed, size=size, points=[list(p) for p in points], **kw)
    return dict(node.px)


class BrushTips(unittest.TestCase):
    def test_new_tips_are_distinct_non_empty_and_seeded(self):
        renders = {tip: render(tip) for tip in ("round", "soft", "chalk", "bristle") + NEW_TIPS}
        for tip in NEW_TIPS:
            self.assertGreater(len(renders[tip]), 100, tip)
            self.assertEqual(render(tip), renders[tip], tip)
            self.assertNotEqual(render(tip, seed=6), renders[tip], tip)
            for other, pixels in renders.items():
                if other != tip: self.assertNotEqual(renders[tip], pixels, (tip, other))

    def test_schema_and_bridge_tips_match(self):
        import brush
        with open(os.path.join(TEST_DIR, "..", "src", "tool-schemas.ts"), encoding="utf8") as handle:
            declared = re.search(r"BRUSH_TIPS = \[(.*?)\];", handle.read()).group(1)
        self.assertEqual(re.findall(r'"(\w+)"', declared), list(brush.TIPS))

    def test_watercolor_rim_is_darker_than_its_wash_and_wet_edge_can_be_disabled(self):
        def levels(**kw):
            doc, node = setup(96, 48)
            paint(op="paint_stroke", tip="watercolor", seed=2, size=24, points=[[20, 24], [76, 24]], **kw)
            column = [alpha(node, 48, y) for y in range(48)]
            covered = [v for v in column if v > 40]
            return covered, sum(covered[len(covered) // 2 - 2:len(covered) // 2 + 2]) / 4.0
        covered, middle = levels()
        self.assertGreater(max(covered[:4]), middle + 50)
        self.assertGreater(max(covered[-4:]), middle + 50)
        flat, flat_middle = levels(wetEdge=0)
        self.assertGreater(flat_middle, middle + 50)
        doc, node = setup()
        expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", points=[[1, 1]], wetEdge=2))

    def test_dry_brush_leaves_gaps_aligned_to_the_stroke(self):
        pixels = render("dry_brush", size=24)
        column = [(48, y) in pixels for y in range(12, 36)]
        runs = sum(1 for index, on in enumerate(column) if on and (not index or not column[index - 1]))
        self.assertGreater(runs, 1, column)
        vertical = render("dry_brush", points=((48, 4), (48, 44)))
        self.assertLess(max(x for x, _y in vertical) - min(x for x, _y in vertical), 30)

    def test_ink_tapers_and_follows_a_flat_nib(self):
        pixels = render("ink", size=16)
        width = lambda x: sum(1 for y in range(48) if (x, y) in pixels)
        self.assertGreater(width(48), width(11) + 2)
        downstroke = render("ink", points=((20, 4), (60, 44)), size=12)
        upstroke = render("ink", points=((20, 44), (60, 4)), size=12)
        self.assertGreater(len(upstroke), len(downstroke) * 1.5)

    def test_new_tips_respect_selection_mirror_caps_and_cancellation(self):
        import brush
        for tip in NEW_TIPS:
            doc, node = setup(64, 32); doc.sel = Selection(); doc.sel.select(0, 0, 32, 32, 255)
            paint(op="paint_stroke", tip=tip, size=10, points=[[4, 16], [60, 16]])
            self.assertTrue(node.px and all(x < 32 for x, _y in node.px), tip)
            doc, node = setup(64, 32)
            paint(op="paint_stroke", tip=tip, size=8, points=[[4, 16], [20, 16]], mirror="x")
            self.assertTrue(any(x < 32 for x, _y in node.px) and any(x >= 32 for x, _y in node.px), tip)
            expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", tip=tip, size=4, points=[[0, 0], [60000, 0]]))

            class Cancelled:
                def is_set(self): return True
            expect_error("BRIDGE_CANCELLED", lambda: paint(op="paint_stroke", tip=tip, points=[[1, 1]], _oc_cancel_event=Cancelled()))
        self.assertEqual(brush.MAX_DABS, 60000)


class StrokeLimits(unittest.TestCase):
    def test_single_point_dry_brush_always_paints(self):
        empty = []
        for seed in range(200):
            doc, node = setup(32, 32)
            paint(op="paint_stroke", tip="dry_brush", seed=seed, size=8, points=[[16, 16]])
            if not node.px: empty.append(seed)
        self.assertEqual(empty, [])

    def test_empty_dab_list_has_no_bounds(self):
        import brush
        self.assertIsNone(brush.bounds_of([], 16, 16))

    def test_watercolor_budget_counts_the_inner_pass(self):
        import brush
        args = {"tip": "watercolor", "size": 20}
        outer = brush.stroke_work(brush.build_dabs([(10, 24, 1.0), (86, 24, 1.0)], brush.settings(args)), 96, 48)
        doc, node = setup(96, 48); previous = brush.MAX_STROKE_WORK; brush.MAX_STROKE_WORK = outer + 1
        try: expect_error("INVALID_ARGUMENT", lambda: paint(op="paint_stroke", points=[[10, 24], [86, 24]], **args))
        finally: brush.MAX_STROKE_WORK = previous
        self.assertFalse(node.px)


def timeline(doc, node, change=True):
    """Install the Krita timeline actions; `change=False` models a viewless host where they do nothing."""
    fired = []

    def make(name, effect):
        def run():
            fired.append((name, doc.active.name(), doc.time))
            if change: effect(doc.active.keyframes, doc.time)
        Krita.actions[name] = Action(run)
    make("add_blank_frame", lambda frames, t: frames.add(t))
    make("add_duplicate_frame", lambda frames, t: frames.add(t))
    make("remove_frames", lambda frames, t: frames.discard(t))
    make("toggle_onion_skin", lambda frames, t: None)
    Krita.window = Window(doc)
    return fired


def anim(**args): return ops.dispatch_op("doc_animation_ops", args)


class Keyframes(unittest.TestCase):
    def test_add_duplicate_remove_and_onion_skin(self):
        doc, node = setup(); other = doc.createNode("other", "paintlayer"); doc.root.addChildNode(other)
        fired = timeline(doc, node)
        added = anim(op="add_keyframe", layer="other", frame=3)
        self.assertTrue(other.animated() and other.keyframes == {3} and added["hasKeyframe"] and added["verified"])
        self.assertEqual((added["layer"], added["frame"]), ("other", 3))
        anim(op="duplicate_keyframe", layer="other", frame=6)
        self.assertEqual(other.keyframes, {3, 6})
        self.assertFalse(anim(op="remove_keyframe", layer="other", frame=3)["hasKeyframe"])
        self.assertEqual(other.keyframes, {6})
        toggled = anim(op="toggle_onion_skin", layer="Paint")
        self.assertFalse(toggled["verified"]); self.assertTrue(toggled["warnings"])
        self.assertEqual([f[0] for f in fired], ["add_blank_frame", "add_duplicate_frame", "remove_frames", "toggle_onion_skin"])
        self.assertEqual(fired[-1][1], "Paint")

    def test_every_op_requires_a_view_of_the_document(self):
        for op in ("add_keyframe", "duplicate_keyframe", "remove_keyframe", "toggle_onion_skin"):
            doc, node = setup(); fired = timeline(doc, node); Krita.window = None
            if op == "remove_keyframe": node.keyframes.add(2)
            expect_error("KEYFRAME_OP_UNSUPPORTED", lambda: anim(op=op, frame=2))
            self.assertEqual(fired, [], op)

    def test_rechecks_the_view_after_processing_events(self):
        qtcore = ops._qt()[0]
        for op in ("add_keyframe", "duplicate_keyframe", "remove_keyframe", "toggle_onion_skin"):
            for switched in (Window(Document(4, 4)), None):
                doc, node = setup(); fired = timeline(doc, node)
                if op == "remove_keyframe": node.keyframes.add(2)

                class Application:
                    @staticmethod
                    def processEvents(): Krita.window = switched
                qtcore.QCoreApplication = Application
                try: expect_error("KEYFRAME_OP_UNSUPPORTED", lambda: anim(op=op, frame=2))
                finally: del qtcore.QCoreApplication
                self.assertEqual(fired, [], op)

    def test_keeps_artwork_when_enabling_animation_creates_the_requested_keyframe(self):
        for op in ("add_keyframe", "duplicate_keyframe"):
            doc, node = setup(); fired = timeline(doc, node); put(node, 1, 1, (1, 2, 3, 255)); pixels = dict(node.px)
            node.enableAnimation = lambda: node.keyframes.add(0)
            Krita.actions["add_blank_frame"] = Krita.actions["add_duplicate_frame"] = Action(lambda: node.px.clear())
            result = anim(op=op, frame=0)
            self.assertTrue(result["hasKeyframe"] and result["verified"] and result["warnings"], op)
            self.assertEqual((node.px, node.keyframes, fired), (pixels, {0}, []), op)

    def test_reports_deletions_on_other_layers_and_frames_first(self):
        doc, node = setup(); timeline(doc, node)
        group = doc.createGroupLayer("group"); doc.root.addChildNode(group)
        other = doc.createNode("other", "paintlayer"); group.addChildNode(other)
        other.enableAnimation(); other.keyframes.add(5)

        def add_and_delete_elsewhere(): node.keyframes.add(doc.time); other.keyframes.clear()
        Krita.actions["add_blank_frame"] = Action(add_and_delete_elsewhere)
        message = expect_error("KEYFRAME_VERIFY_FAILED", lambda: anim(op="add_keyframe", layer="Paint", frame=2))
        self.assertIn("other [5]", message)
        node.keyframes.clear(); node.keyframes.update({2, 7})
        Krita.actions["remove_frames"] = Action(lambda: node.keyframes.discard(7))
        message = expect_error("KEYFRAME_VERIFY_FAILED", lambda: anim(op="remove_keyframe", layer="Paint", frame=2))
        self.assertIn("Paint [7]", message)

    def test_fails_closed_when_the_action_is_missing_or_changes_nothing(self):
        for op in ("add_keyframe", "duplicate_keyframe", "remove_keyframe", "toggle_onion_skin"):
            doc, node = setup()
            if op == "remove_keyframe": node.keyframes.add(2)
            expect_error("KEYFRAME_OP_UNSUPPORTED", lambda: anim(op=op, frame=2))
            self.assertFalse(node.animated(), op)
            if op == "toggle_onion_skin": continue
            timeline(doc, node, change=False); doc.time = 9
            expect_error("KEYFRAME_VERIFY_FAILED", lambda: anim(op=op, frame=2))
            self.assertEqual(doc.time, 9, op)

    def test_never_triggers_into_another_documents_view(self):
        doc, node = setup(); fired = timeline(doc, node); Krita.window = Window(Document(4, 4))
        for op in ("add_keyframe", "toggle_onion_skin"):
            expect_error("KEYFRAME_OP_UNSUPPORTED", lambda: anim(op=op, frame=2))
        self.assertEqual(fired, [])

    def test_fails_when_the_action_also_changes_other_frames(self):
        doc, node = setup(); timeline(doc, node); node.keyframes.update({2, 5})
        Krita.actions["remove_frames"] = Action(lambda: node.keyframes.clear())
        expect_error("KEYFRAME_VERIFY_FAILED", lambda: anim(op="remove_keyframe", frame=2))

    def test_first_keyframe_may_also_preserve_existing_content_at_frame_zero(self):
        doc, node = setup(); timeline(doc, node)
        Krita.actions["add_blank_frame"] = Action(lambda: node.keyframes.update({0, doc.time}))
        result = anim(op="add_keyframe", frame=4)
        self.assertTrue(result["verified"]); self.assertIn("frame 0", result["warnings"][0])
        node.keyframes.clear(); node.keyframes.add(2)
        expect_error("KEYFRAME_VERIFY_FAILED", lambda: anim(op="add_keyframe", frame=4))

    def test_rejects_invalid_requests_before_triggering(self):
        doc, node = setup(); fired = timeline(doc, node)
        expect_error("INVALID_ARGUMENT", lambda: anim(op="add_keyframe"))
        expect_error("INVALID_ARGUMENT", lambda: anim(op="add_keyframe", frame=-1))
        expect_error("INVALID_ARGUMENT", lambda: anim(op="add_keyframe", frame=1.5))
        expect_error("INVALID_OPERATION", lambda: anim(op="remove_keyframe", frame=4))
        node.keyframes.add(4)
        expect_error("INVALID_OPERATION", lambda: anim(op="add_keyframe", frame=4))
        expect_error("INVALID_OPERATION", lambda: anim(op="duplicate_keyframe", frame=4))
        node.setLocked(True)
        expect_error("LAYER_LOCKED", lambda: anim(op="remove_keyframe", frame=4))
        self.assertEqual(fired, [])


class TransformMasks(unittest.TestCase):
    def test_creates_and_attaches_a_transform_mask(self):
        doc, node = setup(100, 80)
        result = layer(op="add_transform_mask", layer="Paint", name="warp")
        mask = find(doc, "warp")
        self.assertTrue(mask.parent is node and mask.kind == "transformmask" and mask.xml is None)
        self.assertEqual(result["layer"]["name"], "warp")

    def test_writes_affine_parameters(self):
        import xml.dom.minidom
        doc, node = setup(100, 80); put(node, 10, 20, (1, 2, 3, 255)); put(node, 29, 39, (1, 2, 3, 255))
        layer(op="add_transform_mask", parent="Paint", name="m", scaleX=2, scaleY=0.5, rotateDeg=90, translateX=5, translateY=-4, shearX=0.1, shearY=0.2)
        parsed = xml.dom.minidom.parseString(find(doc, "m").xml)
        def read(tag, key="value"): return float(parsed.getElementsByTagName(tag)[0].getAttribute(key))
        self.assertEqual((read("scaleX"), read("scaleY"), read("shearX"), read("shearY")), (2, 0.5, 0.1, 0.2))
        self.assertAlmostEqual(read("aZ"), math.pi / 2)
        self.assertEqual((read("originalCenter", "x"), read("originalCenter", "y")), (20, 30))
        self.assertEqual((read("transformedCenter", "x"), read("transformedCenter", "y")), (25, 26))

    def test_fails_cleanly_without_attaching(self):
        doc, node = setup()
        for bad in ({"scaleX": 0}, {"rotateDeg": "x"}, {"shearX": 99}):
            expect_error("INVALID_ARGUMENT", lambda: layer(op="add_transform_mask", layer="Paint", **bad))
        TransformMaskNode.accept_xml = False
        try: expect_error("UNSUPPORTED_OP", lambda: layer(op="add_transform_mask", layer="Paint", scaleX=2))
        finally: TransformMaskNode.accept_xml = True
        doc.createTransformMask = None
        expect_error("UNSUPPORTED_OP", lambda: layer(op="add_transform_mask", layer="Paint"))
        self.assertEqual(node.children, [])


if __name__ == "__main__":
    unittest.main()
