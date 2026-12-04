// The Ashwing dragon, built procedurally: a skinned body lofted along a spine curve (tail, torso, neck),
// a head with an opening jaw, brow ridges, horns, teeth and glowing eyes, four clawed legs and two
// membrane wings (dragonWing.js). About 9.5 m nose to tail, 14 m wingspan. Model space: feet at y = 0,
// +z forward. All parts that share a material are one skinned mesh over one skeleton.
import * as THREE from 'three';
import { loftGeometry, loftSplit, chainSkin, polylineRings, ellipse } from './dragonLoft.js';
import { SkeletonBuilder, skinPart, paintPart, spikeGeometry, sphereGeometry, skinnedMesh, srgb } from './dragonRig.js';
import { buildWing } from './dragonWing.js';

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

const SPINE_POINTS = [
  [0, 1.5, -4.6], [0, 1.62, -3.5], [0, 1.8, -2.4], [0, 1.95, -1.5], [0, 2.03, -0.8], [0, 2.08, 0.2],
  [0, 2.1, 1.1], [0, 2.35, 1.9], [0, 2.75, 2.6], [0, 3.05, 3.15], [0, 3.15, 3.6],
].map((p) => v3(...p));
const PELVIS_Z = -0.8;
const CHEST_Z = 1.1;
const TAIL_BONES = 7;
const NECK_BONES = 4;
const BODY_RINGS = 120;
const BODY_SEGMENTS = 28;
// Arc length into the skull past the head joint, so the neck never shows a gap when the head turns.
const NECK_INTO_HEAD = 0.15;
// Half width, half height (m) at arc length s (m from the tail tip).
const BODY_PROFILE = [
  [0, 0.03, 0.03], [0.5, 0.08, 0.09], [1.5, 0.17, 0.19], [2.6, 0.32, 0.35], [3.3, 0.48, 0.52],
  [3.9, 0.64, 0.68], [4.6, 0.76, 0.82], [5.3, 0.86, 0.92], [5.9, 0.8, 0.84], [6.4, 0.58, 0.6],
  [7.0, 0.44, 0.46], [7.8, 0.36, 0.39], [8.7, 0.33, 0.35],
];
const BELLY_FLAT = 0.82;
const RIDGE = 0.07;
const MIN_GIRTH = 0.35;

// Head (head-bone space): z, half width, height above and below the centre line, centre y, brow.
const SKULL = [
  [-0.22, 0.25, 0.24, 0.16, 0.0, 0], [0.0, 0.29, 0.28, 0.12, 0.0, 0.3], [0.22, 0.28, 0.27, 0.1, -0.01, 1],
  [0.42, 0.24, 0.22, 0.09, -0.03, 0.6], [0.7, 0.19, 0.17, 0.08, -0.05, 0], [0.95, 0.16, 0.14, 0.07, -0.06, 0],
  [1.15, 0.14, 0.12, 0.065, -0.07, 0], [1.28, 0.1, 0.08, 0.05, -0.075, 0], [1.34, 0.02, 0.02, 0.02, -0.08, 0],
];
const JAW = [
  [-0.12, 0.22, 0.06, 0.12, -0.17], [0.1, 0.22, 0.06, 0.14, -0.2], [0.45, 0.19, 0.06, 0.12, -0.2],
  [0.8, 0.15, 0.06, 0.09, -0.19], [1.1, 0.12, 0.05, 0.07, -0.17], [1.25, 0.08, 0.04, 0.05, -0.16],
  [1.3, 0.02, 0.01, 0.015, -0.155],
];
const JAW_HINGE = v3(0, -0.12, -0.05);
const HEAD_RINGS = 40;
const HEAD_SEGMENTS = 24;
const MOUTH_ARC = [0.37, 0.63];
const BROW = 0.18;
const HEAD_V = 0.75;
const HEAD_SCALE = 1.25;
const MOUTH_TIP = v3(0, -0.12, 1.32);

const EYE = v3(0.225, 0.125, 0.3);
const EYE_RADIUS = 0.055;
const HORNS = [
  { points: [[0.17, 0.2, -0.02], [0.22, 0.3, -0.25], [0.3, 0.33, -0.55], [0.33, 0.25, -0.85], [0.32, 0.12, -1.05]], radii: [0.085, 0.065, 0.045, 0.025, 0.004] },
  { points: [[0.24, 0.05, 0.0], [0.36, 0.02, -0.3], [0.42, -0.06, -0.52]], radii: [0.05, 0.03, 0.003] },
];
const HORN_BASE = srgb(0.13, 0.11, 0.1);
const HORN_TIP = srgb(0.66, 0.6, 0.5);
const TOOTH = srgb(0.85, 0.8, 0.68);
const CLAW = srgb(0.09, 0.075, 0.065);
const DARK = srgb(0.02, 0.015, 0.012);
const TEETH_PER_SIDE = 8;

const SPIKE_START = 0.25;
const SPIKE_END = 7.4;
const SPIKE_STEP = 0.3;
const SPIKE_LEAN = 0.6;

// Right legs, bind pose standing: joints from hip down to the toe base, and radii at each joint.
const LEGS = {
  rear: { joints: [v3(0.52, 1.85, -1.15), v3(0.68, 1.05, -0.6), v3(0.66, 0.42, -1.15), v3(0.66, 0.1, -0.85)], radii: [0.46, 0.27, 0.17, 0.13], toe: 0.42 },
  front: { joints: [v3(0.5, 1.75, 1.1), v3(0.62, 1.05, 0.85), v3(0.6, 0.35, 1.05), v3(0.6, 0.08, 1.3)], radii: [0.36, 0.21, 0.14, 0.11], toe: 0.32 },
};
const TOE_SPREAD = [-0.4, 0, 0.4];
const TOE_RADIUS = 0.07;
const CLAW_LENGTH = 0.17;
const LEG_RINGS = 9;
const LEG_SEGMENTS = 14;
const LEG_V = 0.6;

function profileAt(stations, s) {
  let i = 0;
  while (i < stations.length - 2 && s > stations[i + 1][0]) i++;
  const [s0, ...a] = stations[i];
  const [s1, ...b] = stations[i + 1];
  const t = THREE.MathUtils.clamp((s - s0) / (s1 - s0), 0, 1);
  const k = t * t * (3 - 2 * t);
  return a.map((x, j) => x + (b[j] - x) * k);
}

function bodyShape(hw, hh) {
  return (theta) => {
    const s = Math.sin(theta);
    const ridge = RIDGE * Math.exp(-(((theta - Math.PI / 2) / 0.22) ** 2));
    const y = s < 0 ? s * hh * BELLY_FLAT : s * hh * (1 + ridge);
    return [Math.cos(theta) * hw * (s < 0 ? 1.03 : 1), y];
  };
}

function buildSpine(rig) {
  const curve = new THREE.CatmullRomCurve3(SPINE_POINTS, false, 'centripetal');
  const length = curve.getLength();
  const arcAtZ = (z) => {
    const pts = curve.getSpacedPoints(400);
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(p.z - z) < Math.abs(pts[best].z - z)) best = i; });
    return (best / 400) * length;
  };
  const sPelvis = arcAtZ(PELVIS_Z);
  const sChest = arcAtZ(CHEST_Z);
  const point = (s) => curve.getPointAt(THREE.MathUtils.clamp(s / length, 0, 1));

  const arcs = [];
  for (let k = 0; k <= TAIL_BONES; k++) arcs.push((sPelvis * k) / TAIL_BONES);
  for (let k = 0; k <= NECK_BONES + 1; k++) arcs.push(sChest + ((length - sChest) * k) / (NECK_BONES + 1));
  const pelvisJoint = TAIL_BONES;
  const bones = new Array(arcs.length).fill(null);
  bones[pelvisJoint] = rig.add('pelvis', null, point(sPelvis));
  for (let j = pelvisJoint - 1; j >= 1; j--) bones[j] = rig.add(`tail${pelvisJoint - j}`, bones[j + 1], point(arcs[j]));
  for (let j = pelvisJoint + 1; j < arcs.length; j++) {
    const name = j === pelvisJoint + 1 ? 'chest' : j === arcs.length - 1 ? 'head' : `neck${j - pelvisJoint - 1}`;
    bones[j] = rig.add(name, bones[j - 1], point(arcs[j]));
  }
  // Tail segments are moved by the bone nearer the pelvis; the rest by the bone at their start.
  const owners = arcs.slice(0, -1).map((_, k) => (k < pelvisJoint ? bones[k + 1] : bones[k]));
  owners.push(bones[arcs.length - 1]);
  const skinAt = (s) => {
    let seg = 0;
    while (seg < arcs.length - 2 && s > arcs[seg + 1]) seg++;
    if (s > length) return [[bones[arcs.length - 1], 1]];
    return chainSkin(owners, seg, (s - arcs[seg]) / (arcs[seg + 1] - arcs[seg]));
  };
  return {
    curve, length, point, skinAt,
    pelvis: bones[pelvisJoint],
    chest: bones[pelvisJoint + 1],
    head: bones[arcs.length - 1],
    tail: bones.slice(1, pelvisJoint).reverse(),
    neck: bones.slice(pelvisJoint + 2, arcs.length - 1),
  };
}

function bodyRings(spine) {
  const rings = [];
  const total = spine.length + NECK_INTO_HEAD;
  let v = 0;
  let last = 0;
  for (let i = 0; i <= BODY_RINGS; i++) {
    const s = (total * i) / BODY_RINGS;
    const [hw, hh] = profileAt(BODY_PROFILE, s);
    const center = s <= spine.length ? spine.point(s) : spine.point(spine.length).add(spine.curve.getTangentAt(1).multiplyScalar(s - spine.length));
    // Scales stay square: v advances by arc length over girth (the texture has as many rows as columns).
    v += (s - last) / Math.max(MIN_GIRTH, Math.PI * (hw + hh));
    last = s;
    rings.push({ center, shape: bodyShape(hw, hh), v, skin: spine.skinAt(s) });
  }
  return rings;
}

function dorsalSpikes(spine, parts) {
  const up = v3(0, 1, 0);
  for (let s = SPIKE_START; s < SPIKE_END; s += SPIKE_STEP) {
    const [, hh] = profileAt(BODY_PROFILE, s);
    const size = 0.06 + hh * 0.42;
    const tangent = spine.curve.getTangentAt(s / spine.length);
    const dir = up.clone().addScaledVector(tangent, -SPIKE_LEAN).normalize();
    const base = spine.point(s).addScaledVector(up, hh * (1 + RIDGE) - size * 0.15);
    const g = spikeGeometry(base, dir, size, size * 0.4, 0, 0.35);
    parts.keratin.push(paintPart(skinPart(g, spine.skinAt(s)), (t) => HORN_BASE.clone().lerp(HORN_TIP, t * 0.8)));
  }
}

// Head parts are built in model space around the head joint, rigid on the head or jaw bone.
function buildHead(rig, spine, parts) {
  const origin = rig.bind[spine.head];
  const jaw = rig.add('jaw', spine.head, origin.clone().addScaledVector(JAW_HINGE, HEAD_SCALE));
  const head = { hide: [], mouth: [], keratin: [], eyes: [] };
  const headSkin = [[spine.head, 1]];
  const jawSkin = [[jaw, 1]];
  const at = (x, y, z) => origin.clone().add(v3(x, y, z));

  const sample = (table, rings, skin, shapeOf) => {
    const out = [];
    for (let i = 0; i <= rings; i++) {
      const z = THREE.MathUtils.lerp(table[0][0], table[table.length - 1][0], i / rings);
      const p = profileAt(table, z);
      out.push({ center: at(0, p[3], z), shape: shapeOf(p), v: z * HEAD_V, skin });
    }
    return out;
  };
  const skull = sample(SKULL, HEAD_RINGS, headSkin, ([hw, top, bottom, , brow]) => (theta) => {
    const s = Math.sin(theta);
    const swell = 1 + BROW * brow * Math.exp(-(((Math.abs(theta - Math.PI / 2) - 0.8) / 0.28) ** 2));
    return [Math.cos(theta) * hw * swell, s * (s > 0 ? top : bottom) * swell];
  });
  // The jaw ring is turned half a circle so its upper (tongue) side sits at u = 0.5 like the palate.
  const jawRings = sample(JAW, HEAD_RINGS, jawSkin, ([hw, up, down]) => (theta) => {
    const s = -Math.sin(theta);
    return [-Math.cos(theta) * hw, s * (s > 0 ? up : down)];
  });
  const forward = { reference: v3(0, 1, 0) };
  const skullParts = loftSplit(skull, HEAD_SEGMENTS, MOUTH_ARC, forward);
  const jawParts = loftSplit(jawRings, HEAD_SEGMENTS, MOUTH_ARC, forward);
  // Turned back by half a texture so the pale throat plates sit under the jaw, not on the tongue.
  const jawUv = jawParts.outer.attributes.uv;
  for (let i = 0; i < jawUv.count; i++) jawUv.setX(i, jawUv.getX(i) + 0.5);
  head.hide.push(skullParts.outer, jawParts.outer);
  head.mouth.push(skullParts.inner, jawParts.inner);

  for (const side of [1, -1]) {
    head.eyes.push(skinPart(sphereGeometry(at(EYE.x * side, EYE.y, EYE.z), EYE_RADIUS), headSkin));
    const pupil = sphereGeometry(at((EYE.x + EYE_RADIUS * 0.78) * side, EYE.y, EYE.z + 0.012), EYE_RADIUS * 0.3, v3(1, 2.4, 0.35));
    const nostril = sphereGeometry(at(0.065 * side, 0.035, 1.2), 0.025, v3(0.9, 0.45, 1.3));
    for (const g of [pupil, nostril]) head.keratin.push(paintPart(skinPart(g, headSkin), () => DARK));
    for (const horn of HORNS) {
      const joints = horn.points.map(([x, y, z]) => ({ pos: at(x * side, y, z), bone: spine.head }));
      const g = loftGeometry(polylineRings(joints, horn.radii, 6), 10);
      head.keratin.push(paintPart(g, (t) => HORN_BASE.clone().lerp(HORN_TIP, t)));
    }
    buildTeeth(side, at, headSkin, jawSkin, parts);
    for (let k = 0; k < 3; k++) {
      const base = at(0.2 * side, -0.2 - k * 0.04, -0.05 - k * 0.1);
      const g = spikeGeometry(base, v3(0.5 * side, -0.2, -1), 0.2 - k * 0.04, 0.035, 0, 1, 6);
      head.keratin.push(paintPart(skinPart(g, jawSkin), (t) => HORN_BASE.clone().lerp(HORN_TIP, t)));
    }
  }
  // Tables are in natural head units; the whole head is scaled up around its joint.
  for (const [key, list] of Object.entries(head)) {
    for (const g of list) {
      g.translate(-origin.x, -origin.y, -origin.z).scale(HEAD_SCALE, HEAD_SCALE, HEAD_SCALE).translate(origin.x, origin.y, origin.z);
      parts[key].push(g);
    }
  }
  const mouth = new THREE.Object3D();
  mouth.position.copy(MOUTH_TIP).multiplyScalar(HEAD_SCALE);
  rig.bones[spine.head].add(mouth);
  return { jaw, mouth };
}

function buildTeeth(side, at, headSkin, jawSkin, parts) {
  for (let i = 0; i < TEETH_PER_SIDE; i++) {
    const z = THREE.MathUtils.lerp(0.3, 1.2, i / (TEETH_PER_SIDE - 1));
    const fang = i === TEETH_PER_SIDE - 2 ? 1.7 : 1;
    const [hw, , bottom, yc] = profileAt(SKULL, z);
    const upper = spikeGeometry(at(hw * 0.82 * side, yc - bottom * 0.55, z), v3(0.15 * side, -1, 0.1), 0.075 * fang, 0.018 * fang, 0, 1, 5);
    const [jw, up, , jy] = profileAt(JAW, z + 0.05);
    const lower = spikeGeometry(at(jw * 0.78 * side, jy + up * 0.55, z + 0.05), v3(0.15 * side, 1, 0.1), 0.06, 0.016, 0, 1, 5);
    parts.keratin.push(paintPart(skinPart(upper, headSkin), () => TOOTH), paintPart(skinPart(lower, jawSkin), () => TOOTH));
  }
}

function buildLeg(rig, side, parentBone, spec, prefix, parts) {
  const at = (p) => v3(p.x * side, p.y, p.z);
  const [hip, knee, ankle, toeBase] = spec.joints.map(at);
  const upper = rig.add(`${prefix}upper`, parentBone, hip);
  const lower = rig.add(`${prefix}lower`, upper, knee);
  const foot = rig.add(`${prefix}foot`, lower, ankle);
  const joints = [{ pos: hip, bone: upper }, { pos: knee, bone: lower }, { pos: ankle, bone: foot }, { pos: toeBase, bone: foot }];
  const shape = (hw, hh) => ellipse(hw * 1.1, hh * 0.9);
  parts.hide.push(loftGeometry(polylineRings(joints, spec.radii, LEG_RINGS, { shape, vScale: LEG_V }), LEG_SEGMENTS, { reference: v3(side, 0, 0) }));
  const footSkin = [[foot, 1]];
  for (const spread of [...TOE_SPREAD, Math.PI]) {
    const back = spread === Math.PI;
    const dir = v3(Math.sin(spread) * side, -0.15, Math.cos(spread));
    const len = spec.toe * (back ? 0.45 : 1);
    const toe = spikeGeometry(toeBase, dir, len, TOE_RADIUS, TOE_RADIUS * 0.6, 1, 8);
    const tip = toeBase.clone().addScaledVector(dir.clone().normalize(), len);
    const claw = spikeGeometry(tip, dir.clone().setY(-0.6), CLAW_LENGTH, TOE_RADIUS * 0.6, 0, 1, 6);
    parts.hide.push(skinPart(toe, footSkin));
    parts.keratin.push(paintPart(skinPart(claw, footSkin), () => CLAW));
  }
  return { upper, lower, foot };
}

// Returns { root, bones, mouth, meshes }: root holds the skeleton and the skinned meshes; bones maps roles
// to THREE.Bone (tail and neck arrays run outward from the body).
export function buildDragonModel(materials) {
  const rig = new SkeletonBuilder();
  const parts = { hide: [], mouth: [], keratin: [], eyes: [], membrane: [] };
  const spine = buildSpine(rig);
  parts.hide.push(loftGeometry(bodyRings(spine), BODY_SEGMENTS));
  dorsalSpikes(spine, parts);
  const head = buildHead(rig, spine, parts);
  const legs = {};
  for (const side of [1, -1]) {
    const s = side > 0 ? 'R' : 'L';
    legs[`rear${s}`] = buildLeg(rig, side, spine.pelvis, LEGS.rear, `rear${s}`, parts);
    legs[`front${s}`] = buildLeg(rig, side, spine.chest, LEGS.front, `front${s}`, parts);
  }
  const wings = { R: buildWing(rig, 1, spine.chest, spine.pelvis, parts), L: buildWing(rig, -1, spine.chest, spine.pelvis, parts) };

  const root = new THREE.Group();
  root.name = 'dragon';
  const rootBone = rig.bones[spine.pelvis];
  root.add(rootBone);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(rig.bones);
  const meshes = Object.entries(parts).map(([name, list]) => skinnedMesh(name, list, materials[name], skeleton));
  root.add(...meshes);

  const bone = (i) => rig.bones[i];
  const mapBones = (o) => Object.fromEntries(Object.entries(o).map(([k, i]) => [k, Array.isArray(i) ? i.map((f) => f.map(bone)) : bone(i)]));
  return {
    root,
    skeleton,
    meshes,
    mouth: head.mouth,
    bones: {
      pelvis: bone(spine.pelvis),
      chest: bone(spine.chest),
      head: bone(spine.head),
      jaw: bone(head.jaw),
      tail: spine.tail.map(bone),
      neck: spine.neck.map(bone),
      legs: Object.fromEntries(Object.entries(legs).map(([k, l]) => [k, mapBones(l)])),
      wings: { R: mapBones(wings.R), L: mapBones(wings.L) },
    },
  };
}
