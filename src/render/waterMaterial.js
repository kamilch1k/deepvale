import * as THREE from 'three';
import { patchWorldShader, glf, glv2, glv3 } from './worldShader.js';
import { LIQUID_DEPTH_CELLS } from '../world/constants.js';

// Glossy transparent water and glowing lava share one material; lava faces are picked by layer.

// Sum of sines: [dir.x, dir.z, wavenumber, speed] and relative amplitude.
const WAVES = [
  [0.8, 0.6, 0.9, 1.1],
  [-0.5, 0.86, 1.6, 1.7],
  [0.2, -0.98, 2.7, 2.3],
];
const WAVE_AMPS = [0.5, 0.3, 0.2];
const WAVE_HEIGHT = 0.05;
const WAVE_CALM = 0.4;

const RIPPLE_A_SCALE = 0.35;
const RIPPLE_A_VEL = [0.021, 0.013];
const RIPPLE_B_SCALE = 0.13;
const RIPPLE_B_VEL = [-0.011, 0.017];
const RIPPLE_STRENGTH = 0.35;
const RIPPLE_FAR_STRENGTH = 0.05;
const RIPPLE_FADE_NEAR = 10;
const RIPPLE_FADE_FAR = 80;
const FALL_SPEED = 1.2;

// Glossy close up, a little rougher far off so distant ripples don't alias into glitter.
const WATER_ROUGHNESS = [0.04, 0.12];
const WATER_ROUGH_FAR = 80;
const WATER_SHALLOW = [0.09, 0.2, 0.15];
const WATER_DEEP = [0.008, 0.035, 0.045];
const SURFACE_DROP = 0.125;
const WATER_ABSORPTION = 0.45;
const WATER_MIN_COS = 0.06;
const WATER_ALPHA_NEAR = 0.3;
const FOAM_DEPTH = 0.35;
const FOAM_SCALE = 1.7;
const FOAM_COLOR = [0.75, 0.78, 0.78];
const FOAM_ROUGHNESS = 0.7;

const LAVA_SCALE = 0.35;
const LAVA_WARP = 0.25;
const LAVA_DRIFT = [0.02, 0.012];
const LAVA_FALL = 0.25;
const LAVA_GLOW = 2.2;
const LAVA_PULSE = 0.15;
const LAVA_CRUST = 0.25;
const LAVA_ROUGHNESS = 0.7;

function buildShaderParts() {
  const wavesArray = `vec4[${WAVES.length}](${WAVES.map((w) => `vec4(${w.map(glf).join(', ')})`).join(', ')})`;
  const ampsArray = `float[${WAVE_AMPS.length}](${WAVE_AMPS.map(glf).join(', ')})`;

  // Height and slope (h, dh/dx, dh/dz) of the swell, shared by the vertex motion and the shading normal.
  const WAVE_GLSL = /* glsl */ `
  uniform float uLavaLayer;
  flat varying float vLayer;
  varying vec4 vShade;
  const vec4 DV_WAVES[${WAVES.length}] = ${wavesArray};
  const float DV_WAVE_AMPS[${WAVE_AMPS.length}] = ${ampsArray};
  vec3 dvWave(vec2 p) {
    vec3 sum = vec3(0.0);
    float amp = ${glf(WAVE_HEIGHT)} * (${glf(WAVE_CALM)} + uWind);
    for (int i = 0; i < ${WAVES.length}; i++) {
      vec4 w = DV_WAVES[i];
      float a = amp * DV_WAVE_AMPS[i];
      float phase = dot(w.xy, p) * w.z + uTime * w.w;
      sum += vec3(a * sin(phase), a * w.z * cos(phase) * w.xy);
    }
    return sum;
  }
  `;

  const VERTEX_PARS = /* glsl */ `
  attribute float aLayer;
  attribute vec4 aShade;
  ${WAVE_GLSL}
  `;

  const DISPLACE = /* glsl */ `
  if (abs(aLayer - uLavaLayer) > 0.5) dvOffset.y = dvWave(dvWorld.xz).x;
  `;

  const VARYINGS = /* glsl */ `
  vLayer = aLayer;
  vShade = aShade;
  vWorldNormal = normal;
  `;

  const FRAGMENT_PARS = /* glsl */ `
  uniform sampler2DArray tAlbedo;
  uniform sampler2DArray tNormal;
  ${WAVE_GLSL}
  `;

  const SURFACE = /* glsl */ `
  vec3 dvGeoN = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  float dvDist = distance(vWorldPos, uCameraPos);
  vec3 dvView = (uCameraPos - vWorldPos) / max(dvDist, 1e-3);
  bool dvTop = abs(vWorldNormal.y) > 0.5;
  vec3 dvT = dvTop ? vec3(1.0, 0.0, 0.0) : vec3(vWorldNormal.z, 0.0, -vWorldNormal.x);
  vec3 dvB = dvTop ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec2 dvP = vec2(dot(vWorldPos, dvT), dot(vWorldPos, dvB));
  vec2 dvFall = dvTop ? vec2(0.0) : vec2(0.0, uTime * ${glf(FALL_SPEED)});
  vec3 dvNw;
  float dvRoughness;
  vec3 dvEmissive = vec3(0.0);
  if (abs(vLayer - uLavaLayer) < 0.5) {
    vec2 warp = vec2(sin(dvP.y * 0.7 + uTime * 0.3), cos(dvP.x * 0.6 - uTime * 0.25)) * ${glf(LAVA_WARP)};
    vec2 uvA = dvP * ${glf(LAVA_SCALE)} + warp + dvFall * ${glf(LAVA_FALL)} + uTime * ${glv2(LAVA_DRIFT)};
    vec3 lavaA = texture(tAlbedo, vec3(uvA, vLayer)).rgb;
    vec3 lavaB = texture(tAlbedo, vec3(uvA * 0.47 - warp * 1.3 - uTime * ${glv2(LAVA_DRIFT)}, vLayer)).rgb;
    vec3 lava = max(lavaA, lavaB);
    float pulse = 1.0 + ${glf(LAVA_PULSE)} * sin(uTime * 1.3 + dvP.x * 0.4 + dvP.y * 0.3);
    dvEmissive = lava * lava * ${glf(LAVA_GLOW)} * pulse;
    diffuseColor = vec4(lava * ${glf(LAVA_CRUST)}, 1.0);
    dvNw = dvGeoN;
    dvRoughness = ${glf(LAVA_ROUGHNESS)};
  } else {
    vec2 s = dvP + dvFall;
    vec2 n1 = texture(tNormal, vec3(s * ${glf(RIPPLE_A_SCALE)} + uTime * ${glv2(RIPPLE_A_VEL)}, vLayer)).xy * 2.0 - 1.0;
    vec2 n2 = texture(tNormal, vec3(s * ${glf(RIPPLE_B_SCALE)} + uTime * ${glv2(RIPPLE_B_VEL)}, vLayer)).xy * 2.0 - 1.0;
    float strength = mix(${glf(RIPPLE_STRENGTH)}, ${glf(RIPPLE_FAR_STRENGTH)}, smoothstep(${glf(RIPPLE_FADE_NEAR)}, ${glf(RIPPLE_FADE_FAR)}, dvDist));
    vec2 slope = dvTop ? dvWave(vWorldPos.xz).yz : vec2(0.0);
    vec3 local = normalize(vec3((n1 + n2) * strength - slope, 1.0));
    dvNw = normalize(dvT * local.x + dvB * local.y + dvGeoN * local.z);
    // Depth under the surface from the mesher (side faces read as deep); the path lengthens at grazing angles.
    float depth = dvTop ? max(vShade.x * ${glf(LIQUID_DEPTH_CELLS)} - ${glf(SURFACE_DROP)}, 0.0) : ${glf(LIQUID_DEPTH_CELLS)};
    float path = depth / max(abs(dot(dvView, dvGeoN)), ${glf(WATER_MIN_COS)});
    float absorb = 1.0 - exp(-path * ${glf(WATER_ABSORPTION)});
    diffuseColor = vec4(mix(${glv3(WATER_SHALLOW)}, ${glv3(WATER_DEEP)}, absorb), mix(${glf(WATER_ALPHA_NEAR)}, 1.0, absorb));
    float foamNoise = texture(tNormal, vec3(vWorldPos.xz * ${glf(FOAM_SCALE)} + uTime * ${glv2(RIPPLE_A_VEL)}, vLayer)).x;
    float foam = (1.0 - smoothstep(0.0, ${glf(FOAM_DEPTH)}, depth)) * smoothstep(0.35, 0.65, foamNoise + 0.3 * sin(uTime * 1.3 + depth * 9.0));
    diffuseColor = mix(diffuseColor, vec4(${glv3(FOAM_COLOR)}, 1.0), foam * float(dvTop));
    dvRoughness = mix(mix(${glf(WATER_ROUGHNESS[0])}, ${glf(WATER_ROUGHNESS[1])}, smoothstep(0.0, ${glf(WATER_ROUGH_FAR)}, dvDist)), ${glf(FOAM_ROUGHNESS)}, foam);
  }
  float dvSky = vShade.y;
  float dvBlockLight = vShade.z;
  float dvAo = 1.0;
  float dvMetalness = 0.0;
  `;

  // three premultiplies after this; dividing specular by alpha keeps reflections at full strength.
  const OUTPUT = /* glsl */ `
  gl_FragColor = vec4(totalDiffuse + totalEmissiveRadiance + totalSpecular / max(diffuseColor.a, 1e-3), diffuseColor.a);
  `;
  return {
    vertexPars: VERTEX_PARS,
    displace: DISPLACE,
    varyings: VARYINGS,
    fragmentPars: FRAGMENT_PARS,
    surface: SURFACE,
    output: OUTPUT,
  };
}

/**
 * Reflections come from material.envMap or scene.environment (the pipeline's PMREM sky);
 * without either, a sky gradient built from the fog and ambient colours stands in.
 */
export function createWaterMaterial(textures, uniforms) {
  const material = new THREE.MeshStandardMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const own = {
    tAlbedo: { value: textures.albedo },
    tNormal: { value: textures.normal },
    uLavaLayer: { value: textures.layer('lava') },
  };
  const parts = buildShaderParts();
  material.onBeforeCompile = (shader) => {
    patchWorldShader(shader, uniforms, { ...parts, uniforms: own });
  };
  material.customProgramCacheKey = () => 'dv-water';
  return material;
}
