// Dragon fire: fireballs (a molten core on the scanned lava texture, a flame trail, and a pooled point
// light that lights the ground under it) that burst on impact, and burnBlocks, which the bursts and the
// breath stream share: leaves and plants burn away, grass scorches to dirt, timber and straw catch half
// the time. Stone, bricks and castle walls never burn.
import * as THREE from 'three';
import { BLOCK } from '../blocks/registry.js';

const TEX_DIR = `${import.meta.env?.BASE_URL ?? '/'}tex/`;
const CORE_RADIUS = 0.45;
const CORE_DETAIL = 3;
const CORE_GLOW = 4;
const CORE_COLOR = new THREE.Color(1, 0.42, 0.12);
const CORE_SPIN = 3;
const GRAVITY = 3;
const MAX_LIFE = 6;
const TRAIL_RATE = 40;
const TRAIL_INTENSITY = 0.5;
// The player counts as a ball this wide around the middle of the body.
const PLAYER_RADIUS = 1.1;
const PLAYER_MID = 0.9;

const BURST_RADIUS = 3;
const BURN_RADIUS = 2;
const BURST_PUSH = 7;
const BURST_LIFT = 4;
const STEAM = 0xd8dcdf;

// Point lights are a fixed pool, so the light count (and every shader) never changes at run time.
const LIGHTS = 2;
const LIGHT_COLOR = 0xff7a30;
const LIGHT_INTENSITY = 90;
const LIGHT_RANGE = 26;
const FLASH_TIME = 0.7;
const FLASH_BOOST = 3;

const BURN = new Map([
  [BLOCK.OAK_LEAVES, { to: 0, chance: 1 }],
  [BLOCK.PINE_NEEDLES, { to: 0, chance: 1 }],
  [BLOCK.TALL_GRASS, { to: 0, chance: 1 }],
  [BLOCK.POPPY, { to: 0, chance: 1 }],
  [BLOCK.BUTTERCUP, { to: 0, chance: 1 }],
  [BLOCK.IVY, { to: 0, chance: 1 }],
  [BLOCK.GRASS, { to: BLOCK.DIRT, chance: 1 }],
  [BLOCK.PLANKS, { to: 0, chance: 0.5 }],
  [BLOCK.PLANK_SLAB, { to: 0, chance: 0.5 }],
  [BLOCK.PLANK_STAIRS, { to: 0, chance: 0.5 }],
  [BLOCK.THATCH, { to: 0, chance: 0.5 }],
  [BLOCK.HAY_BALE, { to: 0, chance: 0.5 }],
  [BLOCK.WORKBENCH, { to: 0, chance: 0.5 }],
]);

const tmp = new THREE.Vector3();
const dir = new THREE.Vector3();
const mid = new THREE.Vector3();
const near = new THREE.Vector3();

// Fraction along the move a -> a + move where it passes within radius of point, or -1.
function passesNear(a, move, point, radius) {
  const lenSq = move.lengthSq();
  const t = lenSq > 0 ? THREE.MathUtils.clamp(near.subVectors(point, a).dot(move) / lenSq, 0, 1) : 0;
  return near.copy(a).addScaledVector(move, t).distanceToSquared(point) < radius * radius ? t : -1;
}

// Burns the cells within radius of center; each change is a block:broken so saves and sounds see it.
export function burnBlocks(game, center, radius) {
  const { world, events } = game;
  const r = Math.ceil(radius);
  const cx = Math.floor(center.x);
  const cy = Math.floor(center.y);
  const cz = Math.floor(center.z);
  for (let y = cy - r; y <= cy + r; y++) {
    for (let z = cz - r; z <= cz + r; z++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if ((x + 0.5 - center.x) ** 2 + (y + 0.5 - center.y) ** 2 + (z + 0.5 - center.z) ** 2 > radius * radius) continue;
        const raw = world.getRaw(x, y, z);
        const id = world.getId(x, y, z);
        const rule = BURN.get(id);
        if (!rule || Math.random() >= rule.chance) continue;
        if (world.setBlock(x, y, z, rule.to)) events.emit('block:broken', { x, y, z, id, raw });
      }
    }
  }
}

function loadTexture(loader, name, color) {
  const tex = loader.load(`${TEX_DIR}${name}.jpg`);
  tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

export class Fireballs {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.flashes = [];
    const loader = new THREE.TextureLoader();
    const lava = loadTexture(loader, 'lava_a', true);
    this.geometry = new THREE.IcosahedronGeometry(CORE_RADIUS, CORE_DETAIL);
    this.material = new THREE.MeshStandardMaterial({
      map: lava,
      emissiveMap: lava,
      emissive: CORE_COLOR,
      emissiveIntensity: CORE_GLOW,
      normalMap: loadTexture(loader, 'lava_n', false),
      roughness: 0.7,
    });
    this.lights = Array.from({ length: LIGHTS }, () => {
      const light = new THREE.PointLight(LIGHT_COLOR, 0, LIGHT_RANGE, 2);
      game.scene.add(light);
      return light;
    });
  }

  spawn(origin, velocity, { owner = null, damage = 5 } = {}) {
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.position.copy(origin);
    this.game.scene.add(mesh);
    this.list.push({ pos: mesh.position, vel: velocity.clone(), owner, damage, life: 0, trail: 0, mesh });
    this.game.audio?.play('fireball', { pos: origin });
  }

  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      if (this.step(f, dt)) continue;
      this.game.scene.remove(f.mesh);
      this.list.splice(i, 1);
    }
    for (const flash of this.flashes) flash.time -= dt;
    this.flashes = this.flashes.filter((flash) => flash.time > 0);
    this.updateLights();
  }

  // Moves one fireball; false once it has burst or fizzled.
  step(f, dt) {
    const game = this.game;
    f.life += dt;
    f.vel.y -= GRAVITY * dt;
    const move = tmp.copy(f.vel).multiplyScalar(dt);
    const len = move.length();
    const block = game.world.raycast(f.pos, move, len, true);
    const p = game.player.position;
    const t = game.player.dead ? -1 : passesNear(f.pos, move, mid.set(p.x, p.y + PLAYER_MID, p.z), PLAYER_RADIUS);
    if (t >= 0 && (!block || t * len < block.dist)) {
      this.burst(f, f.pos.addScaledVector(move, t));
      return false;
    }
    if (block) {
      this.burst(f, f.pos.copy(block.point));
      return false;
    }
    f.pos.add(move);
    if (game.world.getId(f.pos.x, f.pos.y, f.pos.z) === BLOCK.WATER) {
      game.fx?.puff(f.pos, STEAM, 1.5);
      return false;
    }
    if (f.life > MAX_LIFE) {
      this.burst(f, f.pos);
      return false;
    }
    f.mesh.rotation.y += CORE_SPIN * dt;
    f.trail += dt * TRAIL_RATE;
    dir.copy(f.vel).normalize().negate();
    for (; f.trail >= 1; f.trail--) game.fx?.fire(f.pos, dir, TRAIL_INTENSITY);
    return true;
  }

  burst(f, point) {
    const game = this.game;
    game.fx?.explosion(point, BURN_RADIUS);
    game.audio?.play('explosion', { pos: point });
    this.flashes.push({ pos: point.clone(), time: FLASH_TIME });
    const player = game.player;
    const d = player.position.distanceTo(point);
    if (!player.dead && d < BURST_RADIUS) {
      player.damage(Math.max(1, Math.round(f.damage * (1 - d / BURST_RADIUS))), 'fireball');
      const away = tmp.subVectors(player.position, point).setY(0).normalize().multiplyScalar(BURST_PUSH);
      player.knockback(away.setY(BURST_LIFT));
    }
    for (const mob of game.mobs?.list ?? []) {
      if (mob === f.owner || mob.dead) continue;
      const md = mob.position.distanceTo(point);
      if (md < BURST_RADIUS) game.mobs.damage(mob, Math.max(1, Math.round(f.damage * (1 - md / BURST_RADIUS))), point);
    }
    burnBlocks(game, point, BURN_RADIUS);
  }

  // The pooled lights go to the glows nearest the camera: live fireballs, then fading burst flashes.
  updateLights() {
    const cam = this.game.camera.position;
    const glows = [
      ...this.list.map((f) => ({ pos: f.pos, power: 1 })),
      ...this.flashes.map((flash) => ({ pos: flash.pos, power: (flash.time / FLASH_TIME) * FLASH_BOOST })),
    ].sort((a, b) => a.pos.distanceToSquared(cam) - b.pos.distanceToSquared(cam));
    this.lights.forEach((light, i) => {
      const glow = glows[i];
      light.intensity = glow ? LIGHT_INTENSITY * glow.power : 0;
      if (glow) light.position.copy(glow.pos);
    });
  }
}
