// What the player does with the held item: aim at blocks, mine, place, melee, eat, draw and loose the bow,
// open stations. `anim` is read by the view model to play the matching motion.
import * as THREE from 'three';
import { BLOCKS, BLOCK } from '../blocks/registry.js';
import { pack, blockId } from '../world/constants.js';
import { BlockHighlight } from './selection.js';
import { planPlacement } from './placement.js';
import { cellOverlaps, supportOffset } from './blockShapes.js';
import { mineTime, canHarvest, digSound, swingCooldown, meleeDamage, breakWear, hitWear, swingKind } from './mining.js';

const REACH = 5;
const MELEE_RANGE = 3.2;
// One tool stroke while mining: a swing, a dig sound and a few chips.
const DIG_STROKE = 0.26;
// Pause after a block breaks before the next one starts (and between instant creative breaks).
const BREAK_DELAY = 0.15;
const PLACE_REPEAT = 0.22;
const EAT_TIME = 1.2;
const CHEW_INTERVAL = 0.3;
// The controller's hunger cap: eating is refused when full.
const FULL_HUNGER = 20;
const BOW_FULL_DRAW = 1;
const MIN_DRAW = 0.15;
const ARROW_SPEED_MIN = 12;
const ARROW_SPEED_MAX = 52;
const ARROW_LAUNCH_OFFSET = 0.4;
// The controller's body box (feet-centred).
const PLAYER_HALF_WIDTH = 0.3;
const PLAYER_HEIGHT = 1.8;
const STATIONS = { [BLOCK.WORKBENCH]: 'workbench', [BLOCK.FORGE]: 'forge', [BLOCK.CHEST]: 'chest' };
const DROP_TOSS = 1.6;
const DROP_LIFT = 2.5;
const HIT_DUST = 0xa89a86;
const CRUMBS = 0x8a6a48;
const MOUTH_REACH = 0.35;
const MOUTH_DROP = 0.18;
const MOB_CENTRE = 0.6;
// Cells where something can rest on a block: on top, or hung on one of its sides.
const NEIGHBOURS = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

const bodyMin = new THREE.Vector3();
const bodyMax = new THREE.Vector3();
const scratch = new THREE.Vector3();

export class Interact {
  constructor(game) {
    this.game = game;
    this.target = null;
    this.breakProgress = 0;
    // Counters and progress the view model animates from: swings / places / shots count up,
    // eat and draw are 0..1 while active, -1 otherwise.
    this.anim = { swings: 0, kind: 'jab', places: 0, shots: 0, eat: -1, draw: -1 };
    this.eye = new THREE.Vector3();
    this.dir = new THREE.Vector3();
    this.dig = null;
    this.cooldown = 0;
    this.breakDelay = 0;
    this.placeTimer = 0;
    this.eating = -1;
    this.chew = 0;
    this.drawing = false;
    this.draw = 0;
    this.highlight = new BlockHighlight(game.scene ?? game.render.scene);
  }

  update(dt) {
    this.cooldown -= dt;
    this.breakDelay -= dt;
    this.placeTimer -= dt;
    const { input, player } = this.game;
    const active = input.locked && !player.dead && !this.game.ui?.isOpen();
    this.aim();
    if (active) {
      this.updateUse(dt);
      this.updateAttack(dt);
    } else {
      this.cancel();
    }
    this.anim.eat = this.eating >= 0 ? this.eating / EAT_TIME : -1;
    this.anim.draw = this.drawing ? this.draw : -1;
    this.highlight.update(active ? this.target : null, this.breakProgress);
  }

  aim() {
    const camera = this.game.camera ?? this.game.render.camera;
    this.eye.copy(camera.position);
    camera.getWorldDirection(this.dir);
    this.target = this.game.world.raycast(this.eye, this.dir, REACH);
  }

  heldDef() {
    const stack = this.game.inventory?.held();
    return stack ? this.game.items.ITEMS[stack.item] ?? null : null;
  }

  cancel() {
    this.resetDig();
    this.drawing = false;
    this.eating = -1;
  }

  resetDig() {
    this.dig = null;
    this.breakProgress = 0;
  }

  swing(def) {
    this.anim.swings++;
    this.anim.kind = swingKind(def);
  }

  // Left mouse: melee when a mob is in reach, else mine the target.
  updateAttack(dt) {
    const mouse = this.game.input.mouse;
    if (!mouse.left) {
      this.resetDig();
      return;
    }
    const def = this.heldDef();
    const mob = this.mobInReach();
    if (mob) {
      this.resetDig();
      if (this.cooldown <= 0) this.attack(mob, def);
    } else if (this.target) {
      this.mine(dt, def);
    } else if (mouse.leftPressed && this.cooldown <= 0) {
      this.cooldown = swingCooldown(def);
      this.swing(def);
      this.game.audio?.play('swing');
    }
  }

  // The mob under the crosshair within reach, unless a block is nearer.
  mobInReach() {
    const mob = this.game.mobs?.hitScan(this.eye, this.dir, MELEE_RANGE);
    if (!mob || mob.dead) return null;
    scratch.copy(mob.position).y += mob.height * MOB_CENTRE;
    const mobDist = this.eye.distanceTo(scratch) - mob.radius;
    const t = this.target;
    return t && BLOCKS[t.id].solid && t.dist < mobDist ? null : mob;
  }

  attack(mob, def) {
    const { mobs, player, inventory, audio, fx } = this.game;
    mobs.damage(mob, meleeDamage(def), player.position);
    this.cooldown = swingCooldown(def);
    this.swing(def);
    scratch.copy(mob.position).y += mob.height * MOB_CENTRE;
    audio?.play('swing');
    fx?.puff(scratch, HIT_DUST);
    const wear = hitWear(def);
    if (wear) inventory.damageHeld(wear);
  }

  mine(dt, def) {
    const t = this.target;
    const item = this.game.inventory?.held()?.item ?? null;
    let d = this.dig;
    if (!d || d.x !== t.x || d.y !== t.y || d.z !== t.z || d.raw !== t.raw || d.item !== item) {
      const total = this.game.creative ? 0 : mineTime(BLOCKS[t.id], def);
      d = this.dig = { x: t.x, y: t.y, z: t.z, raw: t.raw, item, total, elapsed: 0, stroke: 0 };
    }
    if (this.breakDelay > 0) return;
    d.elapsed += dt;
    d.stroke -= dt;
    if (d.stroke <= 0 && d.total > 0) {
      d.stroke = DIG_STROKE;
      this.swing(def);
      this.game.audio?.play(digSound(BLOCKS[t.id]), { pos: t.point });
      this.game.fx?.chips(t.point, t, t.id);
    }
    this.breakProgress = d.total > 0 ? Math.min(1, d.elapsed / d.total) : 0;
    if (d.elapsed >= d.total) {
      if (d.total === 0) this.swing(def);
      this.breakBlock(t.x, t.y, t.z, t.raw, def, true);
      this.resetDig();
      this.breakDelay = BREAK_DELAY;
    }
  }

  // Removes a block with its debris, event (audio plays the break) and drops, then anything that rested on it.
  breakBlock(x, y, z, raw, def, byTool) {
    const { world, events, fx, inventory, creative } = this.game;
    const id = blockId(raw);
    const block = BLOCKS[id];
    world.setBlock(x, y, z, 0);
    events.emit('block:broken', { x, y, z, id, raw });
    fx?.debris(x, y, z, id);
    if (!creative && canHarvest(block, byTool ? def : null)) this.spawnDrops(id, x, y, z);
    if (byTool) {
      const wear = breakWear(block, def);
      if (wear) inventory.damageHeld(wear);
    }
    this.popDependents(x, y, z);
  }

  spawnDrops(id, x, y, z) {
    const { items, drops } = this.game;
    for (const { item, count } of items.blockDrops(id)) {
      const vel = new THREE.Vector3((Math.random() - 0.5) * DROP_TOSS, DROP_LIFT, (Math.random() - 0.5) * DROP_TOSS);
      drops?.spawn(item, count, new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5), vel);
    }
  }

  // Torches, plants and ivy that hung on (x, y, z) fall off with it.
  popDependents(x, y, z) {
    const world = this.game.world;
    for (const [dx, dy, dz] of NEIGHBOURS) {
      const raw = world.getRaw(x + dx, y + dy, z + dz);
      const s = raw ? supportOffset(raw) : null;
      if (s && s[0] === -dx && s[1] === -dy && s[2] === -dz) {
        this.breakBlock(x + dx, y + dy, z + dz, raw, null, false);
      }
    }
  }

  // Right mouse: stations, eating, the bow, placing.
  updateUse(dt) {
    const mouse = this.game.input.mouse;
    const def = this.heldDef();
    if (this.drawing) {
      if (mouse.right && def?.kind === 'bow') this.draw = Math.min(1, this.draw + dt / BOW_FULL_DRAW);
      else this.loose(def);
      return;
    }
    if (this.eating >= 0) {
      if (mouse.right && def?.food && this.hungry()) this.chewFood(dt, def);
      else this.eating = -1;
      return;
    }
    if (mouse.rightPressed && this.openStation()) return;
    if (!mouse.right || !def) return;
    if (def.kind === 'bow') {
      if (mouse.rightPressed && this.hasArrow()) {
        this.drawing = true;
        this.draw = 0;
      }
    } else if (def.food) {
      if (mouse.rightPressed && this.hungry()) {
        this.eating = 0;
        this.chew = 0;
      }
    } else if (def.kind === 'block' && this.target && (mouse.rightPressed || this.placeTimer <= 0)) {
      this.place(def.block);
    }
  }

  openStation() {
    const t = this.target;
    const station = t && STATIONS[t.id];
    if (!station || this.game.player.crouching) return false;
    this.game.ui?.open('crafting', { station });
    return true;
  }

  hungry() {
    return this.game.player.hunger < FULL_HUNGER;
  }

  hasArrow() {
    return this.game.creative || this.game.inventory.count('arrow') > 0;
  }

  chewFood(dt, def) {
    const { player, inventory, audio, fx } = this.game;
    this.eating += dt;
    this.chew -= dt;
    if (this.chew <= 0) {
      this.chew = CHEW_INTERVAL;
      audio?.play('eat');
      scratch.copy(this.eye).addScaledVector(this.dir, MOUTH_REACH).y -= MOUTH_DROP;
      fx?.puff(scratch, CRUMBS, 0.4);
    }
    if (this.eating >= EAT_TIME) {
      player.eat(def.food);
      inventory.consumeHeld(1);
      this.eating = 0;
    }
  }

  loose(def) {
    this.drawing = false;
    if (this.draw < MIN_DRAW || def?.kind !== 'bow' || !this.hasArrow()) return;
    const { projectiles, inventory, audio, creative } = this.game;
    const speed = THREE.MathUtils.lerp(ARROW_SPEED_MIN, ARROW_SPEED_MAX, this.draw);
    const damage = Math.max(1, Math.round(def.arrowDamage * this.draw));
    const origin = this.eye.clone().addScaledVector(this.dir, ARROW_LAUNCH_OFFSET);
    projectiles?.shoot('arrow', origin, this.dir.clone().multiplyScalar(speed), { owner: 'player', damage });
    if (!creative) inventory.remove('arrow', 1);
    inventory.damageHeld(1);
    audio?.play('bow', { pitch: 0.9 + this.draw * 0.2 });
    this.anim.shots++;
  }

  place(id) {
    const { world, events, inventory, player } = this.game;
    const plan = planPlacement(world, this.target, id, player.yaw);
    if (!plan) return;
    if (BLOCKS[id].solid && this.occupied(pack(id, plan.state), plan)) return;
    world.setBlock(plan.x, plan.y, plan.z, id, plan.state);
    events.emit('block:placed', { x: plan.x, y: plan.y, z: plan.z, id });
    inventory.consumeHeld(1);
    this.anim.places++;
    this.placeTimer = PLACE_REPEAT;
  }

  // True when the block would overlap the player or a living mob.
  occupied(raw, cell) {
    const p = this.game.player.position;
    bodyMin.set(p.x - PLAYER_HALF_WIDTH, p.y, p.z - PLAYER_HALF_WIDTH);
    bodyMax.set(p.x + PLAYER_HALF_WIDTH, p.y + PLAYER_HEIGHT, p.z + PLAYER_HALF_WIDTH);
    if (cellOverlaps(raw, cell.x, cell.y, cell.z, bodyMin, bodyMax)) return true;
    for (const mob of this.game.mobs?.list ?? []) {
      if (mob.dead) continue;
      const m = mob.position;
      bodyMin.set(m.x - mob.radius, m.y, m.z - mob.radius);
      bodyMax.set(m.x + mob.radius, m.y + mob.height, m.z + mob.radius);
      if (cellOverlaps(raw, cell.x, cell.y, cell.z, bodyMin, bodyMax)) return true;
    }
    return false;
  }
}
