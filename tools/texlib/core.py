"""Shared image maths for the block texture build: material container, tileable noise, normals, colour, IO."""
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree

SIZE = 512
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
AO_GAIN = 3.0
AO_FLOOR = 0.25
BLEED_SIGMAS = (2, 6, 18, 48)
JPEG_QUALITY = {'albedo': 90, 'normal': 92, 'orm': 90}


class Mat:
    """One texture layer. albedo sRGB (H,W,3) 0..1, alpha (H,W) or None, GL normal (H,W,3) -1..1,
    ao / rough / height (H,W) 0..1. Image row 0 is the top of the face (+v)."""

    def __init__(self, albedo, normal, ao, rough, height, alpha=None):
        self.albedo = albedo.astype(np.float32)
        self.normal = normal.astype(np.float32)
        self.ao = ao.astype(np.float32)
        self.rough = rough.astype(np.float32)
        self.height = height.astype(np.float32)
        self.alpha = None if alpha is None else alpha.astype(np.float32)

    @classmethod
    def from_height(cls, albedo, height, rough, strength, ao=None, alpha=None):
        rough = np.broadcast_to(rough, height.shape)
        if ao is None:
            ao = ao_from_height(height)
        return cls(albedo, height_normal(height, strength), ao, rough, height, alpha)

    def copy(self):
        return Mat(self.albedo.copy(), self.normal.copy(), self.ao.copy(), self.rough.copy(),
                   self.height.copy(), None if self.alpha is None else self.alpha.copy())

    def arrays(self):
        return {'albedo': self.albedo, 'normal': self.normal, 'ao': self.ao, 'rough': self.rough, 'height': self.height}


def rng(seed):
    return np.random.default_rng(seed)


def fbm(seed, freq, beta=3.0, size=SIZE, aniso=(1.0, 1.0)):
    """Tileable fractal noise (zero mean, unit std): white noise shaped in the frequency domain.
    freq = lowest feature frequency in cycles per tile; aniso > 1 on an axis smooths that axis."""
    white = np.fft.rfft2(rng(seed).standard_normal((size, size)))
    fy = np.fft.fftfreq(size)[:, None] * size * aniso[1]
    fx = np.fft.rfftfreq(size)[None, :] * size * aniso[0]
    f = np.hypot(fx, fy)
    env = np.where(f >= freq, np.maximum(f, 1e-6) ** (-beta / 2), 0.0)
    out = np.fft.irfft2(white * env, s=(size, size))
    return ((out - out.mean()) / out.std()).astype(np.float32)


def voronoi(seed, count, size=SIZE, warp=0.0):
    """Periodic Voronoi: distance (px) to nearest and second-nearest point and the nearest cell id.
    warp (px) bends the cell walls with smooth noise so cells stop looking like cut polygons."""
    tree = cKDTree(rng(seed).random((count, 2)) * size, boxsize=size)
    yy, xx = np.mgrid[0:size, 0:size] + 0.5
    if warp:
        xx = (xx + warp * fbm(seed + 101, 6, 3.5, size)) % size
        yy = (yy + warp * fbm(seed + 102, 6, 3.5, size)) % size
    d, i = tree.query(np.stack([xx.ravel(), yy.ravel()], 1), k=2)
    shape = (size, size)
    return d[:, 0].reshape(shape), d[:, 1].reshape(shape), i[:, 0].reshape(shape)


def blur(a, sigma, wrap=True):
    sig = (sigma, sigma, 0) if a.ndim == 3 else sigma
    return ndimage.gaussian_filter(a, sig, mode='wrap' if wrap else 'nearest')


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def lerp(a, b, t):
    """Blend; a 2D weight map spreads over colour channels when a or b is a colour or an RGB image."""
    if np.ndim(t) == 2 and max(np.ndim(a), np.ndim(b)) in (1, 3):
        t = t[..., None]
    return a + (b - a) * t


def height_normal(h, strength):
    """GL-convention normal from a tileable height field (green = +v = image up)."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    n = np.stack([-dx, dy, np.ones_like(h)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def ao_from_height(h, radius=6):
    return np.clip(1 - AO_GAIN * np.maximum(blur(h, radius) - h, 0), AO_FLOOR, 1)


def renormalize(n):
    return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)


def combine_normals(base, detail):
    """Whiteout blend of two GL normal maps."""
    n = np.stack([base[..., 0] + detail[..., 0], base[..., 1] + detail[..., 1], base[..., 2] * detail[..., 2]], -1)
    return renormalize(n)


def sample(a, x, y):
    """Bilinear wrap sample of (H,W[,C]) at pixel coords x, y (arrays of any matching shape)."""
    coords = [y - 0.5, x - 0.5]
    if a.ndim == 2:
        return ndimage.map_coordinates(a, coords, order=1, mode='grid-wrap')
    return np.stack([ndimage.map_coordinates(a[..., c], coords, order=1, mode='grid-wrap')
                     for c in range(a.shape[2])], -1)


def rot90(mat, k):
    """Quarter-turn a material counter-clockwise k times, turning the normal vectors with it."""
    out = mat.copy()
    for key, arr in out.arrays().items():
        setattr(out, key, np.ascontiguousarray(np.rot90(arr, k)))
    if out.alpha is not None:
        out.alpha = np.ascontiguousarray(np.rot90(out.alpha, k))
    for _ in range(k % 4):
        x, y = out.normal[..., 0].copy(), out.normal[..., 1].copy()
        out.normal[..., 0], out.normal[..., 1] = -y, x
    return out


def shrink_tile(mat, k):
    """Fit k x k repeats of a tileable material into one tile (box filtered)."""
    def fit(a):
        tiled = np.tile(a, (k, k) + (1,) * (a.ndim - 2))
        s = a.shape[0]
        return tiled.reshape((s, k, s, k) + a.shape[2:]).mean(axis=(1, 3))
    return Mat(fit(mat.albedo), renormalize(fit(mat.normal)), fit(mat.ao), fit(mat.rough), fit(mat.height))


# --- colour ---------------------------------------------------------------------------------------

def to_linear(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def srgb(*rgb):
    return np.array(rgb, np.float32)


def grade(albedo, lum=None, sat=1.0, tint=None, alpha=None):
    """Balance a material in linear space: scale to a mean luminance, then saturation and tint."""
    lin = to_linear(albedo)
    if tint is not None:
        lin = lin * np.asarray(tint, np.float32)
    y = lin @ LUMA
    lin = y[..., None] + (lin - y[..., None]) * sat
    if lum is not None:
        w = np.ones_like(y) if alpha is None else alpha
        mean = float((lin @ LUMA * w).sum() / max(w.sum(), 1e-6))
        lin = lin * (lum / max(mean, 1e-6))
    return to_srgb(lin).astype(np.float32)


def mean_luminance(albedo, alpha=None):
    y = to_linear(albedo) @ LUMA
    w = np.ones_like(y) if alpha is None else alpha
    return float((y * w).sum() / max(w.sum(), 1e-6))


def bleed(rgb, alpha):
    """Fill fully transparent texels with nearby opaque colour so mips do not darken leaf edges."""
    out = rgb.copy()
    hole = alpha < 0.02
    for sigma in BLEED_SIGMAS:
        w = blur(alpha, sigma, wrap=False)
        fill = blur(rgb * alpha[..., None], sigma, wrap=False) / np.maximum(w, 1e-4)[..., None]
        take = hole & (w > 1e-3)
        out[take] = fill[take]
        hole &= ~take
    out[hole] = rgb[alpha > 0.5].mean(axis=0) if (alpha > 0.5).any() else 0
    return out


# --- IO -------------------------------------------------------------------------------------------

def to_u8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def save_layer(mat, out_dir, name):
    """Write <name>_a, _n, _m and return the layers.json entry."""
    cutout = mat.alpha is not None
    if cutout:
        rgba = np.concatenate([bleed(mat.albedo, mat.alpha), mat.alpha[..., None]], -1)
        albedo_file = f'{name}_a.png'
        Image.fromarray(to_u8(rgba), 'RGBA').save(out_dir / albedo_file, optimize=True)
    else:
        albedo_file = f'{name}_a.jpg'
        Image.fromarray(to_u8(mat.albedo)).save(out_dir / albedo_file, quality=JPEG_QUALITY['albedo'])
    normal_file = f'{name}_n.jpg'
    Image.fromarray(to_u8(mat.normal * 0.5 + 0.5)).save(out_dir / normal_file, quality=JPEG_QUALITY['normal'])
    orm_file = f'{name}_m.jpg'
    orm = np.stack([mat.ao, mat.rough, mat.height], -1)
    Image.fromarray(to_u8(orm)).save(out_dir / orm_file, quality=JPEG_QUALITY['orm'])
    return {'name': name, 'albedo': albedo_file, 'normal': normal_file, 'orm': orm_file, 'cutout': cutout}
