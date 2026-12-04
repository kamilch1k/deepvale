// Materials for the first-person hands and held things: scanned CC0 Poly Haven surfaces (public/vm,
// downsized) and the block scans (public/tex). Every view model material is drawn in the front slice of
// the depth range, so the hand never sinks into a wall it is pressed against, and takes the local block
// light, so a hand in a torch-lit cave is lit like the cave walls.
import * as THREE from 'three';
import { addShaderPatch, litByLocalLight } from '../fx/localLight.js';

const BASE = import.meta.env?.BASE_URL ?? '/';
const VM_DIR = `${BASE}vm/`;
const TEX_DIR = `${BASE}tex/`;
// Fraction of the depth range (from the near plane) the view model is squeezed into.
export const DEPTH_SLICE = 0.08;
const ANISOTROPY = 8;
// Metres one texture tile covers on the model.
const TILE = { linen: 0.16, glove: 0.22, leather: 0.12, wood: 0.45, yew: 0.5, steel: 0.3, stone: 0.5 };
// The yew scan's grain runs across the image; swept limbs take v along their length, so it is turned.
const YEW_TURN = Math.PI / 2;
// Worn glove leather: the scan's roughness map scaled up from its glossy, polished look.
const GLOVE_ROUGHNESS = 1.4;

// Pulls a material's depth into the front slice of the depth range (glDepthRange-style). Point lights are
// left out: a held torch's light sits a hand's width away and would burn the glove white, so the hand
// takes that flame through the local light instead.
export function inFront(material) {
  addShaderPatch(material, 'vm-front', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
gl_Position.z = mix(-gl_Position.w, gl_Position.z, ${DEPTH_SLICE});`);
    // `shader` is the renderer's program parameters; three.js writes this count into the light loops.
    shader.numPointLights = 0;
  });
  return material;
}

// Standard-material setup shared by every view model surface.
export function prepare(material, localLight) {
  litByLocalLight(material, localLight);
  return inFront(material);
}

export function createViewmodelMaterials(localLight) {
  const loader = new THREE.TextureLoader();
  const load = (file, tile, color) => {
    const tex = loader.load(file);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1 / tile, 1 / tile);
    tex.anisotropy = ANISOTROPY;
    tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return tex;
  };
  const vm = (name, tile, color = true) => load(`${VM_DIR}${name}.jpg`, tile, color);
  const block = (name, tile, color = true) => load(`${TEX_DIR}${name}.jpg`, tile, color);
  const make = (Type, params) => prepare(new Type(params), localLight);

  const turned = (tex) => {
    tex.rotation = YEW_TURN;
    return tex;
  };
  const linen = vm('linen_a', TILE.linen);
  const linenNormal = vm('linen_n', TILE.linen, false);
  const stoneOrm = block('stone_m', TILE.stone, false);
  const steelRough = vm('steel_r', TILE.steel, false);
  const steelNormal = vm('steel_n', TILE.steel, false);
  const steel = (color, roughness) => make(THREE.MeshStandardMaterial, {
    color, metalness: 1, roughness, roughnessMap: steelRough, normalMap: steelNormal, normalScale: new THREE.Vector2(0.35, 0.35),
  });

  return {
    sleeve: make(THREE.MeshPhysicalMaterial, {
      map: linen,
      normalMap: linenNormal,
      roughness: 0.95,
      sheen: 0.6,
      sheenRoughness: 0.75,
      sheenColor: new THREE.Color(0.85, 0.8, 0.7),
    }),
    glove: make(THREE.MeshStandardMaterial, {
      map: vm('glove_a', TILE.glove),
      normalMap: vm('glove_n', TILE.glove, false),
      roughnessMap: vm('glove_r', TILE.glove, false),
      roughness: GLOVE_ROUGHNESS,
    }),
    leather: make(THREE.MeshStandardMaterial, {
      map: vm('leather_a', TILE.leather),
      normalMap: vm('leather_n', TILE.leather, false),
      roughness: 0.6,
    }),
    wood: make(THREE.MeshStandardMaterial, {
      map: vm('wood_a', TILE.wood),
      normalMap: vm('wood_n', TILE.wood, false),
      roughnessMap: vm('wood_r', TILE.wood, false),
      color: new THREE.Color(0.86, 0.78, 0.68),
      roughness: 0.9,
    }),
    yew: make(THREE.MeshPhysicalMaterial, {
      map: turned(vm('yew_a', TILE.yew)),
      normalMap: turned(vm('yew_n', TILE.yew, false)),
      roughness: 0.5,
      clearcoat: 0.35,
      clearcoatRoughness: 0.4,
    }),
    stone: make(THREE.MeshStandardMaterial, {
      map: block('stone_a', TILE.stone),
      normalMap: block('stone_n', TILE.stone, false),
      roughnessMap: stoneOrm,
      aoMap: stoneOrm,
      color: new THREE.Color(0.8, 0.78, 0.76),
      roughness: 1,
    }),
    iron: steel(new THREE.Color(0.56, 0.57, 0.58), 0.75),
    gem: steel(new THREE.Color(0.42, 0.62, 0.78), 0.45),
    darkSteel: steel(new THREE.Color(0.22, 0.2, 0.21), 0.55),
    brass: steel(new THREE.Color(0.75, 0.56, 0.3), 0.6),
    ember: make(THREE.MeshStandardMaterial, {
      color: 0x1a0804, emissive: new THREE.Color(1.0, 0.32, 0.06), emissiveIntensity: 2.2, roughness: 0.6,
    }),
    string: make(THREE.MeshStandardMaterial, { color: 0xcfc3a6, roughness: 0.85 }),
    horn: make(THREE.MeshStandardMaterial, { color: 0x2a2219, roughness: 0.45 }),
    feather: make(THREE.MeshStandardMaterial, { color: 0xe6dfcf, roughness: 0.9, side: THREE.DoubleSide }),
    char: make(THREE.MeshStandardMaterial, {
      map: linen,
      normalMap: linenNormal,
      color: new THREE.Color(0.16, 0.12, 0.09),
      roughness: 1,
    }),
  };
}
