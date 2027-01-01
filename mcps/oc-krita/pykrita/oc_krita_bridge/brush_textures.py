"""Painterly tips (charcoal, watercolor, dry_brush, ink): seeded multi-element dab specs plus canvas-anchored alpha textures."""
import math, random

try:
    from . import budget, raster
except Exception:
    import budget
    import raster

TIPS = ("charcoal", "watercolor", "dry_brush", "ink")
NIB = (math.sqrt(0.5), math.sqrt(0.5))
NIB_THICKNESS = 0.3
RIM_FRACTION = 0.12
WASH_LOSS = 0.6


def noise(x, y, seed):
    """Deterministic 0..1 value for one lattice point."""
    h = (x * 374761393 + y * 668265263 + seed * 2246822519) & 0xffffffff
    h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
    return ((h ^ (h >> 16)) & 0xffff) / 65535.0


def smooth_noise(x, y, cell, seed):
    gx, gy = x / cell, y / cell; ix, iy = int(math.floor(gx)), int(math.floor(gy)); fx, fy = gx - ix, gy - iy
    top = noise(ix, iy, seed) * (1 - fx) + noise(ix + 1, iy, seed) * fx
    bottom = noise(ix, iy + 1, seed) * (1 - fx) + noise(ix + 1, iy + 1, seed) * fx
    return top * (1 - fy) + bottom * fy


class Tip:
    """Per-stroke state; `dabs` turns one path sample into (cx, cy, diameter, alpha) stamps."""

    def __init__(self, brush, path):
        self.tip, self.size, self.seed = brush["tip"], brush["size"], brush["seed"]
        self.rng = random.Random(self.seed ^ 0x5f3759df)
        self.length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(path, path[1:]))
        self.travelled, self.last = 0.0, None
        count = max(4, min(12, int(self.size / 3)))
        self.lanes = [((i + 0.35 + 0.3 * self.rng.random()) / count - 0.5, 0.4 + 0.3 * self.rng.random(), 0.6 + 0.4 * self.rng.random()) for i in range(count)]

    def dabs(self, x, y, tx, ty, diameter, alpha):
        if self.last is not None: self.travelled += math.hypot(x - self.last[0], y - self.last[1])
        self.last = (x, y)
        return getattr(self, "_" + self.tip)(x, y, tx, ty, diameter, alpha)

    def _charcoal(self, x, y, tx, ty, d, alpha):
        rng = self.rng; out = [(x, y, max(1.0, d * 0.68), alpha * 0.85)]; width = max(1.0, d / 9.0)
        for _ in range(max(3, min(8, int(d / 3)))):
            across = (rng.random() - 0.5) * 1.1 * d; along = (rng.random() - 0.5) * 0.4 * d; strength = alpha * (0.35 + 0.55 * rng.random())
            fx, fy = x - ty * across + tx * along, y + tx * across + ty * along
            out.append((fx, fy, width, strength)); out.append((fx + tx * width, fy + ty * width, width, strength * 0.7))
        return out

    def _watercolor(self, x, y, tx, ty, d, alpha):
        swell = smooth_noise(self.travelled, 0.0, max(4.0, self.size * 0.6), self.seed + 11)
        drift = (smooth_noise(self.travelled, 7.0, max(4.0, self.size * 0.8), self.seed + 23) - 0.5) * 0.12 * d
        return [(x - ty * drift, y + tx * drift, max(1.0, d * (0.9 + 0.2 * swell)), alpha)]

    def _dry_brush(self, x, y, tx, ty, d, alpha):
        out = []; run = max(6.0, self.size * 0.7)
        # The strongest lane always touches down, so a single-point stroke still has a dab.
        loaded = max(range(len(self.lanes)), key=lambda lane: self.lanes[lane][2]) if self.travelled == 0.0 else None
        for lane, (offset, width, strength) in enumerate(self.lanes):
            # Each bristle runs dry for its own stretches of the stroke.
            if lane != loaded and smooth_noise(self.travelled, lane * run, run, self.seed + 31) < 0.3: continue
            out.append((x - ty * offset * d, y + tx * offset * d, max(1.0, width * d / len(self.lanes)), alpha * strength))
        return out

    def _ink(self, x, y, tx, ty, d, alpha):
        ramp = max(1.0, self.size * 1.5); end = min(self.travelled, max(0.0, self.length - self.travelled))
        if self.length > 0: d = max(1.0, d * min(1.0, 0.25 + 0.75 * end / ramp))
        thickness = max(1.0, d * NIB_THICKNESS); reach = max(0.0, d - thickness)
        count = int(math.ceil(reach / (thickness * 0.5))) + 1 if reach else 1
        out = []
        for index in range(count):
            offset = reach * (index / (count - 1) - 0.5) if count > 1 else 0.0
            tooth = 1.0 - 0.2 * self.rng.random() if index in (0, count - 1) else 1.0
            out.append((x + NIB[0] * offset, y + NIB[1] * offset, max(1.0, thickness * tooth), alpha))
        return out


def wash_dabs(dabs, wet_edge):
    """Inner watercolor pass: painted over the full stamps so only their union keeps a dark rim."""
    inner = []
    for cx, cy, d, alpha in dabs:
        core_d = d - 2.0 * max(1.0, d * RIM_FRACTION)
        if core_d >= 1.0: inner.append((cx, cy, core_d, alpha * (1.0 - WASH_LOSS * wet_edge)))
    return inner


def apply_texture(alphas, tip, seed, size, x0, y0, width, height, check=budget.unchecked):
    """Paper tooth (charcoal, dry_brush), pigment pooling (watercolor) or nib edge tooth (ink)."""
    source = bytes(alphas); out = bytearray(source)
    budget.require(len(out) - out.count(0), raster.MAX_PIXEL_WORK, "Brush texture")
    cell = max(4.0, size / 3.0)
    for index, value in enumerate(source):
        if not index % 65536: check()
        if not value: continue
        column, row = index % width, index // width; x, y = x0 + column, y0 + row
        if tip == "charcoal":
            # Short horizontal paper fibres, staggered per row.
            if noise((x + int(noise(0, y, seed) * 7)) // 4, y, seed + 41) < 0.28: out[index] = value // 4
        elif tip == "dry_brush":
            if noise(x // 2, y // 2, seed + 43) < 0.16: out[index] = 0
        elif tip == "watercolor":
            out[index] = int(value * (1.0 - 0.22 * smooth_noise(x, y, cell, seed + 47)) + 0.5)
        elif tip == "ink":
            edge = (column and not source[index - 1]) or (column + 1 < width and not source[index + 1]) or (row and not source[index - width]) or (row + 1 < height and not source[index + width])
            if edge and noise(x, y, seed + 53) < 0.15: out[index] = value // 3
    # Paper tooth may speckle a stroke, never erase a tiny one entirely.
    if not any(out): return bytearray(source)
    return out
