// Lofted tubes for the dragon: cross-section rings swept along a path, each ring with linear-blend
// skin weights, so one smooth surface bends with a bone chain.
import * as THREE from 'three';

export const MAX_INFLUENCES = 4;
const UP = new THREE.Vector3(0, 1, 0);

export const ellipse = (hw, hh) => (theta) => [Math.cos(theta) * hw, Math.sin(theta) * hh];

// A ring: { center: Vector3, shape(theta) -> [side, up] offsets, v: texture v, skin: [[bone, weight], ...] }.
// u runs 0..1 around the ring starting at the top (theta = pi/2), so the seam lies along the back.
function buildLoft(rings, segments, reference, innerArc) {
  const count = rings.length * (segments + 1);
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const skinIndex = new Uint16Array(count * MAX_INFLUENCES);
  const skinWeight = new Float32Array(count * MAX_INFLUENCES);
  const tangent = new THREE.Vector3();
  const up = new THREE.Vector3();
  const side = new THREE.Vector3();

  rings.forEach((ring, i) => {
    const prev = rings[Math.max(0, i - 1)].center;
    const next = rings[Math.min(rings.length - 1, i + 1)].center;
    tangent.subVectors(next, prev).normalize();
    up.copy(reference).addScaledVector(tangent, -reference.dot(tangent)).normalize();
    side.crossVectors(up, tangent);
    for (let j = 0; j <= segments; j++) {
      const u = j / segments;
      const [sx, sy] = ring.shape(Math.PI / 2 - u * Math.PI * 2);
      const k = i * (segments + 1) + j;
      position[k * 3] = ring.center.x + side.x * sx + up.x * sy;
      position[k * 3 + 1] = ring.center.y + side.y * sx + up.y * sy;
      position[k * 3 + 2] = ring.center.z + side.z * sx + up.z * sy;
      uv[k * 2] = u;
      uv[k * 2 + 1] = ring.v;
      writeSkin(skinIndex, skinWeight, k, ring.skin);
    }
  });

  const outer = [];
  const inner = [];
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * (segments + 1) + j;
      const b = a + segments + 1;
      const mid = (j + 0.5) / segments;
      const target = innerArc && mid > innerArc[0] && mid < innerArc[1] ? inner : outer;
      target.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, MAX_INFLUENCES));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, MAX_INFLUENCES));
  geometry.setIndex([...outer, ...inner]);
  geometry.computeVertexNormals();
  weldSeam(geometry, rings.length, segments);
  return { geometry, outer, inner };
}

export function loftGeometry(rings, segments, { reference = UP } = {}) {
  return buildLoft(rings, segments, reference, null).geometry;
}

// Same loft, its faces split in two geometries (each with its own copy of the vertices): the arc
// [u0, u1] (a mouth lining) and the rest. Normals come from the whole tube, so the split shows no crease.
export function loftSplit(rings, segments, innerArc, { reference = UP } = {}) {
  const { geometry, outer, inner } = buildLoft(rings, segments, reference, innerArc);
  const lining = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) lining.setAttribute(name, attribute.clone());
  lining.setIndex(inner);
  geometry.setIndex(outer);
  return { outer: geometry, inner: lining };
}

// The first and last column of every ring share a position; give them one averaged normal.
function weldSeam(geometry, ringCount, segments) {
  const n = geometry.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < ringCount; i++) {
    const a = i * (segments + 1);
    const b = a + segments;
    v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, v.x, v.y, v.z);
    n.setXYZ(b, v.x, v.y, v.z);
  }
}

export function writeSkin(indices, weights, k, skin) {
  const top = [...skin].sort((a, b) => b[1] - a[1]).slice(0, MAX_INFLUENCES);
  const total = top.reduce((sum, [, w]) => sum + w, 0);
  for (let slot = 0; slot < MAX_INFLUENCES; slot++) {
    indices[k * MAX_INFLUENCES + slot] = top[slot]?.[0] ?? 0;
    weights[k * MAX_INFLUENCES + slot] = top[slot] ? top[slot][1] / total : 0;
  }
}

// Merge bone weight lists [[bone, w], ...] each scaled by its factor, summing weights per bone.
export function blendSkin(parts) {
  const sums = new Map();
  for (const [skin, f] of parts) {
    for (const [bone, w] of skin) sums.set(bone, (sums.get(bone) ?? 0) + w * f);
  }
  return [...sums].filter(([, w]) => w > 1e-4);
}

// Weights at fraction f of segment seg of a chain whose segments are owned by owners[seg]:
// near a joint the ring is shared half and half between the two owners meeting there.
export function chainSkin(owners, seg, f, blend = 0.25) {
  const own = owners[seg];
  if (f < blend && seg > 0 && owners[seg - 1] !== own) {
    const w = 0.5 + 0.5 * (f / blend);
    return [[own, w], [owners[seg - 1], 1 - w]];
  }
  if (f > 1 - blend && seg < owners.length - 1 && owners[seg + 1] !== own) {
    const w = 0.5 + 0.5 * ((1 - f) / blend);
    return [[own, w], [owners[seg + 1], 1 - w]];
  }
  return [[own, 1]];
}

// Rings along a polyline of joints { pos, bone } (bone owns the segment that starts at its joint),
// radius interpolated per joint: limbs, wing bones and horns.
export function polylineRings(joints, radii, steps, { vScale = 1, shape = ellipse } = {}) {
  const owners = joints.slice(0, -1).map((j) => j.bone);
  const rings = [];
  let v = 0;
  for (let s = 0; s < joints.length - 1; s++) {
    const a = joints[s].pos;
    const b = joints[s + 1].pos;
    const len = a.distanceTo(b);
    for (let k = s > 0 ? 1 : 0; k < steps; k++) {
      const f = k / (steps - 1);
      const r = THREE.MathUtils.lerp(radii[s], radii[s + 1], f);
      rings.push({
        center: new THREE.Vector3().lerpVectors(a, b, f),
        shape: shape(r, r),
        v: v + f * len * vScale,
        skin: chainSkin(owners, s, f),
      });
    }
    v += len * vScale;
  }
  return rings;
}
