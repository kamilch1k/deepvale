// Render pipeline: renderer, scene, camera, the shared world uniforms, the sun/moon key light with a
// camera-following stabilised shadow map, sky + clouds + environment, and the post chain.
import * as THREE from 'three';
import { createChunkMaterials } from './chunkMaterial.js';
import { Sky } from './sky.js';
import { Clouds } from './clouds.js';
import { PostChain } from './post.js';
import { FOG_RING_SIZE } from './worldShader.js';
import { FarTerrain, FAR_RADIUS } from './farTerrain.js';
import { CHUNK } from '../world/constants.js';

const NEAR = 0.05;
const FAR_PADDING = 64;
const MAX_PIXEL_RATIO = { high: 1.5, medium: 1 };
const TONE_MAPPING = THREE.ACESFilmicToneMapping;
const DAY_EXPOSURE = 1.0;
const NIGHT_EXPOSURE = 1.4;

// Sun shadow: a fixed-size box that follows the camera, its centre snapped to whole shadow texels so
// the map does not shimmer as the player walks. Biases are in texels so both map sizes behave alike.
const SHADOW_MAP_SIZE = { high: 4096, medium: 2048 };
const SHADOW_EXTENT = 80;
const SHADOW_DISTANCE = 240;
const SHADOW_LEAD = 20;
const SHADOW_BIAS = -0.0003;
const SHADOW_NORMAL_BIAS_TEXELS = 1.25;

// Fog: above water uFogDensity is 1 / the far terrain's edge distance (the world materials build a
// haze plus edge wall from it); underwater it is extinction per metre.
const WATER_FOG_DENSITY = 0.075;
const WATER_FOG_COLOR = new THREE.Color(0.03, 0.12, 0.15);
const WATER_FOG_NIGHT = 0.08;

// Standard materials (mobs, items, viewmodel) take ambient from scene.environment; underground the
// sky must not light them, so the environment fades out while the camera has no sky above it.
// World materials gate the sky by their own vertex sky light, so they bind the sky env directly.
const CAVE_ENV_INTENSITY = 0.05;
const ENV_FADE_RATE = 1.5;

function createRenderer(canvas) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE_MAPPING;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  return renderer;
}

function createUniforms() {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uDaylight: { value: 1 },
    uSunColor: { value: new THREE.Color() },
    uAmbientColor: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uFogRing: { value: Array.from({ length: FOG_RING_SIZE }, () => new THREE.Color()) },
    uFogDensity: { value: 0.01 },
    uWind: { value: 0 },
    uUnderwater: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
  };
}

export class RenderPipeline {
  constructor(game) {
    this.game = game;
    this.settings = game.settings;
    this.elapsed = 0;

    this.renderer = createRenderer(game.canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.settings.get('fov'), innerWidth / innerHeight, NEAR);
    this.scene.add(this.camera);
    this.uniforms = createUniforms();

    this.clouds = new Clouds(this.uniforms);
    this.sky = new Sky(this, this.clouds, game.events);
    this.keyLight = this.createKeyLight();
    this.chunkMaterials = createChunkMaterials(game.textures, this.uniforms);
    this.worldMaterials = Object.values(this.chunkMaterials);
    this.boundEnv = null;
    this.post = new PostChain(this.renderer, this.scene, this.camera, this.uniforms);
    this.farTerrain = new FarTerrain(game, this);

    this.shadowRight = new THREE.Vector3();
    this.shadowUp = new THREE.Vector3();
    this.shadowCentre = new THREE.Vector3();
    this.lookDir = new THREE.Vector3();

    this.applyViewDistance();
    this.applyQuality();
    this.game.events.on('settings:changed', ({ key }) => this.onSetting(key));
    addEventListener('resize', () => this.resize());
  }

  get sunDir() {
    return this.sky.sunDir;
  }

  get timeOfDay() {
    return this.sky.timeOfDay;
  }

  isNight() {
    return this.sky.isNight();
  }

  setTime(t) {
    this.sky.setTime(t);
  }

  createKeyLight() {
    const light = new THREE.DirectionalLight(0xffffff, Math.PI);
    light.castShadow = this.settings.get('shadows');
    const cam = light.shadow.camera;
    cam.left = -SHADOW_EXTENT;
    cam.right = SHADOW_EXTENT;
    cam.top = SHADOW_EXTENT;
    cam.bottom = -SHADOW_EXTENT;
    cam.near = 1;
    cam.far = SHADOW_DISTANCE * 2;
    cam.updateProjectionMatrix();
    light.shadow.bias = SHADOW_BIAS;
    this.scene.add(light, light.target);
    return light;
  }

  onSetting(key) {
    if (key === 'fov') {
      this.camera.fov = this.settings.get('fov');
      this.camera.updateProjectionMatrix();
    } else if (key === 'viewDistance') {
      this.applyViewDistance();
    } else if (key === 'shadows') {
      this.keyLight.castShadow = this.settings.get('shadows');
    } else if (key === 'quality') {
      this.applyQuality();
    }
  }

  applyViewDistance() {
    this.viewEdge = this.settings.get('viewDistance') * CHUNK;
    this.camera.far = Math.max(this.viewEdge, FAR_RADIUS) + FAR_PADDING;
    this.camera.updateProjectionMatrix();
  }

  applyQuality() {
    const quality = this.settings.get('quality');
    this.pixelRatioCap = MAX_PIXEL_RATIO[quality];
    const size = SHADOW_MAP_SIZE[quality];
    const shadow = this.keyLight.shadow;
    if (shadow.mapSize.x !== size) {
      shadow.mapSize.set(size, size);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this.shadowTexel = (SHADOW_EXTENT * 2) / size;
    shadow.normalBias = this.shadowTexel * SHADOW_NORMAL_BIAS_TEXELS;
    this.post.configure(quality);
    this.resize();
  }

  resize() {
    const pixelRatio = Math.min(devicePixelRatio, this.pixelRatioCap);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.post.setSize(innerWidth, innerHeight, pixelRatio);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    this.elapsed += dt;
    const u = this.uniforms;
    u.uTime.value = this.elapsed;
    this.camera.updateMatrixWorld();
    u.uCameraPos.value.copy(this.camera.position);

    this.clouds.update(dt);
    this.sky.update(dt);
    this.updateMedium();
    this.farTerrain.update();
    this.updateKeyLight();
    this.updateEnvironment(dt);
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(NIGHT_EXPOSURE, DAY_EXPOSURE, u.uDaylight.value);
  }

  // The player controller sets uUnderwater when the eye is in water; fog follows the medium.
  updateMedium() {
    const u = this.uniforms;
    if (u.uUnderwater.value > 0.5) {
      const light = THREE.MathUtils.lerp(WATER_FOG_NIGHT, 1, u.uDaylight.value);
      u.uFogColor.value.copy(WATER_FOG_COLOR).multiplyScalar(light);
      u.uFogDensity.value = WATER_FOG_DENSITY;
    } else {
      u.uFogDensity.value = 1 / Math.max(this.viewEdge, FAR_RADIUS);
    }
  }

  updateKeyLight() {
    const light = this.keyLight;
    const dir = this.uniforms.uSunDir.value;
    light.color.copy(this.uniforms.uSunColor.value);

    // Centre the box a little ahead of the camera, where the player is looking.
    this.camera.getWorldDirection(this.lookDir);
    this.lookDir.y = 0;
    const centre = this.shadowCentre.copy(this.camera.position).addScaledVector(this.lookDir.normalize(), SHADOW_LEAD);

    // Snap the centre to the shadow texel grid in light space; the sun never reaches the zenith,
    // so dir is never parallel to world up.
    const right = this.shadowRight.crossVectors(THREE.Object3D.DEFAULT_UP, dir).normalize();
    const up = this.shadowUp.crossVectors(dir, right);
    const texel = this.shadowTexel;
    const x = Math.round(centre.dot(right) / texel) * texel;
    const y = Math.round(centre.dot(up) / texel) * texel;
    const depth = centre.dot(dir);
    centre.copy(right).multiplyScalar(x).addScaledVector(up, y).addScaledVector(dir, depth);

    light.target.position.copy(centre);
    light.position.copy(centre).addScaledVector(dir, SHADOW_DISTANCE);
    light.target.updateMatrixWorld();
    light.updateMatrixWorld();
  }

  updateEnvironment(dt) {
    const env = this.scene.environment;
    if (env && env !== this.boundEnv) {
      this.boundEnv = env;
      for (const m of this.worldMaterials) {
        m.envMap = env;
        m.needsUpdate = true;
      }
    }
    const p = this.camera.position;
    const open = this.game.world.skyExposed(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
    const target = open ? 1 : CAVE_ENV_INTENSITY;
    this.scene.environmentIntensity = THREE.MathUtils.damp(this.scene.environmentIntensity, target, ENV_FADE_RATE, dt);
  }

  render() {
    this.post.render();
  }
}
