// Playtest steps a-c: the survival opening (wood to a stone pick), a sealed tunnel lit by a torch,
// and a crenellated castle wall with stairs and slabs.
import { BLOCK, BLOCKS } from '../src/blocks/registry.js';

const SURVIVAL_DAY = '/?seed=7&time=0.42';
const CREATIVE_DAY = '/?seed=7&time=0.42&creative=1';
const LOGS_NEEDED = 3;
const COBBLE_NEEDED = 3;
const MAX_DIG = 16;
const SHAFT_EXTRA = 2;
// Run on its own, step b starts at the surface and digs this deep first so the tunnel is dark.
const SHAFT_DEPTH = 8;
const TUNNEL_LENGTH = 3;
const BREAK_TIMEOUT_MS = 15000;
const FALL_MS = 500;
const REMESH_MS = 900;
const TORCH_GAIN = 8;
const WALL_LENGTH = 7;
const WALL_HEIGHT = 3;
// Ground in front of the wall: stairs, slabs and room to hover while placing.
const SITE_DEPTH = 4;
// Feet height above a cell being built, so the view down onto it clears any nearby block.
const HOVER = 3;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// In page: the nearest tree with LOGS_NEEDED logs stacked on soil and a free cell beside its foot.
function findTree([logs, soil, need, sides]) {
  const w = game.world;
  const p = game.player.position;
  const free = (x, y, z) => !w.isSolid(x, y, z);
  let best = null;
  for (let dz = -40; dz <= 40; dz++) {
    for (let dx = -40; dx <= 40; dx++) {
      const x = Math.floor(p.x) + dx;
      const z = Math.floor(p.z) + dz;
      if (!w.isLoaded(x, z)) continue;
      const y = w.surfaceY(x, z);
      for (let base = y; base > y - 12; base--) {
        if (!soil.includes(w.getId(x, base - 1, z))) continue;
        const id = w.getId(x, base, z);
        if (!logs.includes(id)) continue;
        let n = 0;
        while (n < need && w.getId(x, base + n, z) === id) n++;
        if (n < need) continue;
        for (const [sx, sz] of sides) {
          const fx = x + sx;
          const fz = z + sz;
          if (!soil.includes(w.getId(fx, base - 1, fz)) || !free(fx, base, fz) || !free(fx, base + 1, fz)) continue;
          const d = dx * dx + dz * dz;
          if (!best || d < best.d) best = { d, x, y: base, z, sx, sz, id };
        }
      }
    }
  }
  return best;
}

// The state bits of the block at cell c.
const stateOf = (kit, c) => kit.run((q) => game.world.getRaw(q.x, q.y, q.z) >> 10, c);

// Crafts `times` of the recipe row whose output is `name` (and that takes `need`, if given) by clicking it.
// Rows for an output with several recipes are named "<name> from <first ingredient>".
async function craftRow(kit, name, times = 1, need = null) {
  const named = new RegExp(`^${name}( from .+)?$`);
  let row = kit.page.locator('.recipe').filter({ has: kit.page.locator('.recipe-name', { hasText: named }) });
  if (need) row = row.filter({ has: kit.page.locator(`.need[title="${need}"]`) });
  for (let i = 0; i < times; i++) await row.first().click();
}

async function closePanel(kit, key) {
  await kit.key(key);
  const relocked = await kit.until(() => !game.ui.isOpen() && game.input.locked, null, 2000).then(() => true, () => false);
  kit.check(relocked, `${key} closes the panel and the mouse is locked again`);
  if (!relocked) await kit.lock();
}

// Mines the block under the player's feet; false if nothing broke.
async function digDown(kit) {
  const below = await kit.run(() => {
    const p = game.player.position;
    return { x: Math.floor(p.x), y: Math.floor(p.y - 0.01), z: Math.floor(p.z) };
  });
  await kit.aim({ x: below.x + 0.5, y: below.y, z: below.z + 0.5 });
  const broke = await kit.holdUntil('left', 'block:broken', BREAK_TIMEOUT_MS);
  await kit.wait(FALL_MS);
  return broke;
}

export async function survivalStart(kit) {
  await kit.boot(SURVIVAL_DAY);
  const tree = await kit.run(findTree, [[BLOCK.OAK_LOG, BLOCK.PINE_LOG], [BLOCK.GRASS, BLOCK.DIRT], LOGS_NEEDED, SIDES]);
  if (!kit.check(tree, 'a tree near spawn')) return;
  const stand = { x: tree.x + tree.sx, y: tree.y, z: tree.z + tree.sz };
  await kit.run((s) => game.player.teleport(s.x + 0.5, s.y, s.z + 0.5), stand);
  await kit.wait(300);
  const logName = BLOCKS[tree.id].name;
  for (let k = 0; k < LOGS_NEEDED; k++) {
    await kit.aimFace(tree.x, tree.y + k, tree.z, tree.sx, 0, tree.sz);
    const aimed = await kit.target();
    const broke = await kit.holdUntil('left', 'block:broken', BREAK_TIMEOUT_MS);
    kit.check(broke, `bare hands break ${logName} ${k + 1}`, `aimed at ${JSON.stringify(aimed)}, tree ${JSON.stringify(tree)}`);
  }
  await kit.shot('a-tree-felled');
  const gotLogs = await kit.until(([id, n]) => game.inventory.count(id) >= n, [tree.id, LOGS_NEEDED], 8000).then(() => true, () => false);
  kit.check(gotLogs, `${LOGS_NEEDED} logs picked up`, `have ${await kit.have(tree.id)}`);

  await kit.key('KeyE');
  kit.check(await kit.run(() => game.ui.panel === 'inventory'), 'E opens the pack');
  await craftRow(kit, 'Planks', LOGS_NEEDED, logName);
  await craftRow(kit, 'Stick');
  await craftRow(kit, 'Workbench');
  const made = await kit.run(([p, w]) => [game.inventory.count(p), game.inventory.count('stick'), game.inventory.count(w)], [BLOCK.PLANKS, BLOCK.WORKBENCH]);
  kit.check(made[0] === 6 && made[1] === 4 && made[2] === 1, 'hand crafted planks, sticks and a workbench', `planks ${made[0]}, sticks ${made[1]}, bench ${made[2]}`);
  await kit.shot('a-hand-crafting');
  await closePanel(kit, 'KeyE');

  kit.check(await kit.hold(BLOCK.WORKBENCH), 'number key selects the workbench');
  // Two steps beside the player, at right angles to the tree.
  const spot = { x: stand.x + tree.sz * 2, z: stand.z + tree.sx * 2 };
  const bench = await kit.placeOn(spot.x, await kit.ground(spot.x, spot.z, stand.y + 1), spot.z, 0, 1, 0);
  if (!kit.check(bench?.id === BLOCK.WORKBENCH, 'workbench placed', JSON.stringify(bench))) return;
  await kit.aimFace(bench.x, bench.y, bench.z, 0, 1, 0);
  await kit.click('right');
  const atBench = await kit.until(() => game.ui.panel === 'crafting', null, 2000).then(() => true, () => false);
  if (!kit.check(atBench && (await kit.page.locator('.craft-panel .panel-title').innerText()) === 'Workbench', 'right click opens the workbench')) return;
  await craftRow(kit, 'Wooden Pickaxe');
  kit.check((await kit.have('wood_pick')) === 1, 'crafted a Wooden Pickaxe');
  await kit.shot('a-workbench');
  await closePanel(kit, 'Escape');

  kit.check(await kit.hold('wood_pick'), 'wooden pickaxe in hand');
  let dug = 0;
  while ((await kit.have(BLOCK.COBBLESTONE)) < COBBLE_NEEDED && dug < MAX_DIG) {
    if (!(await digDown(kit))) break;
    dug++;
  }
  const cobble = await kit.have(BLOCK.COBBLESTONE);
  const shaftBottom = await kit.run(() => game.player.position.toArray()).then(([x, y, z]) => ({ x: Math.floor(x), y, z: Math.floor(z) }));
  kit.check(cobble >= COBBLE_NEEDED, 'dug down and mined stone into cobblestone', `${dug} blocks, ${cobble} cobblestone`);
  await kit.shot('a-shaft');
  // Climb back out beside the workbench.
  await kit.run((s) => game.player.teleport(s.x + 0.5, s.y, s.z + 0.5), stand);
  await kit.wait(300);
  await kit.key('KeyE');
  const title = await kit.page.locator('.craft-panel .panel-title').innerText();
  kit.check(title === 'Workbench', 'the workbench above the shaft is in reach', title);
  await craftRow(kit, 'Stone Pickaxe');
  kit.check((await kit.have('stone_pick')) === 1, 'crafted a Stone Pickaxe');
  await closePanel(kit, 'KeyE');
  await kit.run((s) => game.player.teleport(s.x + 0.5, s.y, s.z + 0.5), shaftBottom);
  kit.shaftReady = true;
}

// From the bottom of a shaft: two more down, seal the shaft overhead, tunnel sideways, light it.
export async function tunnelTorch(kit) {
  if (!kit.shaftReady) {
    await kit.boot(SURVIVAL_DAY);
    await kit.give('stone_pick', 1);
    await kit.give(BLOCK.COBBLESTONE, 4);
  }
  const depth = kit.shaftReady ? SHAFT_EXTRA : SHAFT_DEPTH;
  kit.shaftReady = false;
  await kit.hold('stone_pick');
  for (let i = 0; i < depth; i++) await digDown(kit);
  const site = await kit.run(([sides, cobble, length]) => {
    const w = game.world;
    const p = game.player.position;
    const x = Math.floor(p.x);
    const y = Math.floor(p.y);
    const z = Math.floor(p.z);
    const solid = (a, b, c) => w.isSolid(a, b, c);
    const seal = sides.find(([dx, dz]) => solid(x + dx, y + 2, z + dz));
    // Rock to cut, plus walls, roof and an end wall that stay, so no daylight gets in.
    const enclosed = ([dx, dz]) => Array.from({ length: length + 1 }, (_, i) => i + 1).every((k) => {
      const [a, c] = [x + dx * k, z + dz * k];
      const walls = k > length || [-1, 1].every((s) => solid(a + dz * s, y, c + dx * s) && solid(a + dz * s, y + 1, c + dx * s));
      return walls && solid(a, y, c) && solid(a, y + 1, c) && solid(a, y + 2, c);
    });
    const tunnel = sides.find(enclosed);
    return { x, y, z, seal, tunnel, cobble: game.inventory.count(cobble) };
  }, [SIDES, BLOCK.COBBLESTONE, TUNNEL_LENGTH]);
  if (!kit.check(site.seal && site.tunnel, 'solid rock all round the tunnel to cut', JSON.stringify(site))) return;
  await kit.hold(BLOCK.COBBLESTONE);
  const [sx, sz] = site.seal;
  const sealed = await kit.placeOn(site.x + sx, site.y + 2, site.z + sz, -sx, 0, -sz);
  kit.check(sealed, 'cobblestone seals the shaft overhead');
  await kit.hold('stone_pick');
  const [tx, tz] = site.tunnel;
  let mined = 0;
  for (let k = 1; k <= TUNNEL_LENGTH; k++) {
    for (const h of [1, 0]) {
      await kit.aimFace(site.x + tx * k, site.y + h, site.z + tz * k, -tx, 0, -tz);
      if (await kit.holdUntil('left', 'block:broken', BREAK_TIMEOUT_MS)) mined++;
    }
  }
  kit.check(mined === TUNNEL_LENGTH * 2, 'stone pick cut a tunnel', `${mined} blocks`);
  const end = { x: site.x + tx * (TUNNEL_LENGTH + 1), y: site.y + 1, z: site.z + tz * (TUNNEL_LENGTH + 1) };
  await kit.aimFace(end.x, end.y, end.z, -tx, 0, -tz);
  await kit.wait(REMESH_MS);
  const dark = await kit.brightness();
  await kit.shot('b-tunnel-dark');
  await kit.give(BLOCK.TORCH, 2);
  await kit.hold(BLOCK.TORCH);
  const lit = await kit.placeOn(end.x, end.y, end.z, -tx, 0, -tz);
  kit.check(lit?.id === BLOCK.TORCH, 'torch placed on the tunnel wall', `wall side state ${lit && (await stateOf(kit, lit))}`);
  await kit.hold('stone_pick');
  await kit.aimFace(end.x, end.y, end.z, -tx, 0, -tz);
  await kit.wait(REMESH_MS);
  const bright = await kit.brightness();
  await kit.shot('b-tunnel-torch');
  kit.check(bright > dark + TORCH_GAIN, 'the torch lights the tunnel', `${dark.toFixed(1)} -> ${bright.toFixed(1)}`);
}

// Creative: fly over a row of ground, raise a wall with merlons, stairs up to it and slabs beside them.
export async function castleBuild(kit) {
  await kit.boot(CREATIVE_DAY);
  await kit.key('KeyF');
  const fly = await kit.run(() => ({ flying: game.player.flying, panel: game.ui.panel, locked: game.input.locked, frozen: game.player.frozen }));
  kit.check(fly.flying, 'F starts flying in creative', JSON.stringify(fly));
  const site = await kit.flatGround(WALL_LENGTH, SITE_DEPTH);
  if (!kit.check(site, 'open dry ground for a wall')) return;
  const top = site.top + WALL_HEIGHT;
  const stand = (x, y, z) => kit.run(([a, b, c]) => game.player.teleport(a, b, c), [x, y, z]);
  // Hover over the cell, a little to the side given by (ox, oz), and click the top face under it.
  const put = async (x, y, z, ox = 0, oz = -1) => {
    await stand(x + 0.5 + ox, y + HOVER, z + 0.5 + oz);
    return kit.placeOn(x, y - 1, z, 0, 1, 0);
  };
  await kit.hold(BLOCK.STONE_BRICKS);
  let bricks = 0;
  for (let i = 0; i < WALL_LENGTH; i++) {
    for (let y = site.ground[i] + 1; y <= top; y++) if (await put(site.x0 + i, y, site.z0)) bricks++;
  }
  const wallCells = site.ground.reduce((n, g) => n + top - g, 0);
  kit.check(bricks === wallCells, 'stone brick wall raised', `${bricks}/${wallCells}`);
  await kit.give(BLOCK.CASTLE_WALL, 8);
  await kit.hold(BLOCK.CASTLE_WALL);
  let merlons = 0;
  for (let i = 0; i < WALL_LENGTH; i += 2) if (await put(site.x0 + i, top + 1, site.z0)) merlons++;
  kit.check(merlons === Math.ceil(WALL_LENGTH / 2), 'crenellations on top', `${merlons} merlons`);

  // Stairs in front of the wall, placed looking at it: the high back goes against the wall (+z, state 2).
  const sx = site.x0 + 1;
  const sz = site.z0 - 1;
  const sy = await kit.ground(sx, sz, top);
  await kit.hold(BLOCK.STONE_BRICK_STAIRS);
  const up = await put(sx, sy + 1, sz);
  kit.check(up?.id === BLOCK.STONE_BRICK_STAIRS && (await stateOf(kit, up)) === 2, 'stairs placed looking +z rise toward the wall (state 2)', `state ${up && (await stateOf(kit, up))}`);
  const side = await put(sx - 1, (await kit.ground(sx - 1, sz - 1, top)) + 1, sz - 1, 1, 0);
  kit.check(side && (await stateOf(kit, side)) === 3, 'stairs placed looking -x rise toward -x (state 3)', `state ${side && (await stateOf(kit, side))}`);

  await kit.hold(BLOCK.STONE_BRICK_SLAB);
  const lx = site.x0 + 3;
  const low = await put(lx, (await kit.ground(lx, sz, top)) + 1, sz);
  kit.check(low && (await stateOf(kit, low)) === 0, 'slab on a top face sits low (state 0)');
  const hx = site.x0 + 5;
  const hy = site.ground[5] + 2;
  await stand(hx + 0.5, hy - 1, site.z0 - 2.5);
  await kit.aim({ x: hx + 0.5, y: hy + 0.8, z: site.z0 });
  const before = await kit.count('block:placed');
  await kit.click('right');
  const high = (await kit.nextEvent('block:placed', before, 1500)) && (await kit.events('block:placed')).at(-1);
  kit.check(high && (await stateOf(kit, high)) === 1, 'slab on the upper half of a wall hangs high (state 1)', `state ${high && (await stateOf(kit, high))}`);

  await kit.hold(BLOCK.STONE_BRICKS);
  await stand(site.x0 - 3, top + 1, site.z0 - 7);
  await kit.aim({ x: site.x0 + WALL_LENGTH / 2, y: top - 1, z: site.z0 });
  await kit.wait(REMESH_MS);
  await kit.shot('c-castle-wall');
  await stand(sx + 3.5, sy + 1.5, sz - 3);
  await kit.aim({ x: sx + 1, y: sy + 0.5, z: sz + 0.5 });
  await kit.wait(300);
  await kit.shot('c-stairs-slabs');
}
