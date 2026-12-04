// One membrane wing: arm bones (humerus, forearm, hand) along the leading edge, four two-part finger
// struts fanning back from the wrist, and a skinned membrane stretched between the struts and the
// flank, with scalloped trailing edges and a slight camber. Built for the right side; side -1 mirrors.
import * as THREE from 'three';
import { polylineRings, loftGeometry, chainSkin, blendSkin, writeSkin, MAX_INFLUENCES } from './dragonLoft.js';
import { spikeGeometry, skinPart, paintPart, srgb } from './dragonRig.js';

const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

// Bind pose, right wing fully spread (model space, metres; +z forward). Span tip to tip 14 m.
const SHOULDER = v3(0.42, 2.55, 1.0);
const ELBOW = v3(1.85, 2.75, 0.55);
const WRIST = v3(3.75, 2.85, 0.95);
const FINGER_TIPS = [v3(7.0, 2.75, -0.35), v3(6.2, 2.55, -1.75), v3(5.0, 2.35, -2.75), v3(3.55, 2.2, -3.2)];
const FINGER_KNUCKLE = 0.45;
const FLANK = v3(0.55, 2.2, -1.9);

const ARM_RADII = [0.15, 0.1, 0.085];
const FINGER_RADII = [0.065, 0.04, 0.012];
const STRUT_RINGS = 7;
const STRUT_SEGMENTS = 8;
const STRUT_V = 2;

const ALONG = 14;
const ACROSS = 10;
// Trailing edges sag toward the wrist between finger tips; the membrane bellies downward in flight.
const SAG = 0.18;
const CAMBER = 0.06;
const MEMBRANE_TILE = 2.5;
// The arm-to-flank panel never reaches the ragged-edge band of the membrane texture (its far edge is attached).
const INNER_PANEL_V = 0.88;

const THUMB_LENGTH = 0.22;
const CLAW = srgb(0.09, 0.075, 0.065);

const mirror = (p, side) => v3(p.x * side, p.y, p.z);

// A strut: a polyline; sample(a) gives the position at fraction a of its length and its skin from
// skinAt(a, segment, fraction of that segment).
function strut(points, skinAt) {
  const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
  const total = lengths.reduce((s, l) => s + l, 0);
  return {
    sample(a) {
      let d = a * total;
      let s = 0;
      while (s < lengths.length - 1 && d > lengths[s]) d -= lengths[s++];
      const f = Math.min(1, d / lengths[s]);
      return { pos: new THREE.Vector3().lerpVectors(points[s], points[s + 1], f), skin: skinAt(a, s, f) };
    },
  };
}

const byChain = (owners) => (a, s, f) => chainSkin(owners, s, f);
const byEnds = (from, to) => (a) => [[from, 1 - a], [to, a]];

// A grid between strut A (b = 0) and strut B (b = 1); a runs from root to the free edge.
function panel(A, B, { sag, vMax = 1, uOffset, width, toward }) {
  const count = (ALONG + 1) * (ACROSS + 1);
  const position = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const skinIndex = new Uint16Array(count * MAX_INFLUENCES);
  const skinWeight = new Float32Array(count * MAX_INFLUENCES);
  const p = new THREE.Vector3();
  const pull = new THREE.Vector3();
  for (let i = 0; i <= ALONG; i++) {
    const a = i / ALONG;
    const sa = A.sample(a);
    const sb = B.sample(a);
    for (let j = 0; j <= ACROSS; j++) {
      const b = j / ACROSS;
      const k = i * (ACROSS + 1) + j;
      const bow = Math.sin(Math.PI * b);
      p.lerpVectors(sa.pos, sb.pos, b);
      if (sag) {
        pull.subVectors(toward, p).normalize();
        p.addScaledVector(pull, sag * bow * a * a);
      }
      p.y -= CAMBER * width * bow * Math.sin(Math.PI * a);
      position.set([p.x, p.y, p.z], k * 3);
      uv.set([uOffset + b * width / MEMBRANE_TILE, a * vMax], k * 2);
      writeSkin(skinIndex, skinWeight, k, blendSkin([[sa.skin, 1 - b], [sb.skin, b]]));
    }
  }
  const index = [];
  for (let i = 0; i < ALONG; i++) {
    for (let j = 0; j < ACROSS; j++) {
      const k = i * (ACROSS + 1) + j;
      const n = k + ACROSS + 1;
      index.push(k, n, k + 1, k + 1, n, n + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, MAX_INFLUENCES));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, MAX_INFLUENCES));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

// rig: SkeletonBuilder; chest, pelvis: bone indices. Adds bones and pushes geometry into parts
// ({ hide, membrane, keratin } arrays). Returns the wing's bone indices for posing.
export function buildWing(rig, side, chest, pelvis, parts) {
  const name = side > 0 ? 'R' : 'L';
  const at = (p) => mirror(p, side);
  const shoulder = at(SHOULDER);
  const elbow = at(ELBOW);
  const wrist = at(WRIST);
  const flank = at(FLANK);

  const humerus = rig.add(`humerus${name}`, chest, shoulder);
  const forearm = rig.add(`forearm${name}`, humerus, elbow);
  const hand = rig.add(`hand${name}`, forearm, wrist);
  const fingers = FINGER_TIPS.map((tip, i) => {
    const end = at(tip);
    const knuckle = new THREE.Vector3().lerpVectors(wrist, end, FINGER_KNUCKLE);
    const base = rig.add(`finger${name}${i}a`, hand, wrist);
    const outer = rig.add(`finger${name}${i}b`, base, knuckle);
    return { base, outer, knuckle, end };
  });

  const arm = [{ pos: shoulder, bone: humerus }, { pos: elbow, bone: forearm }, { pos: wrist, bone: hand }];
  parts.hide.push(loftGeometry(polylineRings(arm, ARM_RADII, STRUT_RINGS, { vScale: STRUT_V }), STRUT_SEGMENTS));
  for (const f of fingers) {
    const joints = [{ pos: wrist, bone: f.base }, { pos: f.knuckle, bone: f.outer }, { pos: f.end, bone: f.outer }];
    parts.hide.push(loftGeometry(polylineRings(joints, FINGER_RADII, STRUT_RINGS, { vScale: STRUT_V }), STRUT_SEGMENTS));
  }
  const thumb = spikeGeometry(wrist, v3(0.3 * side, 0.35, 1), THUMB_LENGTH, 0.035, 0, 1, 6);
  parts.keratin.push(paintPart(skinPart(thumb, [[hand, 1]]), () => CLAW));

  const fingerStruts = fingers.map((f) => strut([wrist, f.knuckle, f.end], byChain([f.base, f.outer])));
  const flankStrut = strut([wrist, flank], byEnds(hand, pelvis));
  const armStrut = strut([shoulder, elbow, wrist], byChain([humerus, forearm]));
  const body = strut([shoulder, flank], byEnds(chest, pelvis));

  const panels = [];
  const edges = [...fingerStruts, flankStrut];
  const tips = [...fingers.map((f) => f.end), flank];
  for (let i = 0; i < edges.length - 1; i++) {
    const width = tips[i].distanceTo(tips[i + 1]);
    panels.push(panel(edges[i], edges[i + 1], { sag: SAG * width, uOffset: i * 0.37, width, toward: wrist }));
  }
  panels.push(panel(armStrut, body, { sag: 0, vMax: INNER_PANEL_V, uOffset: 0.61, width: wrist.distanceTo(flank), toward: wrist }));
  parts.membrane.push(...panels);

  return { humerus, forearm, hand, fingers: fingers.map((f) => [f.base, f.outer]) };
}
