// The first-person view model: the gloved right hand and what it holds, hung on the camera. It plays the
// motions interact.js counts in `anim` (swings, places, shots, eating, the bow draw), lowers and raises the
// hand when the held item changes, breathes, lags behind fast turns, follows the walking bob and flinches
// when the player is hurt. A held torch lights the world around the player.
import * as THREE from 'three';
import { BLOCK } from '../blocks/registry.js';
import { localLightFor } from '../fx/localLight.js';
import { buildArm } from './arm.js';
import { createViewmodelMaterials } from './vmMaterials.js';
import { HeldModels } from './heldModels.js';

const pose = (pos, rot) => ({ pos: new THREE.Vector3(...pos), rot: new THREE.Vector3(...rot) });
// Hand rest pose in camera space: position and Euler rotation, per kind of thing held.
const POSES = {
  tool: pose([0.25, -0.27, -0.42], [-0.45, 0.3, 0.12]),
  sword: pose([0.24, -0.28, -0.4], [-0.75, 0.35, 0.2]),
  bow: pose([0.27, -0.3, -0.48], [0.05, 0.25, 0.38]),
  block: pose([0.27, -0.27, -0.4], [-0.15, 0.25, 0.05]),
  empty: pose([0.24, -0.25, -0.4], [-0.5, 0.5, 0.3]),
};
// Pose while drawing the bow (blended in by the draw) and while eating (blended in by the bite).
const DRAW_POSE = pose([0.07, -0.075, -0.45], [0, 0, 0.35]);
const EAT_POSE = pose([0.06, -0.15, -0.24], [0.5, 0.6, 0.3]);
// One-shot motions: keyframes [t, dx, dy, dz, rx, ry, rz] over `time` seconds, eased between keys.
const MOTIONS = {
  chop: { time: 0.26, keys: [[0, 0, 0, 0, 0, 0, 0], [0.3, 0, 0.03, 0.02, 0.45, 0, 0], [0.6, 0, -0.06, -0.07, -0.95, 0.08, 0], [1, 0, 0, 0, 0, 0, 0]] },
  slash: { time: 0.36, keys: [[0, 0, 0, 0, 0, 0, 0], [0.22, 0.06, 0.05, 0.02, 0.35, -0.3, -0.35], [0.55, -0.17, -0.07, -0.1, -0.9, 0.65, 0.6], [1, 0, 0, 0, 0, 0, 0]] },
  jab: { time: 0.24, keys: [[0, 0, 0, 0, 0, 0, 0], [0.35, -0.03, 0.02, -0.14, -0.2, 0.1, 0], [1, 0, 0, 0, 0, 0, 0]] },
  place: { time: 0.22, keys: [[0, 0, 0, 0, 0, 0, 0], [0.4, 0, -0.02, -0.06, -0.3, 0, 0], [1, 0, 0, 0, 0, 0, 0]] },
  shot: { time: 0.3, keys: [[0, 0, 0, 0, 0, 0, 0], [0.12, 0, 0.02, 0.06, 0.15, 0, 0], [1, 0, 0, 0, 0, 0, 0]] },
};
const SWAP_TIME = 0.14;
const SWAP_DROP = 0.32;
const SWAP_TILT = 0.6;
const BOB_X = 0.012;
const BOB_Y = 0.01;
const LAND_DIP = 0.35;
const SWAY_GAIN = 0.35;
const SWAY_LIMIT = 0.06;
const SWAY_RATE = 9;
const FOLLOW_RATE = 30;
const CHEW_RATE = 22;
const CHEW_DEPTH = 0.012;
// The hand reaches the draw / eat pose in the first part of the draw / bite.
const DRAW_RAISE = 3;
const EAT_RAISE = 4;
const DRAW_SHAKE = 0.0025;
const SHAKE_FROM = 0.9;
// Idle breathing: a slow rise and tilt, faded out while the walk bob takes over.
const BREATH_RATE = 1.4;
const BREATH_Y = 0.004;
const BREATH_TILT = 0.012;
const BREATH_WALK_FADE = 0.7;
// Hurt flinch: the hand jerks down and in, then recovers.
const FLINCH_DROP = 0.05;
const FLINCH_PULL = 0.04;
const FLINCH_TILT = 0.3;
const FLINCH_TWIST = 0.18;
const FLINCH_RECOVER = 7;
// The held torch's light on the world (the hand takes it through the local light at HELD_TORCH_LEVEL).
const TORCH_LIGHT_COLOR = 0xffc184;
const TORCH_LIGHT_INTENSITY = 20;
const TORCH_LIGHT_RANGE = 14;
const TORCH_LIGHT_POS = new THREE.Vector3(0, 0.27, 0);
const TORCH_LIGHT_FLICKER = 0.1;
const HELD_TORCH_LEVEL = 13;

const ease = (t) => t * t * (3 - 2 * t);
const approach = (rate, dt) => 1 - Math.exp(-rate * dt);
const motion = new Float32Array(6);

function poseKind(def) {
  if (!def) return 'empty';
  if (def.kind === 'sword' || def.kind === 'bow' || def.kind === 'block') return def.kind;
  return def.kind === 'pick' || def.kind === 'axe' || def.kind === 'shovel' ? 'tool' : 'block';
}

// Samples a motion at 0..1 into `motion` (offsets: dx dy dz rx ry rz).
function sampleMotion(keys, t) {
  let i = 1;
  while (i < keys.length - 1 && keys[i][0] < t) i++;
  const a = keys[i - 1];
  const b = keys[i];
  const k = ease(Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))));
  for (let j = 0; j < 6; j++) motion[j] = a[j + 1] + (b[j + 1] - a[j + 1]) * k;
}

export class Viewmodel {
  constructor(game) {
    this.game = game;
    this.light = localLightFor(game);
    const materials = createViewmodelMaterials(this.light);
    this.models = new HeldModels(game, materials, this.light);
    this.root = new THREE.Group();
    this.arm = buildArm(materials);
    this.hand = this.arm.hand;
    this.root.add(this.hand);
    game.camera.add(this.root);
    // Always in the scene (dark unless a torch is held), so taking a torch out never recompiles shaders.
    this.torchLight = new THREE.PointLight(TORCH_LIGHT_COLOR, 0, TORCH_LIGHT_RANGE, 2);
    this.torchLight.position.copy(TORCH_LIGHT_POS);
    this.hand.add(this.torchLight);
    this.flinch = 0;
    this.flinchSide = 1;
    game.events.on('player:hurt', () => {
      this.flinch = 1;
      this.flinchSide = Math.random() < 0.5 ? -1 : 1;
    });

    this.itemKey = undefined;
    this.model = null;
    this.kind = 'empty';
    this.swap = 1;
    this.swapping = true;
    this.counts = { ...game.interact.anim };
    this.action = null;
    this.actionTime = 0;
    this.sway = new THREE.Vector2();
    this.lastYaw = game.player.yaw;
    this.lastPitch = game.player.pitch;
    this.pos = POSES.empty.pos.clone();
    this.rot = POSES.empty.rot.clone();
    this.targetPos = new THREE.Vector3();
    this.targetRot = new THREE.Vector3();
  }

  update(dt) {
    const { player, inventory, interact } = this.game;
    this.light.update(dt);
    this.root.visible = !player.dead && !this.game.params.shot;
    this.updateTorch(player.view.time);
    if (!this.root.visible) return;
    this.updateItem(dt, inventory.held());
    this.updateActions(dt, interact.anim);
    this.updateSway(dt, player);
    this.flinch *= Math.exp(-FLINCH_RECOVER * dt);
    this.compose(dt, interact.anim, player.view);
    this.model?.update?.(interact.anim.draw);
  }

  // The held torch lights the world while it is raised, with a flicker of its own.
  updateTorch(time) {
    const lit = this.root.visible && this.itemKey === BLOCK.TORCH ? 1 - this.swap : 0;
    const flicker = 1 + TORCH_LIGHT_FLICKER * Math.sin(time * 9.3) * Math.sin(time * 5.1 + 0.7);
    this.torchLight.intensity = TORCH_LIGHT_INTENSITY * lit * flicker;
    this.light.held = lit > 0 ? HELD_TORCH_LEVEL : 0;
  }

  // Lowers the hand, swaps the model at the bottom, raises it again.
  updateItem(dt, stack) {
    const key = stack?.item ?? null;
    if (key !== this.itemKey && !this.swapping) this.swapping = true;
    if (this.swapping) {
      const down = key !== this.itemKey;
      this.swap = Math.min(1, Math.max(0, this.swap + (down ? dt : -dt) / SWAP_TIME));
      if (down && this.swap === 1) this.setItem(key);
      if (!down && this.swap === 0) this.swapping = false;
    }
  }

  setItem(key) {
    this.itemKey = key;
    if (this.model) this.hand.remove(this.model.object);
    const def = key === null ? null : this.game.items.itemDef(key);
    this.model = this.models.get(def);
    if (this.model) this.hand.add(this.model.object);
    this.arm.gripping.visible = !!this.model;
    this.arm.fist.visible = !this.model;
    this.kind = poseKind(def);
  }

  // Starts a one-shot motion whenever one of interact's counters moves on.
  updateActions(dt, anim) {
    if (anim.swings !== this.counts.swings) this.start(MOTIONS[anim.kind] ?? MOTIONS.jab);
    else if (anim.places !== this.counts.places) this.start(MOTIONS.place);
    else if (anim.shots !== this.counts.shots) this.start(MOTIONS.shot);
    this.counts.swings = anim.swings;
    this.counts.places = anim.places;
    this.counts.shots = anim.shots;
    if (this.action) {
      this.actionTime += dt / this.action.time;
      if (this.actionTime >= 1) this.action = null;
    }
  }

  start(action) {
    this.action = action;
    this.actionTime = 0;
  }

  // The hand trails the view a little when the player turns.
  updateSway(dt, player) {
    const dyaw = player.yaw - this.lastYaw;
    const dpitch = player.pitch - this.lastPitch;
    this.lastYaw = player.yaw;
    this.lastPitch = player.pitch;
    const k = approach(SWAY_RATE, dt);
    const tx = THREE.MathUtils.clamp(dyaw * SWAY_GAIN, -SWAY_LIMIT, SWAY_LIMIT);
    const ty = THREE.MathUtils.clamp(-dpitch * SWAY_GAIN, -SWAY_LIMIT, SWAY_LIMIT);
    this.sway.x += (tx - this.sway.x) * k;
    this.sway.y += (ty - this.sway.y) * k;
  }

  compose(dt, anim, view) {
    const base = POSES[this.kind];
    const p = this.targetPos.copy(base.pos);
    const r = this.targetRot.copy(base.rot);
    if (anim.draw >= 0 && this.kind === 'bow') {
      const k = ease(Math.min(1, anim.draw * DRAW_RAISE));
      p.lerp(DRAW_POSE.pos, k);
      r.lerp(DRAW_POSE.rot, k);
      if (anim.draw > SHAKE_FROM) p.x += (Math.random() - 0.5) * DRAW_SHAKE;
    }
    if (anim.eat >= 0) {
      const k = ease(Math.min(1, anim.eat * EAT_RAISE));
      p.lerp(EAT_POSE.pos, k);
      r.lerp(EAT_POSE.rot, k);
      p.y += Math.sin(anim.eat * CHEW_RATE) * CHEW_DEPTH * k;
    }
    if (this.action) {
      sampleMotion(this.action.keys, this.actionTime);
      p.x += motion[0];
      p.y += motion[1];
      p.z += motion[2];
      r.x += motion[3];
      r.y += motion[4];
      r.z += motion[5];
    }
    const swap = ease(this.swap);
    p.y -= swap * SWAP_DROP + view.dip * LAND_DIP;
    r.x -= swap * SWAP_TILT;
    const breath = Math.sin(view.time * BREATH_RATE) * (1 - view.bob * BREATH_WALK_FADE);
    p.y += breath * BREATH_Y;
    r.x += breath * BREATH_TILT;
    p.y -= this.flinch * FLINCH_DROP;
    p.z += this.flinch * FLINCH_PULL;
    r.x += this.flinch * FLINCH_TILT;
    r.z += this.flinch * FLINCH_TWIST * this.flinchSide;
    p.x += Math.cos(view.bobPhase) * BOB_X * view.bob - this.sway.x;
    p.y -= Math.abs(Math.sin(view.bobPhase)) * BOB_Y * view.bob + this.sway.y;

    const k = approach(FOLLOW_RATE, dt);
    this.pos.lerp(p, k);
    this.rot.lerp(r, k);
    this.hand.position.copy(this.pos);
    this.hand.rotation.set(this.rot.x, this.rot.y, this.rot.z);
  }
}
