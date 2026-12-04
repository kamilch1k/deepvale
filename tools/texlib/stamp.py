"""Paint many small shaded shapes (leaves, needles, blades, petals, straws, scratches) onto a canvas."""
import numpy as np

from .core import SIZE, fbm

LOBES = 6
VEIN_WIDTH = 0.07
RIB_WIDTH = 0.09


def _leaf(u):
    return np.sin(np.pi * u) ** 0.75 * (1 - 0.3 * u)


def _lobed(u):
    return _leaf(u) * (0.72 + 0.28 * np.abs(np.sin(u * np.pi * LOBES)))


def _blade(u):
    return (1 - u) ** 0.7


def _needle(u):
    return np.minimum(1.0, (1 - u) * 5)


def _petal(u):
    return np.sqrt(np.clip(np.sin(np.pi * u ** 0.8), 0, 1))


def _ellipse(u):
    return np.sqrt(np.clip(1 - (2 * u - 1) ** 2, 0, 1))


def _strip(u):
    return np.ones_like(u)


def _flame(u):
    return np.sin(np.pi * u ** 0.6) ** 1.2


SHAPES = {'leaf': _leaf, 'lobed': _lobed, 'blade': _blade, 'needle': _needle, 'petal': _petal,
          'ellipse': _ellipse, 'strip': _strip, 'flame': _flame}


class Canvas:
    """RGB, alpha, height and roughness layers. wrap: 'xy' tiles both ways, 'x' only across, None clips."""

    def __init__(self, size=SIZE, wrap='xy', grain=None, rough=0.6):
        self.size = size
        self.wrap = wrap
        self.rgb = np.zeros((size, size, 3), np.float32)
        self.alpha = np.zeros((size, size), np.float32)
        self.height = np.zeros((size, size), np.float32)
        self.rough = np.full((size, size), rough, np.float32)
        self.grain = fbm(97, 24, 2.2, size) if grain is None else grain

    def coverage(self):
        return float((self.alpha > 0.5).mean())

    def _axis(self, lo, hi, wraps):
        idx = np.arange(int(np.floor(lo)), int(np.ceil(hi)))
        if wraps:
            return idx, idx % self.size
        idx = idx[(idx >= 0) & (idx < self.size)]
        return idx, idx

    def stamp(self, x, y, angle, length, width, color, shape='leaf', z=0.5, bump=0.1, rough=0.6,
              bend=0.0, veins=0.0, rib=0.0, grain=0.1, base_dark=0.0):
        """One shape whose base sits at pixel (x, y) and which runs `length` px along `angle`
        (image coords, -pi/2 points up). width is the widest point in px; bend curls it sideways."""
        ca, sa = np.cos(angle), np.sin(angle)
        margin = width + abs(bend) * length + 1
        tx, ty = x + ca * length, y + sa * length
        xs, ix = self._axis(min(x, tx) - margin, max(x, tx) + margin, self.wrap in ('x', 'xy'))
        ys, iy = self._axis(min(y, ty) - margin, max(y, ty) + margin, self.wrap == 'xy')
        if not len(xs) or not len(ys):
            return
        gx, gy = np.meshgrid(xs + 0.5 - x, ys + 0.5 - y)
        along = gx * ca + gy * sa
        u = np.clip(along / length, 0, 1)
        across = -gx * sa + gy * ca - bend * length * u ** 2
        half = 0.5 * width * SHAPES[shape](u)
        cover = np.minimum(half - np.abs(across), np.minimum(along, length - along))
        a = np.clip(cover + 0.5, 0, 1)
        if a.max() <= 0:
            return
        t = np.clip(across / np.maximum(half, 1e-3), -1, 1)
        profile = np.sqrt(1 - t ** 2)
        shade = (0.8 + 0.2 * profile) * (1 - base_dark * (1 - u))
        if rib:
            shade = shade * (1 + rib * (np.abs(t) < RIB_WIDTH))
        if veins:
            vein = np.abs(((u * 7 - np.abs(t) * 0.9) % 1) - 0.5) < VEIN_WIDTH
            shade = shade * (1 + veins * vein * (np.abs(t) < 0.85))
        region = np.ix_(iy, ix)
        shade = shade * (1 + grain * self.grain[region])
        col = np.asarray(color, np.float32) * shade[..., None]
        a3 = a[..., None]
        self.rgb[region] = self.rgb[region] * (1 - a3) + col * a3
        self.height[region] = self.height[region] * (1 - a) + (z + bump * profile) * a
        self.rough[region] = self.rough[region] * (1 - a) + rough * a
        self.alpha[region] = a + self.alpha[region] * (1 - a)

    def polyline(self, points, width0, width1, color, **kw):
        """Tapered stroke through a list of points (stems, twigs, twine)."""
        count = len(points) - 1
        for k in range(count):
            (x0, y0), (x1, y1) = points[k], points[k + 1]
            w = width0 + (width1 - width0) * k / max(count - 1, 1)
            seg = np.hypot(x1 - x0, y1 - y0)
            self.stamp(x0, y0, np.arctan2(y1 - y0, x1 - x0), seg + w * 0.5, w, color, shape='strip', **kw)
