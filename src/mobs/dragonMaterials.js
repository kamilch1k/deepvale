// Dragon materials: scaled hide (physical, sheen + thin clearcoat), wing membrane that glows red-orange
// when the sun shines through it, keratin (horns, spikes, teeth, claws; vertex coloured), eyes, mouth lining.
// The hide and membrane textures are baked once, a few rows per frame (pumpBakes), into shared
// DataTextures, so a dragon appearing never stalls a frame.
import * as THREE from 'three';
import { bakeHide, bakeMembrane } from './dragonHide.js';

const HIDE_SIZE = 512;
const MEMBRANE_SIZE = 256;
const BAKE_BUDGET_MS = 3;
const ANISOTROPY = 8;
const LEATHER_URL = `${import.meta.env?.BASE_URL ?? '/'}models/dragon_leather.jpg`;

const HIDE_FILL = [40, 34, 30, 255];
const MEMBRANE_FILL = [60, 25, 18, 255];
const FLAT_NORMAL = [128, 128, 255, 255];
const ORM_FILL = [255, 150, 0, 255];

const EYE_GLOW = 3.5;
const HURT_COLOR = new THREE.Color(0.9, 0.08, 0.04);
const THROAT_COLOR = new THREE.Color(1, 0.42, 0.1);
const THROAT_GLOW = 6;
// Sunlight through the membrane: tint, diffuse wrap term and the forward-scatter lobe.
const MEMBRANE_TRANSMIT = new THREE.Color(1.0, 0.32, 0.12);
const TRANSMIT_WRAP = 0.35;
const TRANSMIT_LOBE = 2.2;
const TRANSMIT_POWER = 5;

let shared = null;

function dataTexture(size, fill, srgb) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) data.set(fill, i);
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = ANISOTROPY;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function readPixels(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height);
}

function createShared() {
  const hide = {
    map: dataTexture(HIDE_SIZE, HIDE_FILL, true),
    normal: dataTexture(HIDE_SIZE, FLAT_NORMAL, false),
    orm: dataTexture(HIDE_SIZE, ORM_FILL, false),
  };
  const membrane = {
    map: dataTexture(MEMBRANE_SIZE, MEMBRANE_FILL, true),
    normal: dataTexture(MEMBRANE_SIZE, FLAT_NORMAL, false),
  };
  const jobs = [];
  const queueHide = (leather) => {
    const out = { albedo: hide.map.image.data, normal: hide.normal.image.data, orm: hide.orm.image.data };
    jobs.push({ run: bakeHide(HIDE_SIZE, leather, out), textures: Object.values(hide) });
  };
  jobs.push({
    run: bakeMembrane(MEMBRANE_SIZE, { albedo: membrane.map.image.data, normal: membrane.normal.image.data }),
    textures: Object.values(membrane),
  });
  new THREE.ImageLoader().load(LEATHER_URL, (image) => queueHide(readPixels(image)), undefined, () => queueHide(null));
  return { hide, membrane, jobs };
}

// Advance the texture bakes within a small per-frame budget.
export function pumpBakes() {
  if (!shared || !shared.jobs.length) return;
  const end = performance.now() + BAKE_BUDGET_MS;
  while (shared.jobs.length && performance.now() < end) {
    const job = shared.jobs[0];
    if (!job.run.next().done) continue;
    for (const tex of job.textures) tex.needsUpdate = true;
    shared.jobs.shift();
  }
}

function patchMembrane(material, uniforms) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uSunView;
uniform vec3 uSunColor;
uniform float uDaylight;
uniform vec3 uTransmit;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
{
  // Veins are darker in the albedo and block more light; the open membrane glows.
  float dvThin = clamp(dot(diffuseColor.rgb, vec3(0.3333)) * 6.0, 0.0, 1.5);
  float dvBack = max(dot(-normal, uSunView), 0.0);
  float dvLobe = pow(max(dot(-normalize(vViewPosition), uSunView), 0.0), ${TRANSMIT_POWER.toFixed(1)});
  totalEmissiveRadiance += uTransmit * uSunColor * uDaylight * dvThin * dvBack
    * (${TRANSMIT_WRAP.toFixed(2)} + dvLobe * ${TRANSMIT_LOBE.toFixed(2)});
}`);
  };
}

// One set per dragon (hurt flash and throat glow are per dragon); textures are shared.
export function createDragonMaterials(renderUniforms) {
  shared ??= createShared();
  const { hide, membrane } = shared;
  const translucency = {
    uSunView: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: renderUniforms.uSunColor,
    uDaylight: renderUniforms.uDaylight,
    uTransmit: { value: MEMBRANE_TRANSMIT },
  };
  const materials = {
    hide: new THREE.MeshPhysicalMaterial({
      map: hide.map,
      normalMap: hide.normal,
      roughnessMap: hide.orm,
      aoMap: hide.orm,
      roughness: 1,
      metalness: 0,
      sheen: 0.35,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(0.55, 0.47, 0.4),
      clearcoat: 0.15,
      clearcoatRoughness: 0.45,
      emissive: HURT_COLOR,
      emissiveIntensity: 0,
    }),
    membrane: new THREE.MeshStandardMaterial({
      map: membrane.map,
      normalMap: membrane.normal,
      roughness: 0.6,
      metalness: 0,
      side: THREE.DoubleSide,
      alphaTest: 0.5,
      emissive: HURT_COLOR,
      emissiveIntensity: 0,
    }),
    keratin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 }),
    eyes: new THREE.MeshPhysicalMaterial({
      color: 0x2a1500,
      emissive: 0xffa030,
      emissiveIntensity: EYE_GLOW,
      roughness: 0.2,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
    }),
    mouth: new THREE.MeshStandardMaterial({ color: 0x4a1210, roughness: 0.35, emissive: THROAT_COLOR, emissiveIntensity: 0 }),
  };
  patchMembrane(materials.membrane, translucency);
  materials.translucency = translucency;
  return materials;
}

// Per frame: sun direction into view space for the membrane, hurt flash (0..1), throat glow (0..1).
export function updateDragonMaterials(materials, camera, sunDir, hurt, throat) {
  materials.translucency.uSunView.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
  materials.hide.emissiveIntensity = hurt;
  materials.membrane.emissiveIntensity = hurt;
  materials.mouth.emissiveIntensity = throat * THROAT_GLOW;
  materials.eyes.emissiveIntensity = EYE_GLOW * (1 + throat);
}

export function disposeDragonMaterials(materials) {
  for (const [key, m] of Object.entries(materials)) if (key !== 'translucency') m.dispose();
}
