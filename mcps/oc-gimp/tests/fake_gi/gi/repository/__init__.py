"""Minimal fake GIMP/Gegl/Gio/GLib repository that records calls for behavioral tests."""
import types

from ._base import (
    ABYSS_POLICY, ADD_MASK_TYPE, CHANNEL_OPS, Color, DESATURATE_MODE, FILL_TYPE,
    Filter, Font, FontNamespace, GRADIENT_TYPE, HISTOGRAM_CHANNEL, HUE_RANGE,
    IMAGE_BASE_TYPE, IMAGE_TYPE, INTERPOLATION_TYPE, LAYER_MODE, MASK_APPLY_MODE, MERGE_TYPE,
    PDB_STATUS_TYPE, REPEAT_MODE, ROTATION_TYPE, RUN_MODE, TEXT_JUSTIFICATION,
    TRANSFER_MODE, _env_int, _log, rectangle_new,
    DODGE_BURN_TYPE, STROKE_METHOD,
    CLONE_TYPE, COMPOSITE_MODE, ORIENTATION_TYPE, RENDERING_INTENT, TRANSFORM_RESIZE, Channel, ColorProfile, Mask,
)
from ._actors import File, GroupLayer, Image, Layer, Pdb, Selection, TextLayer
import os


def _new_srgb_profile():
    return ColorProfile()


def _context(name):
    def setter(value):
        _log("context", name=name, value=value if isinstance(value, (int, float)) else str(value))
        return True
    return staticmethod(setter)


def _paint(kind, drawable, strokes, **payload):
    _log(kind, target=drawable.get_name(), strokes=list(strokes), **payload)
    return kind not in os.environ.get("FAKE_FALSE_METHODS", "").split(",")


class Gimp:
    DodgeBurnType = DODGE_BURN_TYPE
    StrokeMethod = STROKE_METHOD
    context_set_line_width = _context("line_width")
    context_set_stroke_method = _context("stroke_method")

    @staticmethod
    def dodgeburn(drawable, exposure, dodgeburn_type, dodgeburn_mode, strokes):
        return _paint("dodgeburn", drawable, strokes, exposure=exposure, type=str(dodgeburn_type), mode=str(dodgeburn_mode))

    @staticmethod
    def smudge(drawable, pressure, strokes):
        return _paint("smudge", drawable, strokes, pressure=pressure)

    @staticmethod
    def airbrush(drawable, pressure, strokes):
        return _paint("airbrush", drawable, strokes, pressure=pressure)

    RunMode = RUN_MODE
    FillType = FILL_TYPE
    ChannelOps = CHANNEL_OPS
    ImageType = IMAGE_TYPE
    ImageBaseType = IMAGE_BASE_TYPE
    LayerMode = LAYER_MODE
    MergeType = MERGE_TYPE
    AddMaskType = ADD_MASK_TYPE
    MaskApplyMode = MASK_APPLY_MODE
    GradientType = GRADIENT_TYPE
    RotationType = ROTATION_TYPE
    TextJustification = TEXT_JUSTIFICATION
    HistogramChannel = HISTOGRAM_CHANNEL
    DesaturateMode = DESATURATE_MODE
    TransferMode = TRANSFER_MODE
    HueRange = HUE_RANGE
    InterpolationType = INTERPOLATION_TYPE
    PDBStatusType = PDB_STATUS_TYPE
    RepeatMode = REPEAT_MODE
    Font = FontNamespace
    Layer = Layer
    TextLayer = TextLayer
    GroupLayer = GroupLayer
    Image = Image
    DrawableFilter = Filter
    Selection = Selection
    Unit = types.SimpleNamespace(pixel=lambda: object())
    Channel = Channel
    LayerMask = Mask
    LayerCompositeMode = COMPOSITE_MODE
    OrientationType = ORIENTATION_TYPE
    TransformResize = TRANSFORM_RESIZE
    CloneType = CLONE_TYPE
    ColorRenderingIntent = RENDERING_INTENT
    ColorProfile = types.SimpleNamespace(new_rgb_srgb=_new_srgb_profile)
    Brush = types.SimpleNamespace(get_by_name=lambda name: name)
    context_set_brush = _context("brush")
    context_set_brush_size = _context("brush_size")
    context_set_brush_hardness = _context("brush_hardness")
    context_set_opacity = _context("opacity")
    context_set_transform_resize = _context("transform_resize")

    @staticmethod
    def context_push():
        _log("context_push")

    @staticmethod
    def context_pop():
        _log("context_pop")

    @staticmethod
    def heal(drawable, source, x, y, strokes):
        _log("heal", target=drawable.get_name(), source=source.get_name(), x=x, y=y, strokes=list(strokes))
        return True

    @staticmethod
    def clone(drawable, source, clone_type, x, y, strokes):
        _log("clone", target=drawable.get_name(), source=source.get_name(), x=x, y=y, strokes=list(strokes))
        return True

    @staticmethod
    def context_set_foreground(color):
        _log("context_set_foreground", color=getattr(color, "hex", str(color)))

    @staticmethod
    def context_set_background(color):
        _log("context_set_background", color=getattr(color, "hex", str(color)))

    @staticmethod
    def context_set_gradient_fg_bg_rgb():
        _log("context_set_gradient_fg_bg_rgb")

    @staticmethod
    def context_set_sample_threshold(value):
        _log("context_set_sample_threshold", value=float(value))

    @staticmethod
    def context_set_sample_merged(value):
        _log("context_set_sample_merged", value=bool(value))

    @staticmethod
    def context_set_sample_transparent(value):
        _log("context_set_sample_transparent", value=bool(value))

    @staticmethod
    def context_set_antialias(value):
        _log("context_set_antialias", value=bool(value))

    @staticmethod
    def context_set_diagonal_neighbors(value):
        _log("context_set_diagonal_neighbors", value=bool(value))

    @staticmethod
    def context_set_interpolation(value):
        _log("context_set_interpolation", value=str(value))

    @staticmethod
    def fonts_get_list(pattern):
        return [Font("Brand Sans")]

    @staticmethod
    def file_load(mode, file_obj):
        _log("file_load", path=getattr(file_obj, "path", ""))
        return Image(_env_int("FAKE_CANVAS_W", 1080), _env_int("FAKE_CANVAS_H", 1920))

    @staticmethod
    def file_save(mode, image, file_obj):
        path = getattr(file_obj, "path", "")
        with open(path, "wb") as handle:
            handle.write(b"FAKE-XCF")
        _log("file_save", path=path)
        return True

    @staticmethod
    def file_load_layer(mode, image, file_obj):
        return Layer(image, "imported", _env_int("FAKE_IMPORT_W", 100), _env_int("FAKE_IMPORT_H", 100), with_filter=False)

    @staticmethod
    def get_pdb():
        return Pdb()


class Gegl:
    Color = types.SimpleNamespace(new=lambda value: Color(value))
    Rectangle = types.SimpleNamespace(new=rectangle_new)
    AbyssPolicy = ABYSS_POLICY

    @staticmethod
    def init(args):
        return None

    @staticmethod
    def has_operation(name):
        return name not in os.environ.get("FAKE_MISSING_OPS", "").split(",")


class Gio:
    File = types.SimpleNamespace(new_for_path=lambda path: File(path))


class GLib:
    pass
