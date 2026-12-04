// A pooled batch of camera-facing sprites in one instanced draw. Particles are simulated on the CPU
// (drag, gravity or lift, wind, spin, size and colour over life) into preallocated arrays, so nothing
// is allocated per frame. `glow` layers are additive and self-lit (fire, sparks, embers); the others
// are alpha-blended and lit like the world: sun and sky in the open, block light underground.
import * as THREE from 'three';
import { spriteAtlas, TILE_COUNT } from './spriteAtlas.js';
import { glf } from '../render/worldShader.js';

const CAVE_LIGHT = 0.02;
// Sprites have no normal: the sun lights them about half as much as a face turned toward it.
const SUN_SHARE = 0.5;
const WIND_DIR = new THREE.Vector2(0.8, 0.6);
const WIND_DRIFT = 0.9;
const FADE_IN = 0.08;

// Reused spawn descriptor: callers fill it with `sprite()` and pass it to `spawn()`.
export const S = {};
export function sprite() {
  Object.assign(S, {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    size0: 0.2, size1: 0.4, life: 1, drag: 1, gravity: 0,
    r0: 1, g0: 1, b0: 1, r1: 1, g1: 1, b1: 1, alpha: 1,
    rot: 0, spin: 0, tile: 0, stretch: 0, sky: 1, wind: 0,
  });
  return S;
}

const VERT = /* glsl */ `
#include <common>
attribute vec4 iPos;
attribute vec4 iColor;
attribute vec4 iVel;
attribute vec4 iMisc;
uniform float uTiles;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform vec3 uLocalLight;
varying vec2 vUv;
varying vec4 vColor;

void main() {
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  vec2 c = position.xy;
  float size = iPos.w;
  vec2 off;
  if (iMisc.y > 0.0) {
    // Streak along the screen-space velocity (sparks).
    vec2 d = (viewMatrix * vec4(iVel.xyz, 0.0)).xy;
    float l = length(d);
    vec2 along = l > 1e-4 ? d / l : vec2(0.0, 1.0);
    off = along * c.y * size * (1.0 + iMisc.y * l) + vec2(-along.y, along.x) * c.x * size;
  } else {
    float s = sin(iVel.w);
    float k = cos(iVel.w);
    off = mat2(k, s, -s, k) * c * size;
  }
  mv.xy += off;
  gl_Position = projectionMatrix * mv;
  vUv = vec2((c.x + 0.5 + iMisc.x) / uTiles, c.y + 0.5);
  vColor = iColor;
#ifndef GLOW
  vec3 open = uAmbientColor + uSunColor * ${glf(SUN_SHARE)};
  vColor.rgb *= mix(vec3(${glf(CAVE_LIGHT)}), open, iMisc.z) + uLocalLight / PI;
#endif
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vColor;

void main() {
  vec4 t = texture2D(uAtlas, vUv);
  float a = t.a * vColor.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor.rgb * t.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class SpriteLayer {
  constructor(scene, uniforms, localLight, { max, glow }) {
    this.max = max;
    this.count = 0;
    // Simulation state per particle.
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max);
    this.life = new Float32Array(max);
    this.size = new Float32Array(max * 2);
    this.color = new Float32Array(max * 6);
    this.alpha = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.rot = new Float32Array(max * 2);
    this.misc = new Float32Array(max * 4);

    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    const attr = (name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    };
    this.iPos = attr('iPos');
    this.iColor = attr('iColor');
    this.iVel = attr('iVel');
    this.iMisc = attr('iMisc');
    this.attributes = [this.iPos, this.iColor, this.iVel, this.iMisc];
    geometry.instanceCount = 0;
    this.geometry = geometry;

    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uAtlas: { value: spriteAtlas() },
        uTiles: { value: TILE_COUNT },
        uSunColor: uniforms.uSunColor,
        uAmbientColor: uniforms.uAmbientColor,
        uLocalLight: localLight.uniform,
      },
      defines: glow ? { GLOW: '' } : {},
      transparent: true,
      depthWrite: false,
      blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = glow ? 3 : 2;
    scene.add(this.mesh);
  }

  // Adds the particle described by S; when the pool is full the oldest-looking slot is reused.
  spawn(s) {
    const i = this.count < this.max ? this.count++ : Math.floor(Math.random() * this.max);
    this.pos[i * 3] = s.x;
    this.pos[i * 3 + 1] = s.y;
    this.pos[i * 3 + 2] = s.z;
    this.vel[i * 3] = s.vx;
    this.vel[i * 3 + 1] = s.vy;
    this.vel[i * 3 + 2] = s.vz;
    this.age[i] = 0;
    this.life[i] = s.life;
    this.size[i * 2] = s.size0;
    this.size[i * 2 + 1] = s.size1;
    const c = i * 6;
    this.color[c] = s.r0;
    this.color[c + 1] = s.g0;
    this.color[c + 2] = s.b0;
    this.color[c + 3] = s.r1;
    this.color[c + 4] = s.g1;
    this.color[c + 5] = s.b1;
    this.alpha[i] = s.alpha;
    this.drag[i] = s.drag;
    this.gravity[i] = s.gravity;
    this.rot[i * 2] = s.rot;
    this.rot[i * 2 + 1] = s.spin;
    this.misc[i * 4] = s.tile;
    this.misc[i * 4 + 1] = s.stretch;
    this.misc[i * 4 + 2] = s.sky;
    this.misc[i * 4 + 3] = s.wind;
  }

  // Moves the last live particle into slot i.
  remove(i) {
    const last = --this.count;
    if (i === last) return;
    const move = (arr, n) => arr.copyWithin(i * n, last * n, last * n + n);
    move(this.pos, 3);
    move(this.vel, 3);
    move(this.age, 1);
    move(this.life, 1);
    move(this.size, 2);
    move(this.color, 6);
    move(this.alpha, 1);
    move(this.drag, 1);
    move(this.gravity, 1);
    move(this.rot, 2);
    move(this.misc, 4);
  }

  update(dt, wind) {
    for (let i = this.count - 1; i >= 0; i--) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) this.remove(i);
    }
    const P = this.iPos.array;
    const C = this.iColor.array;
    const V = this.iVel.array;
    const M = this.iMisc.array;
    for (let i = 0; i < this.count; i++) {
      const t = this.age[i] / this.life[i];
      const k = Math.exp(-this.drag[i] * dt);
      const p = i * 3;
      const drift = this.misc[i * 4 + 3] * wind * WIND_DRIFT * (1 - k);
      this.vel[p] = this.vel[p] * k + WIND_DIR.x * drift;
      this.vel[p + 1] = this.vel[p + 1] * k - this.gravity[i] * dt;
      this.vel[p + 2] = this.vel[p + 2] * k + WIND_DIR.y * drift;
      this.pos[p] += this.vel[p] * dt;
      this.pos[p + 1] += this.vel[p + 1] * dt;
      this.pos[p + 2] += this.vel[p + 2] * dt;
      this.rot[i * 2] += this.rot[i * 2 + 1] * dt;

      const o = i * 4;
      const c = i * 6;
      P[o] = this.pos[p];
      P[o + 1] = this.pos[p + 1];
      P[o + 2] = this.pos[p + 2];
      P[o + 3] = this.size[i * 2] + (this.size[i * 2 + 1] - this.size[i * 2]) * Math.sqrt(t);
      C[o] = this.color[c] + (this.color[c + 3] - this.color[c]) * t;
      C[o + 1] = this.color[c + 1] + (this.color[c + 4] - this.color[c + 1]) * t;
      C[o + 2] = this.color[c + 2] + (this.color[c + 5] - this.color[c + 2]) * t;
      C[o + 3] = this.alpha[i] * Math.min(1, t / FADE_IN) * (1 - t) * (1 - t);
      V[o] = this.vel[p];
      V[o + 1] = this.vel[p + 1];
      V[o + 2] = this.vel[p + 2];
      V[o + 3] = this.rot[i * 2];
      M[o] = this.misc[i * 4];
      M[o + 1] = this.misc[i * 4 + 1];
      M[o + 2] = this.misc[i * 4 + 2];
    }
    this.geometry.instanceCount = this.count;
    if (this.count === 0) return;
    for (const a of this.attributes) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4);
      a.needsUpdate = true;
    }
  }
}
