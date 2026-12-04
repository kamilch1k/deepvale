// Meshes for dropped items: one instanced cube for every block drop (sampling the block texture arrays per
// instance) and one instanced layered card for everything else (sampling an atlas of the item icons).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CUTOUT_ALPHA_CUTOFF } from '../blocks/textures.js';
import { iconCanvas, ICON_SIZE } from './icons.js';
import { litByLocalLight } from '../fx/localLight.js';

const ATLAS_CELLS = 8;
// Stacked alpha-tested copies of the icon read as a thin extruded cut-out from any angle.
const CARD_LAYERS = 5;
const CARD_THICKNESS = 0.06;
const CARD_ROUGHNESS = 0.55;
const CARD_ALPHA_TEST = 0.5;
// How much of the texture's baked ambient occlusion darkens the cube faces.
const ORM_AO = 0.6;
// BoxGeometry face order: +x, -x, +y, -y, +z, -z; aFace 0 top, 1 bottom, 2 side.
const BOX_FACES = [2, 2, 0, 1, 2, 2];
const VERTS_PER_FACE = 4;

function cubeGeometry() {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const face = new Float32Array(BOX_FACES.length * VERTS_PER_FACE);
  BOX_FACES.forEach((kind, i) => face.fill(kind, i * VERTS_PER_FACE, (i + 1) * VERTS_PER_FACE));
  geo.setAttribute('aFace', new THREE.BufferAttribute(face, 1));
  return geo;
}

function cardGeometry() {
  const layers = Array.from({ length: CARD_LAYERS }, (_, i) => {
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.translate(0, 0, (i / (CARD_LAYERS - 1) - 0.5) * CARD_THICKNESS);
    return plane;
  });
  return mergeGeometries(layers);
}

function blockMaterial(textures) {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tDropAlbedo = { value: textures.albedo };
    shader.uniforms.tDropOrm = { value: textures.orm };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aFace;
attribute vec3 aLayers;
attribute vec2 aTexScale;
varying float vLayer;
varying vec2 vDropUv;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vLayer = aFace < 0.5 ? aLayers.x : (aFace < 1.5 ? aLayers.y : aLayers.z);
vDropUv = uv / (aFace < 1.5 ? aTexScale.x : aTexScale.y);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform highp sampler2DArray tDropAlbedo;
uniform highp sampler2DArray tDropOrm;
varying float vLayer;
varying vec2 vDropUv;`)
      .replace('#include <map_fragment>', `vec4 dropTexel = texture(tDropAlbedo, vec3(vDropUv, vLayer));
if (dropTexel.a < ${CUTOUT_ALPHA_CUTOFF.toFixed(2)}) discard;
vec3 dropOrm = texture(tDropOrm, vec3(vDropUv, vLayer)).rgb;
diffuseColor.rgb *= dropTexel.rgb * mix(1.0, dropOrm.r, ${ORM_AO.toFixed(2)});`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * dropOrm.g;');
  };
  material.customProgramCacheKey = () => 'deepvale-drop-block';
  return material;
}

// Offsets the card's 0..1 uv into the instance's atlas cell; works for the colour and the shadow pass.
function useAtlasCells(material, key) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 aCell;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
vMapUv = (uv + aCell) * ${(1 / ATLAS_CELLS).toFixed(6)};`);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// Item icons copied into one texture as they are first dropped.
class IconAtlas {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ATLAS_CELLS * ICON_SIZE;
    this.canvas.height = ATLAS_CELLS * ICON_SIZE;
    this.ctx = this.canvas.getContext('2d');
    this.cells = new Map();
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
  }

  // Atlas cell [column, row counted from the bottom] of an item's icon.
  cellOf(item) {
    let cell = this.cells.get(item);
    if (cell) return cell;
    const n = this.cells.size;
    if (n >= ATLAS_CELLS * ATLAS_CELLS) throw new Error('drops: icon atlas is full');
    const col = n % ATLAS_CELLS;
    const row = Math.floor(n / ATLAS_CELLS);
    this.ctx.drawImage(iconCanvas(item), col * ICON_SIZE, row * ICON_SIZE);
    this.texture.needsUpdate = true;
    cell = [col, ATLAS_CELLS - 1 - row];
    this.cells.set(item, cell);
    return cell;
  }
}

function instanced(geometry, material, capacity) {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function instanceAttribute(geometry, name, capacity, size) {
  const attr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size);
  attr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name, attr);
  return attr;
}

// The two instanced meshes, their per-instance attributes and the icon atlas. Both take the torch light
// around the camera, like debris and the view model, so drops in a lit tunnel are not black.
export function createDropMeshes(textures, capacity, localLight) {
  const cubeGeo = cubeGeometry();
  const cubeMaterial = blockMaterial(textures);
  litByLocalLight(cubeMaterial, localLight);
  const cubes = instanced(cubeGeo, cubeMaterial, capacity);
  const atlas = new IconAtlas();
  const cardGeo = cardGeometry();
  const cardMaterial = useAtlasCells(new THREE.MeshStandardMaterial({
    map: atlas.texture,
    alphaTest: CARD_ALPHA_TEST,
    side: THREE.DoubleSide,
    roughness: CARD_ROUGHNESS,
    metalness: 0,
  }), 'deepvale-drop-card');
  litByLocalLight(cardMaterial, localLight);
  const cards = instanced(cardGeo, cardMaterial, capacity);
  cards.customDepthMaterial = useAtlasCells(new THREE.MeshDepthMaterial({
    map: atlas.texture,
    alphaTest: CARD_ALPHA_TEST,
    depthPacking: THREE.RGBADepthPacking,
  }), 'deepvale-drop-card-depth');
  return {
    cubes,
    cards,
    atlas,
    layers: instanceAttribute(cubeGeo, 'aLayers', capacity, 3),
    texScale: instanceAttribute(cubeGeo, 'aTexScale', capacity, 2),
    cells: instanceAttribute(cardGeo, 'aCell', capacity, 2),
  };
}
