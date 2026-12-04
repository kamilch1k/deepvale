// A standard material that samples the block texture arrays: albedo, normal and ORM (R ao, G roughness)
// from the layer in attribute `aLayerUv` = (layer, u offset, v offset, uv scale). Per vertex on a held
// block, per instance on debris. Lit like any standard material (sun, shadows, sky env) plus local light.
import * as THREE from 'three';
import { litByLocalLight } from './localLight.js';

const CUTOUT_ALPHA_TEST = 0.5;

const VERTEX_PARS = /* glsl */ `
attribute vec4 aLayerUv;
flat varying float vLayer;
varying vec2 vLayerUv;
`;

const VERTEX_UV = /* glsl */ `
vLayer = aLayerUv.x;
vLayerUv = uv * aLayerUv.w + aLayerUv.yz;
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2DArray tAlbedo;
uniform sampler2DArray tNormal;
uniform sampler2DArray tOrm;
flat varying float vLayer;
varying vec2 vLayerUv;
vec3 lmOrm;
// Tangent frame from screen derivatives (no tangent attribute needed).
mat3 lmTangentFrame(vec3 p, vec3 n, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 du1 = dFdx(uv);
  vec2 du2 = dFdy(uv);
  vec3 t = cross(dp2, n) * du1.x + cross(n, dp1) * du2.x;
  vec3 b = cross(dp2, n) * du1.y + cross(n, dp1) * du2.y;
  float s = inversesqrt(max(dot(t, t), dot(b, b)));
  return mat3(t * s, b * s, n);
}
`;

const MAP = /* glsl */ `
vec4 lmAlbedo = texture(tAlbedo, vec3(vLayerUv, vLayer));
diffuseColor *= lmAlbedo;
lmOrm = texture(tOrm, vec3(vLayerUv, vLayer)).rgb;
`;

const NORMAL = /* glsl */ `
vec3 lmNt = texture(tNormal, vec3(vLayerUv, vLayer)).xyz * 2.0 - 1.0;
normal = normalize(lmTangentFrame(-vViewPosition, normal, vLayerUv) * lmNt);
`;

function patch(shader, textures) {
  shader.uniforms.tAlbedo = { value: textures.albedo };
  shader.uniforms.tNormal = { value: textures.normal };
  shader.uniforms.tOrm = { value: textures.orm };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>\n${VERTEX_UV}`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
    .replace('#include <map_fragment>', MAP)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * lmOrm.g;')
    .replace('#include <normal_fragment_maps>', NORMAL)
    .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= lmOrm.r;\n#include <aomap_fragment>`);
}

/**
 * Block-textured standard material. Geometry needs `uv` and a vec4 `aLayerUv` attribute.
 * cutout: alpha-tested and double sided (leaves, plants, glass).
 */
export function createLayerMaterial(textures, localLight, { cutout = false } = {}) {
  const material = new THREE.MeshStandardMaterial({
    roughness: 1,
    metalness: 0,
    alphaTest: cutout ? CUTOUT_ALPHA_TEST : 0,
    side: cutout ? THREE.DoubleSide : THREE.FrontSide,
  });
  material.onBeforeCompile = (shader) => patch(shader, textures);
  material.customProgramCacheKey = () => `dv-layer-${cutout ? 'cutout' : 'opaque'}`;
  litByLocalLight(material, localLight);
  return material;
}
