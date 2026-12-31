"""Raster-only image loading: format allowlist, file cap and header dimensions checked before decoding."""
import os

try:
    from . import ops as core
except Exception:
    import ops as core

MAX_IMAGE_BYTES = 256 * 1024 * 1024


def sniff(header):
    """Allowlisted raster format from magic bytes; SVG and anything else is None."""
    if header.startswith(b"\x89PNG\r\n\x1a\n"): return b"png"
    if header.startswith(b"\xff\xd8\xff"): return b"jpeg"
    if header[:4] == b"RIFF" and header[8:12] == b"WEBP": return b"webp"
    if header.startswith(b"BM"): return b"bmp"
    if header[:4] in (b"II*\x00", b"MM\x00*"): return b"tiff"
    return None


def load_raster(source):
    if not os.path.isfile(source): raise core.OpError("Image file not found: " + source, "FILE_NOT_FOUND")
    if os.path.getsize(source) > MAX_IMAGE_BYTES: raise core.OpError("Image file exceeds %d bytes: %s" % (MAX_IMAGE_BYTES, source), "IMAGE_LOAD_FAILED")
    with open(source, "rb") as handle: kind = sniff(handle.read(16))
    if kind is None: raise core.OpError("Not a PNG, JPEG, WebP, BMP or TIFF raster image: " + source, "IMAGE_LOAD_FAILED")
    qt, gui = core._qt()
    # Forcing the sniffed format keeps Qt from picking another handler (SVG can pull in external files).
    reader = gui.QImageReader(source, qt.QByteArray(kind))
    size = reader.size(); width, height = int(size.width()), int(size.height())
    if not size.isValid() or width > core.MAX_CANVAS_DIMENSION or height > core.MAX_CANVAS_DIMENSION or width * height > core.MAX_CANVAS_PIXELS:
        raise core.OpError("Image dimensions %dx%d are unreadable or exceed the canvas limits." % (width, height), "IMAGE_LOAD_FAILED")
    image = reader.read()
    if image.isNull(): raise core.OpError("Could not load image: " + source, "IMAGE_LOAD_FAILED")
    return image
