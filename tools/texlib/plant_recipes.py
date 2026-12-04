"""Foliage layers: leaf and needle canopies, plant sprites, the torch sprite and the grass block side."""
import numpy as np

from .core import SIZE, Mat, blur, fbm, height_normal, lerp, renormalize, rng, shrink_tile, smoothstep, srgb
from .stamp import Canvas

TAU = 2 * np.pi
UP = -np.pi / 2
CANOPY_COVERAGE = 0.72
CANOPY_LEAF_GUESS = 900
LEAF_CLUSTERS = 34
NEEDLE_SPACING = 4.5
FOLIAGE_RELIEF = 7.0
SPRITE_RELIEF = 5.0
TWIG_BROWN = srgb(0.20, 0.14, 0.09)
OAK_GREENS = [srgb(0.17, 0.27, 0.07), srgb(0.22, 0.33, 0.09), srgb(0.27, 0.37, 0.11),
              srgb(0.14, 0.23, 0.07), srgb(0.31, 0.39, 0.13), srgb(0.38, 0.40, 0.14)]
PINE_GREENS = [srgb(0.09, 0.18, 0.10), srgb(0.12, 0.22, 0.12), srgb(0.07, 0.15, 0.09), srgb(0.20, 0.30, 0.14)]
TALL_GRASS_LIFT = srgb(1.1, 1.35, 0.95)  # sprites sit in light, the scanned ground colours are shaded
DRY_GRASS = srgb(0.55, 0.48, 0.28)
STEM_GREEN = srgb(0.24, 0.34, 0.12)
POPPY_RED = srgb(0.80, 0.07, 0.04)
POPPY_BLOTCH = srgb(0.07, 0.03, 0.04)
BUTTERCUP = srgb(0.98, 0.78, 0.06)
TORCH_WOOD = srgb(0.40, 0.27, 0.15)
CHAR = srgb(0.08, 0.06, 0.05)
EMBER = srgb(1.0, 0.42, 0.06)
TORCH_POST_V = 10 / 16
TORCH_HEAD_V = 3 / 16
TORCH_POST_PX = SIZE / 8 + 2
TORCH_WRAP_PX = 12
FLAME = [(100, 74, srgb(1.0, 0.42, 0.06)), (68, 44, srgb(1.0, 0.78, 0.35)), (36, 22, srgb(1.0, 0.96, 0.82))]
TURF_DEPTH = (0.35, 0.5)     # share of the face the turf hangs down, varying across it
TURF_RAGGED_PX = 14
TURF_EDGE_PX = 3
TURF_SHADE = 0.8             # the turf face is a vertical cut, a little darker than the lawn above
ROOT_BLADES = 420
ROOT_BROWN = srgb(0.30, 0.24, 0.15)
FRINGE_SHADOW = 0.55
LEAF_ROUGH = 0.85


def _canopy_mat(c, relief=FOLIAGE_RELIEF):
    return Mat.from_height(c.rgb, c.height, c.rough, relief, alpha=c.alpha)


def _twig(c, r, x, y, angle, length, width, color=TWIG_BROWN, z=0.2):
    wobble = r.normal(0, 0.15, 6).cumsum() * 0.3
    pts = [(x, y)]
    for k in range(6):
        a = angle + wobble[k]
        pts.append((pts[-1][0] + np.cos(a) * length / 6, pts[-1][1] + np.sin(a) * length / 6))
    c.polyline(pts, width, width * 0.4, color, z=z, bump=0.1, rough=0.8, grain=0.25)
    return pts


def leaves(ctx, spec):
    """Broad-leaf canopy: clusters of veined leaves, back ones darker as if shaded by the front ones."""
    r = rng(spec.get('seed', 11))
    c = Canvas(grain=fbm(31, 40, 2.2), rough=LEAF_ROUGH)
    for _ in range(12):
        _twig(c, r, *r.random(2) * SIZE, r.uniform(0, TAU), r.uniform(90, 200), 6)
    centres = r.random((LEAF_CLUSTERS, 2)) * SIZE
    k = 0
    while c.coverage() < spec.get('coverage', CANOPY_COVERAGE):
        cx, cy = centres[k % LEAF_CLUSTERS]
        out = r.uniform(0, TAU)
        dist = r.uniform(0, 50)
        depth = min(k / CANOPY_LEAF_GUESS, 1)
        color = OAK_GREENS[r.integers(len(OAK_GREENS))] * (0.45 + 0.55 * depth) * r.uniform(0.85, 1.15)
        length = r.uniform(34, 60) * spec.get('leaf_scale', 1.0)
        c.stamp(cx + np.cos(out) * dist, cy + np.sin(out) * dist, out + r.normal(0, 0.5), length,
                length * r.uniform(0.45, 0.62), color, 'leaf', z=0.3 + 0.6 * depth, bump=0.12, rough=LEAF_ROUGH,
                bend=r.normal(0, 0.12), veins=0.16, rib=0.22, grain=0.12)
        k += 1
    return _canopy_mat(c)


def pine_leaves(ctx, spec):
    """Needle canopy: twigs carrying two rows of needles angled toward the twig tip."""
    r = rng(spec.get('seed', 12))
    c = Canvas(grain=fbm(32, 60, 2.2), rough=LEAF_ROUGH)
    k = 0
    while c.coverage() < spec.get('coverage', CANOPY_COVERAGE):
        depth = min(k / 60, 1)
        angle = r.uniform(0, TAU)
        length = r.uniform(140, 260)
        pts = _twig(c, r, *r.random(2) * SIZE, angle, length, 4, TWIG_BROWN * (0.6 + 0.4 * depth), 0.2 + 0.6 * depth)
        base = PINE_GREENS[r.integers(len(PINE_GREENS))] * (0.5 + 0.5 * depth)
        for s in np.arange(0, length, NEEDLE_SPACING):
            seg = min(int(s / length * 6), 5)
            (x0, y0), (x1, y1) = pts[seg], pts[seg + 1]
            f = (s / length * 6) - seg
            px, py = x0 + (x1 - x0) * f, y0 + (y1 - y0) * f
            twig_dir = np.arctan2(y1 - y0, x1 - x0)
            tip = 1 - 0.45 * (s / length)
            for side in (-1, 1):
                c.stamp(px, py, twig_dir + side * r.uniform(0.5, 1.0), r.uniform(20, 34) * tip, 2.8,
                        base * r.uniform(0.8, 1.25), 'needle', z=0.25 + 0.65 * depth, bump=0.08, rough=LEAF_ROUGH,
                        bend=r.normal(0, 0.05), grain=0.15)
        k += 1
    return _canopy_mat(c)


def _grass_colors(ctx, r, count):
    px = ctx.get('grass').albedo.reshape(-1, 3)
    green = px[(px[:, 1] > px[:, 0] * 1.04) & (px[:, 1] > px[:, 2] * 1.2)]
    return green[r.integers(0, len(green), count)]


def tall_grass(ctx, spec):
    """Clump of curved grass blades rising from the bottom edge, a few dry ones among them."""
    r = rng(spec.get('seed', 13))
    c = Canvas(wrap=None, grain=fbm(33, 30, 2.2, aniso=(1, 6)))
    count = 80
    colors = _grass_colors(ctx, r, count) * TALL_GRASS_LIFT
    for k in range(count):
        x = float(np.clip(SIZE / 2 + r.normal(0, 70), 60, SIZE - 60))
        angle = UP + r.normal(0, 0.16) + (x - SIZE / 2) * 0.0012
        length = min(r.uniform(0.45, 0.92) * SIZE, (SIZE - 14) / abs(np.sin(angle)))
        color = DRY_GRASS * r.uniform(0.8, 1.1) if r.random() < 0.12 else colors[k]
        c.stamp(x, SIZE + 2, angle, length, r.uniform(9, 16), color, 'blade', z=0.2 + 0.6 * k / count,
                bump=0.15, rough=0.6, bend=r.normal(0, 0.12), rib=0.12, grain=0.2, base_dark=0.45)
    return _canopy_mat(c, SPRITE_RELIEF)


def _stem(c, r, x0, x1, y1, width):
    t = np.linspace(0, 1, 12)
    sway = r.normal(0, 18)
    xs = x0 + (x1 - x0) * t + sway * np.sin(np.pi * t)
    ys = SIZE + 2 + (y1 - SIZE - 2) * t
    c.polyline(list(zip(xs, ys)), width, width * 0.7, STEM_GREEN * r.uniform(0.8, 1.1), z=0.4, bump=0.06,
               rough=0.6, grain=0.18)


def _basal_leaves(c, r, count, length):
    for _ in range(count):
        x = SIZE / 2 + r.normal(0, 50)
        side = 1 if r.random() < 0.5 else -1
        c.stamp(x, SIZE - 4, UP + side * r.uniform(0.3, 1.0), r.uniform(0.7, 1.0) * length, length * 0.28,
                STEM_GREEN * r.uniform(0.75, 1.05), 'lobed', z=0.3, bump=0.1, rough=0.6,
                bend=side * r.uniform(0.05, 0.2), rib=0.25, grain=0.2)


def flower_red(ctx, spec):
    """Red field poppies: hairy stems, lobed basal leaves, cupped four-petal heads with dark blotches."""
    r = rng(spec.get('seed', 14))
    c = Canvas(wrap=None, grain=fbm(34, 50, 2.2), rough=0.6)
    _basal_leaves(c, r, 7, 150)
    heads = [(170, 150), (330, 105), (255, 225)]
    for hx, hy in heads:
        _stem(c, r, SIZE / 2 + r.normal(0, 25), hx, hy + 20, 7)
    for hx, hy in heads:
        size = r.uniform(0.85, 1.1)
        for angle, scale, shade in ((-0.35, 1.0, 0.8), (0.35, 1.0, 0.8), (-1.1, 0.9, 1.0), (1.1, 0.9, 1.0)):
            c.stamp(hx, hy + 14, UP + angle + r.normal(0, 0.06), 58 * size * scale, 66 * size,
                    POPPY_RED * shade * r.uniform(0.9, 1.1), 'petal', z=0.6, bump=0.12, rough=0.45,
                    bend=r.normal(0, 0.1), grain=0.12, base_dark=0.35)
        for k in range(4):
            c.stamp(hx, hy + 14, UP + (k - 1.5) * 0.55, 18 * size, 16 * size, POPPY_BLOTCH, 'petal', z=0.65, bump=0.05)
        c.stamp(hx, hy + 12, UP, 16 * size, 15 * size, srgb(0.33, 0.38, 0.22), 'ellipse', z=0.7, bump=0.2)
    return _canopy_mat(c, SPRITE_RELIEF)


def flower_yellow(ctx, spec):
    """Buttercups: branching thin stems with small glossy five-petal cups and closed buds."""
    r = rng(spec.get('seed', 15))
    c = Canvas(wrap=None, grain=fbm(35, 50, 2.2), rough=0.6)
    _basal_leaves(c, r, 6, 110)
    heads = [(r.uniform(120, 392), r.uniform(70, 260)) for _ in range(6)]
    for hx, hy in heads:
        _stem(c, r, SIZE / 2 + r.normal(0, 30), hx, hy, 5)
    for hx, hy in heads:
        if r.random() < 0.2:
            c.stamp(hx, hy + 6, UP, 20, 15, srgb(0.55, 0.55, 0.12), 'ellipse', z=0.6, bump=0.2, rough=0.4)
            continue
        tilt = r.uniform(0.45, 1.0)
        spin = r.uniform(0, TAU)
        for k in range(5):
            th = spin + k * TAU / 5
            dx, dy = np.cos(th), np.sin(th) * tilt
            c.stamp(hx, hy, np.arctan2(dy, dx), 27 * max(np.hypot(dx, dy), 0.5), 24,
                    BUTTERCUP * r.uniform(0.88, 1.08), 'petal', z=0.6, bump=0.12, rough=0.22, grain=0.08,
                    base_dark=0.2)
        c.stamp(hx, hy - 5, np.pi / 2, 10, 10, srgb(0.65, 0.62, 0.12), 'ellipse', z=0.7, bump=0.15, rough=0.4)
    return _canopy_mat(c, SPRITE_RELIEF)


def torch(ctx, spec):
    """Torch: the post fills u 0.4375..0.5625, v 0..0.625 (a 2/16 wide, 10/16 tall stick, as the mesher
    maps it); its top 3/16 is a pitch-soaked wrap whose upper end glows. A flame sits above for sprites."""
    r = rng(spec.get('seed', 16))
    c = Canvas(wrap=None, grain=fbm(36, 20, 2.2, aniso=(1, 8)), rough=0.8)
    top = SIZE - TORCH_POST_V * SIZE
    c.stamp(SIZE / 2, SIZE + 4, UP, SIZE + 4 - top, TORCH_POST_PX, TORCH_WOOD, 'strip', z=0.5, bump=0.25,
            rough=0.8, grain=0.35)
    wraps = int(TORCH_HEAD_V * SIZE / TORCH_WRAP_PX)
    for k in range(wraps):
        c.stamp(SIZE / 2 - TORCH_POST_PX / 2, top + TORCH_WRAP_PX * (k + 0.5), r.normal(0, 0.08), TORCH_POST_PX,
                TORCH_WRAP_PX * 1.6, CHAR * r.uniform(0.7, 1.4), 'strip', z=0.6, bump=0.3, rough=0.9, grain=0.5)
    rows = np.arange(SIZE)[:, None]
    head = (rows >= top) * (c.alpha > 0.5)
    heat = smoothstep(0.3, 1.4, fbm(37, 28, 2.5)) * smoothstep(top + TORCH_HEAD_V * SIZE, top, rows) * head
    c.rgb = lerp(c.rgb, EMBER, np.clip(heat * 1.6, 0, 1))
    for length, width, color in FLAME:
        c.stamp(SIZE / 2, top + 6, UP, length, width, color, 'flame', z=0.9, bump=0.0, rough=1.0, grain=0.1)
    return _canopy_mat(c, SPRITE_RELIEF)


def grass_side(ctx, spec):
    """Side of a grass block on a cliff (top edge = block top): a turf of the lawn texture hanging a third
    to a half of the way down with a ragged edge, roots and stray blades below it, then dirt."""
    r = rng(spec.get('seed', 17))
    scale = spec.get('ground_repeat', 3)
    dirt = shrink_tile(ctx.get(spec['base']), scale)
    turf = shrink_tile(ctx.get(spec['turf']), scale)
    lo, hi = TURF_DEPTH
    across = fbm(39, 2, 3.0)[0]
    ragged = fbm(40, 24, 1.6)[0]
    depth = SIZE * (lo + (hi - lo) * smoothstep(-1.5, 1.5, across)) + TURF_RAGGED_PX * ragged
    rows = np.arange(SIZE, dtype=np.float32)[:, None]
    cover = smoothstep(depth + TURF_EDGE_PX, depth - TURF_EDGE_PX, rows)
    c = Canvas(wrap='x', grain=fbm(38, 40, 2.2, aniso=(1, 4)), rough=0.85)
    colors = _grass_colors(ctx, r, ROOT_BLADES)
    for k in range(ROOT_BLADES):
        x = r.uniform(0, SIZE)
        root = r.random() < 0.5
        color = ROOT_BROWN * r.uniform(0.6, 1.1) if root else colors[k] * r.uniform(0.6, 0.95)
        c.stamp(x, depth[int(x)] - 6, np.pi / 2 + r.normal(0, 0.35), r.uniform(10, 46 if root else 30),
                r.uniform(2, 4) if root else r.uniform(4, 8), color, 'blade', z=0.55 + 0.4 * r.random(),
                bump=0.12, rough=0.85, bend=r.normal(0, 0.2), grain=0.15)
    a = np.maximum(c.alpha, cover)
    shadow = np.roll(blur(a, 5, wrap=False), 6, axis=0)
    shadow[:6] = 1
    face = lerp(turf.albedo * TURF_SHADE, c.rgb, c.alpha)
    albedo = lerp(dirt.albedo * (1 - FRINGE_SHADOW * shadow)[..., None], face, a)
    height = lerp(dirt.height * 0.5, lerp(0.5 + 0.5 * turf.height, 0.5 + 0.5 * c.height, c.alpha), a)
    rough = lerp(dirt.rough, lerp(turf.rough, c.rough, c.alpha), a)
    ao = lerp(dirt.ao * (1 - 0.4 * shadow), lerp(turf.ao, np.ones_like(a), c.alpha), a)
    # Relief from the turf and blades alone: a height-derived normal would wrap the block top onto its bottom.
    normal = renormalize(lerp(dirt.normal, lerp(turf.normal, height_normal(c.height, FOLIAGE_RELIEF), c.alpha), a))
    return Mat(albedo, normal, ao, rough, height)
