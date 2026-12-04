// The held bow: yew limbs curving back toward the archer, a linen string, and an arrow that is nocked and
// drawn with it. Hand frame (see arm.js): the grip runs along +Y, the archer is toward +Z.
import * as THREE from 'three';
import { GRIP_RADIUS } from './arm.js';
import { sweep, path, loft, merge } from './vmGeometry.js';
import { heldMesh as mesh, lashing } from './heldParts.js';

const BOW_TIP = new THREE.Vector3(0, 0.56, 0.13);
const BOW_PULL = 0.42;
const STRING_RADIUS = 0.0016;
// The leather-wrapped grip: radius as a share of the fist's grip, and length.
const BOW_GRIP_WIDTH = 1.1;
const BOW_GRIP_LENGTH = 0.1;
// The arrow rests on the fist, left of the grip and just above the index finger.
const ARROW_REST = new THREE.Vector3(-GRIP_RADIUS * 1.5, 0.034, 0);
const ARROW_LENGTH = 0.72;
const SHAFT_RADIUS = 0.0042;
const HEAD_LENGTH = 0.05;
const HEAD_WIDTH = 0.011;
const VANE_LENGTH = 0.09;
const VANE_HEIGHT = 0.014;
const VANE_START = 0.025;
const NOCK_LENGTH = 0.016;
// The string slides onto the arrow's line over the first part of the draw.
const NOCK_BLEND = 5;
const DIAMOND = () => [[1, 0], [0, 1], [-1, 0], [0, -1]];

function limbs(mats) {
  const limb = (sign) => sweep(path([0, 0, 0], [0, sign * 0.28, 0.035], [0, sign * BOW_TIP.y, BOW_TIP.z]),
    (t) => [0.011 * (1 - 0.55 * t), 0.017 * (1 - 0.6 * t)], { segments: 20, radial: 10, caps: true });
  return mesh(merge([limb(1), limb(-1)]), mats.yew);
}

// Three feather vanes round the shaft near the nock, each rising gently from the front to a tall back edge.
function vanes() {
  const vane = (angle) => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.quadraticCurveTo(VANE_LENGTH * 0.25, VANE_HEIGHT, VANE_LENGTH * 0.85, VANE_HEIGHT);
    shape.lineTo(VANE_LENGTH, 0);
    shape.lineTo(0, 0);
    return new THREE.ShapeGeometry(shape, 6)
      .rotateY(-Math.PI / 2)
      .translate(0, SHAFT_RADIUS, -(VANE_START + VANE_LENGTH))
      .rotateZ(angle);
  };
  return merge([0, 1, 2].map((i) => vane((i / 3) * Math.PI * 2)));
}

// The arrow along -Z with its nock at the origin.
function arrow(mats) {
  const group = new THREE.Group();
  const shaft = sweep(path([0, 0, -NOCK_LENGTH], [0, 0, -ARROW_LENGTH + HEAD_LENGTH * 0.5]), () => SHAFT_RADIUS, {
    segments: 4, radial: 8,
  });
  const head = loft([
    { p: [0, 0, -ARROW_LENGTH + HEAD_LENGTH], w: SHAFT_RADIUS * 1.2, h: SHAFT_RADIUS * 1.2 },
    { p: [0, 0, -ARROW_LENGTH + HEAD_LENGTH * 0.35], w: 0.0025, h: HEAD_WIDTH },
    { p: [0, 0, -ARROW_LENGTH], w: 0.0004, h: 0.0006 },
  ], DIAMOND, [1, 0, 0], [0, 1, 0]);
  const nock = sweep(path([0, 0, 0], [0, 0, -NOCK_LENGTH]), () => SHAFT_RADIUS * 1.15, { segments: 2, radial: 8, caps: true });
  group.add(mesh(shaft, mats.wood), mesh(head, mats.iron), mesh(nock, mats.horn), mesh(vanes(), mats.feather));
  group.visible = false;
  return group;
}

/**
 * {object, update(draw)}: draw is the bow draw 0..1 while drawing, below 0 otherwise. The string bends
 * back to the nock and the arrow comes along with it.
 */
export function buildBow(mats) {
  const group = new THREE.Group();
  group.add(limbs(mats), lashing(mats, 0, GRIP_RADIUS * BOW_GRIP_WIDTH, BOW_GRIP_LENGTH));
  const upper = mesh(new THREE.CylinderGeometry(STRING_RADIUS, STRING_RADIUS, 1, 5), mats.string);
  const lower = upper.clone();
  const nocked = arrow(mats);
  group.add(upper, lower, nocked);

  const top = BOW_TIP.clone();
  const bottom = BOW_TIP.clone().setY(-BOW_TIP.y);
  const nock = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const span = (m, a, b) => {
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.scale.set(1, a.distanceTo(b), 1);
    m.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, dir.subVectors(b, a).normalize());
  };
  const update = (draw) => {
    const pull = Math.max(0, draw);
    const onArrow = draw >= 0 ? Math.min(1, pull * NOCK_BLEND) : 0;
    nock.set(ARROW_REST.x * onArrow, ARROW_REST.y * onArrow, BOW_TIP.z + pull * BOW_PULL);
    span(upper, nock, top);
    span(lower, bottom, nock);
    nocked.visible = draw >= 0;
    nocked.position.copy(nock);
  };
  update(-1);
  return { object: group, update };
}
