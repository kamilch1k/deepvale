// Cloud layer and wind. The clouds are not geometry: the sky shader includes CLOUDS_GLSL and
// intersects each view ray with a virtual layer high above the camera, so they cost only sky pixels
// and show up in the environment map (and so in water reflections) for free.
import * as THREE from 'three';

// Layer projection: plane units per unit of dir.xz / dir.y, and a lift that bends the far layer
// down to the horizon the way earth curvature does.
const CUMULUS_SCALE = 2.0;
const CUMULUS_CURVE = 0.07;
const CIRRUS_SCALE = 0.22;
const CIRRUS_CURVE = 0.03;
const CIRRUS_DRIFT = 1.7;

// Wind: plane units per second, with a calm floor so clouds never stop.
const WIND_DRIFT = 0.0045;
const WIND_CALM = 0.35;
const WIND_HEADING = 0.6;
const WIND_VEER = 0.5;
const WIND_VEER_PERIOD = 1400;

// Gusts: a slow swell plus two faster beats, summed into 0..1.
const GUST_SWELL = { amp: 0.22, rate: 0.045 };
const GUST_BEAT_A = { amp: 0.18, rate: 0.31 };
const GUST_BEAT_B = { amp: 0.12, rate: 0.83 };
const GUST_BASE = 0.42;

// Share of direct sunlight a full cloud deck takes away.
const OVERCAST_DIMMING = 0.35;

// Weather: cloud cover wanders between broken and fair over a quarter of an hour.
const COVER_BASE = 0.42;
const COVER_SWING = 0.16;
const COVER_PERIOD = 900;

export const CLOUDS_GLSL = /* glsl */ `
uniform vec2 uCloudOffset;
uniform float uCloudCover;
uniform vec3 uCloudSun;
uniform vec3 uCloudAmbient;

const float CUMULUS_SCALE = ${CUMULUS_SCALE.toFixed(4)};
const float CUMULUS_CURVE = ${CUMULUS_CURVE.toFixed(4)};
const float CIRRUS_SCALE = ${CIRRUS_SCALE.toFixed(4)};
const float CIRRUS_CURVE = ${CIRRUS_CURVE.toFixed(4)};
const float CIRRUS_DRIFT = ${CIRRUS_DRIFT.toFixed(4)};
const float CLOUD_SOFTNESS = 0.12;
const float CLOUD_ABSORB = 1.6;
const float CLOUD_LIGHT_STEP = 0.07;
const float CIRRUS_ALPHA = 0.2;
// Cell (Worley) bumps added to the fbm so cloud edges bulge into rounded puffs.
const float BILLOW_SCALE = 2.6;
const float BILLOW_AMOUNT = 0.2;
// Optical depth of a cloud's own body: thick middles are darker underneath than thin edges.
const float CLOUD_THICKNESS = 0.6;

float cHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float cNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = cHash(i);
  float b = cHash(i + vec2(1.0, 0.0));
  float c = cHash(i + vec2(0.0, 1.0));
  float d = cHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float cFbm(vec2 p, int octaves) {
  const mat2 ROT = mat2(1.6, 1.2, -1.2, 1.6);
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    sum += amp * cNoise(p);
    p = ROT * p;
    amp *= 0.5;
  }
  return sum;
}

// 1 at a cell's centre falling to 0 at its edge: rounded bumps.
float cBillow(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 c = o + vec2(cHash(i + o), cHash(i + o + 31.7)) - f;
      d = min(d, dot(c, c));
    }
  }
  return 1.0 - sqrt(d);
}

// 0..1 cumulus density on the layer plane; cover lowers the threshold the noise must clear.
float cumulusDensity(vec2 p, int octaves) {
  vec2 warp = vec2(cNoise(p * 0.45), cNoise(p * 0.45 + 17.3)) - 0.5;
  float n = cFbm(p + warp * 0.35, octaves);
  n += (cBillow(p * BILLOW_SCALE) - 0.5) * BILLOW_AMOUNT * (octaves > 3 ? 1.0 : 0.5);
  float threshold = mix(0.72, 0.32, uCloudCover);
  return smoothstep(threshold, threshold + CLOUD_SOFTNESS, n);
}

// Premultiplied-free: rgb is the lit cloud colour, a its opacity. lightDir is the key light (sun or moon).
vec4 cloudLayer(vec3 dir, vec3 lightDir) {
  if (dir.y <= 0.0) return vec4(0.0);
  float fade = smoothstep(0.0, 0.14, dir.y);

  vec2 p = dir.xz / (dir.y + CUMULUS_CURVE) * CUMULUS_SCALE + uCloudOffset;
  float d = cumulusDensity(p, 5);

  vec2 q = dir.xz / (dir.y + CIRRUS_CURVE) * CIRRUS_SCALE + uCloudOffset * CIRRUS_DRIFT;
  float cirrus = smoothstep(0.52, 0.9, cFbm(vec2(q.x * 3.5, q.y) + 40.0, 4)) * CIRRUS_ALPHA * uCloudCover;

  float mu = dot(dir, lightDir);
  float silver = pow(max(mu, 0.0), 10.0);
  vec3 cirrusCol = uCloudSun * (0.9 + 1.5 * silver) + uCloudAmbient * 1.2;

  if (d < 0.004) return vec4(cirrusCol, cirrus * fade);

  // Two taps toward the light give self-shadowing: dark undersides, bright sun-facing rims.
  vec2 toLight = normalize(lightDir.xz + vec2(1e-4)) * CLOUD_LIGHT_STEP;
  float occl = cumulusDensity(p + toLight, 3) + cumulusDensity(p + toLight * 2.6, 2);
  float trans = exp(-occl * CLOUD_ABSORB - d * CLOUD_THICKNESS);
  float powder = 1.0 - exp(-d * 4.0);
  float phase = 0.75 + 2.2 * silver;
  vec3 lit = uCloudSun * trans * mix(1.0, powder, 0.5) * phase + uCloudAmbient * (1.25 - 0.55 * d);

  float alpha = d + cirrus * (1.0 - d);
  vec3 col = mix(cirrusCol, lit, d / max(alpha, 1e-3));
  return vec4(col, alpha * fade);
}
`;

function wave(t, { amp, rate }, phase = 0) {
  return amp * Math.sin(t * rate * Math.PI * 2 + phase);
}

export class Clouds {
  constructor(sharedUniforms) {
    this.shared = sharedUniforms;
    this.time = 0;
    this.uniforms = {
      uCloudOffset: { value: new THREE.Vector2(13.7, -4.2) },
      uCloudCover: { value: COVER_BASE },
      uCloudSun: { value: new THREE.Color() },
      uCloudAmbient: { value: new THREE.Color() },
    };
  }

  // Gusty wind 0..1: also drives foliage sway through the shared uWind uniform.
  gust(t) {
    const sum = GUST_BASE + wave(t, GUST_SWELL) + wave(t, GUST_BEAT_A, 1.3) + wave(t, GUST_BEAT_B, 0.4);
    return THREE.MathUtils.clamp(sum, 0, 1);
  }

  update(dt) {
    this.time += dt;
    const t = this.time;
    const wind = this.gust(t);
    this.shared.uWind.value = wind;

    const heading = WIND_HEADING + WIND_VEER * Math.sin((t / WIND_VEER_PERIOD) * Math.PI * 2);
    const step = WIND_DRIFT * (WIND_CALM + wind) * dt;
    this.uniforms.uCloudOffset.value.x += Math.cos(heading) * step;
    this.uniforms.uCloudOffset.value.y += Math.sin(heading) * step;
    this.uniforms.uCloudCover.value = COVER_BASE + COVER_SWING * Math.sin((t / COVER_PERIOD) * Math.PI * 2 + 1.1);
  }

  // Fraction of direct light the current cloud deck takes away from the key light.
  sunDimming() {
    return this.uniforms.uCloudCover.value * OVERCAST_DIMMING;
  }
}
