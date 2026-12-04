// The things the first-person hand holds, built once per item and cached: tools and swords forged from
// swept hafts and lofted heads, the bow (heldBow.js), the burning torch, blocks as small textured blocks
// in their real shape, and every other item as a thick cut-out card of its icon.
// Hand frame (see arm.js): the gripped handle runs along +Y through the origin, the wrist is at +Z.
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { layerOf } from '../blocks/textures.js';
import { createLayerMaterial } from '../fx/layerMaterial.js';
import { shapeBoxes } from './blockShapes.js';
import { GRIP_RADIUS } from './arm.js';
import { sweep, path, loft, chipped, merge } from './vmGeometry.js';
import { inFront, prepare } from './vmMaterials.js';
import { buildBow } from './heldBow.js';
import { heldMesh as mesh, lashing } from './heldParts.js';
import { createHeldFlame } from './heldFlame.js';

const HAFT_BOTTOM = -0.1;
const HAFT_TOP = 0.36;
const BLOCK_SIZE = 0.085;
// Blocks sit on the closed fist, a little forward of the knuckles, turned to show three faces.
const BLOCK_SEAT = new THREE.Vector3(-0.01, 0.04, -0.03);
const BLOCK_TURN = new THREE.Euler(0.35, Math.PI / 4, 0);
const CARD_SIZE = 0.12;
const CARD_TURN = new THREE.Euler(-0.1, 0.3, 0.1);
const CARD_LAYERS = 5;
const CARD_THICKNESS = 0.004;
const CARD_ALPHA_TEST = 0.5;
const SWORD_BLADE = { wood: 0.5, stone: 0.52, iron: 0.6, gem: 0.62, dragonbane: 0.74 };
// Forged blades carry a fuller: a groove down the middle of each face, this deep (share of the thickness).
const FULLER_DEPTH = 0.45;
const FORGED = new Set(['iron', 'gem', 'dragonbane']);
// Dragonbane's fuller is inlaid with glowing ember: a strip that just shows at the groove bottom.
const INLAY_PROUD = 1.08;
const INLAY_WIDTH = 0.12;
const TORCH_HEAD_Y = 0.255;
const KNAP = 0.0035;
// Section of blades and heads: a flattened diamond (edges along v).
const DIAMOND = () => [[1, 0], [0, 1], [-1, 0], [0, -1]];
// A blade section with a fuller groove on both faces; station.f (0..1) sets how deep it runs there.
const FULLERED = (st) => {
  const d = 0.85 * (1 - FULLER_DEPTH * st.f);
  return [[0, 1], [-0.62, 0.6], [-0.85, 0.22], [-d, 0], [-0.85, -0.22], [-0.62, -0.6],
    [0, -1], [0.62, -0.6], [0.85, -0.22], [d, 0], [0.85, 0.22], [0.62, 0.6]];
};
const HEX = () => [[1, 0.4], [0, 1], [-1, 0.4], [-1, -0.4], [0, -1], [1, -0.4]];
// Tier key -> material name for heads and blades.
const TIER_MATERIAL = { wood: 'wood', stone: 'stone', iron: 'iron', gem: 'gem' };

function haft(mats, bottom = HAFT_BOTTOM, top = HAFT_TOP, radius = GRIP_RADIUS) {
  const g = sweep(path([0, bottom, 0], [0, (bottom + top) / 2, 0.002], [0, top, 0]), (t) => radius * (1.04 - 0.12 * t), {
    segments: 10, radial: 14, caps: true,
  });
  return mesh(g, mats.wood);
}

function headMaterial(mats, tier) {
  return mats[TIER_MATERIAL[tier]];
}

const shaped = (geometry, tier, seed) => (tier === 'stone' ? chipped(geometry, KNAP, seed) : geometry);

function pickHead(mats, tier) {
  const y = HAFT_TOP - 0.03;
  const curve = path([0, y - 0.05, -0.2], [0, y + 0.005, -0.1], [0, y + 0.015, 0], [0, y + 0.005, 0.1], [0, y - 0.05, 0.2]);
  const g = sweep(curve, (t) => {
    const r = 0.004 + 0.016 * (1 - Math.abs(2 * t - 1) ** 1.6);
    return [r, r * 1.25];
  }, { segments: 24, radial: 10, square: 0.7, up: new THREE.Vector3(1, 0, 0) });
  return mesh(shaped(g, tier, 11), headMaterial(mats, tier));
}

function axeHead(mats, tier) {
  const y = HAFT_TOP - 0.06;
  const stations = [
    { p: [0, y, 0.035], w: 0.016, h: 0.03 },
    { p: [0, y, -0.01], w: 0.02, h: 0.04 },
    { p: [0, y - 0.004, -0.06], w: 0.011, h: 0.06 },
    { p: [0, y - 0.01, -0.115], w: 0.002, h: 0.095 },
  ];
  const g = loft(stations, HEX, [1, 0, 0], [0, 1, 0]);
  return mesh(shaped(g, tier, 23), headMaterial(mats, tier));
}

function shovelHead(mats, tier) {
  const y = HAFT_TOP;
  const stations = [
    { p: [0, y - 0.02, 0], w: 0.014, h: 0.02 },
    { p: [0, y + 0.02, -0.004], w: 0.007, h: 0.05 },
    { p: [0, y + 0.1, -0.012], w: 0.005, h: 0.058 },
    { p: [0, y + 0.16, -0.01], w: 0.004, h: 0.045 },
    { p: [0, y + 0.19, -0.006], w: 0.002, h: 0.012 },
  ];
  const g = loft(stations, HEX, [1, 0, 0], [0, 0, 1]);
  return mesh(shaped(g, tier, 37), headMaterial(mats, tier));
}

function tool(mats, kind, tier) {
  const group = new THREE.Group();
  group.add(haft(mats));
  if (kind === 'pick') group.add(pickHead(mats, tier), lashing(mats, HAFT_TOP - 0.03));
  if (kind === 'axe') group.add(axeHead(mats, tier), lashing(mats, HAFT_TOP - 0.06, GRIP_RADIUS * 1.3, 0.05));
  if (kind === 'shovel') group.add(shovelHead(mats, tier), lashing(mats, HAFT_TOP - 0.01));
  return group;
}

function sword(mats, key) {
  const dragonbane = key === 'dragonbane';
  const length = SWORD_BLADE[key];
  const bladeMat = dragonbane ? mats.darkSteel : headMaterial(mats, key);
  const fittings = key === 'wood' || key === 'stone' ? mats.wood : mats.brass;
  const group = new THREE.Group();
  const grip = sweep(path([0, -0.06, 0], [0, 0.07, 0]), () => GRIP_RADIUS, {
    segments: 12, radial: 14, displace: (t, a) => 0.0008 * Math.sin(t * 60 + a * 0.5),
  });
  const guardY = 0.085;
  const guard = sweep(path([0, guardY + 0.008, -0.085], [0, guardY, 0], [0, guardY + 0.008, 0.085]), () => [0.009, 0.012], {
    segments: 12, radial: 10, square: 0.6, caps: true, up: new THREE.Vector3(1, 0, 0),
  });
  const pommel = new THREE.SphereGeometry(0.02, 16, 12).translate(0, -0.075, 0);
  const base = guardY + 0.01;
  const stations = [
    { p: [0, base, 0], w: 0.007, h: 0.026, f: 0 },
    { p: [0, base + length * 0.15, 0], w: 0.006, h: 0.024, f: 1 },
    { p: [0, base + length * 0.7, 0], w: 0.0047, h: 0.02, f: 0.8 },
    { p: [0, base + length * 0.85, 0], w: 0.004, h: 0.019, f: 0 },
    { p: [0, base + length, 0], w: 0.001, h: 0.002, f: 0 },
  ];
  const blade = loft(stations, FORGED.has(key) ? FULLERED : DIAMOND, [1, 0, 0], [0, 0, 1]);
  group.add(mesh(grip, mats.leather), mesh(merge([guard, pommel]), fittings), mesh(shaped(blade, key, 51), bladeMat));
  if (dragonbane) {
    const inlay = (st) => ({ p: st.p, w: st.w * 0.85 * (1 - FULLER_DEPTH * st.f) * INLAY_PROUD, h: st.h * INLAY_WIDTH });
    group.add(mesh(loft([inlay(stations[1]), inlay(stations[2])], DIAMOND, [1, 0, 0], [0, 0, 1]), mats.ember));
  }
  return group;
}

// A pitch-soaked rag head with glowing char and a live flame.
function torch(mats, uTime) {
  const group = new THREE.Group();
  group.add(haft(mats, -0.08, 0.2, GRIP_RADIUS * 0.85));
  const head = sweep(path([0, 0.18, 0], [0, 0.25, 0]), (t) => 0.019 + 0.004 * Math.sin(t * Math.PI), {
    segments: 8, radial: 14, caps: true, displace: (t, a) => 0.002 * Math.sin(a * 5 + t * 9),
  });
  const ember = new THREE.SphereGeometry(0.014, 12, 8).scale(1, 0.6, 1).translate(0, TORCH_HEAD_Y, 0);
  const flame = createHeldFlame(uTime);
  flame.position.y = TORCH_HEAD_Y;
  group.add(mesh(head, mats.char), mesh(ember, mats.ember), flame);
  return group;
}

// Writes block-local UVs from positions, per face axis, so partial boxes keep their texel size.
function faceUvs(geometry) {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, x, z);
    else if (Math.abs(n.getX(i)) > 0.5) uv.setXY(i, z, y);
    else uv.setXY(i, x, y);
  }
}

function layerAttribute(geometry, layerFor) {
  const n = geometry.attributes.normal;
  const data = new Float32Array(n.count * 4);
  for (let i = 0; i < n.count; i++) {
    const ny = n.getY(i);
    data[i * 4] = Math.max(0, layerFor(ny > 0.5 ? 'top' : ny < -0.5 ? 'bottom' : 'side'));
    data[i * 4 + 3] = 1;
  }
  geometry.setAttribute('aLayerUv', new THREE.BufferAttribute(data, 4));
}

function blockGeometry(block) {
  if (block.shape === 'cross' || block.shape === 'vine') {
    const a = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0.5);
    const b = a.clone().rotateY(Math.PI / 2).translate(0, 0, 1);
    return block.shape === 'vine' ? a : merge([a, b]);
  }
  return merge(shapeBoxes(block.id).map(([x0, y0, z0, x1, y1, z1]) => {
    const box = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    faceUvs(box);
    return box;
  }));
}

export class HeldModels {
  constructor(game, materials, localLight) {
    this.mats = materials;
    this.iconFor = (item) => game.items.iconFor(item);
    this.uTime = game.render.uniforms.uTime;
    this.blockOpaque = inFront(createLayerMaterial(game.textures, localLight));
    this.blockCutout = inFront(createLayerMaterial(game.textures, localLight, { cutout: true }));
    this.localLight = localLight;
    this.cache = new Map();
  }

  // {object, update?(draw)} for an item definition, or null for an empty hand.
  get(def) {
    if (!def) return null;
    let model = this.cache.get(def.id);
    if (!model) {
      model = this.build(def);
      model.object.traverse((o) => {
        o.castShadow = false;
        o.frustumCulled = false;
      });
      this.cache.set(def.id, model);
    }
    return model;
  }

  build(def) {
    const tierKey = typeof def.id === 'string' ? def.id.split('_')[0] : null;
    if (def.kind === 'bow') return buildBow(this.mats);
    if (def.kind === 'sword') return { object: sword(this.mats, def.id === 'dragonbane' ? 'dragonbane' : tierKey) };
    if (def.kind === 'pick' || def.kind === 'axe' || def.kind === 'shovel') return { object: tool(this.mats, def.kind, tierKey) };
    if (def.id === BLOCK.TORCH) return { object: torch(this.mats, this.uTime) };
    if (def.kind === 'block') return { object: this.block(BLOCKS[def.block]) };
    return { object: this.card(def.id) };
  }

  block(block) {
    const geometry = blockGeometry(block);
    layerAttribute(geometry, (face) => layerOf(block.id, face));
    const cutout = block.render === 'cutout';
    const m = mesh(geometry, cutout ? this.blockCutout : this.blockOpaque);
    m.geometry.translate(-0.5, 0, -0.5);
    m.scale.setScalar(BLOCK_SIZE);
    m.position.copy(BLOCK_SEAT);
    m.rotation.copy(BLOCK_TURN);
    return m;
  }

  // A stack of alpha-tested icon layers, so the card has a little thickness from the side.
  card(item) {
    const texture = new THREE.TextureLoader().load(this.iconFor(item));
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = prepare(new THREE.MeshStandardMaterial({
      map: texture, alphaTest: CARD_ALPHA_TEST, side: THREE.DoubleSide, roughness: 0.8,
    }), this.localLight);
    const plane = new THREE.PlaneGeometry(CARD_SIZE, CARD_SIZE);
    const layers = Array.from({ length: CARD_LAYERS }, (_, i) => plane.clone().translate(0, 0, (i / (CARD_LAYERS - 1) - 0.5) * CARD_THICKNESS));
    const m = mesh(merge(layers), material);
    m.position.set(-0.02, CARD_SIZE * 0.45, -0.03);
    m.rotation.copy(CARD_TURN);
    return m;
  }
}
