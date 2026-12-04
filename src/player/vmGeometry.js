// Geometry builders for the hands and held things: smooth swept tubes (fingers, sleeves, hafts, limbs),
// lofted blades and heads, and knapped (chipped) stone. UVs are in metres (u around, v along), so a
// material's texture repeat sets its real-world scale.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hashInt } from '../core/rng.js';

const UP = new THREE.Vector3(0, 1, 0);
const ALT_UP = new THREE.Vector3(0, 0, 1);
const CAP_RINGS = 4;

const t1 = new THREE.Vector3();
const n1 = new THREE.Vector3();
const b1 = new THREE.Vector3();
const p1 = new THREE.Vector3();
const axis = new THREE.Vector3();

// Superellipse section: exponent 1 is an ellipse, below 1 squarer (palms, grips, forged bars).
function sectionPoint(a, rx, ry, square) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [Math.sign(c) * Math.abs(c) ** square * rx, Math.sign(s) * Math.abs(s) ** square * ry];
}

function frame(curve, t, up) {
  curve.getTangentAt(t, t1);
  const hint = Math.abs(t1.dot(up)) > 0.98 ? (up === UP ? ALT_UP : UP) : up;
  n1.crossVectors(hint, t1).normalize();
  b1.crossVectors(t1, n1);
}

/**
 * A tube swept along `curve` (a THREE.Curve). radius(t) -> number or [rx, ry] (rx along the frame
 * normal = up x tangent, ry along the binormal). Options: segments, radial, up (frame hint), square
 * (section exponent), displace(t, angle) -> extra radius, caps (round the ends).
 */
export function sweep(curve, radius, opts = {}) {
  const { segments = 24, radial = 16, up = UP, square = 1, displace = null, caps = false } = opts;
  const length = curve.getLength();
  const radii = (t) => {
    const r = radius(t);
    return Array.isArray(r) ? r : [r, r];
  };
  const rings = [];
  const addRing = (t, scale, push) => {
    frame(curve, t, up);
    const [rx, ry] = radii(t);
    rings.push({
      p: curve.getPointAt(t, new THREE.Vector3()).addScaledVector(t1, push),
      n: n1.clone(),
      b: b1.clone(),
      rx: rx * scale,
      ry: ry * scale,
      v: t * length + push,
      t,
    });
  };
  // Round end caps: rings shrinking on a quarter circle past each end.
  const capAngles = Array.from({ length: CAP_RINGS }, (_, i) => ((CAP_RINGS - i) / CAP_RINGS) * (Math.PI / 2));
  if (caps) {
    const r = Math.max(...radii(0));
    for (const a of capAngles) addRing(0, Math.cos(a), -Math.sin(a) * r);
  }
  for (let i = 0; i <= segments; i++) addRing(i / segments, 1, 0);
  if (caps) {
    const r = Math.max(...radii(1));
    for (const a of [...capAngles].reverse()) addRing(1, Math.cos(a), Math.sin(a) * r);
  }

  const pos = [];
  const uv = [];
  const index = [];
  for (const ring of rings) {
    let around = 0;
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const [x, y] = sectionPoint(a, ring.rx, ring.ry, square);
      const grow = displace && ring.rx > 0 ? 1 + displace(ring.t, a) / ring.rx : 1;
      p1.copy(ring.p).addScaledVector(ring.n, x * grow).addScaledVector(ring.b, y * grow);
      const k = pos.length;
      if (j > 0) around += Math.hypot(p1.x - pos[k - 3], p1.y - pos[k - 2], p1.z - pos[k - 1]);
      pos.push(p1.x, p1.y, p1.z);
      uv.push(around, ring.v);
    }
  }
  const row = radial + 1;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * row + j;
      index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

// A straight or curved path through points (Catmull-Rom).
export const path = (...points) => new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));

/**
 * A closed solid lofted through `stations` ({p: [x, y, z], w, h}) along one axis: each station is the
 * polygon from section(station) -> [[u, v]...] (u along axisU scaled by w, v along axisV scaled by h).
 * The ends are capped. Flat shaded: blades and heads read by their bevels.
 */
export function loft(stations, section, axisU, axisV) {
  const u = new THREE.Vector3(...axisU);
  const v = new THREE.Vector3(...axisV);
  axis.crossVectors(u, v);
  const rings = stations.map((st) => section(st).map(([su, sv]) =>
    new THREE.Vector3(...st.p).addScaledVector(u, su * st.w).addScaledVector(v, sv * st.h)));
  const n = rings[0].length;
  const pos = [];
  const uv = [];
  const tri = (a, b, c) => {
    for (const q of [a, b, c]) {
      pos.push(q.x, q.y, q.z);
      uv.push(q.dot(u) + q.dot(v) * 0.5, q.dot(axis));
    }
  };
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < n; j++) {
      const a = rings[i][j];
      const b = rings[i][(j + 1) % n];
      const c = rings[i + 1][j];
      const d = rings[i + 1][(j + 1) % n];
      tri(a, c, b);
      tri(b, c, d);
    }
  }
  for (const [ring, flip] of [[rings[0], true], [rings[rings.length - 1], false]]) {
    const centre = ring.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(n);
    for (let j = 0; j < n; j++) {
      const a = ring[j];
      const b = ring[(j + 1) % n];
      if (flip) tri(centre, b, a);
      else tri(centre, a, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

// Knaps a shape: every vertex moves by a hash of its rest position (so shared corners stay joined),
// then faces are split and flat shaded into conchoidal facets.
export function chipped(geometry, amount, seed) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = g.attributes.position;
  const q = 1e4;
  for (let i = 0; i < p.count; i++) {
    const h = hashInt(Math.round(p.getX(i) * q), Math.round(p.getY(i) * q), Math.round(p.getZ(i) * q), seed);
    const k = ((h & 0xffff) / 0xffff - 0.5) * 2 * amount;
    const j = (((h >>> 16) & 0xffff) / 0xffff - 0.5) * 2 * amount;
    p.setXYZ(i, p.getX(i) + k, p.getY(i) + j, p.getZ(i) + (k - j) * 0.5);
  }
  g.computeVertexNormals();
  return g;
}

// Merges geometries that share one material into one (fewer draw calls per held model).
export function merge(geometries) {
  return mergeGeometries(geometries.map((g) => (g.index ? g.toNonIndexed() : g)));
}
