// The first-person arm: a gloved fist (tan leather) closed around a handle, and a loose undyed linen
// sleeve, built from smooth swept tubes. Hand frame: the gripped handle runs along +Y through the
// origin, the palm sits on its +X side, fingers curl round the front (-Z) and left (-X), the thumb
// lies over the index finger, and the wrist is at +Z. The forearm hangs off the wrist pivot so the
// wrist can bend (`wrist.rotation.x`).
import * as THREE from 'three';
import { sweep, path, merge } from './vmGeometry.js';

// Radius of the handle the fist closes around (tool hafts and grips are made to match).
export const GRIP_RADIUS = 0.016;
const FINGER_GAP = 0.0012;
// Index to little finger: height on the handle, radius, wrap end angle (deg), knuckle set-back.
const FINGERS = [
  { y: 0.026, r: 0.0098, end: 248, back: 0 },
  { y: 0.007, r: 0.0103, end: 252, back: 0.002 },
  { y: -0.012, r: 0.0097, end: 244, back: 0.004 },
  { y: -0.029, r: 0.0086, end: 230, back: 0.009 },
];
const FINGER_START = 72;
const FINGER_ARC_STEP = 36;
const KNUCKLE_X = 0.031;
const KNUCKLE_Z = -0.008;
const FINGER_TAPER = 0.16;
const JOINT_BULGE = 0.0009;
const THUMB = [[0.04, 0.008, 0.05], [0.045, 0.03, 0.02], [0.031, 0.041, -0.012], [0.007, 0.041, -0.034], [-0.011, 0.037, -0.039]];
// The empty hand closes into a fist: fingers curl round almost nothing and the thumb folds across the
// front of the index and middle fingers.
const FIST_GRIP_RADIUS = 0.003;
const FIST_THUMB = [[0.04, 0.008, 0.05], [0.045, 0.024, 0.02], [0.034, 0.03, -0.012], [0.016, 0.024, -0.03], [-0.004, 0.017, -0.034]];
// Thumb radius at its root, middle and tip: the root is the thenar pad, swelling into the palm.
const THUMB_RADIUS = [0.021, 0.0125, 0.0098];
const PALM_CENTRE_Y = -0.002;
// Wrist where the forearm pivots, and the default bend (radians) that cocks the hand up from the arm.
export const WRIST = new THREE.Vector3(0.032, -0.004, 0.072);
export const WRIST_BEND = 0.75;
const CUFF_LENGTH = 0.075;
const SLEEVE_START = 0.055;
const SLEEVE_LENGTH = 0.42;
const SLEEVE_RADIUS = [0.042, 0.056];
const SLEEVE_ROLL = 0.006;
const SLEEVE_FOLDS = 0.0035;

const gauss = (x, mu, sigma) => Math.exp(-(((x - mu) / sigma) ** 2));
const deg = (d) => (d * Math.PI) / 180;

function finger({ y, r, end, back }, grip) {
  const wrap = grip + r + FINGER_GAP;
  const points = [[KNUCKLE_X, y, KNUCKLE_Z + back]];
  for (let a = FINGER_START; a < end; a += FINGER_ARC_STEP) {
    points.push([wrap * Math.cos(deg(a)), y, -wrap * Math.sin(deg(a))]);
  }
  points.push([wrap * Math.cos(deg(end)), y, -wrap * Math.sin(deg(end))]);
  return sweep(path(...points), (t) => r * (1 - FINGER_TAPER * t), {
    segments: 28,
    radial: 12,
    caps: true,
    // Leather gathers at the knuckle joints.
    displace: (t) => JOINT_BULGE * (gauss(t, 0.36, 0.06) + gauss(t, 0.68, 0.05)),
  });
}

function thumb(points) {
  const [root, mid, tip] = THUMB_RADIUS;
  const radius = (t) => (t < 0.5 ? root + (mid - root) * t * 2 : mid + (tip - mid) * (t - 0.5) * 2);
  return sweep(path(...points), radius, {
    segments: 24,
    radial: 12,
    caps: true,
    displace: (t) => JOINT_BULGE * gauss(t, 0.55, 0.07),
  });
}

// Back of the hand and palm: a squarish slab from the wrist to the knuckles.
function palm() {
  const curve = path([0.031, PALM_CENTRE_Y, WRIST.z + 0.004], [0.032, PALM_CENTRE_Y, 0.03], [0.03, PALM_CENTRE_Y, KNUCKLE_Z + 0.004]);
  return sweep(curve, (t) => [0.0155 - 0.002 * t, 0.034 + 0.011 * t], { segments: 10, radial: 20, square: 0.62, caps: true });
}

// Glove cuff and sleeve, in the forearm frame: +Z from the wrist toward the elbow.
function cuff() {
  const curve = path([0, 0, -0.012], [0, -0.001, CUFF_LENGTH * 0.5], [0, -0.002, CUFF_LENGTH]);
  return sweep(curve, (t) => [0.019 + 0.012 * t ** 1.5, 0.03 + 0.01 * t ** 1.5], { segments: 10, radial: 20, square: 0.85 });
}

function sleeve() {
  const curve = path([0, -0.002, SLEEVE_START], [0, -0.006, SLEEVE_START + SLEEVE_LENGTH * 0.5], [0.004, -0.012, SLEEVE_START + SLEEVE_LENGTH]);
  const [r0, r1] = SLEEVE_RADIUS;
  return sweep(curve, (t) => [r0 + (r1 - r0) * t, (r0 + (r1 - r0) * t) * 1.08], {
    segments: 40,
    radial: 28,
    // A rolled cuff at the wrist, then soft folds that bunch toward the wrist.
    displace: (t, a) => SLEEVE_ROLL * gauss(t, 0.03, 0.035)
      + SLEEVE_FOLDS * (1 - t * 0.7) * (Math.sin(a * 3 + t * 11) * 0.6 + Math.sin(a * 5 - t * 23 + 1.3) * 0.4),
  });
}

function glove(grip, thumbPoints, material) {
  return new THREE.Mesh(merge([palm(), thumb(thumbPoints), ...FINGERS.map((f) => finger(f, grip))]), material);
}

/**
 * Builds one arm. Returns {hand, wrist, gripping, fist}: `hand` is the grip frame and the arm's root (pose
 * it, add the held model to it), `wrist` the forearm pivot, `gripping` and `fist` the two glove meshes
 * (closed round a handle, or empty and clenched); show one of them.
 */
export function buildArm(materials) {
  const hand = new THREE.Group();
  const gripping = glove(GRIP_RADIUS, THUMB, materials.glove);
  const fist = glove(FIST_GRIP_RADIUS, FIST_THUMB, materials.glove);
  fist.visible = false;
  hand.add(gripping, fist);

  const wrist = new THREE.Group();
  wrist.position.copy(WRIST);
  wrist.rotation.x = WRIST_BEND;
  wrist.add(new THREE.Mesh(cuff(), materials.glove), new THREE.Mesh(sleeve(), materials.sleeve));
  hand.add(wrist);
  hand.traverse((o) => {
    o.receiveShadow = true;
  });
  return { hand, wrist, gripping, fist };
}
