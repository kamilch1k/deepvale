// Procedural deer motion on the deerModel skeleton: a walk that blends into a bounding run, stride
// timed by real ground speed; grazing (neck down, head nodding), alert looks, a raised tail in flight
// and idle breathing. Rest pose plus small Euler offsets per bone each frame.
import * as THREE from 'three';
import { BONE, LEGS } from './deerModel.js';

const WALK_STRIDE = 0.95;
const RUN_STRIDE = 2.6;
const RUN_FROM = 1.8;
const RUN_FULL = 3.8;
// Phase offsets per leg (FL, FR, HL, HR): a four-beat walk and a bound with paired feet.
const WALK_PHASE = [0.25, 0.75, 0, 0.5];
const RUN_PHASE = [0.55, 0.62, 0, 0.07];
const WALK_DUTY = 0.62;
const RUN_DUTY = 0.38;
const WALK_SWING = 0.3;
const RUN_SWING = 0.62;
const WALK_FOLD = 0.85;
const RUN_FOLD = 1.5;
const FOOT_FOLD = 0.7;
const MOTION_RATE = 5;
const STILL_SPEED = 0.05;
const WALK_BOB = 0.018;
const RUN_PITCH = 0.09;
const RUN_HEAVE = 0.06;
const GRAZE_NECK = 2.0;
const GRAZE_PITCH = 0.08;
// The head turns back up against the neck so the muzzle reaches down, not backward.
const GRAZE_HEAD = -0.45;
const GRAZE_RATE = 2.2;
const NOD_RATE = 2.6;
const NOD = 0.12;
const ALERT_NECK = -0.25;
const LOOK_LIMIT = 0.9;
const LOOK_RATE = 4;
const TAIL_FLAG = 1.1;
const TAIL_RATE = 6;
const BREATH_RATE = 1.9;
const BREATH = 0.012;

const euler = new THREE.Euler();
const offset = new THREE.Quaternion();
const lerp = THREE.MathUtils.lerp;
const ease = (t) => t * t * (3 - 2 * t);
const follow = (value, target, rate, dt) => value + (target - value) * (1 - Math.exp(-rate * dt));

export class DeerRig {
  constructor(bones) {
    this.bones = bones;
    this.rest = bones.map((b) => b.quaternion.clone());
    this.restY = bones[BONE.ROOT].position.y;
    this.phase = Math.random();
    this.motion = 0;
    this.speed = 0;
    this.graze = 0;
    this.grazeTarget = 0;
    this.alert = false;
    this.lookYaw = 0;
    this.lookTarget = 0;
    this.tailUp = 0;
    this.flag = false;
    this.time = Math.random() * 10;
    this.frozen = false;
  }

  /** Per-frame inputs: ground speed (m/s), grazing, alert (head high), look yaw offset, tail flag. */
  set({ speed, graze, alert, look, flag }) {
    this.speed = speed;
    this.grazeTarget = graze ? 1 : 0;
    this.alert = alert;
    this.lookTarget = THREE.MathUtils.clamp(look ?? 0, -LOOK_LIMIT, LOOK_LIMIT);
    this.flag = flag;
  }

  freeze() {
    this.frozen = true;
  }

  pose(index, x, y = 0, z = 0) {
    offset.setFromEuler(euler.set(x, y, z));
    this.bones[index].quaternion.copy(this.rest[index]).multiply(offset);
  }

  update(dt) {
    if (this.frozen) return;
    this.time += dt;
    const moving = this.speed > STILL_SPEED;
    this.motion = follow(this.motion, moving ? 1 : 0, MOTION_RATE, dt);
    const run = ease(THREE.MathUtils.clamp((this.speed - RUN_FROM) / (RUN_FULL - RUN_FROM), 0, 1));
    const stride = lerp(WALK_STRIDE, RUN_STRIDE, run);
    this.phase = (this.phase + (this.speed / stride) * dt) % 1;
    this.graze = follow(this.graze, moving ? 0 : this.grazeTarget, GRAZE_RATE, dt);
    this.lookYaw = follow(this.lookYaw, this.lookTarget * (1 - this.graze), LOOK_RATE, dt);
    this.tailUp = follow(this.tailUp, this.flag ? 1 : 0, TAIL_RATE, dt);

    for (let i = 0; i < LEGS.length; i++) this.leg(i, run);
    this.trunk(run);
    this.neckAndHead(run);
    this.pose(BONE.TAIL, this.tailUp * TAIL_FLAG + Math.sin(this.time * 7) * 0.05 * this.tailUp);
  }

  // Stance sweeps the hoof back along the ground; swing lifts and folds it forward again.
  leg(i, run) {
    const first = LEGS[i];
    const hind = i >= 2;
    const phase = (this.phase + lerp(WALK_PHASE[i], RUN_PHASE[i], run)) % 1;
    const duty = lerp(WALK_DUTY, RUN_DUTY, run);
    const swing = lerp(WALK_SWING, RUN_SWING, run) * this.motion;
    const foldMax = lerp(WALK_FOLD, RUN_FOLD, run) * this.motion;
    let hip;
    let fold = 0;
    if (phase < duty) {
      hip = lerp(-swing, swing, phase / duty);
    } else {
      const t = (phase - duty) / (1 - duty);
      hip = lerp(swing, -swing, ease(t));
      fold = Math.sin(Math.PI * t) * foldMax;
    }
    // Front knees fold the cannon backward, hind hocks forward; hooves curl back on both.
    const knee = hind ? -fold : fold;
    this.pose(first, hip + (hind ? fold * 0.35 : 0));
    this.pose(first + 1, knee);
    this.pose(first + 2, fold * FOOT_FOLD);
  }

  trunk(run) {
    const root = this.bones[BONE.ROOT];
    const cycle = this.phase * Math.PI * 2;
    const bob = Math.abs(Math.sin(cycle * 2)) * WALK_BOB * this.motion * (1 - run);
    const heave = Math.sin(cycle) * RUN_HEAVE * run * this.motion;
    const breath = Math.sin(this.time * BREATH_RATE) * BREATH;
    root.position.y = this.restY - bob + heave;
    this.pose(BONE.ROOT, Math.sin(cycle) * RUN_PITCH * run * this.motion + this.graze * GRAZE_PITCH, 0, breath * 0.3);
  }

  neckAndHead(run) {
    const nod = Math.sin(this.time * NOD_RATE) * NOD * this.graze;
    const high = this.alert ? ALERT_NECK : 0;
    const counter = -Math.sin(this.phase * Math.PI * 2) * RUN_PITCH * run * this.motion;
    // The bend is shared by both neck bones so the neck curves instead of kinking.
    const bend = (lerp(high, GRAZE_NECK, this.graze) + counter) / 2;
    this.pose(BONE.NECK, bend, this.lookYaw * 0.3);
    this.pose(BONE.NECK2, bend, this.lookYaw * 0.3);
    this.pose(BONE.HEAD, this.graze * GRAZE_HEAD + nod - high * 0.5, this.lookYaw * 0.4);
  }
}
