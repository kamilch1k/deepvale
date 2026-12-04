// game.projectiles: shoot(kind, origin, velocity, {owner, damage}) for 'arrow' and 'fireball'.
// Arrows fly under gravity and air drag, nose along their velocity, and each step is swept against the
// blocks (world.raycast), living mobs and, unless the player loosed it, the player. They stick quivering
// in blocks for 30 s (a player's arrow can be picked back up), and hit harder the faster they fly.
// All arrows are three instanced draws (wood shaft, steel head, feather vanes); fireballs: dragonFireball.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BLOCK } from '../blocks/registry.js';
import { Fireballs } from './dragonFireball.js';

const VM_DIR = `${import.meta.env?.BASE_URL ?? '/'}vm/`;
const MAX_ARROWS = 96;
const GRAVITY = 9.81;
// Quadratic air drag (per metre) in air, and a much thicker linear drag in water.
const AIR_DRAG = 0.0025;
const WATER_DRAG = 3;
const WATER_GRAVITY = 0.3;
const FLY_LIFE = 12;
const STICK_TIME = 30;
const PENETRATION = 0.12;
const QUIVER_ANGLE = 0.06;
const QUIVER_RATE = 55;
const QUIVER_DAMP = 7;
const PICKUP_RANGE = 1.4;
const MAX_SPEED_BONUS = 1.25;
const PLAYER_RADIUS = 0.4;
const PLAYER_HEIGHT = 1.8;
const PLAYER_PUSH = 1.5;

// Arrow shape (m), tip at the origin, the shaft running back along -z.
const LENGTH = 0.75;
const SHAFT_RADIUS = 0.0045;
const HEAD_LENGTH = 0.065;
const HEAD_RADIUS = 0.013;
const VANES = 3;
const VANE_LENGTH = 0.12;
const VANE_HEIGHT = 0.022;
const VANE_BACK = 0.02;
const WOOD_TILE = 0.45;
const FEATHER = 0xd9d2c4;

const UP = new THREE.Vector3(0, 0, 1);
const tmp = new THREE.Vector3();
const move = new THREE.Vector3();
const axis = new THREE.Vector3();
const quiver = new THREE.Quaternion();
const matrix = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);

// Fraction t in [0, 1] along the move a -> a + d where it enters the upright cylinder standing on base
// (radius r, height h), or -1 if it misses.
export function cylinderHit(a, d, base, r, h) {
  const ox = a.x - base.x;
  const oz = a.z - base.z;
  const A = d.x * d.x + d.z * d.z;
  const B = ox * d.x + oz * d.z;
  const C = ox * ox + oz * oz - r * r;
  let t = 0;
  if (C > 0) {
    const disc = B * B - A * C;
    if (A < 1e-9 || disc < 0) return -1;
    t = (-B - Math.sqrt(disc)) / A;
  }
  if (t < 0 || t > 1) return -1;
  const y = a.y + d.y * t;
  if (y >= base.y && y <= base.y + h) return t;
  // Missed the side: it may still come in through the top or bottom cap.
  if (Math.abs(d.y) < 1e-9) return -1;
  const tc = ((y < base.y ? base.y : base.y + h) - a.y) / d.y;
  if (tc < t || tc > 1) return -1;
  const px = ox + d.x * tc;
  const pz = oz + d.z * tc;
  return px * px + pz * pz <= r * r ? tc : -1;
}

function arrowGeometries() {
  const shaft = new THREE.CylinderGeometry(SHAFT_RADIUS, SHAFT_RADIUS, LENGTH - HEAD_LENGTH, 6, 1, true);
  shaft.rotateX(Math.PI / 2).translate(0, 0, -(LENGTH + HEAD_LENGTH) / 2);
  const head = new THREE.ConeGeometry(HEAD_RADIUS, HEAD_LENGTH, 4);
  head.rotateX(Math.PI / 2).scale(1, 0.3, 1).translate(0, 0, -HEAD_LENGTH / 2);
  // A vane: a feather profile, its leading edge sloping up from the shaft.
  const profile = new THREE.Shape();
  profile.moveTo(0, 0);
  profile.lineTo(VANE_LENGTH, 0);
  profile.quadraticCurveTo(VANE_LENGTH, VANE_HEIGHT, VANE_LENGTH * 0.75, VANE_HEIGHT);
  profile.lineTo(VANE_LENGTH * 0.2, VANE_HEIGHT * 0.8);
  profile.lineTo(0, 0);
  const vanes = Array.from({ length: VANES }, (_, i) => {
    const vane = new THREE.ShapeGeometry(profile);
    vane.rotateY(Math.PI / 2).translate(0, SHAFT_RADIUS, -LENGTH + VANE_BACK + VANE_LENGTH);
    return vane.rotateZ((i / VANES) * Math.PI * 2);
  });
  return { shaft, head, fletch: mergeGeometries(vanes) };
}

function arrowMaterials() {
  const loader = new THREE.TextureLoader();
  const load = (name, color, repeat) => {
    const tex = loader.load(`${VM_DIR}${name}.jpg`);
    tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.copy(repeat);
    return tex;
  };
  const wood = new THREE.Vector2((Math.PI * 2 * SHAFT_RADIUS) / WOOD_TILE, LENGTH / WOOD_TILE);
  const fine = new THREE.Vector2(0.2, 0.2);
  return {
    shaft: new THREE.MeshStandardMaterial({ map: load('wood_a', true, wood), normalMap: load('wood_n', false, wood), roughnessMap: load('wood_r', false, wood) }),
    head: new THREE.MeshStandardMaterial({ color: 0x8a8a88, metalness: 1, roughness: 0.45, roughnessMap: load('steel_r', false, fine), normalMap: load('steel_n', false, fine) }),
    fletch: new THREE.MeshStandardMaterial({ color: FEATHER, roughness: 0.85, side: THREE.DoubleSide, normalMap: load('linen_n', false, fine) }),
  };
}

export class Projectiles {
  constructor(game) {
    this.game = game;
    this.arrows = [];
    this.fireballs = new Fireballs(game);
    const geometries = arrowGeometries();
    const materials = arrowMaterials();
    this.meshes = Object.keys(geometries).map((part) => {
      const mesh = new THREE.InstancedMesh(geometries[part], materials[part], MAX_ARROWS);
      mesh.name = `arrow-${part}`;
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      game.scene.add(mesh);
      return mesh;
    });
    game.events.on('block:broken', ({ x, y, z }) => this.loosen(x, y, z));
  }

  shoot(kind, origin, velocity, { owner = null, damage = 1 } = {}) {
    if (kind === 'fireball') {
      this.fireballs.spawn(origin, velocity, { owner, damage });
      return;
    }
    if (this.arrows.length >= MAX_ARROWS) this.drop(this.oldestStuck() ?? this.arrows[0]);
    this.arrows.push({
      pos: origin.clone(),
      vel: velocity.clone(),
      quat: new THREE.Quaternion().setFromUnitVectors(UP, tmp.copy(velocity).normalize()),
      origin: origin.clone(),
      launch: Math.max(velocity.length(), 1),
      owner,
      damage,
      life: 0,
      stuck: null,
    });
  }

  oldestStuck() {
    return this.arrows.find((a) => a.stuck);
  }

  drop(arrow) {
    this.arrows.splice(this.arrows.indexOf(arrow), 1);
  }

  // A broken block lets its arrows fall: a player's arrow comes back as an item.
  loosen(x, y, z) {
    for (const a of this.arrows.filter((arrow) => arrow.stuck?.x === x && arrow.stuck.y === y && arrow.stuck.z === z)) {
      this.recover(a);
    }
  }

  recover(arrow) {
    if (arrow.owner === 'player') this.game.drops?.spawn('arrow', 1, arrow.pos, new THREE.Vector3(), { pickupDelay: 0 });
    this.drop(arrow);
  }

  update(dt) {
    const player = this.game.player.position;
    for (const a of [...this.arrows]) {
      a.life += dt;
      if (!a.stuck) {
        if (!this.fly(a, dt)) this.drop(a);
      } else if (a.life > STICK_TIME) {
        this.drop(a);
      } else if (a.owner === 'player' && a.pos.distanceTo(tmp.set(player.x, player.y + 0.5, player.z)) < PICKUP_RANGE) {
        this.recover(a);
      }
    }
    this.fireballs.update(dt);
    this.writeInstances();
  }

  // One flight step; false when the arrow is spent (hit a body or flew out its life).
  fly(a, dt) {
    const { world } = this.game;
    const wet = world.getId(a.pos.x, a.pos.y, a.pos.z) === BLOCK.WATER;
    const speed = a.vel.length();
    a.vel.y -= GRAVITY * (wet ? WATER_GRAVITY : 1) * dt;
    a.vel.multiplyScalar(wet ? Math.exp(-WATER_DRAG * dt) : Math.max(0, 1 - AIR_DRAG * speed * dt));
    move.copy(a.vel).multiplyScalar(dt);
    const len = move.length();
    if (len < 1e-6) return a.life < FLY_LIFE;

    const block = world.raycast(a.pos, move, len, true);
    let best = block ? block.dist / len : Infinity;
    let victim = null;
    for (const mob of this.game.mobs?.list ?? []) {
      if (mob.dead || mob === a.owner) continue;
      const t = cylinderHit(a.pos, move, mob.position, mob.radius, mob.height);
      if (t >= 0 && t < best) {
        best = t;
        victim = mob;
      }
    }
    const player = this.game.player;
    if (a.owner !== 'player' && !player.dead) {
      const t = cylinderHit(a.pos, move, player.position, PLAYER_RADIUS, PLAYER_HEIGHT);
      if (t >= 0 && t < best) {
        best = t;
        victim = player;
      }
    }
    if (victim) {
      this.strike(a, victim, speed);
      return false;
    }
    if (block) {
      this.stick(a, block);
      return true;
    }
    a.pos.add(move);
    a.quat.setFromUnitVectors(UP, move.normalize());
    return a.life < FLY_LIFE && a.pos.y > 0;
  }

  strike(a, victim, speed) {
    const damage = Math.max(1, Math.round(a.damage * Math.min(MAX_SPEED_BONUS, speed / a.launch)));
    if (victim === this.game.player) {
      victim.damage(damage, 'arrow');
      victim.knockback(tmp.copy(a.vel).setY(0).normalize().multiplyScalar(PLAYER_PUSH));
    } else {
      this.game.mobs.damage(victim, damage, a.origin);
    }
  }

  stick(a, hit) {
    const dir = tmp.copy(move).normalize();
    a.pos.copy(hit.point).addScaledVector(dir, PENETRATION);
    a.quat.setFromUnitVectors(UP, dir);
    a.stuck = { x: hit.x, y: hit.y, z: hit.z };
    a.life = 0;
    this.game.audio?.play('arrow_hit', { pos: hit.point });
    this.game.fx?.chips(hit.point, hit, hit.id);
  }

  writeInstances() {
    this.arrows.forEach((a, i) => {
      let q = a.quat;
      if (a.stuck) {
        // A fresh hit shivers and settles.
        const angle = QUIVER_ANGLE * Math.exp(-a.life * QUIVER_DAMP) * Math.sin(a.life * QUIVER_RATE);
        axis.set(1, 0, 0).applyQuaternion(a.quat);
        q = quiver.setFromAxisAngle(axis, angle).multiply(a.quat);
      }
      matrix.compose(a.pos, q, ONE);
      for (const mesh of this.meshes) mesh.setMatrixAt(i, matrix);
    });
    for (const mesh of this.meshes) {
      mesh.count = this.arrows.length;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
