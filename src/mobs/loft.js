// Smooth organic shapes for procedural animals: a loft sweeps an ellipse along a few key rings,
// smoothed in between (Catmull-Rom centres and radii, domed ends), each ring skinned to one or two
// bones; parts merge into one skinned geometry (one draw call).
import * as THREE from 'three';

const AROUND = 16;
const SUBDIVIDE = 4;
const TIP = 1e-4;
const VERTICAL = 0.9;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WORLD_FORWARD = new THREE.Vector3(0, 0, 1);

const tangent = new THREE.Vector3();
const side = new THREE.Vector3();
const up = new THREE.Vector3();
const normal = new THREE.Vector3();
const point = new THREE.Vector3();
const color = new THREE.Color();

const catmull = (p0, p1, p2, p3, t) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
};

// Skin weights of a key ring as a bone -> weight map.
function skinOf(ring) {
  const [other, w] = ring.blend ?? [ring.bone, 0];
  const m = new Map([[ring.bone, 1 - w]]);
  m.set(other, (m.get(other) ?? 0) + w);
  return m;
}

function mixSkin(a, b, t) {
  const m = new Map();
  for (const [bone, w] of a) m.set(bone, w * (1 - t));
  for (const [bone, w] of b) m.set(bone, (m.get(bone) ?? 0) + w * t);
  return [...m].sort((x, y) => y[1] - x[1]).slice(0, 4);
}

// Dense rings between the key rings. Next to a closed end the radius follows a quarter ellipse,
// so ends are domed rather than conical.
function smoothRings(rings) {
  const out = [];
  const key = rings.map((r) => ({ c: new THREE.Vector3(...r.at), rx: r.rx, ry: r.ry, skin: skinOf(r) }));
  const n = key.length;
  for (let i = 0; i < n - 1; i++) {
    const k0 = key[Math.max(i - 1, 0)];
    const k1 = key[i];
    const k2 = key[i + 1];
    const k3 = key[Math.min(i + 2, n - 1)];
    const steps = i === n - 2 ? SUBDIVIDE + 1 : SUBDIVIDE;
    for (let s = 0; s < steps; s++) {
      const t = s / SUBDIVIDE;
      const c = new THREE.Vector3(
        catmull(k0.c.x, k1.c.x, k2.c.x, k3.c.x, t),
        catmull(k0.c.y, k1.c.y, k2.c.y, k3.c.y, t),
        catmull(k0.c.z, k1.c.z, k2.c.z, k3.c.z, t),
      );
      let rx;
      let ry;
      if (k1.rx < TIP || k2.rx < TIP) {
        const open = k1.rx < TIP ? k2 : k1;
        const f = Math.sqrt(1 - (k1.rx < TIP ? 1 - t : t) ** 2);
        rx = open.rx * f;
        ry = open.ry * f;
      } else {
        rx = Math.max(TIP * 2, catmull(k0.rx, k1.rx, k2.rx, k3.rx, t));
        ry = Math.max(TIP * 2, catmull(k0.ry, k1.ry, k2.ry, k3.ry, t));
      }
      out.push({ c, rx, ry, skin: mixSkin(k1.skin, k2.skin, t) });
    }
  }
  return out;
}

/** Collects loft parts and builds one skinned BufferGeometry from them. */
export class LoftBuilder {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.color = [];
    this.skinIndex = [];
    this.skinWeight = [];
    this.index = [];
  }

  /**
   * rings: [{at: [x,y,z], rx, ry, bone, blend?: [otherBone, weight]}] key rings along the path; a ring
   * with rx 0 closes the shape there. opts.tint(pos, normal, t, out) writes each vertex's linear
   * colour into `out`, t = 0..1 along the path. opts.uvScale: metres of path per texture repeat.
   */
  loft(keyRings, { tint, uvScale = 0.25, aroundRepeat = 2 }) {
    const base = this.position.length / 3;
    const rings = smoothRings(keyRings);
    let total = 0;
    for (let i = 1; i < rings.length; i++) total += rings[i].c.distanceTo(rings[i - 1].c);
    // One reference axis per part keeps the ring frames from flipping along a bending path.
    const run = rings[rings.length - 1].c.clone().sub(rings[0].c).normalize();
    const ref = Math.abs(run.y) > VERTICAL ? WORLD_FORWARD : WORLD_UP;
    let travelled = 0;
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i];
      if (i) travelled += ring.c.distanceTo(rings[i - 1].c);
      tangent.copy(rings[Math.min(i + 1, rings.length - 1)].c).sub(rings[Math.max(i - 1, 0)].c).normalize();
      side.crossVectors(ref, tangent).normalize();
      up.crossVectors(tangent, side);
      const end = i === 0 || i === rings.length - 1;
      const tip = end && ring.rx < TIP * 3;
      const skin = ring.skin;
      for (let j = 0; j <= AROUND; j++) {
        const a = (j / AROUND) * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        point.copy(ring.c).addScaledVector(side, cos * ring.rx).addScaledVector(up, sin * ring.ry);
        if (tip) normal.copy(tangent).multiplyScalar(i === 0 ? -1 : 1);
        else normal.copy(side).multiplyScalar(cos / ring.rx).addScaledVector(up, sin / ring.ry).normalize();
        this.position.push(point.x, point.y, point.z);
        this.normal.push(normal.x, normal.y, normal.z);
        this.uv.push((j / AROUND) * aroundRepeat, travelled / uvScale);
        tint(point, normal, total ? travelled / total : 0, color);
        this.color.push(color.r, color.g, color.b);
        for (let k = 0; k < 4; k++) {
          this.skinIndex.push(skin[k]?.[0] ?? 0);
          this.skinWeight.push(skin[k]?.[1] ?? 0);
        }
      }
    }
    const row = AROUND + 1;
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < AROUND; j++) {
        const a = base + i * row + j;
        const b = a + row;
        this.index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  /** A small ellipsoid (eyes, nose) of one linear colour, skinned to one bone. */
  blob(at, radii, bone, tint) {
    const [x, y, z] = at;
    const [sx, sy, sz] = radii;
    this.loft(
      [
        { at: [x, y, z - sz], rx: 0, ry: 0, bone },
        { at: [x, y, z], rx: sx, ry: sy, bone },
        { at: [x, y, z + sz], rx: 0, ry: 0, bone },
      ],
      { tint: (p, n, t, out) => out.copy(tint), uvScale: 1 },
    );
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinWeight, 4));
    g.setIndex(this.index);
    return g;
  }
}
