"""Wood and straw layers: log end grain, workbench, chest, hay bale."""
import numpy as np

from .core import (SIZE, Mat, ao_from_height, blur, combine_normals, fbm, height_normal, lerp, renormalize,
                   rng, rot90, sample, smoothstep, srgb)
from .stamp import Canvas

TAU = 2 * np.pi
SQUIRCLE_POWER = 8           # rings follow the square log section toward the edges
LOG_RINGS = 17
BARK_RIM = 0.9
BARK_DEPTH_PX = 160
BARK_REPEATS = 3
EARLYWOOD = srgb(0.66, 0.52, 0.36)
LATEWOOD = srgb(0.47, 0.32, 0.18)
SAPWOOD = srgb(0.76, 0.62, 0.43)
CAMBIUM = srgb(0.30, 0.19, 0.10)
IRON_DARK = srgb(0.15, 0.15, 0.16)
RUST = srgb(0.36, 0.20, 0.10)
RIVET_PX = 7
STRUCT_RELIEF = 6.0
OIL_DARKEN = 0.82
TABLE_SHADOW = 0.18
STRAW = [srgb(0.80, 0.68, 0.38), srgb(0.72, 0.60, 0.30), srgb(0.86, 0.76, 0.48), srgb(0.60, 0.57, 0.30),
         srgb(0.64, 0.59, 0.47)]
STRAW_DEEP = srgb(0.30, 0.24, 0.12)
TWINE = srgb(0.55, 0.40, 0.22)
TWINE_X = (0.3, 0.7)


def _grid():
    v, u = (np.mgrid[0:SIZE, 0:SIZE] + 0.5) / SIZE
    return u, v


def rect(x0, y0, x1, y1):
    """Antialiased box mask in 0..1 face coords (y down)."""
    u, v = _grid()
    d = np.maximum.reduce([x0 - u, u - x1, y0 - v, v - y1]) * SIZE
    return np.clip(0.5 - d, 0, 1)


def log_top(ctx, spec):
    """End grain: squarish growth rings, sapwood, radial checks and a bark rim from the bark layer."""
    seed = spec.get('seed', 61)
    r = rng(seed)
    bark = ctx.get(spec['bark'])
    u, v = _grid()
    x, y = u - 0.5, v - 0.5
    d = (np.abs(x) ** SQUIRCLE_POWER + np.abs(y) ** SQUIRCLE_POWER) ** (1 / SQUIRCLE_POWER) / 0.5
    d = d + 0.012 * fbm(seed, 2, 4.0)
    angle = np.arctan2(y, x)
    frac = (d * LOG_RINGS + 0.15 * fbm(seed + 1, 3, 4.0)) % 1
    late = smoothstep(0.62, 0.82, frac) * smoothstep(1.0, 0.9, frac)
    wood = lerp(EARLYWOOD, LATEWOOD, late)
    wood = lerp(wood, SAPWOOD, smoothstep(0.7, 0.78, d) * smoothstep(BARK_RIM, BARK_RIM - 0.03, d) * 0.6)
    wood = wood * (0.92 + 0.08 * fbm(seed + 2, 30))[..., None] * (1 - 0.25 * smoothstep(0.04, 0.0, d))[..., None]
    rays = smoothstep(0.96, 1.0, np.sin(angle * 160 + 2 * fbm(seed + 3, 4)))
    wood = wood * (1 + 0.06 * rays)[..., None]
    crack = np.zeros_like(d)
    # Drying checks open at the bark and close toward the pith.
    for a0, reach in zip(r.uniform(-np.pi, np.pi, 3), r.uniform(0.25, 0.6, 3)):
        arc = np.abs((angle - a0 + np.pi) % TAU - np.pi) * d * SIZE * 0.5
        opening = 4.0 * np.clip((d - (1 - reach)) / reach, 0, 1)
        crack = np.maximum(crack, smoothstep(opening, 0, arc) * (opening > 0))
    wood = wood * (1 - 0.8 * crack)[..., None]
    depth = np.clip((d - BARK_RIM) / (2 ** (1 / SQUIRCLE_POWER) - BARK_RIM), 0, 1)
    bx, by = (angle / TAU) * SIZE * BARK_REPEATS, depth * BARK_DEPTH_PX
    in_bark = smoothstep(BARK_RIM - 0.004, BARK_RIM + 0.004, d)
    cambium = smoothstep(0.012, 0.0, np.abs(d - BARK_RIM + 0.006))
    albedo = lerp(lerp(wood, CAMBIUM, cambium), sample(bark.albedo, bx, by), in_bark)
    height = lerp(0.5 + 0.04 * late - 0.45 * crack, 0.55 + 0.45 * sample(bark.height, bx, by), in_bark)
    rough = lerp(0.8 * np.ones_like(d), sample(bark.rough, bx, by), in_bark)
    return Mat.from_height(albedo, height, rough, 8.0)


def _rivet_dome(points):
    u, v = _grid()
    dome = np.zeros((SIZE, SIZE), np.float32)
    for px, py in points:
        dist = np.hypot(u - px, v - py) * SIZE
        dome = np.maximum(dome, np.sqrt(np.clip(1 - (dist / RIVET_PX) ** 2, 0, 1)))
    return dome


def iron_straps(mat, mask, seed, rivets=()):
    """Lay wrought-iron straps (mask 0..1) with rust blooms and domed rivets onto a material, in place."""
    dome = _rivet_dome(rivets)
    m = np.maximum(mask, smoothstep(0.0, 0.2, dome))
    rust = smoothstep(0.5, 1.5, fbm(seed, 10)) * (0.6 + 0.4 * smoothstep(0, 1, 1 - mask + dome))
    metal = lerp(IRON_DARK * (0.85 + 0.15 * fbm(seed + 1, 40))[..., None], RUST, rust)
    mat.albedo = lerp(mat.albedo, metal * (1 + 0.5 * dome)[..., None], m)
    mat.rough = lerp(mat.rough, lerp(0.5, 0.85, rust), m)
    raised = blur(mask, 1.5) * 0.18 + dome * 0.15
    mat.height = np.clip(lerp(mat.height * 0.7, 0.75 + 0.1 * fbm(seed + 2, 20), m) + raised, 0, 1)
    mat.normal = renormalize(lerp(mat.normal, height_normal(mat.height, 12), m))
    mat.normal = combine_normals(mat.normal, height_normal(blur(mask, 1.0) * 0.6, STRUCT_RELIEF))
    mat.ao = mat.ao * ao_from_height(blur(mask, 1.0) + dome * 0.3, 4)
    return mat


def _strap_rivets(xs, step=0.1):
    return [(x, y) for x in xs for y in np.arange(0.1, 0.95, step)]


def chest(ctx, spec):
    """Plank box with an iron border, two straps and rivets; the side adds the lid seam."""
    seed = spec.get('seed', 62)
    mat = ctx.get(spec['base']).copy()
    border = 1 - rect(0.05, 0.05, 0.95, 0.95)
    straps = np.maximum(rect(0.2, 0, 0.27, 1), rect(0.73, 0, 0.8, 1))
    if spec.get('face') == 'side':
        _, v = _grid()
        seam = smoothstep(2.5, 0.5, np.abs(v - 0.3) * SIZE)
        mat.albedo = mat.albedo * (1 - 0.8 * seam)[..., None]
        mat.height = mat.height * (1 - 0.8 * seam)
        mat.normal = combine_normals(mat.normal, height_normal(-seam * 0.5, STRUCT_RELIEF))
    corners = [(x, y) for x in (0.025, 0.975) for y in (0.025, 0.975)]
    return iron_straps(mat, np.maximum(border, straps), seed, _strap_rivets((0.235, 0.765)) + corners)


def workbench_top(ctx, spec):
    """Oiled board top, worn by knife scratches and ring stains, with iron corner brackets."""
    seed = spec.get('seed', 63)
    r = rng(seed)
    mat = rot90(ctx.get(spec['base']), 1)
    marks = Canvas(grain=fbm(seed, 20))
    for _ in range(70):
        marks.stamp(*r.random(2) * SIZE, r.uniform(0, TAU), r.uniform(20, 110), 1.3, (1, 1, 1), 'strip')
    scratch = marks.alpha * 0.6
    u, v = _grid()
    stain = np.zeros_like(u)
    for cx, cy, rad in zip(r.uniform(0.2, 0.8, 3), r.uniform(0.2, 0.8, 3), r.uniform(0.04, 0.08, 3)):
        ring = smoothstep(0.006, 0.0, np.abs(np.hypot(u - cx, v - cy) - rad))
        stain = np.maximum(stain, ring * smoothstep(-0.5, 0.5, fbm(seed + 1, 8)))
    edge = 1 - rect(0.04, 0.04, 0.96, 0.96)
    mat.albedo = mat.albedo * OIL_DARKEN * (1 + 0.4 * scratch - 0.3 * stain - 0.3 * edge)[..., None]
    mat.height = np.clip(mat.height - 0.1 * scratch - 0.3 * edge, 0, 1)
    mat.normal = combine_normals(mat.normal, height_normal(-scratch * 0.3 - edge * 0.5, STRUCT_RELIEF))
    corner = np.maximum(rect(0, 0, 0.15, 0.035), rect(0, 0, 0.035, 0.15))
    brackets = np.maximum(corner, corner[:, ::-1])
    brackets = np.maximum(brackets, brackets[::-1])
    rivets = [(x, y) for x in (0.0175, 0.9825) for y in (0.1, 0.9)] + [(x, y) for x in (0.1, 0.9) for y in (0.0175, 0.9825)]
    return iron_straps(mat, brackets, seed + 2, rivets)


def workbench_side(ctx, spec):
    """Table frame seen from the side: timber legs, apron with a drawer and ring pull, a low shelf,
    and the dark space under the top."""
    seed = spec.get('seed', 64)
    planks = ctx.get(spec['base'])
    timber = rot90(ctx.get(spec['legs']), 1)
    u, v = _grid()
    legs = np.maximum(rect(0, 0, 0.14, 1), rect(0.86, 0, 1, 1))
    rails = np.maximum(rect(0, 0, 1, 0.2), rect(0, 0.74, 1, 0.84))
    solid = np.maximum(legs, rails)
    under = smoothstep(0.2, 0.74, v)
    hollow = planks.albedo * (TABLE_SHADOW * (0.5 + 0.5 * under))[..., None]
    albedo = lerp(lerp(hollow, planks.albedo, rails), timber.albedo, legs)
    normal = renormalize(lerp(planks.normal, timber.normal, legs))
    rough = lerp(planks.rough, timber.rough, legs)
    drawer = rect(0.3, 0.04, 0.7, 0.16)
    groove = np.clip(drawer * (1 - rect(0.305, 0.045, 0.695, 0.155)), 0, 1)
    albedo = albedo * (1 - 0.75 * groove)[..., None]
    shape = 0.15 + 0.75 * solid - 0.3 * groove
    height = np.clip(shape + 0.1 * lerp(planks.height, timber.height, legs), 0, 1)
    mat = Mat(albedo, combine_normals(normal, height_normal(blur(shape, 1.0), STRUCT_RELIEF)),
              ao_from_height(shape, 10) * lerp(1.0, 0.45, 1 - solid), rough, height)
    ring = smoothstep(2.5, 1.0, np.abs(np.hypot(u - 0.5, v - 0.125) * SIZE - 11))
    plate = rect(0.485, 0.07, 0.515, 0.1)
    return iron_straps(mat, np.maximum(ring * (v > 0.1), plate), seed, [(0.5, 0.085)])


def hay(ctx, spec):
    """Baled straw: long compressed strands on the side, cut stalk ends on top, two sisal twines."""
    seed = spec.get('seed', 65)
    r = rng(seed)
    top = spec.get('face') == 'top'
    c = Canvas(grain=fbm(seed, 30), rough=0.75)
    c.rgb[:] = STRAW_DEEP
    count = 2600 if not top else 3200
    for k in range(count):
        depth = k / count
        color = STRAW[r.integers(len(STRAW))] * (0.55 + 0.45 * depth) * r.uniform(0.85, 1.1)
        if top:
            angle, length = r.uniform(0, TAU), r.uniform(18, 80)
        else:
            angle, length = r.normal(0, 0.18) + np.pi * r.integers(2), r.uniform(60, 260)
        c.stamp(*r.random(2) * SIZE, angle, length, r.uniform(2.2, 4.5), color, 'strip', z=0.2 + 0.6 * depth,
                bump=0.1, rough=0.7, bend=r.normal(0, 0.04), rib=0.2, grain=0.15)
    if top:
        for _ in range(500):
            x, y = r.random(2) * SIZE
            size = r.uniform(4, 7)
            c.stamp(x, y, r.uniform(0, TAU), size, size * 0.8, STRAW[2] * 1.05, 'ellipse', z=0.85, bump=0.05)
            c.stamp(x + size * 0.25, y, 0, size * 0.45, size * 0.35, STRAW_DEEP, 'ellipse', z=0.8, bump=0.0)
    for tx in TWINE_X:
        for y in np.arange(0, SIZE, 7):
            c.stamp(tx * SIZE - 5, y, 0.9, 12, 6.5, TWINE * r.uniform(0.85, 1.1), 'ellipse', z=1.0, bump=0.1,
                    rough=0.85, grain=0.2)
    return Mat.from_height(c.rgb, c.height, c.rough, 7.0, ao=ao_from_height(c.height, 5))
