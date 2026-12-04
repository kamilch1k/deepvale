// The dragon as a puppet: model, materials and animator in one object3d that pitches and banks about the
// body's centre. The behaviour (dragon.js) drives it: flight poses (wing beats follow the climb, glide on
// the way down), the neck turned toward a point, placement, hurt flash and throat glow.
import * as THREE from 'three';
import { buildDragonModel } from './dragonModel.js';
import { DragonAnimator } from './dragonAnim.js';
import { createDragonMaterials, updateDragonMaterials, disposeDragonMaterials, pumpBakes } from './dragonMaterials.js';

// Model y of the body's centre: the dragon pitches and banks about it.
export const PIVOT = 2.1;

const CRUISE_FLAP = 0.45;
const CLIMB_FLAP = 0.1;
const HOVER_FLAP = 0.7;
const HOVER_FLAP_SPEED = 9;
const MAX_FLAP = 1.25;
const GLIDE_SINK = -1.5;
const GLIDE_SPEED = 9;
const GLIDE_FLAP = 0.06;
export const FLAP_RATE = 0.55;
export const FLAP_RATE_GAIN = 0.55;
const TAIL_TURN = 1.5;
const NECK_YAW_MAX = 1.2;
const NECK_PITCH_MAX = 0.8;
// Neck base relative to the pivot, in the dragon's own frame.
const NECK_BASE = new THREE.Vector3(0, 0.6, 2.4);
const FLASH_TIME = 0.3;
const FLASH_GLOW = 0.6;

const local = new THREE.Vector3();

export class DragonBody {
  constructor(game) {
    this.game = game;
    this.materials = createDragonMaterials(game.render.uniforms);
    this.model = buildDragonModel(this.materials);
    this.model.root.position.y = -PIVOT;
    this.object3d = new THREE.Group();
    this.object3d.name = 'dragon';
    this.object3d.rotation.order = 'YXZ';
    this.object3d.add(this.model.root);
    this.animator = new DragonAnimator(this.model);
    this.animator.settle();
    this.flash = 0;
    this.precompile();
  }

  // Compile the dragon's shaders off the frame path; it stays hidden until they are ready.
  precompile() {
    const { renderer, camera, scene } = this.game.render;
    const root = this.model.root;
    const show = () => { root.visible = true; };
    renderer.compileAsync(root, camera, scene).then(show, show);
    root.visible = false;
  }

  hurtFlash() {
    this.flash = FLASH_TIME;
  }

  mouthWorld(out) {
    return this.model.mouth.getWorldPosition(out);
  }

  tailWorld(out) {
    const tail = this.model.bones.tail;
    return tail[Math.floor(tail.length / 2)].getWorldPosition(out);
  }

  // Wing beats follow the climb and the need to hold the air when slow; descending fast, it glides.
  flyPose(flight) {
    const climb = flight.velocity.y;
    const slow = Math.max(0, HOVER_FLAP_SPEED - flight.speed) / HOVER_FLAP_SPEED;
    let flap = THREE.MathUtils.clamp(CRUISE_FLAP + climb * CLIMB_FLAP + slow * HOVER_FLAP, 0, MAX_FLAP);
    if (climb < GLIDE_SINK && flight.speed > GLIDE_SPEED) flap = GLIDE_FLAP;
    this.animator.set({ fold: 0, flap, flapRate: FLAP_RATE + flap * FLAP_RATE_GAIN, tuck: 1, walk: 0, tailYaw: -flight.yawRate * TAIL_TURN });
  }

  // Head and neck turn toward a world point, within what the neck can reach.
  aimNeck(point) {
    const to = this.object3d.worldToLocal(local.copy(point)).sub(NECK_BASE);
    const yaw = THREE.MathUtils.clamp(Math.atan2(to.x, to.z), -NECK_YAW_MAX, NECK_YAW_MAX);
    const pitch = THREE.MathUtils.clamp(-Math.atan2(to.y, Math.hypot(to.x, to.z)), -NECK_PITCH_MAX, NECK_PITCH_MAX);
    this.animator.set({ neckYaw: yaw, neckPitch: pitch });
  }

  // Poses the skeleton and places the body: position is the feet reference, sink lowers it.
  update(dt, position, flight, sink, throat) {
    pumpBakes();
    this.animator.update(dt);
    const o = this.object3d;
    o.position.copy(position);
    o.position.y += PIVOT - sink;
    o.rotation.set(-flight.pitch, flight.heading, -flight.bank);
    o.updateMatrixWorld(true);
    this.flash = Math.max(0, this.flash - dt);
    const { camera, sunDir } = this.game.render;
    updateDragonMaterials(this.materials, camera, sunDir, (this.flash / FLASH_TIME) * FLASH_GLOW, throat);
  }

  dispose() {
    for (const mesh of this.model.meshes) mesh.geometry.dispose();
    disposeDragonMaterials(this.materials);
  }
}
