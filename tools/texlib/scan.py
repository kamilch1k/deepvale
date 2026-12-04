"""Load a scanned Poly Haven material, crop it to the wanted real-world scale and make the crop tile."""
import os
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from .core import Mat, SIZE, renormalize, rot90

POLYHAVEN = Path(os.environ.get('POLYHAVEN_DIR', 'polyhaven'))
SEAM_MARGIN = 0.18           # overlap kept past the crop, as a fraction of it, for the seam cut
SEAM_EDGE_PENALTY = 1e3      # keeps the cut off the first and last overlap rows
SEAM_FEATHER = 1.2           # px of blur across the cut
HEIGHT_PERCENTILES = (1, 99)
MAPS = {'albedo': 'diff', 'normal': 'nor_gl', 'ao': 'ao', 'rough': 'rough', 'height': 'disp'}


def _read(mid, kind):
    path = POLYHAVEN / mid / f'{mid}_{kind}_2k.jpg'
    if not path.exists():
        return None
    im = Image.open(path)
    arr = np.asarray(im.convert('RGB' if kind in ('diff', 'nor_gl') else 'L'), np.float32) / 255
    return arr


def _window(arr, x0, y0, w, h, out_w, out_h):
    """Resample a w x h window (source px, wrapping) of a tileable map to out_w x out_h, antialiased."""
    sx, sy = w / out_w, h / out_h
    sigma = (0.5 * sy if sy > 1 else 0, 0.5 * sx if sx > 1 else 0)
    if any(sigma):
        arr = ndimage.gaussian_filter(arr, sigma + (0,) * (arr.ndim - 2), mode='wrap')
    cy = y0 + (np.arange(out_h) + 0.5) * sy - 0.5
    cx = x0 + (np.arange(out_w) + 0.5) * sx - 0.5
    yy, xx = np.meshgrid(cy, cx, indexing='ij')
    if arr.ndim == 2:
        return ndimage.map_coordinates(arr, [yy, xx], order=1, mode='grid-wrap')
    return np.stack([ndimage.map_coordinates(arr[..., k], [yy, xx], order=1, mode='grid-wrap')
                     for k in range(arr.shape[2])], -1)


def _seam_rows(maps, n):
    """Fold the overflow rows n..n+m onto rows 0..m along the least-different horizontal cut."""
    m = maps['albedo'].shape[0] - n
    err = np.zeros((m, maps['albedo'].shape[1]), np.float32)
    for key in ('albedo', 'height'):
        diff = maps[key][n:] - maps[key][:m]
        err += (diff ** 2).sum(-1) if diff.ndim == 3 else diff ** 2
    err[0] += SEAM_EDGE_PENALTY
    err[-1] += SEAM_EDGE_PENALTY
    cost = err.copy()
    for x in range(1, err.shape[1]):
        prev = cost[:, x - 1]
        best = np.minimum(prev, np.minimum(np.r_[np.inf, prev[:-1]], np.r_[prev[1:], np.inf]))
        cost[:, x] += best
    cut = np.empty(err.shape[1], int)
    cut[-1] = int(np.argmin(cost[:, -1]))
    for x in range(err.shape[1] - 2, -1, -1):
        lo, hi = max(cut[x + 1] - 1, 0), min(cut[x + 1] + 2, m)
        cut[x] = lo + int(np.argmin(cost[lo:hi, x]))
    rows = np.arange(m)[:, None]
    take_overflow = ndimage.gaussian_filter((rows < cut[None, :]).astype(np.float32), SEAM_FEATHER, mode='nearest')
    out = {}
    for key, a in maps.items():
        t = take_overflow[..., None] if a.ndim == 3 else take_overflow
        top = a[n:] * t + a[:m] * (1 - t)
        out[key] = np.concatenate([top, a[m:n]], 0)
    return out


def _seam_cols(maps, n):
    turned = {k: np.swapaxes(a, 0, 1) for k, a in maps.items()}
    return {k: np.ascontiguousarray(np.swapaxes(a, 0, 1)) for k, a in _seam_rows(turned, n).items()}


def load_scan(spec, size=SIZE):
    """spec: src (Poly Haven id), crop (share of the 2k tile shown per texture, or [u, v] shares: a wider
    crop on one axis stretches the scan along it, e.g. boards along their grain), offset [u, v] (0..1),
    rot (quarter turns ccw), normal (normal strength), rough [mul, add]."""
    mid = spec['src']
    crop = spec.get('crop', 1.0)
    src = {key: _read(mid, kind) for key, kind in MAPS.items()}
    full = src['albedo'].shape[0]
    if src['height'] is None:
        src['height'] = np.full(src['albedo'].shape[:2], 0.5, np.float32)
    if src['ao'] is None:
        src['ao'] = np.ones(src['albedo'].shape[:2], np.float32)
    ou, ov = spec.get('offset', (0, 0))
    cu, cv = (crop, crop) if np.isscalar(crop) else crop
    margin = round(size * SEAM_MARGIN)
    out_w = size + (margin if cu < 1 else 0)
    out_h = size + (margin if cv < 1 else 0)
    maps = {k: _window(a, ou * full, ov * full, cu * full * out_w / size, cv * full * out_h / size, out_w, out_h)
            for k, a in src.items()}
    maps['normal'] = maps['normal'] * 2 - 1
    if cv < 1:
        maps = _seam_rows(maps, size)
    if cu < 1:
        maps = _seam_cols(maps, size)
    normal = maps['normal']
    normal[..., :2] *= spec.get('normal', 1.0)
    lo, hi = np.percentile(maps['height'], HEIGHT_PERCENTILES)
    height = np.clip((maps['height'] - lo) / max(hi - lo, 1e-4), 0, 1)
    mul, add = spec.get('rough', (1.0, 0.0))
    mat = Mat(maps['albedo'], renormalize(normal), maps['ao'], np.clip(maps['rough'] * mul + add, 0.02, 1), height)
    return rot90(mat, spec.get('rot', 0)) if spec.get('rot') else mat
