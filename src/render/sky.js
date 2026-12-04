// Physically based sky and the day/night cycle. One analytic single-scattering model (Rayleigh, Mie,
// ozone, air mass) runs twice: in GLSL for the sky dome, and in JS for the light colours the world
// shades with (sun, ambient, fog, cloud light), so the terrain always matches the sky behind it.
import * as THREE from 'three';
import { CLOUDS_GLSL } from './clouds.js';
import { FOG_RING_SIZE, FOG_RING_GLSL } from './worldShader.js';

const DAY_LENGTH = 1200;
const START_TIME = 0.3;
// The sun path leans south so even noon light rakes across the voxels instead of falling straight down.
const SUN_TILT = 0.62;
const NIGHT_SUN_Y = -0.06;
// The key light (and its shadow map) only turns in steps this big, so shadows do not crawl.
const KEY_DIR_STEP = THREE.MathUtils.degToRad(0.15);
const DAYLIGHT_RANGE = [-0.08, 0.55];
// Sun or moon height over which its direct light fades in after rising.
const RISE_FADE = 0.08;
// Sun height at which stars start to show, and where they reach full brightness.
const STARS_RANGE = [0.04, -0.18];

// Zenith optical depths (red, green, blue): scattering coefficient times scale height.
const TAU_RAYLEIGH = [0.0464, 0.108, 0.265];
const TAU_MIE = 0.045;
const MIE_EXTINCTION = 1.11;
const TAU_OZONE = [0.02, 0.056, 0.0026];
const TAU_EXT = TAU_RAYLEIGH.map((r) => r + TAU_MIE * MIE_EXTINCTION);
const MIE_G = 0.78;
const OZONE_GRAZE = 0.07;
// Light reaching scatterers high above a zenith view crosses less air than light at the ground.
const SUN_PATH_HIGH = 0.4;
const MULTI_SCATTER = 0.02;
const EARTH_SHADOW_Y = -0.2;

const SKY_GAIN = 15;
const MOON_SKY_GAIN = 0.09;
const NIGHT_GLOW = [0.0016, 0.0024, 0.0042];
const SUN_LIGHT = 2.7;
const MOON_LIGHT = [0.16, 0.22, 0.36];
const AMBIENT_GAIN = 0.62;
const NIGHT_AMBIENT = [0.023, 0.031, 0.05];
// The environment capture shows lit ground below the horizon, so downward faces get dim earthy
// bounce light instead of bright sky.
const GROUND_ALBEDO = [0.1, 0.1, 0.07];
const SUN_DISC = 900;
const MOON_DISC = [1.1, 1.15, 1.25];

// Haze takes the sky colour a little above the horizon, darker, bluer and less saturated than the
// sky itself, so distant land reads against the sky instead of melting into it.
const FOG_HORIZON_Y = 0.12;
const FOG_TONE = [0.85, 0.85, 0.89];
const FOG_SATURATION = 0.75;
const CLOUD_PATH = 0.6;
// Clouds are high, so they keep catching sunlight until the sun is this far below the horizon.
const CLOUD_SUNSET_Y = -0.1;
const CLOUD_LIGHT = 1.4;
const CLOUD_AMBIENT = 0.9;
// Cloud ambient is pulled toward its own grey: blue sky ambient plus warm sun is what turns clouds lilac.
const CLOUD_AMBIENT_SATURATION = 0.35;
// Moonlit clouds stay dim; at full strength they glow brighter than the moonlit ground.
const CLOUD_NIGHT = 0.35;

const ENV_SIZE = 128;
const ENV_REFRESH = 3;
// A setTime jump bigger than this re-captures the environment at once instead of waiting.
const ENV_JUMP = 0.002;
const SKY_LAYER = 1;

const glslVec3 = (a) => `vec3(${a.map((v) => v.toPrecision(6)).join(', ')})`;
const glslFloat = (v) => v.toPrecision(6);
// GLSL-style smoothstep: edges may be given in either order.
function smoothstep(a, b, x) {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function airmass(y) {
  const c = Math.max(y, 0);
  const zenithDeg = THREE.MathUtils.radToDeg(Math.acos(c));
  return 1 / (c + 0.50572 * Math.pow(96.07995 - zenithDeg, -1.6364));
}

function ozoneAirmass(y) {
  const c = Math.max(y, 0);
  return 1 / Math.sqrt(c * c + OZONE_GRAZE * OZONE_GRAZE);
}

function sunTransmit(out, sunY, pathScale) {
  const am = airmass(sunY) * pathScale;
  const amO = ozoneAirmass(sunY);
  for (let c = 0; c < 3; c++) out[c] = Math.exp(-TAU_EXT[c] * am - TAU_OZONE[c] * amO);
  return out;
}

function phases(mu) {
  const g2 = MIE_G * MIE_G;
  const rayleigh = (3 / (16 * Math.PI)) * (1 + mu * mu);
  const mie = ((3 / (8 * Math.PI)) * (1 - g2) * (1 + mu * mu)) / ((2 + g2) * Math.pow(1 + g2 - 2 * MIE_G * mu, 1.5));
  return [rayleigh, mie];
}

const tmpT = [0, 0, 0];

// Adds the radiance scattered toward the viewer along dir by a light at lightDir.
function addSkyRadiance(out, dir, lightDir, gain) {
  const viewY = Math.max(dir.y, 0);
  const horizon = Math.pow(1 - viewY, 4);
  sunTransmit(tmpT, lightDir.y, THREE.MathUtils.lerp(SUN_PATH_HIGH, 1, horizon));
  const lit = smoothstep(EARTH_SHADOW_Y, 0.03, lightDir.y) * gain;
  const [rayleigh, mie] = phases(dir.dot(lightDir));
  const amV = airmass(viewY);
  for (let c = 0; c < 3; c++) {
    const scatter = (TAU_RAYLEIGH[c] * (rayleigh + MULTI_SCATTER) + TAU_MIE * mie) / TAU_EXT[c];
    out[c] += lit * tmpT[c] * scatter * (1 - Math.exp(-TAU_EXT[c] * amV));
  }
}

const ATMOSPHERE_GLSL = /* glsl */ `
const vec3 TAU_RAYLEIGH = ${glslVec3(TAU_RAYLEIGH)};
const vec3 TAU_OZONE = ${glslVec3(TAU_OZONE)};
const vec3 TAU_EXT = ${glslVec3(TAU_EXT)};
const float TAU_MIE = ${glslFloat(TAU_MIE)};
const float MIE_G = ${glslFloat(MIE_G)};
const float OZONE_GRAZE = ${glslFloat(OZONE_GRAZE)};
const float SUN_PATH_HIGH = ${glslFloat(SUN_PATH_HIGH)};
const float MULTI_SCATTER = ${glslFloat(MULTI_SCATTER)};
const float EARTH_SHADOW_Y = ${glslFloat(EARTH_SHADOW_Y)};

float airmass(float y) {
  float c = max(y, 0.0);
  return 1.0 / (c + 0.50572 * pow(96.07995 - degrees(acos(c)), -1.6364));
}

vec3 sunTransmit(float sunY, float pathScale) {
  float c = max(sunY, 0.0);
  float amO = inversesqrt(c * c + OZONE_GRAZE * OZONE_GRAZE);
  return exp(-TAU_EXT * airmass(sunY) * pathScale - TAU_OZONE * amO);
}

vec3 skyRadiance(vec3 dir, vec3 lightDir, float gain) {
  float viewY = max(dir.y, 0.0);
  float horizon = pow(1.0 - viewY, 4.0);
  vec3 sunT = sunTransmit(lightDir.y, mix(SUN_PATH_HIGH, 1.0, horizon));
  float lit = smoothstep(EARTH_SHADOW_Y, 0.03, lightDir.y) * gain;
  float mu = dot(dir, lightDir);
  float g2 = MIE_G * MIE_G;
  float rayleigh = 0.0596831 * (1.0 + mu * mu);
  float mie = 0.1193662 * (1.0 - g2) * (1.0 + mu * mu) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * MIE_G * mu, 1.5));
  vec3 scatter = (TAU_RAYLEIGH * (rayleigh + MULTI_SCATTER) + TAU_MIE * mie) / TAU_EXT;
  return lit * sunT * scatter * (1.0 - exp(-TAU_EXT * airmass(viewY)));
}
`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = clip.xyww;
}
`;

const SKY_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uFogColor;
uniform vec3 uFogRing[${FOG_RING_SIZE}];
uniform vec3 uSkySun;
uniform vec3 uMoonDir;
uniform vec3 uCloudLightDir;
uniform vec3 uSunDiscColor;
uniform float uStarGain;
uniform mat3 uStarRot;
uniform float uCapture;
uniform float uUnderwater;
uniform vec3 uGround;
varying vec3 vDir;

${ATMOSPHERE_GLSL}
${CLOUDS_GLSL}
${FOG_RING_GLSL}

const float SKY_GAIN = ${glslFloat(SKY_GAIN)};
const float MOON_SKY_GAIN = ${glslFloat(MOON_SKY_GAIN)};
const vec3 NIGHT_GLOW = ${glslVec3(NIGHT_GLOW)};
const vec3 MOON_DISC = ${glslVec3(MOON_DISC)};
const float SUN_RADIUS = 0.0125;
const float MOON_RADIUS = 0.022;
const float UNDERWATER_SKY_GLOW = 3.0;
const float STAR_GRID = 180.0;
const float STAR_GAIN = 2.5;
const float STAR_RARITY = 0.965;
const float HORIZON_BAND = 0.09;
const float HORIZON_FOG = 0.35;

vec3 starHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

vec3 stars(vec3 dir) {
  vec3 p = uStarRot * dir * STAR_GRID;
  vec3 cell = floor(p);
  vec3 h = starHash(cell);
  float d = length(p - (cell + 0.25 + 0.5 * h));
  float aa = length(fwidth(p));
  float core = 1.0 - smoothstep(0.0, 0.12 + aa, d);
  float brightness = pow(max(h.x - STAR_RARITY, 0.0) / (1.0 - STAR_RARITY), 3.0) * STAR_GAIN / max(aa * 4.0, 1.0);
  float twinkle = 0.7 + 0.3 * sin(uTime * (1.5 + 4.0 * h.y) + h.z * 40.0);
  vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.86, 0.68), h.z);
  vec3 r = uStarRot * dir;
  float band = exp(-r.y * r.y * 14.0) * (0.4 + 0.6 * cFbm(r.xz * 9.0 + r.y * 3.0, 4));
  return tint * (brightness * core * twinkle) + vec3(0.0012, 0.0014, 0.002) * band;
}

vec3 sunDisc(vec3 dir) {
  float ang = acos(clamp(dot(dir, uSkySun), -1.0, 1.0));
  float aa = fwidth(ang);
  float cover = 1.0 - smoothstep(SUN_RADIUS - aa, SUN_RADIUS + aa, ang);
  float r = clamp(ang / SUN_RADIUS, 0.0, 1.0);
  vec3 limb = pow(vec3(sqrt(1.0 - r * r)), vec3(0.35, 0.48, 0.62));
  return uSunDiscColor * limb * cover;
}

vec3 moonDisc(vec3 dir) {
  float ang = acos(clamp(dot(dir, uMoonDir), -1.0, 1.0));
  float glow = exp(-ang / (MOON_RADIUS * 2.5)) * 0.03;
  vec3 t = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
  vec3 b = cross(t, uMoonDir);
  vec2 q = vec2(dot(dir, t), dot(dir, b)) / MOON_RADIUS;
  float r2 = dot(q, q);
  float aa = fwidth(r2) * 1.5;
  float cover = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r2);
  float maria = smoothstep(0.48, 0.7, cNoise(q * 2.2 + 5.0) * 0.65 + cNoise(q * 5.5) * 0.35);
  float limb = mix(0.7, 1.0, sqrt(max(1.0 - r2, 0.0)));
  float visible = smoothstep(-0.02, 0.04, dir.y);
  return (MOON_DISC * mix(1.0, 0.6, maria) * limb * cover + MOON_DISC * glow) * visible;
}

void main() {
  vec3 dir = normalize(vDir);
  float up = max(dir.y, 0.0);
  vec3 col = skyRadiance(dir, uSkySun, SKY_GAIN) + skyRadiance(dir, uMoonDir, MOON_SKY_GAIN);
  col += NIGHT_GLOW * (1.0 + 2.0 * pow(1.0 - up, 3.0));
  vec4 cloud = cloudLayer(dir, uCloudLightDir);
  if (uCapture < 0.5) {
    col += stars(dir) * (uStarGain * smoothstep(0.0, 0.12, dir.y) * (1.0 - cloud.a)) + sunDisc(dir);
  }
  col += moonDisc(dir);
  col = mix(col, cloud.rgb, cloud.a);
  // Above the horizon the haze band only tints, so a sunset glow survives; below it is the hazy far
  // land the world's fog fades into.
  vec3 ring = dvFogRing(dir);
  float haze = (1.0 - smoothstep(-0.01, HORIZON_BAND, dir.y)) * mix(HORIZON_FOG, 1.0, smoothstep(0.0, -0.02, dir.y));
  col = mix(col, ring, haze);
  if (uCapture > 0.5) col = mix(col, uGround, smoothstep(0.0, -0.1, dir.y));
  // From under water the sky is lost in the water's own colour, brightest straight up.
  else if (uUnderwater > 0.5) col = uFogColor * (1.0 + UNDERWATER_SKY_GLOW * up);
  gl_FragColor = vec4(col, 1.0);
}
`;

function readPinnedTime() {
  const raw = new URLSearchParams(location.search).get('time');
  const t = raw === null ? NaN : Number(raw);
  return Number.isFinite(t) ? THREE.MathUtils.euclideanModulo(t, 1) : null;
}

// Cosine-weighted directions over the upper hemisphere, for sky irradiance (ambient).
function hemisphereSamples() {
  const samples = [];
  const RINGS = 3;
  const AZIMUTHS = 8;
  let total = 0;
  for (let i = 0; i < RINGS; i++) {
    const theta = ((i + 0.5) / RINGS) * (Math.PI / 2);
    for (let j = 0; j < AZIMUTHS; j++) {
      const phi = ((j + 0.5 * i) / AZIMUTHS) * Math.PI * 2;
      const dir = new THREE.Vector3().setFromSphericalCoords(1, theta, phi);
      const weight = Math.cos(theta) * Math.sin(theta);
      samples.push({ dir, weight });
      total += weight;
    }
  }
  for (const s of samples) s.weight /= total;
  return samples;
}

export class Sky {
  constructor(pipeline, clouds, events) {
    this.renderer = pipeline.renderer;
    this.scene = pipeline.scene;
    this.uniforms = pipeline.uniforms;
    this.clouds = clouds;
    this.events = events;

    const pinned = readPinnedTime();
    this.pinned = pinned !== null;
    this.timeOfDay = this.pinned ? pinned : START_TIME;
    this.sunDir = new THREE.Vector3();
    this.moonDir = new THREE.Vector3();
    this.keyDir = new THREE.Vector3(0, 1, 0);
    this.envClock = ENV_REFRESH;
    this.samples = hemisphereSamples();
    this.sunPathAxis = new THREE.Vector3(0, -Math.sin(SUN_TILT), Math.cos(SUN_TILT));
    this.rgb = [0, 0, 0];
    this.fogProbe = new THREE.Vector3();
    this.ringRgb = [0, 0, 0];
    this.starSpin = new THREE.Matrix4();

    this.material = this.createMaterial();
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), this.material);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.dome.layers.enable(SKY_LAYER);
    this.scene.add(this.dome);
    this.createEnvironment();

    this.placeCelestials();
    this.night = this.isNight();
  }

  createMaterial() {
    const u = this.uniforms;
    return new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uTime: u.uTime,
        uFogColor: u.uFogColor,
        uFogRing: u.uFogRing,
        uUnderwater: u.uUnderwater,
        uSkySun: { value: this.sunDir },
        uMoonDir: { value: this.moonDir },
        uCloudLightDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunDiscColor: { value: new THREE.Color() },
        uStarGain: { value: 0 },
        uStarRot: { value: new THREE.Matrix3() },
        uCapture: { value: 0 },
        uGround: { value: new THREE.Color() },
        ...this.clouds.uniforms,
      },
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    });
  }

  // The sky alone is captured into a cube and prefiltered into scene.environment: reflections
  // (water, metal) and ambient for standard materials.
  createEnvironment() {
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(ENV_SIZE, { type: THREE.HalfFloatType });
    this.cubeCamera = new THREE.CubeCamera(0.1, 10, this.cubeTarget);
    for (const cam of this.cubeCamera.children) cam.layers.set(SKY_LAYER);
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmremTarget = null;
  }

  refreshEnvironment() {
    this.material.uniforms.uCapture.value = 1;
    this.cubeCamera.update(this.renderer, this.scene);
    this.material.uniforms.uCapture.value = 0;
    this.pmremTarget = this.pmrem.fromCubemap(this.cubeTarget.texture, this.pmremTarget);
    this.scene.environment = this.pmremTarget.texture;
  }

  setTime(t) {
    const next = THREE.MathUtils.euclideanModulo(t, 1);
    if (Math.abs(next - this.timeOfDay) > ENV_JUMP) this.envClock = ENV_REFRESH;
    this.timeOfDay = next;
  }

  isNight() {
    return this.sunDir.y < NIGHT_SUN_Y;
  }

  placeCelestials() {
    const a = (this.timeOfDay - 0.25) * Math.PI * 2;
    this.sunDir.set(Math.cos(a), Math.sin(a) * Math.cos(SUN_TILT), Math.sin(a) * Math.sin(SUN_TILT));
    this.moonDir.copy(this.sunDir).negate();
    this.starSpin.makeRotationAxis(this.sunPathAxis, -a);
    this.material.uniforms.uStarRot.value.setFromMatrix4(this.starSpin);
  }

  update(dt) {
    if (!this.pinned) this.timeOfDay = (this.timeOfDay + dt / DAY_LENGTH) % 1;
    this.placeCelestials();
    this.updateKeyLight();
    this.updateColours();
    this.emitTransitions();

    this.envClock += dt;
    if (this.envClock >= ENV_REFRESH) {
      this.envClock = 0;
      this.refreshEnvironment();
    }
  }

  // The sun by day, the moon by night: one shadowed directional light covers both.
  updateKeyLight() {
    const target = this.sunDir.y >= 0 ? this.sunDir : this.moonDir;
    if (this.keyDir.angleTo(target) > KEY_DIR_STEP) this.keyDir.copy(target);
    this.uniforms.uSunDir.value.copy(this.keyDir);

    const sunT = sunTransmit(this.rgb, this.sunDir.y, 1);
    const dim = 1 - this.clouds.sunDimming();
    const sunUp = smoothstep(0, RISE_FADE, this.sunDir.y) * SUN_LIGHT * dim;
    const moonUp = smoothstep(0, RISE_FADE, this.moonDir.y) * dim;
    this.uniforms.uSunColor.value.setRGB(
      sunT[0] * sunUp + MOON_LIGHT[0] * moonUp,
      sunT[1] * sunUp + MOON_LIGHT[1] * moonUp,
      sunT[2] * sunUp + MOON_LIGHT[2] * moonUp,
    );
    const disc = SUN_DISC * smoothstep(-0.02, 0.01, this.sunDir.y);
    this.material.uniforms.uSunDiscColor.value.setRGB(sunT[0] * disc, sunT[1] * disc, sunT[2] * disc);
  }

  skyAt(dir) {
    const out = this.rgb;
    out[0] = NIGHT_GLOW[0];
    out[1] = NIGHT_GLOW[1];
    out[2] = NIGHT_GLOW[2];
    addSkyRadiance(out, dir, this.sunDir, SKY_GAIN);
    addSkyRadiance(out, dir, this.moonDir, MOON_SKY_GAIN);
    return out;
  }

  updateColours() {
    const u = this.uniforms;
    const sunY = this.sunDir.y;
    u.uDaylight.value = smoothstep(DAYLIGHT_RANGE[0], DAYLIGHT_RANGE[1], sunY);
    this.material.uniforms.uStarGain.value = smoothstep(STARS_RANGE[0], STARS_RANGE[1], sunY);

    const ambient = u.uAmbientColor.value.setRGB(0, 0, 0);
    for (const { dir, weight } of this.samples) {
      const L = this.skyAt(dir);
      ambient.r += L[0] * weight;
      ambient.g += L[1] * weight;
      ambient.b += L[2] * weight;
    }
    ambient.multiplyScalar(AMBIENT_GAIN);
    ambient.r += NIGHT_AMBIENT[0];
    ambient.g += NIGHT_AMBIENT[1];
    ambient.b += NIGHT_AMBIENT[2];
    const key = u.uSunColor.value;
    const keyUp = Math.max(this.keyDir.y, 0);
    this.material.uniforms.uGround.value.setRGB(
      GROUND_ALBEDO[0] * (key.r * keyUp + ambient.r),
      GROUND_ALBEDO[1] * (key.g * keyUp + ambient.g),
      GROUND_ALBEDO[2] * (key.b * keyUp + ambient.b),
    );

    this.updateFogRing();

    this.updateCloudLight(sunY, ambient);
  }

  // The horizon sky around the compass (the world shader adds its own glow toward the sun);
  // uFogColor is the ring's mean.
  updateFogRing() {
    const u = this.uniforms;
    const mean = u.uFogColor.value.setRGB(0, 0, 0);
    for (let k = 0; k < FOG_RING_SIZE; k++) {
      const a = ((k / FOG_RING_SIZE) - 0.5) * Math.PI * 2;
      this.fogProbe.set(Math.cos(a), FOG_HORIZON_Y, Math.sin(a)).normalize();
      const L = this.skyAt(this.fogProbe);
      const luma = 0.2126 * L[0] + 0.7152 * L[1] + 0.0722 * L[2];
      const c = u.uFogRing.value[k];
      c.setRGB(
        (luma + (L[0] - luma) * FOG_SATURATION) * FOG_TONE[0],
        (luma + (L[1] - luma) * FOG_SATURATION) * FOG_TONE[1],
        (luma + (L[2] - luma) * FOG_SATURATION) * FOG_TONE[2],
      );
      mean.add(c);
    }
    mean.multiplyScalar(1 / FOG_RING_SIZE);
  }

  // Clouds stay sunlit a while after sunset (they are high up), then switch to moonlight.
  updateCloudLight(sunY, ambient) {
    const u = this.uniforms;
    const cu = this.clouds.uniforms;
    const sunLit = sunY > CLOUD_SUNSET_Y;
    this.material.uniforms.uCloudLightDir.value.copy(sunLit ? this.sunDir : this.moonDir);
    if (sunLit) {
      const t = sunTransmit(this.rgb, sunY, CLOUD_PATH);
      const k = smoothstep(CLOUD_SUNSET_Y, RISE_FADE, sunY) * SUN_LIGHT * CLOUD_LIGHT;
      cu.uCloudSun.value.setRGB(t[0] * k, t[1] * k, t[2] * k);
    } else {
      const k = smoothstep(0, RISE_FADE, this.moonDir.y) * CLOUD_LIGHT * CLOUD_NIGHT;
      cu.uCloudSun.value.setRGB(MOON_LIGHT[0] * k, MOON_LIGHT[1] * k, MOON_LIGHT[2] * k);
    }
    const night = THREE.MathUtils.lerp(CLOUD_NIGHT, 1, u.uDaylight.value);
    const grey = (ambient.r + ambient.g + ambient.b) / 3;
    cu.uCloudAmbient.value.setRGB(
      THREE.MathUtils.lerp(grey, ambient.r, CLOUD_AMBIENT_SATURATION),
      THREE.MathUtils.lerp(grey, ambient.g, CLOUD_AMBIENT_SATURATION),
      THREE.MathUtils.lerp(grey, ambient.b, CLOUD_AMBIENT_SATURATION),
    ).multiplyScalar(CLOUD_AMBIENT * night);
  }

  emitTransitions() {
    const night = this.isNight();
    if (night === this.night) return;
    this.night = night;
    this.events.emit(night ? 'time:night' : 'time:day');
  }
}
