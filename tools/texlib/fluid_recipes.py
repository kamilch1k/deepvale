"""Water, lava, ice and glass layers."""
import numpy as np

from .core import SIZE, Mat, fbm, lerp, rng, smoothstep, srgb, voronoi
from .rock_recipes import heat_color

WATER_DEEP = srgb(0.05, 0.16, 0.18)
WATER_CREST = srgb(0.09, 0.22, 0.23)
WATER_RELIEF = 6.0
LAVA_CRUST = srgb(0.07, 0.06, 0.06)
LAVA_RELIEF = 12.0
ICE_DEEP = srgb(0.50, 0.68, 0.80)
ICE_CLOUD = srgb(0.78, 0.88, 0.94)
ICE_CRACK = srgb(0.92, 0.96, 1.0)
ICE_RELIEF = 4.0
GLASS_FRAME_PX = 22
GLASS_FRAME = srgb(0.52, 0.55, 0.53)
GLASS_TINT = srgb(0.72, 0.84, 0.84)
GLASS_PANE_ALPHA = 0.10
GLASS_STREAK_ALPHA = 0.2


def _unit(a):
    return (a - a.min()) / (a.max() - a.min())


def water(ctx, spec):
    """Wind ripples over longer swell; the water material mostly uses the normal."""
    seed = spec.get('seed', 51)
    h = _unit(0.6 * fbm(seed, 3, 3.0) + 0.4 * fbm(seed + 1, 8, 2.5, aniso=(1, 2.5)))
    albedo = lerp(WATER_DEEP, WATER_CREST, h[..., None])
    return Mat.from_height(albedo, h, 0.04, WATER_RELIEF, ao=np.ones_like(h))


def lava(ctx, spec):
    """Cooling crust plates split by white-hot cracks, with open molten pools."""
    seed = spec.get('seed', 52)
    f1, f2, cell = voronoi(seed, 70)
    crack = smoothstep(5.0, 0.5, f2 - f1 + 2.5 * fbm(seed + 1, 20))
    pool = smoothstep(0.2, 1.1, fbm(seed + 2, 3))
    plate_heat = rng(seed).uniform(0.0, 0.3, 70)[cell]
    heat = np.clip(np.maximum(crack * 0.95, pool * 0.85) + plate_heat * (1 - crack) + 0.1 * fbm(seed + 3, 30), 0, 1)
    crust = LAVA_CRUST * (0.7 + 0.3 * fbm(seed + 4, 40))[..., None]
    albedo = lerp(crust, heat_color(heat), smoothstep(0.15, 0.45, heat))
    height = np.clip(1 - 0.8 * heat + 0.08 * fbm(seed + 5, 30), 0, 1)
    return Mat.from_height(albedo, height, lerp(0.85, 0.35, heat), LAVA_RELIEF)


def ice(ctx, spec):
    """Clear blue ice: cloudy depth, white fracture planes, trapped bubbles, frosted patches."""
    seed = spec.get('seed', 53)
    r = rng(seed)
    cloud = smoothstep(-1.0, 1.5, fbm(seed, 3, 2.2))
    f1, f2, _ = voronoi(seed + 1, 22)
    crack = smoothstep(1.6, 0.3, f2 - f1) * smoothstep(-0.3, 0.5, fbm(seed + 2, 4))
    b1, _, bcell = voronoi(seed + 3, 500)
    radius = r.uniform(0.6, 2.6, 500)[bcell] * (r.random(500) < 0.4)[bcell]
    bubble = smoothstep(radius, radius - 1.0, b1)
    frost = smoothstep(0.6, 1.6, fbm(seed + 4, 6))
    albedo = lerp(ICE_DEEP, ICE_CLOUD, (cloud * 0.7 + frost * 0.3)[..., None])
    albedo = lerp(albedo, ICE_CRACK, np.maximum(crack * 0.6, bubble * 0.8)[..., None])
    height = np.clip(0.7 - 0.4 * crack + 0.1 * frost + 0.05 * fbm(seed + 5, 60), 0, 1)
    return Mat.from_height(albedo, height, lerp(0.06, 0.4, frost), ICE_RELIEF)


def glass(ctx, spec):
    """Thin light frame round a nearly clear pane with faint drip streaks. Pane alpha is far below the
    0.5 cutout threshold, so with alpha test only the frame renders; a blended pass would show the pane."""
    seed = spec.get('seed', 54)
    idx = np.minimum(np.arange(SIZE) + 0.5, SIZE - 0.5 - np.arange(SIZE))
    edge = np.minimum(idx[None, :], idx[:, None])
    frame = smoothstep(GLASS_FRAME_PX + 0.5, GLASS_FRAME_PX - 0.5, edge)
    bevel = smoothstep(0, GLASS_FRAME_PX, edge) * frame
    streak = smoothstep(1.0, 2.6, fbm(seed, 6, 2.5, aniso=(1, 6)))
    grime = smoothstep(0.75, 1.0, (np.arange(SIZE) / SIZE)[:, None]) * np.ones((1, SIZE))
    alpha = np.clip(GLASS_PANE_ALPHA + GLASS_STREAK_ALPHA * np.maximum(streak, grime * 0.6), 0, 1)
    alpha = np.maximum(alpha, frame)
    albedo = lerp(GLASS_TINT * np.ones((SIZE, SIZE, 1)), GLASS_FRAME * (0.85 + 0.15 * fbm(seed + 1, 30))[..., None],
                  frame[..., None])
    height = np.clip(0.4 + 0.02 * fbm(seed + 2, 2) + 0.6 * bevel, 0, 1)
    return Mat.from_height(albedo, height, lerp(0.05, 0.5, frame), 8.0, ao=np.ones_like(height), alpha=alpha)
