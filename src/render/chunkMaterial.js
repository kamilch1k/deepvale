// Chunk materials: opaque, cutout (leaves, plants, glass) and water, all one texture array.
import * as THREE from 'three';
import { BLOCKS, faceTexture } from '../blocks/registry.js';
import { createWaterMaterial } from './waterMaterial.js';
import { patchWorldShader, replaceToken, glf, glv3, WORLD_UNIFORMS, WIND_GLSL } from './worldShader.js';

const AO_FLOOR = 0.18;
const AO_GAMMA = 1.6;
const TEX_AO_STRENGTH = 0.8;
const CREVICE_DARKEN = 0.35;
const CREVICE_HEIGHT = 0.45;
const NORMAL_STRENGTH = 1.0;
const PARALLAX_SCALE = 0.035;
const PARALLAX_MIN_COS = 0.25;
const PARALLAX_NEAR = 12;
const PARALLAX_FAR = 28;
const EDGE_DARKEN = 0.22;
const EDGE_WIDTH = 0.035;
const EDGE_AA = 1.5;
const EDGE_FADE_NEAR = 24;
const EDGE_FADE_FAR = 60;
// Detail: ground textures span 2-3 blocks, too soft up close, so a finer copy of the same layer
// modulates albedo brightness and normals near the camera.
const DETAIL_SCALE = 3.37;
const DETAIL_ALBEDO = 0.55;
const DETAIL_NORMAL = 0.6;
const DETAIL_NEAR = 6;
const DETAIL_FAR = 20;
const DETAIL_MEAN_LOD = 10;
const EMISSIVE_GAIN = 4;
// Only fire glows on an emissive layer: bright, deeply coloured texels (flame, embers) or a near-saturated
// channel (the white-hot core), never the brown stick or the grey stone around it. Linear albedo.
const EMISSIVE_PEAK = [0.4, 0.7];
const EMISSIVE_CHROMA = [0.6, 0.85];
const EMISSIVE_WHITE = [0.85, 0.97];
// Grass tops vary over tens of metres: brightness, and a drier (yellower) or lusher (deeper) cast.
const GRASS_MACRO_SCALES = [1 / 23, 1 / 71];
const GRASS_MACRO_LUM = 0.12;
const GRASS_DRY = [1.12, 1.0, 0.72];
const GRASS_LUSH = [0.88, 1.03, 0.86];
// Ground beside water (mesher flag bit2) is darker and glossier.
const WET_DARKEN = 0.65;
const WET_ROUGHNESS = 0.5;
const CUTOUT_ALPHA_TEST = 0.5;
const ALPHA_MIP_BOOST = 0.12; // keeps distant leaves from thinning out as alpha mips average down
const AXIS_EPS = 0.99;

// Per-layer extras, looked up by texture layer name.
const METAL_LAYERS = { iron_block: 0.9 };
const EMISSIVE_LAYERS = { torch: 1, forge_front: 0.8 };
const EDGED_SHAPES = new Set(['cube', 'slab', 'stairs']);

const SWAY_GLSL = /* glsl */ `
// flags bit0: sways in wind (and lets sun through); bit1: rooted vertex (plant base) that stays put;
// bit2: wet ground beside water.
vec3 dvSway(vec3 wp, float packedFlags) {
  float flags = floor(packedFlags * 255.0 + 0.5);
  float sways = mod(flags, 2.0);
  float rooted = mod(floor(flags * 0.5), 2.0);
  return dvWindOffset(wp) * sways * (1.0 - rooted);
}
`;

const CHUNK_VERTEX_PARS = /* glsl */ `
attribute float aLayer;
attribute vec4 aShade;
flat varying float vLayer;
varying vec4 vShade;
varying vec2 vTexUv;
${SWAY_GLSL}
`;

const CUTOUT_ALPHA_GLSL = /* glsl */ `
float dvCutoutAlpha(float alpha, vec2 uv) {
  vec2 texels = uv * vec2(textureSize(tAlbedo, 0).xy);
  vec2 grad = max(abs(dFdx(texels)), abs(dFdy(texels)));
  float mip = max(log2(max(grad.x, grad.y)), 0.0);
  return alpha * (1.0 + mip * ${glf(ALPHA_MIP_BOOST)});
}
`;

const CHUNK_FRAGMENT_PARS = /* glsl */ `
uniform sampler2DArray tAlbedo;
uniform sampler2DArray tNormal;
uniform sampler2DArray tOrm;
uniform sampler2D tLayerInfo;
uniform float uGrassLayer;
flat varying float vLayer;
varying vec4 vShade;
varying vec2 vTexUv;
${CUTOUT_ALPHA_GLSL}
float dvValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)),
    dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)), dot(i + 1.0, vec2(127.1, 311.7)))) * 43758.5453);
  return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
}
vec3 dvGrassMacro(vec3 wp) {
  float lum = dvValueNoise(wp.xz * ${glf(GRASS_MACRO_SCALES[0])}) * 2.0 - 1.0;
  float dry = dvValueNoise(wp.xz * ${glf(GRASS_MACRO_SCALES[1])} + 37.0);
  vec3 tint = mix(${glv3(GRASS_LUSH)}, ${glv3(GRASS_DRY)}, smoothstep(0.25, 0.75, dry));
  return tint * (1.0 + lum * ${glf(GRASS_MACRO_LUM)});
}
vec3 dvSnapAxis(vec3 v, vec3 n) {
  v -= n * dot(v, n);
  if (max(abs(n.x), max(abs(n.y), abs(n.z))) < ${glf(AXIS_EPS)}) return normalize(v);
  vec3 a = abs(v);
  if (a.x >= a.y && a.x >= a.z) return vec3(sign(v.x), 0.0, 0.0);
  if (a.y >= a.z) return vec3(0.0, sign(v.y), 0.0);
  return vec3(0.0, 0.0, sign(v.z));
}
// Tangent frame from screen derivatives, snapped to the block axes: works for any UV layout the mesher picks.
mat3 dvTangentFrame(vec3 p, vec3 n, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 du1 = dFdx(uv);
  vec2 du2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, n);
  vec3 dp1perp = cross(n, dp1);
  vec3 t = dp2perp * du1.x + dp1perp * du2.x;
  vec3 b = dp2perp * du1.y + dp1perp * du2.y;
  return mat3(dvSnapAxis(t, n), dvSnapAxis(b, n), n);
}
float dvEdgeShade(vec3 wp, vec3 n, float weight, float dist) {
  vec3 f = fract(wp);
  vec3 e = min(f, 1.0 - f) + abs(n);
  float d = min(e.x, min(e.y, e.z));
  float width = max(${glf(EDGE_WIDTH)}, fwidth(d) * ${glf(EDGE_AA)});
  float fade = 1.0 - smoothstep(${glf(EDGE_FADE_NEAR)}, ${glf(EDGE_FADE_FAR)}, dist);
  return 1.0 - weight * fade * ${glf(EDGE_DARKEN)} * (1.0 - smoothstep(0.0, width, d));
}
`;

const CHUNK_SURFACE = /* glsl */ `
vec3 dvGeoN = normalize(vWorldNormal);
#ifdef DOUBLE_SIDED
  dvGeoN *= gl_FrontFacing ? 1.0 : -1.0;
#endif
float dvDist = distance(vWorldPos, uCameraPos);
mat3 dvTbn = dvTangentFrame(vWorldPos, dvGeoN, vTexUv);
vec2 dvUv = vTexUv;
#ifdef DV_PARALLAX
  vec3 dvViewT = (uCameraPos - vWorldPos) / max(dvDist, 1e-3) * dvTbn;
  float dvHeight = texture(tOrm, vec3(dvUv, vLayer)).b;
  float dvParallaxFade = 1.0 - smoothstep(${glf(PARALLAX_NEAR)}, ${glf(PARALLAX_FAR)}, dvDist);
  dvUv += dvViewT.xy / max(dvViewT.z, ${glf(PARALLAX_MIN_COS)}) * (dvHeight - 0.5) * ${glf(PARALLAX_SCALE)} * dvParallaxFade;
#endif
vec4 dvAlbedo = texture(tAlbedo, vec3(dvUv, vLayer));
vec3 dvOrm = texture(tOrm, vec3(dvUv, vLayer)).rgb;
vec3 dvNt = texture(tNormal, vec3(dvUv, vLayer)).xyz * 2.0 - 1.0;
vec4 dvInfo = texelFetch(tLayerInfo, ivec2(int(vLayer + 0.5), 0), 0);
#ifdef DV_DETAIL
  vec2 dvDetailUv = dvUv * ${glf(DETAIL_SCALE)};
  float dvDetailW = dvInfo.a * (1.0 - smoothstep(${glf(DETAIL_NEAR)}, ${glf(DETAIL_FAR)}, dvDist));
  float dvDetailLum = dot(texture(tAlbedo, vec3(dvDetailUv, vLayer)).rgb, DV_LUMA)
    / max(dot(textureLod(tAlbedo, vec3(dvDetailUv, vLayer), ${glf(DETAIL_MEAN_LOD)}).rgb, DV_LUMA), 0.02);
  dvAlbedo.rgb *= mix(1.0, dvDetailLum, dvDetailW * ${glf(DETAIL_ALBEDO)});
  dvNt.xy += (texture(tNormal, vec3(dvDetailUv, vLayer)).xy * 2.0 - 1.0) * dvDetailW * ${glf(DETAIL_NORMAL)};
#endif
float dvFlags = floor(vShade.w * 255.0 + 0.5);
float dvWet = mod(floor(dvFlags * 0.25), 2.0);
if (abs(vLayer - uGrassLayer) < 0.5) dvAlbedo.rgb *= dvGrassMacro(vWorldPos);
dvAlbedo.rgb *= mix(1.0, ${glf(WET_DARKEN)}, dvWet);
diffuseColor.rgb *= dvAlbedo.rgb * dvEdgeShade(vWorldPos, dvGeoN, dvInfo.r, dvDist);
#ifdef DV_CUTOUT
  diffuseColor.a *= dvCutoutAlpha(dvAlbedo.a, vTexUv);
#endif
float dvSky = vShade.y;
float dvBlockLight = vShade.z;
float dvAo = mix(${glf(AO_FLOOR)}, 1.0, pow(vShade.x, ${glf(AO_GAMMA)}))
  * mix(1.0, dvOrm.r, ${glf(TEX_AO_STRENGTH)})
  * mix(1.0 - ${glf(CREVICE_DARKEN)}, 1.0, smoothstep(0.0, ${glf(CREVICE_HEIGHT)}, dvOrm.b));
vec3 dvNw = normalize(dvTbn * vec3(dvNt.xy * ${glf(NORMAL_STRENGTH)}, max(dvNt.z, 1e-3)));
float dvRoughness = dvOrm.g * mix(1.0, ${glf(WET_ROUGHNESS)}, dvWet);
float dvTranslucency = mod(dvFlags, 2.0);
float dvMetalness = dvInfo.g;
float dvPeak = max(dvAlbedo.r, max(dvAlbedo.g, dvAlbedo.b));
float dvLow = min(dvAlbedo.r, min(dvAlbedo.g, dvAlbedo.b));
float dvFire = max(smoothstep(${glf(EMISSIVE_PEAK[0])}, ${glf(EMISSIVE_PEAK[1])}, dvPeak)
    * smoothstep(${glf(EMISSIVE_CHROMA[0])}, ${glf(EMISSIVE_CHROMA[1])}, 1.0 - dvLow / max(dvPeak, 1e-3)),
  smoothstep(${glf(EMISSIVE_WHITE[0])}, ${glf(EMISSIVE_WHITE[1])}, dvPeak));
vec3 dvEmissive = dvAlbedo.rgb * (dvInfo.b * ${glf(EMISSIVE_GAIN)} * dvFire);
`;

const CHUNK_VARYINGS = /* glsl */ `
vLayer = aLayer;
vShade = aShade;
vTexUv = uv;
vWorldNormal = normal;
`;

const CHUNK_SWAY = /* glsl */ `
#ifdef DV_SWAY
  dvOffset = dvSway(dvWorld, aShade.w);
#endif
`;

// Per-layer data texture: R block-edge darkening (built blocks only), G metalness, B emissive,
// A detail (layers that span several blocks).
function buildLayerInfo(textures) {
  const count = textures.layerNames.length;
  const data = new Uint8Array(count * 4);
  const built = new Set();
  const natural = new Set();
  const detailed = new Set();
  for (const block of BLOCKS) {
    if (!block.tex) continue;
    const isBuilt = block.texScale === 1 && !block.sway && EDGED_SHAPES.has(block.shape);
    for (const slot of ['top', 'side', 'bottom']) {
      const name = faceTexture(block, slot);
      (isBuilt ? built : natural).add(name);
      const scale = slot === 'side' ? (block.sideTexScale ?? block.texScale) : block.texScale;
      if (scale > 1) detailed.add(name);
    }
  }
  const put = (name, channel, value) => {
    const i = textures.layer(name);
    if (i >= 0 && i < count) data[i * 4 + channel] = Math.round(value * 255);
  };
  for (const name of detailed) put(name, 3, 1);
  for (const name of built) if (!natural.has(name)) put(name, 0, 1);
  for (const [name, v] of Object.entries(METAL_LAYERS)) put(name, 1, v);
  for (const [name, v] of Object.entries(EMISSIVE_LAYERS)) put(name, 2, v);
  const tex = new THREE.DataTexture(data, count, 1);
  tex.needsUpdate = true;
  return tex;
}

function makeChunkMaterial(variant, defines, uniforms, own, options) {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, fog: false, ...options });
  material.defines = defines;
  material.onBeforeCompile = (shader) => {
    patchWorldShader(shader, uniforms, {
      uniforms: own,
      vertexPars: CHUNK_VERTEX_PARS,
      displace: CHUNK_SWAY,
      varyings: CHUNK_VARYINGS,
      fragmentPars: CHUNK_FRAGMENT_PARS,
      surface: CHUNK_SURFACE,
    });
  };
  material.customProgramCacheKey = () => `dv-chunk-${variant}`;
  return material;
}

// Depth / distance material for cutout shadows: same wind sway and alpha cut as the lit pass.
function makeShadowMaterial(material, variant, uniforms, own) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, own);
    let vs = replaceToken(shader.vertexShader, '#include <common>', `#include <common>\n${WORLD_UNIFORMS}\n${WIND_GLSL}\n${CHUNK_VERTEX_PARS}`);
    vs = replaceToken(vs, '#include <begin_vertex>', `#include <begin_vertex>
vLayer = aLayer;
vTexUv = uv;
transformed += dvSway((modelMatrix * vec4(transformed, 1.0)).xyz, aShade.w);`);
    shader.vertexShader = vs;
    let fs = replaceToken(shader.fragmentShader, '#include <common>', `#include <common>
uniform sampler2DArray tAlbedo;
flat varying float vLayer;
varying vec2 vTexUv;
${CUTOUT_ALPHA_GLSL}`);
    fs = replaceToken(fs, '#include <map_fragment>', 'diffuseColor.a = dvCutoutAlpha(texture(tAlbedo, vec3(vTexUv, vLayer)).a, vTexUv);');
    shader.fragmentShader = fs;
  };
  material.customProgramCacheKey = () => `dv-chunk-shadow-${variant}`;
  return material;
}

/**
 * Shared materials for every chunk. Cutout meshes need
 * mesh.customDepthMaterial = cutout.userData.customDepthMaterial and
 * mesh.customDistanceMaterial = cutout.userData.customDistanceMaterial so shadows sway and keep leaf holes.
 */
export function createChunkMaterials(textures, uniforms) {
  const own = {
    tAlbedo: { value: textures.albedo },
    tNormal: { value: textures.normal },
    tOrm: { value: textures.orm },
    tLayerInfo: { value: buildLayerInfo(textures) },
    uGrassLayer: { value: textures.layer('grass') },
  };
  const opaque = makeChunkMaterial('opaque', { DV_PARALLAX: '', DV_DETAIL: '' }, uniforms, own, {});
  const cutout = makeChunkMaterial('cutout', { DV_CUTOUT: '', DV_SWAY: '', DV_TRANSLUCENT: '' }, uniforms, own, {
    side: THREE.DoubleSide,
    alphaTest: CUTOUT_ALPHA_TEST,
  });
  cutout.userData.customDepthMaterial = makeShadowMaterial(
    new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'depth', uniforms, own);
  cutout.userData.customDistanceMaterial = makeShadowMaterial(
    new THREE.MeshDistanceMaterial(), 'distance', uniforms, own);
  return { opaque, cutout, water: createWaterMaterial(textures, uniforms) };
}
