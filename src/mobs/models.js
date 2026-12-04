// Skinned mob models: a GLTF cache that measures each model once, per-mob clones with their own
// materials (for hurt flashes and light tint), and a small crossfading clip player.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const MODEL_DIR = `${import.meta.env?.BASE_URL ?? '/'}models/`;
const DEFAULT_FADE = 0.25;
// Skinned bounds come from the rest pose; animation reaches past them, so cull on a larger sphere.
const BOUNDS_INFLATE = 1.6;

const loader = new GLTFLoader();
const cache = new Map();

// Feet to y = 0, centred on x/z, scaled so the chosen axis of the idle pose measures `size` metres.
function measure(scene, idleClip, axis, size) {
  const mixer = new THREE.AnimationMixer(scene);
  if (idleClip) mixer.clipAction(idleClip).play();
  mixer.update(0);
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene, true);
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  const extent = box.max[axis] - box.min[axis];
  const scale = size / extent;
  const centre = box.getCenter(new THREE.Vector3());
  return { scale, offset: new THREE.Vector3(-centre.x, -box.min.y, -centre.z).multiplyScalar(scale) };
}

function prepare(scene) {
  scene.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.receiveShadow = true;
    if (o.isSkinnedMesh) {
      o.computeBoundingSphere();
      o.boundingSphere.radius *= BOUNDS_INFLATE;
    }
  });
}

/**
 * Loads a model once. spec: {url, idle (clip name), axis ('x'|'y'|'z'), size (m)}.
 * Resolves to a template {scene, clips: Map(name -> AnimationClip), fit: {scale, offset}}.
 */
export function loadModel(spec) {
  if (!cache.has(spec.url)) {
    cache.set(spec.url, loader.loadAsync(spec.url).then((gltf) => {
      const clips = new Map(gltf.animations.map((c) => [c.name, c]));
      const fit = measure(gltf.scene, clips.get(spec.idle), spec.axis, spec.size);
      prepare(gltf.scene);
      return { scene: gltf.scene, clips, fit };
    }));
  }
  return cache.get(spec.url);
}

/** A mob's own copy of a template: {model (fitted group), materials (own clones), animator}. */
export function instantiate(template, clipNames) {
  const root = cloneSkinned(template.scene);
  const materials = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.material = o.material.clone();
    materials.push(o.material);
  });
  const model = new THREE.Group();
  model.scale.setScalar(template.fit.scale);
  model.position.copy(template.fit.offset);
  model.add(root);
  return { model, materials, animator: new Animator(root, template.clips, clipNames) };
}

/**
 * Plays named clips with crossfades. `names` maps our short names to the model's clip names,
 * e.g. {idle: 'Idle', walk: 'Walk1'}. A loop holds until another loop replaces it; a one-shot
 * plays over it and fades back when done.
 */
export class Animator {
  constructor(root, clips, names) {
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = {};
    for (const [key, clipName] of Object.entries(names)) {
      const clip = clips.get(clipName);
      if (clip) this.actions[key] = this.mixer.clipAction(clip);
    }
    this.loop = null;
    this.oneShot = null;
    this.mixer.addEventListener('finished', (e) => {
      if (e.action !== this.oneShot) return;
      this.oneShot = null;
      if (this.loop) this.crossTo(this.loop, DEFAULT_FADE, e.action);
    });
  }

  crossTo(action, fade, from) {
    action.enabled = true;
    action.setEffectiveWeight(1);
    if (from && from !== action) action.crossFadeFrom(from, fade, false);
    else action.fadeIn(fade);
  }

  current() {
    return this.oneShot ?? this.loop;
  }

  /** Switches the base loop; `speed` scales playback (walk cycles follow ground speed). */
  play(key, speed = 1, fade = DEFAULT_FADE) {
    const action = this.actions[key];
    if (!action) return;
    action.timeScale = speed;
    if (action === this.loop) return;
    const from = this.current();
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.reset().play();
    const previous = this.loop;
    this.loop = action;
    // Under a one-shot the old loop is already faded out; the new one fades in when it ends.
    if (this.oneShot) {
      previous?.stop();
      action.setEffectiveWeight(0);
      return;
    }
    this.crossTo(action, fade, from);
  }

  /** Plays a clip once over the loop. `start` is the clip fraction to begin at. */
  once(key, { speed = 1, fade = DEFAULT_FADE / 2, start = 0 } = {}) {
    const action = this.actions[key];
    if (!action) return;
    const from = this.current();
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.timeScale = speed;
    action.reset();
    action.time = start * action.getClip().duration;
    action.play();
    this.oneShot = action;
    this.crossTo(action, fade, from);
  }

  /** Cuts the running one-shot short and fades back to the loop. */
  cancel(fade = DEFAULT_FADE) {
    const action = this.oneShot;
    if (!action) return;
    this.oneShot = null;
    if (this.loop) this.crossTo(this.loop, fade, action);
    else action.fadeOut(fade);
  }

  /** Fraction 0..1 of the running one-shot, or -1 when none plays. */
  progress() {
    const a = this.oneShot;
    return a ? a.time / a.getClip().duration : -1;
  }

  /** Freezes the pose where it is (death). */
  freeze() {
    this.mixer.timeScale = 0;
  }

  update(dt) {
    this.mixer.update(dt);
  }
}
