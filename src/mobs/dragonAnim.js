// Procedural animation for the dragon skeleton. The behaviour sets targets (wing fold, flap strength and
// rate, leg tuck, neck aim, jaw, tail turn, walk, lunge, tail swipe, limpness); each eases toward its
// target and every bone's rotation is rebuilt from them each frame. Bind pose = wings spread, legs
// standing, so wing fold and leg tuck are slerps toward fixed folded chains, computed once.
import * as THREE from 'three';

const EASE = { fold: 3, flap: 4, flapRate: 3, tuck: 2.5, neckYaw: 4, neckPitch: 4, jaw: 10, tailYaw: 2, walk: 4, lunge: 9, swipe: 6, limp: 1.5 };
const DEFAULTS = { fold: 1, flap: 0, flapRate: 0.8, tuck: 0, neckYaw: 0, neckPitch: 0, jaw: 0, tailYaw: 0, walk: 0, lunge: 0, swipe: 0, limp: 0 };

const FLAP_ARC = 0.62;
const DIHEDRAL = 0.08;
const FOREARM_LAG = 0.5;
const FOREARM_ARC = 0.3;
const TIP_LAG = 1.0;
const TIP_ARC = 0.28;
// On the upstroke the wing half-folds to cut drag.
const UPSTROKE_SWEEP = 0.35;
const JAW_OPEN = 0.7;
const TAIL_WAVE = 0.07;
const TAIL_WAVE_RATE = 1.3;
const TAIL_WAVE_STEP = 0.55;
const TAIL_SWIPE = 0.32;
const NECK_WAVE = 0.03;
const BREATH_RATE = 1.6;
const BREATH_PITCH = 0.015;
// A lunge straightens the neck's S-curve: the base dips, the head tips up to stay level.
const LUNGE_BASE = 0.45;
const LUNGE_HEAD = 0.25;
const WALK_SWING = 0.45;
const WALK_KNEE = 0.5;
const LIMP_DROOP = 0.12;

// Folded chains (right side): model-space directions per segment, shoulder outward.
const WING_FOLD = {
  humerus: [0.35, 0.25, -0.9],
  forearm: [0.1, 0.28, 1],
  fingers: [[0.06, -0.2, -1], [0.09, -0.3, -1], [0.12, -0.4, -1], [0.15, -0.5, -1]],
};
const LEG_TUCK = {
  rear: [[0.08, -0.55, -0.85], [0, 0.35, -1], [0, -0.35, -1]],
  front: [[0.1, -0.85, -0.3], [0, 0.25, -1], [0, -0.3, -1]],
};

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();

const dirOf = (a) => new THREE.Vector3(...a).normalize();
const mirror = (q) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w);

// Local rotations that turn a bind chain (bones whose child joint lies at bindDirs[i]) to world
// directions targets[i]: each bone's swing, minus what its parent already turned.
function chainRotations(bindDirs, targets) {
  let parentWorld = new THREE.Quaternion();
  return bindDirs.map((bind, i) => {
    const world = new THREE.Quaternion().setFromUnitVectors(bind, targets[i]);
    const local = parentWorld.clone().invert().multiply(world);
    parentWorld = world;
    return local;
  });
}

// Bind direction of a bone's segment: toward its child joint (bones start with identity rotation).
const towards = (child) => child.position.clone().normalize();
const FOOT_BIND = new THREE.Vector3(0, -0.7, 0.7).normalize();

export class DragonAnimator {
  constructor(model) {
    this.bones = model.bones;
    this.target = { ...DEFAULTS };
    this.value = { ...DEFAULTS };
    this.flapPhase = 0;
    this.walkPhase = 0;
    this.time = 0;
    this.wingFold = this.foldWing(this.bones.wings.R);
    this.legTuck = {};
    for (const [key, leg] of Object.entries(this.bones.legs)) {
      const kind = key.startsWith('rear') ? 'rear' : 'front';
      const side = key.endsWith('R') ? 1 : -1;
      const dirs = [towards(leg.lower), towards(leg.foot), FOOT_BIND];
      const targets = LEG_TUCK[kind].map((d) => dirOf(d).multiply(new THREE.Vector3(side, 1, 1)));
      this.legTuck[key] = chainRotations(dirs, targets);
    }
  }

  foldWing(wing) {
    const fingerBase = wing.fingers.map(([, outer]) => towards(outer));
    const [h, f] = chainRotations(
      [towards(wing.forearm), towards(wing.hand)],
      [dirOf(WING_FOLD.humerus), dirOf(WING_FOLD.forearm)],
    );
    const forearmWorld = h.clone().multiply(f);
    const fingers = fingerBase.map((bind, i) => {
      const world = new THREE.Quaternion().setFromUnitVectors(bind, dirOf(WING_FOLD.fingers[i]));
      return forearmWorld.clone().invert().multiply(world);
    });
    return { humerus: h, forearm: f, fingers };
  }

  set(targets) {
    Object.assign(this.target, targets);
  }

  // Snap every eased value to its target (a dragon that appears mid-pose).
  settle() {
    Object.assign(this.value, this.target);
  }

  update(dt) {
    this.time += dt;
    const v = this.value;
    for (const key of Object.keys(EASE)) v[key] += (this.target[key] - v[key]) * (1 - Math.exp(-EASE[key] * dt));
    this.flapPhase += v.flapRate * Math.PI * 2 * dt;
    this.walkPhase += v.walk * Math.PI * 2 * dt;
    this.poseWings();
    this.poseLegs();
    this.poseSpine();
  }

  poseWings() {
    const v = this.value;
    const amp = v.flap * (1 - v.limp);
    const e = Math.sin(this.flapPhase);
    const sweep = amp * UPSTROKE_SWEEP * Math.max(0, Math.cos(this.flapPhase));
    const spread = {
      humerus: new THREE.Quaternion().setFromEuler(tmpE.set(0, sweep, e * amp * FLAP_ARC + DIHEDRAL - v.limp * LIMP_DROOP)),
      forearm: new THREE.Quaternion().setFromAxisAngle(Z, Math.sin(this.flapPhase - FOREARM_LAG) * amp * FOREARM_ARC),
      finger: new THREE.Quaternion().setFromAxisAngle(Z, Math.sin(this.flapPhase - TIP_LAG) * amp * TIP_ARC),
    };
    const fold = this.wingFold;
    const k = v.fold;
    for (const [side, wing] of Object.entries(this.bones.wings)) {
      const put = (bone, q) => bone.quaternion.copy(side === 'R' ? q : mirror(q));
      put(wing.humerus, tmpQ.slerpQuaternions(spread.humerus, fold.humerus, k));
      put(wing.forearm, tmpQ.slerpQuaternions(spread.forearm, fold.forearm, k));
      wing.hand.quaternion.identity();
      wing.fingers.forEach(([base, outer], i) => {
        put(base, tmpQ.slerpQuaternions(spread.finger, fold.fingers[i], k));
        put(outer, tmpQ.copy(spread.finger).slerp(new THREE.Quaternion(), k));
      });
    }
  }

  poseLegs() {
    const v = this.value;
    for (const [key, leg] of Object.entries(this.bones.legs)) {
      const tuck = this.legTuck[key];
      const offset = (key.startsWith('rear') ? 0 : Math.PI) + (key.endsWith('R') ? 0 : Math.PI);
      const step = Math.sin(this.walkPhase + offset) * Math.min(1, v.walk);
      const lift = Math.max(0, Math.cos(this.walkPhase + offset)) * Math.min(1, v.walk);
      const swing = (angle) => new THREE.Quaternion().setFromAxisAngle(X, angle);
      leg.upper.quaternion.slerpQuaternions(swing(step * WALK_SWING), tuck[0], v.tuck);
      leg.lower.quaternion.slerpQuaternions(swing(-lift * WALK_KNEE), tuck[1], v.tuck);
      leg.foot.quaternion.slerpQuaternions(swing(lift * WALK_KNEE * 0.5), tuck[2], v.tuck);
    }
  }

  poseSpine() {
    const v = this.value;
    const b = this.bones;
    const t = this.time;
    b.chest.quaternion.setFromAxisAngle(X, Math.sin(t * BREATH_RATE) * BREATH_PITCH);
    const neck = b.neck;
    const n = neck.length + 1;
    const bob = Math.sin(this.flapPhase - 0.8) * NECK_WAVE * v.flap;
    neck.forEach((bone, i) => {
      const pitch = v.neckPitch / n + bob + v.limp * 0.2 + (i === 0 ? v.lunge * LUNGE_BASE : 0);
      bone.quaternion.setFromEuler(tmpE.set(pitch, v.neckYaw / n, 0, 'YXZ'));
    });
    b.head.quaternion.setFromEuler(tmpE.set(v.neckPitch / n - v.lunge * LUNGE_HEAD, v.neckYaw / n, 0, 'YXZ'));
    b.jaw.quaternion.setFromAxisAngle(X, v.jaw * JAW_OPEN);
    const tail = b.tail;
    tail.forEach((bone, i) => {
      const wave = Math.sin(t * TAIL_WAVE_RATE - i * TAIL_WAVE_STEP) * TAIL_WAVE * (1 - v.limp);
      const yaw = v.tailYaw / tail.length + wave + v.swipe * TAIL_SWIPE;
      const pitch = Math.sin(this.flapPhase - i * 0.6) * 0.02 * v.flap - v.limp * 0.05;
      bone.quaternion.setFromEuler(tmpE.set(pitch, yaw, 0, 'YXZ'));
    });
  }
}
