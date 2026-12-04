// Ray against an upright capsule (a mob's body): pure math, shared by the manager's hitScan and tests.

// Distance along a unit ray to a sphere, or Infinity.
function raySphere(o, d, cx, cy, cz, r) {
  const ox = o.x - cx;
  const oy = o.y - cy;
  const oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  if (c <= 0) return 0;
  const disc = b * b - c;
  if (b > 0 || disc < 0) return Infinity;
  return -b - Math.sqrt(disc);
}

/**
 * Distance along the unit ray (o, d) to the capsule whose axis runs straight up from (x, y0, z) to
 * (x, y1, z) with radius r, or Infinity on a miss. A ray starting inside returns 0.
 */
export function rayCapsule(o, d, x, y0, y1, z, r) {
  const ox = o.x - x;
  const oz = o.z - z;
  const a = d.x * d.x + d.z * d.z;
  const b = ox * d.x + oz * d.z;
  const c = ox * ox + oz * oz - r * r;
  let best = Infinity;
  if (a > 1e-9) {
    const disc = b * b - a * c;
    if (disc >= 0) {
      const t = Math.max(0, (-b - Math.sqrt(disc)) / a);
      const y = o.y + d.y * t;
      const exit = (-b + Math.sqrt(disc)) / a;
      if (exit >= 0 && y >= y0 && y <= y1) best = t;
    }
  }
  if (best === Infinity) {
    best = Math.min(raySphere(o, d, x, y0, z, r), raySphere(o, d, x, y1, z, r));
  }
  return best;
}

/** The capsule of a contract mob: feet at position, spheres of `radius` at both ends of `height`. */
export function rayMob(o, d, mob) {
  const r = mob.radius;
  const p = mob.position;
  const y0 = p.y + r;
  const y1 = Math.max(y0, p.y + mob.height - r);
  return rayCapsule(o, d, p.x, y0, y1, p.z, r);
}
