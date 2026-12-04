// Playtest steps d-f: an undead at night (it hits back, the sword kills it, it drops a bone), the bow
// on a deer and into a block, and a roost dragon from perched to dead.
const NIGHT = '/?seed=7&time=0.95';
const SURVIVAL_DAY = '/?seed=7&time=0.42';
const DAY_TIME = 0.45;
const SPAWN_AHEAD = 4;
const DEER_AHEAD = 9;
const MISS_AHEAD = 7;
const MAX_SWINGS = 25;
const SWORD_GAP_MS = 650;
const MOB_CHEST = 0.6;
const HURT_WAIT_MS = 15000;
const FULL_DRAW_MS = 1100;
const ARROW_FLIGHT_MS = 1500;
const BOW_TRIES = 3;
const ROOST_SEARCH = 1500;
const ROOST_STANDOFF = 40;
const DRAGON_WAIT_MS = 30000;
const DRAGON_HIT = 60;
const LOOT_FALL_MS = 6000;
const ARROWS = 8;
// Viewpoints [metres back, metres above] for the perched dragon (outside its alert range) and its corpse.
const PERCH_VIEW = [62, 22];
const CORPSE_VIEW = [16, 10];
const VANTAGE_FOV = 35;
const DEFAULT_FOV = 75;
const VANTAGE_SETTLE_MS = 1200;
// Side of the square of level ground the fights use.
const FIELD = 11;

// In page: a dry ground cell `dist` metres from the player at the player's own level (so a mob there can
// walk up), searched around the view direction; feet position, or the cell straight ahead.
function groundAhead(dist) {
  const p = game.player;
  const w = game.world;
  const feet = Math.floor(p.position.y);
  let ahead = null;
  for (let turn = 0; turn < 32; turn++) {
    const yaw = p.yaw + Math.ceil(turn / 2) * (turn % 2 ? 1 : -1) * (Math.PI / 16);
    const x = Math.floor(p.position.x - Math.sin(yaw) * dist);
    const z = Math.floor(p.position.z - Math.cos(yaw) * dist);
    const y = w.surfaceY(x, z);
    const cell = { x: x + 0.5, y: y + 1, z: z + 0.5 };
    ahead ??= cell;
    if (y + 1 === feet && w.isSolid(x, y, z)) return cell;
  }
  return ahead;
}

// Moves the player to the west edge of an open level field, looking east across it.
async function toField(kit) {
  const f = await kit.flatGround(FIELD, FIELD);
  if (!kit.check(f, 'an open field to fight on')) return false;
  const z = f.z0 - Math.floor(FIELD / 2);
  await kit.run(([x, y, zz]) => {
    game.player.teleport(x + 0.5, y + 1, zz + 0.5);
    game.player.yaw = -Math.PI / 2;
    game.player.pitch = 0;
  }, [f.x0, f.ground[0], z]);
  await kit.wait(500);
  return true;
}

// Mobs under test are kept in window.__tracked: game.mobs.list reorders as others despawn.
const track = (kit, find) => kit.run((f) => {
  window.__tracked ??= [];
  return window.__tracked.push(eval(f)) - 1;
}, find);
const spawnMob = (kit, kind, pos) => track(kit, `game.mobs.spawn(${JSON.stringify(kind)}, ${JSON.stringify(pos)})`);

const mobInfo = (kit, i) => kit.run((n) => {
  const m = window.__tracked[n];
  return m && { x: m.position.x, y: m.position.y + m.height * 0.6, z: m.position.z, dead: m.dead, health: m.health, state: m.state };
}, i);

async function aimAtMob(kit, i) {
  const m = await mobInfo(kit, i);
  if (m) await kit.aim(m);
  return m;
}

// Screenshot of a tracked mob through a narrowed field of view from a point in the air `back` metres off
// and `up` metres above it, where the player hovers for the picture.
async function vantage(kit, i, [back, up], name) {
  await kit.run(([n, b, u, fov]) => {
    const m = window.__tracked[n].position;
    game.player.teleport(m.x + b, m.y + u, m.z + b);
    game.player.flying = true;
    game.settings.set('fov', fov);
  }, [i, back / Math.SQRT2, up, VANTAGE_FOV]);
  await aimAtMob(kit, i);
  await kit.wait(VANTAGE_SETTLE_MS);
  await aimAtMob(kit, i);
  await kit.shot(name);
  await kit.run((fov) => {
    game.player.flying = false;
    game.settings.set('fov', fov);
  }, DEFAULT_FOV);
}

// Walks the player onto loose `item` drops so they are picked up.
async function collect(kit, item) {
  const at = await kit.run((it) => game.drops.list.find((d) => d.item === it)?.pos.toArray() ?? null, item);
  if (!at) return false;
  await kit.run(([x, y, z]) => game.player.teleport(x, y, z), at);
  return kit.until((it) => game.inventory.count(it) > 0, item, 4000).then(() => true, () => false);
}

export async function undeadFight(kit) {
  await kit.boot(NIGHT);
  if (!(await toField(kit))) return;
  await kit.give('iron_sword', 1);
  kit.check(await kit.hold('iron_sword'), 'iron sword in hand');
  const i = await spawnMob(kit, 'undead', await kit.run(groundAhead, SPAWN_AHEAD));
  const health = await kit.run(() => game.player.health);
  const hurtBefore = await kit.count('player:hurt');
  const deadline = Date.now() + HURT_WAIT_MS;
  while (Date.now() < deadline && (await kit.count('player:hurt')) === hurtBefore) await aimAtMob(kit, i);
  const hurt = (await kit.events('player:hurt')).slice(hurtBefore);
  await kit.shot('d-undead-hits');
  const hit = hurt.find((e) => e.source === 'undead');
  kit.check(hit, 'the undead walks up and hits the player', hurt.map((e) => e.source).join(','));
  kit.check(hit && hit.flash > 0, 'red flash on the hit');
  kit.check((await kit.run(() => game.player.health)) < health, 'health dropped');

  let swings = 0;
  for (; swings < MAX_SWINGS; swings++) {
    const m = await aimAtMob(kit, i);
    if (!m || m.dead) break;
    await kit.click('left');
    await kit.wait(SWORD_GAP_MS);
  }
  const hits = (await kit.events('mob:hurt')).filter((e) => e.kind === 'undead').length;
  const killed = (await kit.events('mob:killed')).some((e) => e.kind === 'undead');
  kit.check(killed, 'the sword kills the undead', `${hits} hits in ${swings} swings`);
  await kit.wait(800);
  await kit.shot('d-undead-dead');
  kit.check(await collect(kit, 'bone'), 'it dropped a bone and the player picked it up');
  kit.nightSession = true;
}

export async function bowShots(kit) {
  if (!kit.nightSession) {
    await kit.boot(NIGHT);
    if (!(await toField(kit))) return;
  }
  kit.nightSession = false;
  await kit.run((t) => {
    game.pinnedTime = t;
  }, DAY_TIME);
  await kit.give('bow', 1);
  await kit.give('arrow', ARROWS);
  kit.check(await kit.hold('bow'), 'bow in hand');
  const i = await spawnMob(kit, 'deer', await kit.run(groundAhead, DEER_AHEAD));
  let struck = false;
  for (let t = 0; t < BOW_TRIES && !struck; t++) {
    const before = (await kit.events('mob:hurt')).filter((e) => e.kind === 'deer').length;
    await aimAtMob(kit, i);
    await kit.page.mouse.down({ button: 'right' });
    await kit.wait(FULL_DRAW_MS);
    if (t === 0) await kit.shot('e-bow-drawn');
    await aimAtMob(kit, i);
    await kit.page.mouse.up({ button: 'right' });
    await kit.wait(ARROW_FLIGHT_MS);
    struck = (await kit.events('mob:hurt')).filter((e) => e.kind === 'deer').length > before;
  }
  const left = await kit.have('arrow');
  kit.check(struck, 'an arrow hits the deer', `${ARROWS - left} arrows loosed`);
  kit.check(left < ARROWS, 'each shot uses an arrow', `${left} left`);

  const miss = await kit.run(groundAhead, MISS_AHEAD);
  const cell = { x: Math.floor(miss.x), y: miss.y - 1, z: Math.floor(miss.z) };
  await kit.aimFace(cell.x, cell.y, cell.z, 0, 1, 0);
  await kit.page.mouse.down({ button: 'right' });
  await kit.wait(FULL_DRAW_MS);
  await kit.page.mouse.up({ button: 'right' });
  await kit.wait(ARROW_FLIGHT_MS);
  const stuck = await kit.run(() => game.projectiles.arrows.filter((a) => a.stuck).map((a) => a.stuck));
  kit.check(stuck.length > 0, 'a missed arrow sticks in the ground', JSON.stringify(stuck));
  const near = await kit.run(() => game.projectiles.arrows.find((a) => a.stuck)?.pos.toArray());
  if (near) {
    await kit.run(([x, y, z]) => game.player.teleport(x + 1.5, game.world.surfaceY(Math.floor(x + 1.5), Math.floor(z + 1.5)) + 1, z + 1.5), near);
    await kit.aim({ x: near[0], y: near[1], z: near[2] });
    await kit.wait(300);
    await kit.shot('e-arrow-stuck');
  }
}

export async function dragonFight(kit) {
  await kit.boot(SURVIVAL_DAY);
  const roost = await kit.run((r) => {
    const p = game.player.position;
    const list = game.world.findStructures('roost', p.x, p.z, r);
    list.sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z));
    return list[0] ?? null;
  }, ROOST_SEARCH);
  if (!kit.check(roost, 'a dragon roost within reach of the seed')) return;
  // Stand off from the roost so the dragon wakes perched, then walk in.
  await kit.run(([r, d]) => game.player.teleport(r.x + d, 120, r.z + 0.5), [roost, ROOST_STANDOFF + 30]);
  await kit.until(() => game.world.ready(), null, 60000);
  await kit.run(([r, d]) => {
    const x = Math.floor(r.x + d);
    const z = Math.floor(r.z);
    game.player.teleport(x + 0.5, game.world.surfaceY(x, z) + 1, z + 0.5);
  }, [roost, ROOST_STANDOFF + 30]);
  const found = await kit.until(() => game.mobs.list.some((m) => m.kind === 'dragon'), null, DRAGON_WAIT_MS).then(() => true, () => false);
  if (!kit.check(found, 'the roost wakes its dragon')) return;
  const i = await track(kit, "game.mobs.list.find((m) => m.kind === 'dragon')");
  const perched = await aimAtMob(kit, i);
  kit.check(perched.state === 'perched', 'dragon perched on its roost', perched.state);
  await vantage(kit, i, PERCH_VIEW, 'f-dragon-perched');
  // Keep the tester alive through the fight; damage still registers.
  await kit.run(() => {
    window.__keepAlive = setInterval(() => {
      if (game.player.health < 8) game.player.health = game.player.maxHealth;
    }, 100);
  });
  await kit.run(([r, d]) => {
    const x = Math.floor(r.x + d);
    const z = Math.floor(r.z);
    game.player.teleport(x + 0.5, game.world.surfaceY(x, z) + 1, z + 0.5);
  }, [roost, ROOST_STANDOFF - 15]);
  const flying = await kit.until((n) => ['circling', 'lining', 'diving', 'volleying'].includes(window.__tracked[n].state), i, DRAGON_WAIT_MS).then(() => true, () => false);
  kit.check(flying, 'dragon takes off and circles');
  await aimAtMob(kit, i);
  await kit.shot('f-dragon-flying');
  const bossBar = await kit.page.locator('.boss').first().isVisible().catch(() => false);
  kit.check(bossBar, 'boss bar shows');
  const deadline = Date.now() + DRAGON_WAIT_MS * 2;
  let breathShot = false;
  while (Date.now() < deadline) {
    await aimAtMob(kit, i);
    if (!breathShot && (await kit.run((n) => !!window.__tracked[n].attacks.breath, i))) {
      await kit.wait(300);
      await kit.shot('f-dragon-breath');
      breathShot = true;
    }
    const sources = (await kit.events('player:hurt')).map((e) => e.source);
    if (breathShot && sources.some((s) => s === 'dragon' || s === 'fireball')) break;
  }
  const sources = [...new Set((await kit.events('player:hurt')).map((e) => e.source))];
  kit.check(breathShot, 'dragon breathes fire');
  kit.check(sources.includes('dragon') || sources.includes('fireball'), 'fire hurts the player in survival', sources.join(','));
  await kit.run(() => clearInterval(window.__keepAlive));

  for (let k = 0; k < 10; k++) {
    const m = await mobInfo(kit, i);
    if (!m || m.dead) break;
    await kit.run(([n, dmg]) => game.mobs.damage(window.__tracked[n], dmg, null), [i, DRAGON_HIT]);
  }
  const dead = await mobInfo(kit, i);
  kit.check(dead?.dead && (await kit.events('mob:killed')).some((e) => e.kind === 'dragon'), 'dragon killed', dead?.state);
  await kit.wait(LOOT_FALL_MS);
  const loot = await kit.run(() => [...new Set(game.drops.list.map((d) => d.item))]);
  kit.check(loot.includes('dragon_scale') && loot.includes('gem'), 'scales and gems dropped', loot.join(','));
  await vantage(kit, i, CORPSE_VIEW, 'f-dragon-dead');
}
