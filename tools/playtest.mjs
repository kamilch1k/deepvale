// Regression playtest: drives the real game in GPU Chrome with real clicks and keys under pointer lock
// (positions and gifts are set through window.game), asserts each step and screenshots it.
// node tools/playtest.mjs [--only a,c,h] [--out shots/playtest]
// Steps: a survival start, b tunnel + torch, c castle building, d undead fight, e bow, f dragon,
// g save and reload, h sound settings. Exits 1 if any check fails.
import { parseArgs } from './browser.mjs';
import { Kit } from './playtestKit.mjs';
import { survivalStart, tunnelTorch, castleBuild } from './playtestBuild.mjs';
import { undeadFight, bowShots, dragonFight } from './playtestFights.mjs';

const SEED = 7;
const SURVIVAL_DAY = `/?seed=${SEED}&time=0.42`;
const BLOCK = { STONE_BRICKS: 11 };

// Place a block, save, reload: the block, the pack and the player come back.
async function saveReload(kit) {
  await kit.boot(SURVIVAL_DAY);
  await kit.give(BLOCK.STONE_BRICKS, 5);
  await kit.hold(BLOCK.STONE_BRICKS);
  const spot = await kit.run(() => {
    const p = game.player.position;
    const x = Math.floor(p.x) + 2;
    const z = Math.floor(p.z);
    return { x, y: game.world.surfaceY(x, z), z };
  });
  const cell = await kit.placeOn(spot.x, spot.y, spot.z, 0, 1, 0);
  if (!kit.check(cell?.id === BLOCK.STONE_BRICKS, 'stone bricks placed with a right click')) return;
  const before = await kit.run(() => ({ pack: JSON.stringify(game.inventory.serialize()), pos: game.player.position.toArray() }));
  kit.check(await kit.run(() => game.save.save()), 'save() wrote the world');
  await kit.page.reload();
  await kit.until(() => window.__READY__ === true, null, 120000);
  const after = await kit.run((c) => ({
    id: game.world.getId(c.x, c.y, c.z),
    pack: JSON.stringify(game.inventory.serialize()),
    pos: game.player.position.toArray(),
  }), cell);
  kit.check(after.id === BLOCK.STONE_BRICKS, 'placed block is still there after reload', `id ${after.id}`);
  kit.check(after.pack === before.pack, 'inventory restored');
  const moved = Math.hypot(after.pos[0] - before.pos[0], after.pos[2] - before.pos[2]);
  kit.check(moved < 1, 'player restored where they stood', `${moved.toFixed(2)} m off`);
  await kit.shot('g-after-reload');
}

// Sound is off by default with no AudioContext; the settings switch turns it on and it stays on.
async function soundSettings(kit) {
  await kit.boot(SURVIVAL_DAY);
  const start = await kit.run(() => ({ sound: game.settings.get('sound'), ctx: !!game.audio.ctx }));
  kit.check(!start.sound && !start.ctx, 'sound off and no AudioContext after the first click');
  await kit.key('Escape');
  const paused = await kit.until(() => game.ui.panel === 'pause', null, 2000).then(() => true, () => false);
  kit.check(paused, 'Esc opens the pause menu');
  await kit.page.getByRole('button', { name: 'Settings' }).click();
  await kit.page.locator('.setting', { hasText: 'Sound' }).locator('.switch').click();
  await kit.wait(400);
  const on = await kit.run(() => ({
    sound: game.settings.get('sound'),
    gain: game.audio.master?.gain.value ?? -1,
    stored: JSON.parse(localStorage.getItem('deepvale.settings') ?? '{}').sound,
  }));
  kit.check(on.sound && on.stored === true, 'Sound switch turns sound on and stores it');
  kit.check(on.gain > 0, 'master gain rises once sound is on', `gain ${on.gain.toFixed(2)}`);
  await kit.shot('h-settings-sound-on');
  await kit.page.reload();
  await kit.until(() => window.__READY__ === true, null, 120000);
  await kit.lock();
  await kit.wait(400);
  const kept = await kit.run(() => ({ sound: game.settings.get('sound'), ctx: !!game.audio.ctx }));
  kit.check(kept.sound && kept.ctx, 'sound still on after reload, started by the click');
}

const STEPS = {
  a: ['survival start: logs, planks, workbench, wood and stone picks', survivalStart],
  b: ['dig down, seal the shaft, tunnel, torch', tunnelTorch],
  c: ['build: bricks, stairs, slabs, crenellated wall', castleBuild],
  d: ['combat: undead at night', undeadFight],
  e: ['bow: deer and a missed arrow', bowShots],
  f: ['dragon: perched, flying, fire, boss bar, kill', dragonFight],
  g: ['save and reload', saveReload],
  h: ['sound settings', soundSettings],
};

const args = parseArgs();
const only = typeof args.only === 'string' ? args.only.split(',') : Object.keys(STEPS);
const kit = await Kit.open(args.out ?? 'shots/playtest');
try {
  for (const key of only) {
    const [title, fn] = STEPS[key];
    kit.step = key;
    console.log(`\n${key}) ${title}`);
    const since = kit.errorCount;
    try {
      await fn(kit);
    } catch (e) {
      kit.check(false, 'step ran to the end', e.message.split('\n')[0]);
      await kit.shot(`${key}-crash`).catch(() => {});
    }
    const errors = kit.newErrors(since);
    kit.check(errors.length === 0, 'no console errors', errors.slice(0, 3).join(' | '));
  }
} finally {
  await kit.close();
}
const failed = kit.results.filter((r) => !r.ok);
console.log(`\n${kit.results.length - failed.length}/${kit.results.length} checks passed`);
for (const f of failed) console.log(`FAIL ${f.step}) ${f.label} ${f.detail}`);
console.log(`screenshots:\n${kit.shots.join('\n')}`);
process.exit(failed.length ? 1 : 0);
