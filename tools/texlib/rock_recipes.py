"""Layers derived from stone: moss overgrowth, ores with embedded minerals, the forge front."""
import numpy as np

from .core import (SIZE, Mat, blur, combine_normals, fbm, height_normal, lerp, renormalize, rng,
                   smoothstep, srgb, voronoi)

MOSS_DARK = srgb(0.14, 0.20, 0.06)
MOSS_LIGHT = srgb(0.33, 0.40, 0.12)
MOSS_RELIEF = 0.15
MOSS_PAD_RELIEF = 10.0
ORE_RELIEF = 9.0
ORE_GRAIN_GAP = 1.5          # px of host rock left between neighbouring grains
ORES = {
    # color, roughness, Voronoi grains per face, share of the face in clusters, facet tilt (glassy minerals
    # catch light as flat facets), halo stained into the host rock around each cluster
    'coal': dict(color=srgb(0.075, 0.072, 0.07), rough=0.35, cells=1400, cover=0.16, facet=0.5,
                 halo=srgb(0.2, 0.19, 0.18), seams=True),
    'iron': dict(color=srgb(0.60, 0.40, 0.30), rough=0.75, cells=420, cover=0.26, facet=0.25,
                 halo=srgb(0.55, 0.30, 0.15)),
    'gold': dict(color=srgb(0.98, 0.74, 0.20), rough=0.2, cells=900, cover=0.16, facet=0.45,
                 halo=srgb(0.82, 0.80, 0.74)),
    'gem': dict(color=srgb(0.22, 0.55, 0.98), rough=0.08, cells=300, cover=0.17, facet=0.85,
                halo=srgb(0.72, 0.80, 0.88)),
}
ORE_CLUSTER_FREQ = 3
SEAM_FREQ = 2
SEAM_CRACK_PULL = 1.2
ORE_CLUSTER_EDGE = 0.25
ORE_WARP_PX = 6
HALO_SIGMA = 9
HALO_STRENGTH = 0.55
FORGE_HALF_WIDTH = 0.24
FORGE_ARCH_Y = 0.48
FORGE_FLOOR_Y = 0.86
FORGE_RIM = 0.022
SOOT = srgb(0.04, 0.035, 0.03)
IRON = srgb(0.13, 0.13, 0.14)
HEAT_RAMP = [(0.0, srgb(0.04, 0.03, 0.03)), (0.35, srgb(0.45, 0.06, 0.02)), (0.65, srgb(1.0, 0.42, 0.07)),
             (1.0, srgb(1.0, 0.86, 0.45))]


def heat_color(heat):
    """Black body-ish ramp shared by embers, coals and lava (0 cold crust .. 1 white-hot)."""
    out = np.zeros(heat.shape + (3,), np.float32)
    for (h0, c0), (h1, c1) in zip(HEAT_RAMP, HEAT_RAMP[1:]):
        t = np.clip((heat - h0) / (h1 - h0), 0, 1)
        out = np.where((heat >= h0)[..., None], lerp(c0, c1, t[..., None]), out)
    return out


def moss(ctx, spec):
    """Cushion moss settling in the joints and on the upper faces of a masonry layer."""
    base = ctx.get(spec['base']).copy()
    seed = spec.get('seed', 21)
    cushion = smoothstep(-1.8, 1.8, fbm(seed + 2, 24, 3.2))
    moss_albedo = lerp(MOSS_DARK, MOSS_LIGHT, cushion) * (1 + 0.15 * fbm(seed + 3, 90, 2.2))[..., None]
    rows = np.linspace(0.5, -0.5, SIZE)[:, None]
    grow = 0.55 * fbm(seed, 3) + 1.6 * (0.5 - blur(base.height, 3)) + 0.4 * rows + 0.3 * fbm(seed + 1, 16)
    threshold = spec.get('threshold', 0.1)
    cover = smoothstep(threshold, threshold + 0.35, grow)
    out = base
    out.albedo = lerp(base.albedo, moss_albedo, cover)
    out.rough = lerp(base.rough, 0.9, cover)
    out.height = np.clip(base.height + cover * MOSS_RELIEF * (0.5 + cushion), 0, 1)
    out.normal = renormalize(lerp(base.normal, height_normal(cushion, MOSS_PAD_RELIEF), cover))
    out.ao = base.ao * (1 - 0.15 * cover * (1 - cushion))
    return out


def ore(ctx, spec):
    """Host stone with clusters of mineral grains, big enough to spot from a few blocks away."""
    o = ORES[spec['mineral']]
    base = ctx.get(spec['base']).copy()
    seed = spec.get('seed', 31)
    r = rng(seed)
    f1, f2, cell = voronoi(seed, o['cells'], warp=ORE_WARP_PX)
    field = fbm(seed + 1, ORE_CLUSTER_FREQ, 3.5)
    if o.get('seams'):
        # Coal fills thin seams that follow the host rock's cracks (its low ground), not round blobs.
        field = -np.abs(fbm(seed + 4, SEAM_FREQ, 3.0)) + SEAM_CRACK_PULL * (0.5 - blur(base.height, 2))
    edge = np.percentile(field, 100 * (1 - o['cover']))
    cluster = smoothstep(edge, edge + ORE_CLUSTER_EDGE, field)
    # Whole grains: a cell is mineral when most of it lies inside a cluster.
    in_cluster = np.bincount(cell.ravel(), cluster.ravel(), o['cells']) / np.maximum(
        np.bincount(cell.ravel(), minlength=o['cells']), 1)
    grain = smoothstep(ORE_GRAIN_GAP, ORE_GRAIN_GAP + 1.5, f2 - f1) * (in_cluster > 0.5)[cell]
    jitter = r.uniform(0.75, 1.2, o['cells'])[cell]
    texture = (0.7 + 0.5 * base.height) * (1 + 0.12 * fbm(seed + 3, 60, 2.2))
    color = o['color'] * (jitter * texture)[..., None]
    if spec['mineral'] == 'gem':
        depth = np.clip(f1 / np.maximum(f2, 1e-3), 0, 1)
        color = lerp(color * 0.45, srgb(0.70, 0.92, 1.0), (1 - depth) ** 3)
    halo = np.clip(blur(grain, HALO_SIGMA) * 2, 0, 1) * HALO_STRENGTH * (1 - grain)
    albedo = lerp(base.albedo, o['halo'], halo)
    albedo = lerp(albedo, color, grain)
    tilt = r.uniform(-1, 1, (o['cells'], 2)) * o['facet']
    facet = renormalize(np.dstack([tilt[cell][..., 0], tilt[cell][..., 1], np.ones(cell.shape)]))
    bevel = smoothstep(0, 6, f2 - f1)
    height = lerp(base.height, 0.65 + 0.3 * bevel, grain)
    normal = lerp(base.normal, combine_normals(facet, height_normal(bevel, ORE_RELIEF * 0.1)), grain)
    return Mat(albedo, renormalize(normal), base.ao * (1 - 0.25 * halo), lerp(base.rough, o['rough'], grain),
               height)


def _forge_opening():
    v, u = (np.mgrid[0:SIZE, 0:SIZE] + 0.5) / SIZE
    du = np.abs(u - 0.5)
    arch = np.hypot(u - 0.5, v - FORGE_ARCH_Y) - FORGE_HALF_WIDTH
    box = np.maximum(du - FORGE_HALF_WIDTH, v - FORGE_FLOOR_Y)
    return u, v, np.where(v < FORGE_ARCH_Y, arch, box)


def forge_front(ctx, spec):
    """Masonry face with an arched firebox: iron rim, sooted surround, glowing coal bed inside."""
    base = ctx.get(spec['base']).copy()
    seed = spec.get('seed', 41)
    u, v, d = _forge_opening()
    inside = smoothstep(0.003, -0.003, d)
    rim = smoothstep(FORGE_RIM, FORGE_RIM * 0.6, np.abs(d + FORGE_RIM * 0.5)) * (v < FORGE_FLOOR_Y + FORGE_RIM)
    soot = smoothstep(0.14, 0.0, d) * (1 - inside) * smoothstep(0.9, 0.3, v) * (0.7 + 0.3 * fbm(seed, 6))
    glow = smoothstep(0.5, FORGE_FLOOR_Y, v)
    f1, f2, cell = voronoi(seed, 260)
    lumps = smoothstep(0.62, 0.74, v) * inside
    crack = smoothstep(3.0, 0.5, f2 - f1)
    lump_heat = rng(seed).uniform(0.0, 0.55, 260)[cell]
    heat = np.clip(lump_heat * lumps + crack * lumps * 0.9 + glow * 0.35 * inside, 0, 1)
    interior = lerp(SOOT * (0.6 + 0.4 * fbm(seed + 1, 10))[..., None] * np.ones(3), heat_color(heat),
                    smoothstep(0.05, 0.4, heat))
    albedo = base.albedo * (1 - 0.75 * np.clip(soot, 0, 1))[..., None]
    albedo = lerp(albedo, interior, inside)
    albedo = lerp(albedo, IRON * (0.8 + 0.2 * fbm(seed + 2, 30))[..., None], rim)
    height = lerp(base.height * 0.8 + 0.2, 0.05 + 0.2 * lumps * (1 - crack), inside)
    height = lerp(height, np.full_like(height, 1.0), rim)
    rough = lerp(lerp(base.rough, 0.95, inside), 0.5, rim)
    ao = lerp(base.ao, 0.35 + 0.65 * heat, inside)
    normal = lerp(base.normal, height_normal(height, 10), np.maximum(inside, rim))
    return Mat(albedo, renormalize(normal), ao, rough, height)
