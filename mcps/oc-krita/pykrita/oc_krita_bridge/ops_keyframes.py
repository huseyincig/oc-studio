"""Keyframe and onion skin ops through Krita's timeline actions. Fail closed: libkis has no keyframe API, so effects are read back."""
try:
    from . import ops as core
except Exception:
    import ops as core

# Never remove_frames_and_pull: it would shift later keyframes.
ACTIONS = {"add_keyframe": "add_blank_frame", "duplicate_keyframe": "add_duplicate_frame", "remove_keyframe": "remove_frames", "toggle_onion_skin": "toggle_onion_skin"}
HINT = " Open the document in a live Krita window with the Timeline docker active."


def _unsupported(message):
    return core.OpError(message + HINT, "KEYFRAME_OP_UNSUPPORTED")


def _unverified(message):
    # Raised only after the action ran: the caller must discard the live document.
    return core.OpError(message, "KEYFRAME_VERIFY_FAILED")


def _frame_arg(args, required):
    if core._arg(args, "frame") is None:
        if required: raise core.OpError("frame is required.", "INVALID_ARGUMENT")
        return None
    value = core._float_arg(args, ("frame",), 0)
    if not value.is_integer() or not 0 <= value <= core.MAX_FRAME: raise core.OpError("frame must be an integer between 0 and %d." % core.MAX_FRAME, "INVALID_ARGUMENT")
    return int(value)


def _settle(doc):
    core._call(doc, "waitForDone")
    qt, _gui = core._qt()
    application = getattr(qt, "QCoreApplication", None)
    if application is not None: application.processEvents()
    core._call(doc, "waitForDone")


def _require_view(app, doc, action_name):
    # Timeline actions edit whatever the active view shows.
    shown = core._call(core._call(core._call(app, "activeWindow"), "activeView"), "document")
    if shown is None or shown != doc: raise _unsupported("The active Krita view does not show this document, so %s could edit the wrong one." % action_name)


def _keyframes(node):
    # The whole frame range: keyframes may sit outside the clip range.
    return {time for time in range(core.MAX_FRAME + 1) if node.hasKeyframeAtTime(time)}


def _snapshot(doc, target):
    """(node, keyframes) for the target and every other animated layer."""
    found, stack = [], [doc.rootNode()]
    while stack:
        node = stack.pop()
        stack.extend(core._call(node, "childNodes", default=[]) or [])
        if node == target or (core._call(node, "animated", default=True) and callable(getattr(node, "hasKeyframeAtTime", None))):
            found.append((node, _keyframes(node)))
    return found


def _changes(before, after):
    """(node, changed frames) for layers whose keyframes differ, including layers present on one side only."""
    def frames(rows, node): return next((found for other, found in rows if other == node), set())
    nodes = [node for node, _found in before] + [node for node, _found in after if not any(node == other for other, _f in before)]
    return [(node, frames(before, node) ^ frames(after, node)) for node in nodes if frames(before, node) != frames(after, node)]


def run(doc, op, args):
    action_name = ACTIONS[op]; onion = op == "toggle_onion_skin"; frame = _frame_arg(args, not onion)
    node = core._layer_from_args(args, doc); app = core._krita()
    lookup = getattr(app, "action", None); action = lookup(action_name) if callable(lookup) else None
    if action is None: raise _unsupported("Krita action %s is unavailable." % action_name)
    _require_view(app, doc, action_name)
    if not onion:
        if core._call(node, "locked", default=False): raise core.OpError("Layer %s is locked." % node.name(), "LAYER_LOCKED")
        if not callable(getattr(node, "hasKeyframeAtTime", None)): raise _unsupported("Krita cannot verify keyframes (hasKeyframeAtTime is missing).")
        exists = bool(node.hasKeyframeAtTime(frame))
        if op == "remove_keyframe" and not exists: raise core.OpError("Layer %s has no keyframe at frame %d." % (node.name(), frame), "INVALID_OPERATION")
        if op != "remove_keyframe" and exists: raise core.OpError("Layer %s already has a keyframe at frame %d." % (node.name(), frame), "INVALID_OPERATION")
        fresh = not _keyframes(node)
    animate = getattr(node, "enableAnimation", None)
    if not callable(animate):
        setter = getattr(node, "setAnimated", None); animate = (lambda: setter(True)) if callable(setter) else None
    if animate is None: raise _unsupported("Krita cannot enable animation on this layer.")
    previous_node = core._call(doc, "activeNode"); previous_time = core._call(doc, "currentTime")
    done = triggered = False
    try:
        animate(); doc.setActiveNode(node)
        if frame is not None: doc.setCurrentTime(frame)
        _settle(doc)
        # processEvents may have switched documents.
        _require_view(app, doc, action_name)
        if core._call(doc, "activeNode") != node or (frame is not None and core._call(doc, "currentTime") != frame):
            raise _unsupported("Krita did not select the requested layer and frame.")
        result = {"op": op, "layer": str(node.name()), "action": action_name, "applied": True}
        if not onion and op != "remove_keyframe" and node.hasKeyframeAtTime(frame):
            # Enabling animation turned the existing drawing into this keyframe; a blank frame would wipe it.
            result.update({"applied": False, "frame": frame, "hasKeyframe": True, "verified": True,
                           "warnings": ["Enabling animation kept the layer's existing content as the keyframe at frame %d; no new frame was added." % frame]})
            done = True
            return result
        if onion and core._call(action, "isEnabled", default=True) is False: raise _unsupported("Krita action %s is disabled." % action_name)
        before = None if onion else _snapshot(doc, node)
        triggered = True
        action.trigger(); _settle(doc)
        if onion:
            result.update({"verified": False, "warnings": ["libkis cannot read onion skin state; confirm it in Krita. Calling this again toggles it back."]})
        else:
            after = _snapshot(doc, node); unexpected = []
            for changed_node, changed in _changes(before, after):
                if changed_node == node:
                    changed = changed - {frame}
                    # Animating a layer for the first time may keep its existing drawing as a keyframe at frame 0.
                    if fresh and op != "remove_keyframe" and node.hasKeyframeAtTime(0): changed = changed - {0}
                if changed: unexpected.append("%s %s" % (changed_node.name(), sorted(changed)[:10]))
            if unexpected: raise _unverified("%s also changed other frames or layers (timeline multi-selection?): %s." % (action_name, ", ".join(unexpected)))
            present = bool(node.hasKeyframeAtTime(frame))
            if present == (op == "remove_keyframe"): raise _unverified("%s did not take effect at frame %d." % (action_name, frame))
            if fresh and frame and node.hasKeyframeAtTime(0): result["warnings"] = ["The layer's existing content was also kept as a keyframe at frame 0."]
            result.update({"frame": frame, "hasKeyframe": present, "verified": True})
        done = True
        return result
    except core.OpError: raise
    except Exception as exc:
        raise (_unverified if triggered else _unsupported)("Krita %s failed: %s." % (action_name, exc)) from exc
    finally:
        if not done:
            if previous_time is not None: core._call(doc, "setCurrentTime", previous_time)
            if previous_node is not None: core._call(doc, "setActiveNode", previous_node)
