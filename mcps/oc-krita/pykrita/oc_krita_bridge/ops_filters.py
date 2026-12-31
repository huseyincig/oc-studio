"""Allowlisted filter discovery, configuration and application."""
import math

try:
    from . import ops as core
except Exception:
    import ops as core

FORBIDDEN_CONFIG_TOKENS = ("path", "file", "uri", "url", "output", "input", "dir", "folder")
# Virtual channel order of Krita's per-channel curves filter on RGBA.
CURVE_CHANNELS = ("master", "red", "green", "blue", "alpha", "hue", "saturation", "lightness")
IDENTITY_CURVE = "0,0;1,1;"
NON_CONFIG_KEYS = {"op", "operation", "action", "document", "documentName", "layer", "layerName", "node", "parent", "parentName", "group", "nonDestructive", "non_destructive", "name", "filter", "filterId", "filter_id", "mode", "config"}


def _filter_id(args):
    raw = str(core._arg(args, "filter", "filterId", "filter_id", "filterName", "filter_name", default="levels")).strip().lower()
    return core.FILTER_IDS.get(raw, raw)


def _safe_config(values):
    return {k: v for k, v in values.items() if v is not None and isinstance(v, (str, int, float, bool, list, dict))
            and not any(token in str(k).lower() for token in FORBIDDEN_CONFIG_TOKENS)}


def _curve_text(value):
    if isinstance(value, str) and value.strip():
        text = value.strip()
        try: pairs = [tuple(float(v) for v in part.split(",")) for part in text.split(";") if part]
        except ValueError: pairs = []
    else:
        try: pairs = [tuple(float(v) for v in point) for point in value]
        except (TypeError, ValueError): pairs = []
    if len(pairs) < 2 or any(len(p) != 2 or not all(math.isfinite(v) and 0.0 <= v <= 1.0 for v in p) for p in pairs):
        raise core.OpError("A curve is \"x,y;x,y;\" or [[x, y], ...] with at least two points in 0..1.", "INVALID_ARGUMENT")
    return "".join("%g,%g;" % pair for pair in pairs)


def _curves_config(filt, values):
    """Full perchannel configuration: every curveN plus nTransfers, without which Krita drops them (KDE 482491)."""
    values = dict(values); nested = values.pop("curves", None)
    if isinstance(nested, dict): values.update(nested)
    elif nested is not None: values["master"] = nested
    current = core._call(core._call(filt, "configuration", default=None), "properties", default=None)
    merged = dict(current) if isinstance(current, dict) else {}
    try: count = int(merged.get("nTransfers") or len(CURVE_CHANNELS))
    except (TypeError, ValueError): count = len(CURVE_CHANNELS)
    for index, channel in enumerate(CURVE_CHANNELS):
        if values.get(channel) is not None: values["curve%d" % index] = values.pop(channel)
    for index in range(count): merged.setdefault("curve%d" % index, IDENTITY_CURVE)
    for key, value in values.items():
        if key.startswith("curve") and key[5:].isdigit() and int(key[5:]) < count: merged[key] = _curve_text(value)
    merged["nTransfers"] = count
    return merged


def configure(filter_id, values):
    """Return (filter, InfoObject or None) with the sanitized configuration applied."""
    filt = core._filter_by_id(filter_id); values = _safe_config(values)
    if not values: return filt, None
    config = core._info_object(_curves_config(filt, values) if filter_id == "perchannel" else values)
    setter = getattr(filt, "setConfiguration", None)
    if setter is not None:
        try: setter(config)
        except Exception as exc: raise core.OpError("Krita filter configuration failed: %s" % exc, "FILTER_CONFIG_FAILED") from exc
    return filt, config


def _config_from_args(args, include_top_level=True):
    values = {k: v for k, v in args.items() if k not in NON_CONFIG_KEYS and not str(k).startswith("_")} if include_top_level else {}
    nested = args.get("config")
    if nested is not None:
        if not isinstance(nested, dict): raise core.OpError("config must be an object.", "INVALID_ARGUMENT")
        values.update(nested)
    return values


def layer_filter(args):
    """Configured filter for add_filter_layer / add_filter_mask (only `config` is read)."""
    filter_id = _filter_id(args)
    return filter_id, configure(filter_id, _config_from_args(args, False))[0]


def _json_safe(value):
    if value is None or isinstance(value, (bool, int, str)): return value
    if isinstance(value, float): return value if math.isfinite(value) else str(value)
    if isinstance(value, dict): return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)): return [_json_safe(item) for item in value]
    return str(value)


def _doc_color_value(doc, name):
    """Actual document value, or None when the getter is missing/throws — never substitute the requested value."""
    value = getattr(doc, name, None)
    if callable(value):
        try:
            result = value()
            return str(result) if result is not None else None
        except Exception: return None
    if isinstance(value, str) and value: return value
    return None


def _list_filters():
    aliases = {value: key for key, value in core.FILTER_IDS.items()}
    try: names = [str(name) for name in (core._call(core._krita(), "filters", default=None) or [])]
    except ImportError: names = []
    names = names or list(core.FILTER_IDS.values())
    return {"filters": [{"filter": name, "op": aliases[name]} if name in aliases else {"filter": name} for name in names]}


def _describe_filter(args):
    if not str(core._arg(args, "filter", "filterId", "filter_id", "filterName", "filter_name", default="")).strip():
        raise core.OpError("describe_filter requires a filter name.", "INVALID_ARGUMENT")
    filter_id = _filter_id(args)
    if filter_id not in core.FILTER_IDS.values(): raise core.OpError("Unsupported filter operation: " + filter_id, "UNSUPPORTED_OP")
    # SIP frees the InfoObject with its Filter wrapper, so `filt` must outlive the properties() call.
    filt = core._filter_by_id(filter_id); step = "configuration()"
    try:
        config = filt.configuration(); step = "properties()"
        properties = None if config is None else config.properties()
    except Exception as exc:
        raise core.OpError("Filter %s %s failed: %s: %s" % (filter_id, step, type(exc).__name__, exc), "FILTER_UNAVAILABLE") from exc
    if not isinstance(properties, dict):
        reason = "configuration() returned None" if config is None else "properties() returned " + type(properties).__name__
        raise core.OpError("Filter configuration is unavailable: %s (%s)." % (filter_id, reason), "FILTER_UNAVAILABLE")
    return {"filter": filter_id, "properties": _json_safe(properties)}


def _op_doc_filter(args, allowed_root=None):
    op = str(core._arg(args, "op", "operation", "action", default="")).strip()
    if op == "list_filters": return _list_filters()
    if op == "describe_filter": return _describe_filter(args)
    if op not in core.FILTER_IDS: raise core.OpError("Unsupported filter operation: " + op, "UNSUPPORTED_OP")
    doc = core._active_document(args)
    if op == "convert_color_space":
        model = str(core._arg(args, "colorModel", "color_model", "model", default="RGBA")); depth = str(core._arg(args, "colorDepth", "color_depth", "depth", default="U8")); profile = str(core._arg(args, "colorProfile", "color_profile", "profile", default="sRGB-elle-V2-srgbtrc.icc"))
        if hasattr(doc, "setColorSpace"):
            try: converted = doc.setColorSpace(model, depth, profile)
            except Exception as exc: raise core.OpError("Krita setColorSpace failed: %s" % exc, "OP_FAILED") from exc
        elif hasattr(doc, "convertColorSpace"):
            try: converted = doc.convertColorSpace(core._info_object({"colorModel": model, "colorDepth": depth, "colorProfile": profile}))
            except Exception as exc: raise core.OpError("Krita convertColorSpace failed: %s" % exc, "OP_FAILED") from exc
        else: raise core.OpError("Krita color space conversion API is unavailable.", "FILTER_UNAVAILABLE")
        if converted is False: raise core.OpError("Krita color space conversion returned false for %s/%s/%s." % (model, depth, profile), "OP_FAILED")
        core._refresh(doc)
        actual_model = _doc_color_value(doc, "colorModel"); actual_depth = _doc_color_value(doc, "colorDepth"); actual_profile = _doc_color_value(doc, "colorProfile")
        return {"op": op, "colorModel": actual_model, "colorDepth": actual_depth, "colorProfile": actual_profile, "requestedColorProfile": profile, "profileFallback": (actual_profile != profile) if actual_profile is not None else None}
    non_destructive = core._bool_arg(core._arg(args, "nonDestructive", "non_destructive"), True)
    layer_name = core._arg(args, "layer", "layerName", "node"); parent_name = core._arg(args, "parent", "parentName", "group")
    if parent_name and (layer_name or not non_destructive):
        raise core.OpError("parent places a new non-destructive filter layer; do not combine it with layer or nonDestructive: false.", "INVALID_ARGUMENT")
    parent = core._find_node(doc, str(parent_name)) if parent_name else None
    filter_id = core.FILTER_IDS[op]; filt, config = configure(filter_id, _config_from_args(args))
    if non_destructive:
        name = str(core._arg(args, "name", default=op + " filter"))
        target = core._find_node(doc, str(layer_name)) if layer_name else parent
        node = core._create_filter_node(doc, "mask" if layer_name else "layer", name, filter_id, filt)
        core._attach_node(doc, node, target); core._refresh(doc)
        return {"op": op, "filter": filter_id, "layer": str(target.name()) if layer_name else "", "nonDestructive": True, "node": core._node_info(node)}
    node = core._layer_from_args(args, doc); width = int(core._call(doc, "width", default=0) or 0); height = int(core._call(doc, "height", default=0) or 0)
    try: applied = filt.apply(node, 0, 0, width, height)
    except TypeError:
        try: applied = filt.apply(node, 0, 0, config)
        except Exception as exc: raise core.OpError("Krita filter apply failed: %s" % exc, "FILTER_APPLY_FAILED") from exc
    except Exception as exc: raise core.OpError("Krita filter apply failed: %s" % exc, "FILTER_APPLY_FAILED") from exc
    if applied is False: raise core.OpError("Krita filter apply returned false.", "OP_FAILED")
    core._refresh(doc); return {"op": op, "filter": filter_id, "layer": str(node.name()), "nonDestructive": False}
