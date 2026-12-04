// Block light (torches, lava, forge) around the camera for things that are not chunk meshes: the view
// model, debris, smoke. World light is not stored on the main thread, so this scans the cells around
// the eye a few times a second, takes the brightest emitter minus its distance (the flood fill's
// falloff, ignoring walls), and turns it into the same torch irradiance the world shader uses. It comes
// from that emitter's side, so a torch ahead rims the hand instead of lighting it flat all round.
// One instance per game, shared by every user; it also lists the torches nearby (for ember sparks).
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { MAX_LIGHT, ID_MASK, STATE_SHIFT } from '../world/constants.js';
import { TORCH_COLOR, TORCH_INTENSITY, TORCH_FALLOFF, TORCH_FLICKER } from '../render/worldShader.js';

const SCAN_RADIUS = 7;
const SCAN_INTERVAL = 0.25;
const MAX_TORCHES = 16;
const LEVEL_RATE = 5;
const TURN_RATE = 6;
// Share of the light a surface gets facing away from the emitter, and facing it.
const LOCAL_BACK = 0.3;
const LOCAL_FACING = 1.5;
// A flame in the player's own hand sits up and to the right of the eye (view space).
const HELD_DIR = new THREE.Vector3(0.45, 0.6, -0.65).normalize();
// The world shader's torch light, so lit things agree with the walls.
const TORCH_RGB = new THREE.Color(...TORCH_COLOR);

const EMITS = new Uint8Array(ID_MASK + 1);
for (const b of BLOCKS) EMITS[b.id] = b.light;

const instances = new WeakMap();

class LocalLight {
  constructor(game) {
    this.game = game;
    this.uniform = { value: new THREE.Color(0, 0, 0) };
    // View-space direction toward the light.
    this.direction = { value: HELD_DIR.clone() };
    this.source = new THREE.Vector3();
    this.toSource = new THREE.Vector3();
    this.level = 0;
    this.targetLevel = 0;
    // Light level of a flame the player holds (the view model sets it), lit even where no torch stands.
    this.held = 0;
    this.timer = 0;
    this.stamp = -1;
    // Torch cells near the eye: packed x, y, z, state.
    this.torches = new Int32Array(MAX_TORCHES * 4);
    this.torchCount = 0;
  }

  // Safe to call from several systems each frame: only the first call in a frame does work.
  update(dt) {
    const time = this.game.render.uniforms.uTime.value;
    if (time === this.stamp) return;
    this.stamp = time;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = SCAN_INTERVAL;
      this.scan(this.game.camera ?? this.game.render.camera);
    }
    this.level += (Math.max(this.targetLevel, this.held) - this.level) * (1 - Math.exp(-LEVEL_RATE * dt));
    this.turn(dt);
    const flicker = 1 + TORCH_FLICKER * Math.sin(time * 9) * Math.sin(time * 5.3);
    const gain = TORCH_INTENSITY * Math.PI * Math.pow(this.level / MAX_LIGHT, TORCH_FALLOFF) * flicker;
    this.uniform.value.copy(TORCH_RGB).multiplyScalar(gain);
  }

  // Swings the light's direction toward the held flame or the brightest emitter, in view space.
  turn(dt) {
    const camera = this.game.camera ?? this.game.render.camera;
    const to = this.toSource;
    if (this.held >= this.targetLevel) to.copy(HELD_DIR);
    else to.subVectors(this.source, camera.position).transformDirection(camera.matrixWorldInverse);
    this.direction.value.lerp(to, 1 - Math.exp(-TURN_RATE * dt)).normalize();
  }

  scan(camera) {
    const world = this.game.world;
    const cx = Math.floor(camera.position.x);
    const cy = Math.floor(camera.position.y);
    const cz = Math.floor(camera.position.z);
    let best = 0;
    this.torchCount = 0;
    for (let dy = -SCAN_RADIUS; dy <= SCAN_RADIUS; dy++) {
      for (let dz = -SCAN_RADIUS; dz <= SCAN_RADIUS; dz++) {
        for (let dx = -SCAN_RADIUS; dx <= SCAN_RADIUS; dx++) {
          const raw = world.getRaw(cx + dx, cy + dy, cz + dz);
          const light = EMITS[raw & ID_MASK];
          if (!light) continue;
          const level = light - Math.abs(dx) - Math.abs(dy) - Math.abs(dz);
          if (level > best) {
            best = level;
            this.source.set(cx + dx + 0.5, cy + dy + 0.5, cz + dz + 0.5);
          }
          if ((raw & ID_MASK) === BLOCK.TORCH && this.torchCount < MAX_TORCHES) {
            const k = this.torchCount++ * 4;
            this.torches[k] = cx + dx;
            this.torches[k + 1] = cy + dy;
            this.torches[k + 2] = cz + dz;
            this.torches[k + 3] = raw >> STATE_SHIFT;
          }
        }
      }
    }
    this.targetLevel = best;
  }
}

export function localLightFor(game) {
  let light = instances.get(game);
  if (!light) {
    light = new LocalLight(game);
    instances.set(game, light);
  }
  return light;
}

// Chains a shader patch onto a material, keeping earlier patches and a distinct program cache key.
export function addShaderPatch(material, key, patch) {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    patch(shader);
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|${key}`;
}

// Adds the local block light to a standard material's diffuse, like the world's torch term, stronger on
// faces turned toward the emitter.
export function litByLocalLight(material, localLight) {
  addShaderPatch(material, 'local-light', (shader) => {
    shader.uniforms.uLocalLight = localLight.uniform;
    shader.uniforms.uLocalDir = localLight.direction;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLocalLight;\nuniform vec3 uLocalDir;')
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse )
  irradiance += uLocalLight * mix(${LOCAL_BACK.toFixed(2)}, ${LOCAL_FACING.toFixed(2)}, max(dot(normal, uLocalDir), 0.0));
#endif`);
  });
}
