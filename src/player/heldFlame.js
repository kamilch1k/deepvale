// The flame on a held torch: two flickering tongues from the shared sprite atlas, billboarded upright in
// view space and drawn in the view model's depth slice, additive and HDR so the bloom picks them up.
import * as THREE from 'three';
import { spriteAtlas, TILE, TILE_COUNT } from '../fx/spriteAtlas.js';
import { glf, glv3 } from '../render/worldShader.js';
import { DEPTH_SLICE } from './vmMaterials.js';

const FLAME_HEIGHT = 0.11;
const FLAME_WIDTH = 0.55;
// The inner tongue is smaller and hotter.
const INNER_SCALE = 0.62;
const FLICKER = 0.14;
const SWAY = 0.004;
const HOT = [6, 3.4, 1.3];
const COOL = [2.2, 0.55, 0.1];

const VERT = /* glsl */ `
uniform float uTime;
attribute float aInner;
varying vec2 vUv;
varying float vInner;

void main() {
  float t = uTime * (7.0 + aInner * 3.0) + aInner * 11.0;
  float flicker = 1.0 + ${glf(FLICKER)} * sin(t) * sin(t * 1.7 + 1.3);
  float height = ${glf(FLAME_HEIGHT)} * mix(1.0, ${glf(INNER_SCALE)}, aInner);
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.x += position.x * height * ${glf(FLAME_WIDTH)} + sin(t * 0.6) * ${glf(SWAY)};
  mv.y += (position.y + 0.5) * height * flicker;
  gl_Position = projectionMatrix * mv;
  gl_Position.z = mix(-gl_Position.w, gl_Position.z, ${glf(DEPTH_SLICE)});
  vUv = vec2((position.x + 0.5 + ${glf(TILE.flame)}) / ${glf(TILE_COUNT)}, position.y + 0.5);
  vInner = aInner;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying float vInner;

void main() {
  vec4 t = texture2D(uAtlas, vUv);
  vec3 heat = mix(${glv3(COOL)}, ${glv3(HOT)}, max(vInner, t.r * t.r));
  gl_FragColor = vec4(heat * t.rgb, t.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function flameGeometry() {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.BufferGeometry();
  const position = quad.attributes.position.array;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...position, ...position], 3));
  const corners = quad.attributes.position.count;
  geometry.setAttribute('aInner', new THREE.Float32BufferAttribute([...Array(corners).fill(0), ...Array(corners).fill(1)], 1));
  const index = Array.from(quad.index.array);
  geometry.setIndex([...index, ...index.map((i) => i + corners)]);
  return geometry;
}

// A flame mesh to place at the torch head; uTime is the shared world time uniform.
export function createHeldFlame(uTime) {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: { uAtlas: { value: spriteAtlas() }, uTime },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const flame = new THREE.Mesh(flameGeometry(), material);
  flame.renderOrder = 4;
  return flame;
}
