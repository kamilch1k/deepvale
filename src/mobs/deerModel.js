// A procedural red-brown deer: smooth lofted body parts on a 17-bone skeleton, one skinned mesh
// with a fur material (hair-stroke albedo and normal maps, sheen). Faces +z, hooves at y = 0.
// Bucks carry antlers. Proportions follow a roe / white-tailed deer: withers about 1 m.
import * as THREE from 'three';
import { LoftBuilder } from './loft.js';
import { furTextures } from './furTexture.js';

export const BONE = {
  ROOT: 0, NECK: 1, NECK2: 2, HEAD: 3, TAIL: 4,
  FL: 5, FR: 8, HL: 11, HR: 14,
};
// Each leg is three bones in a row: upper, lower (knee or hock), foot (fetlock).
export const LEGS = [BONE.FL, BONE.FR, BONE.HL, BONE.HR];

const BONE_AT = [
  [-1, [0, 0.9, 0]],
  [BONE.ROOT, [0, 1.0, 0.44]],
  [BONE.NECK, [0, 1.24, 0.6]],
  [BONE.NECK2, [0, 1.52, 0.78]],
  [BONE.ROOT, [0, 1.0, -0.58]],
];
const LEG_X = 0.12;
const FRONT_LEG = [[0.86, 0.38], [0.44, 0.4], [0.13, 0.4]];
const HIND_LEG = [[0.9, -0.36], [0.44, -0.5], [0.13, -0.445]];

const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const COAT = srgb(0.46, 0.33, 0.22);
const COAT_DARK = srgb(0.3, 0.22, 0.15);
const BELLY = srgb(0.86, 0.82, 0.74);
const LEG_LOW = srgb(0.36, 0.29, 0.22);
const HOOF = srgb(0.07, 0.06, 0.05);
const NOSE = srgb(0.05, 0.045, 0.04);
const EYE = srgb(0.02, 0.016, 0.012);
const EAR_INNER = srgb(0.72, 0.62, 0.52);
const ANTLER = srgb(0.46, 0.39, 0.3);
const ANTLER_TIP = srgb(0.8, 0.74, 0.64);
const HOOF_TOP = 0.055;

const FUR = {
  roughness: 0.82,
  normalScale: 0.8,
  sheen: 0.6,
  sheenRoughness: 0.55,
  sheenColor: srgb(0.62, 0.5, 0.38),
};
const BOUNDS_INFLATE = 1.5;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// [z, y, rx, ry] from rump to brisket.
const TORSO = [
  [-0.64, 0.96, 0, 0], [-0.6, 0.95, 0.1, 0.13], [-0.5, 0.92, 0.16, 0.2], [-0.32, 0.89, 0.17, 0.22],
  [-0.08, 0.87, 0.18, 0.22], [0.15, 0.88, 0.18, 0.24], [0.36, 0.92, 0.16, 0.23], [0.5, 0.95, 0.12, 0.18],
  [0.58, 0.97, 0, 0],
];

function torsoTint(p, n, t, out) {
  out.copy(COAT).lerp(COAT_DARK, smooth(0.6, 0.95, n.y));
  out.lerp(BELLY, smooth(-0.3, -0.65, n.y));
  // White rump patch around the tail.
  out.lerp(BELLY, smooth(-0.5, -0.6, p.z) * smooth(-0.2, -0.6, n.z) * 0.9);
}

function torso(b) {
  b.loft(TORSO.map(([z, y, rx, ry]) => ({ at: [0, y, z], rx, ry, bone: BONE.ROOT })), { tint: torsoTint, uvScale: 0.3, aroundRepeat: 3 });
}

function legTint(p, n, t, out) {
  out.copy(COAT).lerp(LEG_LOW, smooth(0.25, 0.6, t));
  // Inner legs are pale.
  const inward = -Math.sign(p.x) * n.x;
  out.lerp(BELLY, smooth(0.3, 0.8, inward) * 0.6);
  if (p.y < HOOF_TOP) out.copy(HOOF);
}

// [x offset, y, z, rx, ry, segment (0 upper, 1 lower, 2 foot), segment across the joint, its weight]
const FRONT_RINGS = [
  [0, 0.94, 0.38, 0.05, 0.1, 0], [0, 0.8, 0.39, 0.05, 0.08, 0], [0, 0.62, 0.4, 0.04, 0.052, 0],
  [0, 0.47, 0.4, 0.033, 0.037, 0, 1, 0.3], [0, 0.42, 0.4, 0.034, 0.036, 1, 0, 0.3], [0, 0.3, 0.4, 0.022, 0.025, 1],
  [0, 0.16, 0.4, 0.022, 0.025, 1, 2, 0.3], [0, 0.11, 0.405, 0.024, 0.027, 2], [0, 0.05, 0.425, 0.022, 0.03, 2],
  [0, 0.005, 0.44, 0.022, 0.03, 2], [0, 0, 0.44, 0, 0, 2],
];
const HIND_RINGS = [
  [-0.02, 0.98, -0.38, 0.07, 0.14, 0], [-0.01, 0.82, -0.4, 0.07, 0.13, 0], [0, 0.64, -0.44, 0.055, 0.085, 0],
  [0, 0.5, -0.49, 0.035, 0.05, 0, 1, 0.3], [0, 0.44, -0.51, 0.03, 0.045, 1, 0, 0.3], [0, 0.32, -0.48, 0.022, 0.028, 1],
  [0, 0.17, -0.45, 0.022, 0.026, 1, 2, 0.3], [0, 0.11, -0.44, 0.024, 0.027, 2], [0, 0.05, -0.425, 0.022, 0.03, 2],
  [0, 0.005, -0.41, 0.022, 0.03, 2], [0, 0, -0.41, 0, 0, 2],
];

function leg(b, rings, first, side) {
  b.loft(rings.map(([dx, y, z, rx, ry, seg, across, w]) => ({
    at: [side * (LEG_X + dx), y, z],
    rx,
    ry,
    bone: first + seg,
    blend: w ? [first + across, w] : undefined,
  })), { tint: legTint, uvScale: 0.25 });
}

function neckTint(p, n, t, out) {
  out.copy(COAT).lerp(COAT_DARK, smooth(0.5, 0.9, n.y) * 0.6);
  // Pale throat patch under the jaw.
  out.lerp(BELLY, smooth(0.6, 0.95, t) * smooth(0.4, 0.8, n.z * 0.85 - n.y * 0.5) * 0.8);
}

function neck(b) {
  const rings = [
    [0.9, 0.3, 0.11, 0.16, BONE.NECK, [BONE.ROOT, 0.7]], [1.06, 0.46, 0.09, 0.125, BONE.NECK, [BONE.ROOT, 0.3]],
    [1.22, 0.58, 0.072, 0.09, BONE.NECK2, [BONE.NECK, 0.4]], [1.38, 0.68, 0.062, 0.075, BONE.NECK2],
    [1.5, 0.75, 0.056, 0.07, BONE.NECK2, [BONE.HEAD, 0.5]], [1.56, 0.76, 0, 0, BONE.HEAD],
  ];
  b.loft(rings.map(([y, z, rx, ry, bone, blend]) => ({ at: [0, y, z], rx, ry, bone, blend })), { tint: neckTint, uvScale: 0.25 });
}

function headTint(p, n, t, out) {
  out.copy(COAT).lerp(COAT_DARK, smooth(0.6, 0.95, n.y) * 0.5);
  out.lerp(BELLY, smooth(0.62, 0.78, t) * smooth(-0.1, -0.6, n.y) * 0.8);
  out.lerp(NOSE, smooth(0.8, 0.9, t));
}

function head(b) {
  const rings = [
    [1.56, 0.72, 0, 0], [1.56, 0.74, 0.045, 0.045], [1.54, 0.79, 0.062, 0.07], [1.51, 0.84, 0.058, 0.062],
    [1.47, 0.91, 0.042, 0.048], [1.44, 0.97, 0.032, 0.04], [1.425, 1.005, 0.026, 0.032], [1.42, 1.02, 0, 0],
  ];
  b.loft(rings.map(([y, z, rx, ry]) => ({ at: [0, y, z], rx, ry, bone: BONE.HEAD })), { tint: headTint, uvScale: 0.15 });
  for (const s of [-1, 1]) {
    b.blob([s * 0.055, 1.55, 0.82], [0.012, 0.014, 0.014], BONE.HEAD, EYE);
    // Thin front to back and broad across, so the ear opens forward.
    const ear = [[0.04, 1.6, 0.76, 0.012, 0.025], [0.08, 1.64, 0.745, 0.011, 0.045], [0.12, 1.68, 0.73, 0.009, 0.032], [0.15, 1.705, 0.72, 0, 0]];
    b.loft(ear.map(([x, y, z, rx, ry]) => ({ at: [s * x, y, z], rx, ry, bone: BONE.HEAD })), {
      tint: (p, n, t, out) => out.copy(COAT).lerp(EAR_INNER, smooth(0.1, 0.6, n.z)),
      uvScale: 0.1,
    });
  }
}

function tail(b) {
  const rings = [[1.0, -0.56, 0.035, 0.03], [0.97, -0.62, 0.045, 0.035], [0.92, -0.67, 0.04, 0.03], [0.88, -0.69, 0, 0]];
  b.loft(rings.map(([y, z, rx, ry]) => ({ at: [0, y, z], rx, ry, bone: BONE.TAIL })), {
    tint: (p, n, t, out) => out.copy(COAT).lerp(BELLY, smooth(0, -0.5, n.y)),
    uvScale: 0.1,
  });
}

// Antler branches as [points], each tapering from its first radius to a point.
const ANTLER_BRANCHES = [
  { r: 0.018, pts: [[0.035, 1.59, 0.75], [0.09, 1.72, 0.72], [0.16, 1.82, 0.74], [0.17, 1.91, 0.82], [0.14, 1.96, 0.9]] },
  { r: 0.011, pts: [[0.13, 1.78, 0.73], [0.13, 1.86, 0.72], [0.12, 1.93, 0.72]] },
  { r: 0.01, pts: [[0.065, 1.67, 0.735], [0.07, 1.71, 0.78], [0.075, 1.74, 0.83]] },
];

function antlers(b) {
  for (const s of [-1, 1]) {
    for (const { r, pts } of ANTLER_BRANCHES) {
      const last = pts.length - 1;
      b.loft(pts.map(([x, y, z], i) => {
        const radius = i === last ? 0 : r * (1 - (i / last) * 0.6);
        return { at: [s * x, y, z], rx: radius, ry: radius, bone: BONE.HEAD };
      }), { tint: (p, n, t, out) => out.copy(ANTLER).lerp(ANTLER_TIP, smooth(0.6, 1, t)), uvScale: 0.2 });
    }
  }
}

function buildBones() {
  const bones = [];
  const at = [];
  const add = (parent, pos) => {
    const bone = new THREE.Bone();
    const p = new THREE.Vector3(...pos);
    at.push(p);
    if (parent >= 0) {
      bone.position.copy(p).sub(at[parent]);
      bones[parent].add(bone);
    } else {
      bone.position.copy(p);
    }
    bones.push(bone);
  };
  for (const [parent, pos] of BONE_AT) add(parent, pos);
  for (const [first, rows, side] of [[BONE.FL, FRONT_LEG, 1], [BONE.FR, FRONT_LEG, -1], [BONE.HL, HIND_LEG, 1], [BONE.HR, HIND_LEG, -1]]) {
    rows.forEach(([y, z], i) => add(i ? first + i - 1 : BONE.ROOT, [side * LEG_X, y, z]));
  }
  return bones;
}

function furMaterial() {
  const fur = furTextures();
  return new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    map: fur.albedo,
    normalMap: fur.normal,
    normalScale: new THREE.Vector2(FUR.normalScale, FUR.normalScale),
    roughness: FUR.roughness,
    metalness: 0,
    sheen: FUR.sheen,
    sheenRoughness: FUR.sheenRoughness,
    sheenColor: FUR.sheenColor,
  });
}

let geometries = null;

/** A new deer: {model (Group), materials, bones}. The two geometries (doe, buck) are shared. */
export function buildDeer(buck) {
  if (!geometries) {
    geometries = [false, true].map((withAntlers) => {
      const b = new LoftBuilder();
      torso(b);
      leg(b, FRONT_RINGS, BONE.FL, 1);
      leg(b, FRONT_RINGS, BONE.FR, -1);
      leg(b, HIND_RINGS, BONE.HL, 1);
      leg(b, HIND_RINGS, BONE.HR, -1);
      neck(b);
      head(b);
      tail(b);
      if (withAntlers) antlers(b);
      return b.build();
    });
  }
  const bones = buildBones();
  const material = furMaterial();
  const mesh = new THREE.SkinnedMesh(geometries[buck ? 1 : 0], material);
  mesh.add(bones[BONE.ROOT]);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  mesh.boundingSphere.radius *= BOUNDS_INFLATE;
  const model = new THREE.Group();
  model.add(mesh);
  return { model, materials: [material], bones };
}
