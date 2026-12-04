import * as THREE from 'three';
import { SEA_LEVEL } from '../world/constants.js';

// The lighting, wind and fog every world material shares (chunks, water, foliage, far terrain).
// World materials are MeshStandardMaterial patched with onBeforeCompile so three's lights, shadows,
// env map and tone mapping still apply.

export const glf = (v) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
export const glv2 = (a) => `vec2(${a.map(glf).join(', ')})`;
export const glv3 = (a) => `vec3(${a.map(glf).join(', ')})`;

// The horizon colour is sampled from the sky at this many azimuths (sky.js fills uFogRing), so haze
// takes the colour of the sky behind it: warm toward a low sun, blue away from it.
export const FOG_RING_SIZE = 16;

const WIND_DIR = [0.8, 0.6];
const WIND_AMP = 0.05;
const WIND_CALM = 0.3;
const SWAY_FREQ = 1.7;
const GUST_FREQ = 0.35;
const RUSTLE_FREQ = 7.5;
const RUSTLE_AMP = 0.35;

// Fog = thin aerial haze (densest a little above sea level, where most land sits, thinning upward)
// plus a wall over the last stretch before the far terrain's edge. Above water uFogDensity is
// 1 / edge distance; underwater it is extinction per metre.
const FOG_BASE_Y = SEA_LEVEL + 16;
const FOG_FALLOFF = 0.035;
const FOG_MIN_HEIGHT = -12;
const FOG_FLOOR = 0.1;
const FOG_HAZE = 0.0005;
const FOG_EDGE_OPACITY = 4;
const FOG_EDGE_POWER = 9;
const FOG_SUN_POWER = 8;
const FOG_SUN_GAIN = 0.5;
const FOG_SKY_FULL = 0.7;
const CAVE_FOG_LIGHT = 0.03;

const SUN_SKY_MIN = 0.55;
const CAVE_AMBIENT = 0.004;
// A faint cool fill so torch-lit caves keep some colour separation in their shadows.
const CAVE_FILL = [0.01, 0.012, 0.02];
const SKY_AMBIENT_GAMMA = 2.2;
const GROUND_BOUNCE = 0.35;
const DIRECT_AO_SHARE = 0.4;
// Torch light, shared with fx/localLight.js. A flame is ~2000 K, but the eye adapts to it, so the colour
// is a white-balanced warm amber rather than the raw blackbody orange.
export const TORCH_COLOR = [1.0, 0.56, 0.27];
export const TORCH_INTENSITY = 2.6;
export const TORCH_FALLOFF = 3.2;
export const TORCH_FLICKER = 0.06;
const FALLBACK_GROUND = 0.3;
const FALLBACK_ZENITH = 1.2;
// Sun light passing through leaves and blades toward the viewer (strongest looking into the sun),
// tinted yellow-green by the leaf.
const TRANSLUCENCY = 0.55;
const TRANSMIT_TINT = [1.1, 1.15, 0.55];
const TRANSMIT_POWER = 1.5;

export const WORLD_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform vec3 uFogRing[${FOG_RING_SIZE}];
uniform float uFogDensity;
uniform float uWind;
uniform float uUnderwater;
uniform vec3 uCameraPos;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
const vec3 DV_LUMA = vec3(0.2126, 0.7152, 0.0722);
`;

export const WIND_GLSL = /* glsl */ `
vec3 dvWindOffset(vec3 wp) {
  float gust = 0.55 + 0.45 * sin(uTime * ${glf(GUST_FREQ)} + dot(wp.xz, vec2(0.031, 0.023)));
  float sway = sin(uTime * ${glf(SWAY_FREQ)} + dot(wp, vec3(0.37, 0.21, 0.29)))
    + 0.5 * sin(uTime * ${glf(SWAY_FREQ * 2.17)} + dot(wp, vec3(-0.23, 0.41, 0.53)));
  float rustle = sin(uTime * ${glf(RUSTLE_FREQ)} + dot(wp, vec3(2.9, 3.7, 2.3))) * ${glf(RUSTLE_AMP)};
  vec2 dir = ${glv2(WIND_DIR)};
  float amp = ${glf(WIND_AMP)} * (${glf(WIND_CALM)} + uWind) * gust;
  return vec3(dir.x * sway - dir.y * rustle, 0.5 * rustle, dir.y * sway + dir.x * rustle) * amp;
}
`;

// Horizon sky colour along a view direction's azimuth, from the ring sky.js samples.
export const FOG_RING_GLSL = /* glsl */ `
vec3 dvFogRing(vec3 rd) {
  float a = (atan(rd.z, rd.x) / 6.2831853 + 0.5) * ${glf(FOG_RING_SIZE)};
  int i0 = int(floor(a)) % ${FOG_RING_SIZE};
  int i1 = (i0 + 1) % ${FOG_RING_SIZE};
  return mix(uFogRing[i0], uFogRing[i1], fract(a));
}
`;

// Exponential height fog integrated along the view ray, brightened toward the sun (aerial perspective).
const FOG_GLSL = /* glsl */ `
${FOG_RING_GLSL}
float dvFogAmount(vec3 wp, float skyVis, out vec3 fogCol) {
  vec3 d = wp - uCameraPos;
  float dist = length(d);
  vec3 rd = d / max(dist, 1e-3);
  // Under water the in-scattered light is the water lit from above, whatever light the far surface gets.
  if (uUnderwater > 0.5) {
    fogCol = uFogColor;
    return 1.0 - exp(-dist * uFogDensity);
  }
  float light = mix(${glf(CAVE_FOG_LIGHT)}, 1.0, smoothstep(0.0, ${glf(FOG_SKY_FULL)}, skyVis));
  float sun = pow(max(dot(rd, uSunDir), 0.0), ${glf(FOG_SUN_POWER)});
  vec3 ring = dvFogRing(rd);
  vec3 sunTint = uSunColor / max(max(uSunColor.r, max(uSunColor.g, uSunColor.b)), 1e-3);
  fogCol = (ring + sunTint * dot(ring, DV_LUMA) * sun * ${glf(FOG_SUN_GAIN)}) * light;
  float t = ${glf(FOG_FALLOFF)} * rd.y * dist;
  float spread = abs(t) > 1e-4 ? (1.0 - exp(-t)) / t : 1.0;
  float camHaze = exp(-${glf(FOG_FALLOFF)} * max(uCameraPos.y - ${glf(FOG_BASE_Y)}, ${glf(FOG_MIN_HEIGHT)}));
  float haze = ${glf(FOG_HAZE)} * dist * (camHaze * spread + ${glf(FOG_FLOOR)});
  float edge = ${glf(FOG_EDGE_OPACITY)} * pow(dist * uFogDensity, ${glf(FOG_EDGE_POWER)});
  return 1.0 - exp(-(haze + edge));
}
`;

const LIGHT_GLSL = /* glsl */ `
vec3 dvTorchIrradiance(float level, vec3 wp) {
  float flicker = 1.0 + ${glf(TORCH_FLICKER)} * sin(uTime * 9.0 + dot(wp, vec3(0.9, 1.3, 0.7))) * sin(uTime * 5.3 + wp.x * 0.4);
  return ${glv3(TORCH_COLOR)} * (${glf(TORCH_INTENSITY)} * PI * pow(level, ${glf(TORCH_FALLOFF)}) * flicker);
}
vec3 dvSkyFallback(vec3 dir) {
  vec3 low = mix(uFogColor * ${glf(FALLBACK_GROUND)}, uFogColor, smoothstep(-0.2, 0.0, dir.y));
  return mix(low, uAmbientColor * ${glf(FALLBACK_ZENITH)}, smoothstep(0.0, 0.6, dir.y));
}
`;

export function replaceToken(src, token, code) {
  if (!src.includes(token)) throw new Error(`world shader patch: '${token}' not found`);
  return src.replace(token, code);
}

// Inserts code right after the directional lights' RE_Direct call (after shadows are applied).
function afterDirectional(src, code) {
  const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const start = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )');
  const at = src.indexOf(call, start);
  if (start < 0 || at < 0) throw new Error('world shader patch: directional light loop not found');
  return src.slice(0, at + call.length) + code + src.slice(at + call.length);
}

// Sky light gates the sun and every sky-born indirect term, so caves fall to near black. The sky
// PMREM (scene.environment) is the ambient; uAmbientColor stands in only when there is none.
// DV_TRANSLUCENT materials (leaves, grass) also pass sun seen from behind, weighted by dvTranslucency.
const LIGHTS_BEGIN = /* glsl */ `
float dvSunVis = smoothstep(${glf(SUN_SKY_MIN)}, 1.0, dvSky) * mix(1.0, dvAo, ${glf(DIRECT_AO_SHARE)});
float dvSkyAmb = mix(${glf(CAVE_AMBIENT)}, 1.0, pow(dvSky, ${glf(SKY_AMBIENT_GAMMA)}));
${afterDirectional(
  replaceToken(
    THREE.ShaderChunk.lights_fragment_begin,
    'getDirectionalLightInfo( directionalLight, directLight );',
    'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= dvSunVis;',
  ),
  `
  #ifdef DV_TRANSLUCENT
    reflectedLight.directDiffuse += directLight.color * material.diffuseColor * ${glv3(TRANSMIT_TINT)}
      * (dvTranslucency * ${glf(TRANSLUCENCY)} * pow(saturate(-dot(geometryViewDir, directLight.direction)), ${glf(TRANSMIT_POWER)}));
  #endif`,
)}
`;

const LIGHTS_MAPS = /* glsl */ `
#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse )
  #ifndef USE_ENVMAP
    irradiance += uAmbientColor * (PI * mix(${glf(GROUND_BOUNCE)}, 1.0, dvNw.y * 0.5 + 0.5));
  #endif
  irradiance *= dvSkyAmb;
  iblIrradiance *= dvSkyAmb;
  irradiance += dvTorchIrradiance(dvBlockLight, vWorldPos) + ${glv3(CAVE_FILL)} * (1.0 - dvSky);
  irradiance *= dvAo;
  iblIrradiance *= dvAo;
#endif
#if defined( RE_IndirectSpecular )
  #ifndef USE_ENVMAP
    radiance += dvSkyFallback(reflect(normalize(vWorldPos - uCameraPos), dvNw));
  #endif
  radiance *= dvSkyAmb * computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), dvAo, material.roughness);
#endif
`;

const FOG_APPLY = /* glsl */ `
vec3 dvFogCol;
float dvFogAmt = dvFogAmount(vWorldPos, dvSky, dvFogCol);
gl_FragColor.rgb = mix(gl_FragColor.rgb, dvFogCol, dvFogAmt);
`;

/**
 * Patches a MeshStandardMaterial shader into a world shader. `parts` (GLSL strings):
 * vertexPars, place (may rewrite `transformed`), displace (sets vec3 dvOffset from dvWorld),
 * varyings, fragmentPars, surface (replaces map_fragment and must define dvNw, dvSky, dvBlockLight,
 * dvAo, dvRoughness, dvMetalness, dvEmissive, and dvTranslucency when DV_TRANSLUCENT is defined),
 * output (optional opaque_fragment replacement), and uniforms (extra uniform objects).
 * Meshes must be translated only: offsets are applied in object space.
 */
export function patchWorldShader(shader, uniforms, parts) {
  Object.assign(shader.uniforms, uniforms, parts.uniforms);
  let vs = replaceToken(shader.vertexShader, '#include <common>', `#include <common>\n${WORLD_UNIFORMS}\n${WIND_GLSL}\n${parts.vertexPars}`);
  vs = replaceToken(vs, '#include <begin_vertex>', `#include <begin_vertex>
${parts.place ?? ''}
vec3 dvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
vec3 dvOffset = vec3(0.0);
${parts.displace ?? ''}
transformed += dvOffset;
vWorldPos = dvWorld + dvOffset;
${parts.varyings}`);
  shader.vertexShader = vs;

  let fs = replaceToken(shader.fragmentShader, '#include <common>', `#include <common>\n${WORLD_UNIFORMS}\n${FOG_GLSL}\n${LIGHT_GLSL}\n${parts.fragmentPars}`);
  fs = replaceToken(fs, '#include <map_fragment>', parts.surface);
  fs = replaceToken(fs, '#include <roughnessmap_fragment>', 'float roughnessFactor = dvRoughness;');
  fs = replaceToken(fs, '#include <metalnessmap_fragment>', 'float metalnessFactor = dvMetalness;');
  fs = replaceToken(fs, '#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(dvNw, 0.0)).xyz);');
  fs = replaceToken(fs, '#include <emissivemap_fragment>', 'totalEmissiveRadiance += dvEmissive;');
  fs = replaceToken(fs, '#include <lights_fragment_begin>', LIGHTS_BEGIN);
  fs = replaceToken(fs, '#include <lights_fragment_maps>', LIGHTS_MAPS);
  fs = replaceToken(fs, '#include <fog_fragment>', FOG_APPLY);
  if (parts.output) fs = replaceToken(fs, '#include <opaque_fragment>', parts.output);
  shader.fragmentShader = fs;
}
