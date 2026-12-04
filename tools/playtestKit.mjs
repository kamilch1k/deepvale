// The playtest's hands and eyes: boots the game, takes the pointer lock with a real click, aims the
// player, presses real mouse buttons and keys, records game events, checks results and takes screenshots.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { openGame, root } from './browser.mjs';
import { BLOCK } from '../src/blocks/registry.js';

const FRAME_MS = 50;
const LOCK_TIMEOUT_MS = 3000;
const EVENT_TIMEOUT_MS = 12000;
const CLICK_HOLD_MS = 60;
const EVENTS = [
  'block:broken', 'block:placed', 'item:picked', 'craft', 'player:hurt', 'mob:hurt', 'mob:killed',
  'ui:open', 'ui:close', 'dragon:roar',
];

// In page: the nearest len x depth patch of bare ground (no water, trees or cliffs) to build on.
function findSite([len, depth, soil]) {
  const w = game.world;
  const p = game.player.position;
  for (let r = 0; r < 48; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const x0 = Math.floor(p.x) + dx;
        const z0 = Math.floor(p.z) + dz;
        const heights = [];
        for (let i = 0; i < len; i++) {
          for (let j = 0; j < depth; j++) {
            const y = w.surfaceY(x0 + i, z0 - j);
            if (w.isLoaded(x0 + i, z0 - j) && soil.includes(w.getId(x0 + i, y, z0 - j))) heights.push(y);
          }
        }
        if (heights.length < len * depth || Math.max(...heights) - Math.min(...heights) > 1) continue;
        const ground = heights.filter((_, k) => k % depth === 0);
        return { x0, z0, ground, top: Math.max(...ground) };
      }
    }
  }
  return null;
}

export class Kit {
  static async open(outDir) {
    const kit = new Kit(await openGame(), resolve(root, outDir));
    mkdirSync(kit.outDir, { recursive: true });
    return kit;
  }

  constructor(browser, outDir) {
    this.browser = browser;
    this.outDir = outDir;
    this.results = [];
    this.shots = [];
    this.step = '';
  }

  get page() {
    return this.browser.page;
  }

  // Loads `url` in a fresh profile (no save, default settings), records events and takes the pointer lock.
  async boot(url) {
    await this.browser.fresh();
    await this.browser.goto(url);
    await this.page.evaluate((names) => {
      // Headless Chrome feeds the desk mouse's raw moves into the pointer lock; the playtest aims by script.
      addEventListener('mousemove', (e) => e.stopImmediatePropagation(), true);
      window.__log = [];
      for (const name of names) {
        game.events.on(name, (p) => {
          const entry = { name, t: performance.now() };
          if (name === 'player:hurt') Object.assign(entry, p, { flash: game.ui.vitals.vignette.getAnimations().length });
          else if (name === 'mob:hurt' || name === 'mob:killed') entry.kind = p.mob.kind;
          else if (name === 'item:picked') Object.assign(entry, { item: p.item, count: p.count });
          else if (name.startsWith('block:')) Object.assign(entry, { x: p.x, y: p.y, z: p.z, id: p.id });
          else if (name === 'ui:open') entry.panel = p.panel;
          window.__log.push(entry);
        });
      }
    }, EVENTS);
    this.check(await this.lock(), 'a click on the canvas takes the pointer lock');
  }

  async close() {
    await this.browser.close();
  }

  run(fn, arg) {
    return this.page.evaluate(fn, arg);
  }

  wait(ms) {
    return this.page.waitForTimeout(ms);
  }

  // A real click on the canvas: the game asks for pointer lock.
  async lock() {
    const { width, height } = this.page.viewportSize();
    await this.page.mouse.click(width / 2, height / 2);
    return this.until(() => game.input.locked, null, LOCK_TIMEOUT_MS).then(() => true, () => false);
  }

  until(fn, arg, timeout = EVENT_TIMEOUT_MS) {
    return this.page.waitForFunction(fn, arg, { timeout, polling: FRAME_MS });
  }

  count(name) {
    return this.run((n) => window.__log.filter((e) => e.name === n).length, name);
  }

  events(name) {
    return this.run((n) => window.__log.filter((e) => e.name === n), name);
  }

  // Resolves once `name` has fired more often than `before`; false on timeout.
  async nextEvent(name, before, timeout = EVENT_TIMEOUT_MS) {
    try {
      await this.until(([n, b]) => window.__log.filter((e) => e.name === n).length > b, [name, before], timeout);
      return true;
    } catch {
      return false;
    }
  }

  // Turns the player to look at world point p (the camera follows on the next frame).
  async aim(p) {
    await this.run((q) => {
      const pl = game.player;
      const e = pl.eye();
      const dx = q.x - e.x;
      const dy = q.y - e.y;
      const dz = q.z - e.z;
      pl.yaw = Math.atan2(-dx, -dz);
      pl.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    }, p);
    await this.wait(FRAME_MS * 2);
  }

  // Aims at the centre of face (nx, ny, nz) of block (x, y, z).
  aimFace(x, y, z, nx, ny, nz) {
    return this.aim({ x: x + 0.5 + nx * 0.5, y: y + 0.5 + ny * 0.5, z: z + 0.5 + nz * 0.5 });
  }

  // What the crosshair hits now: {x, y, z, nx, ny, nz, id} or null.
  target() {
    return this.run(() => {
      const t = game.interact.target;
      return t && { x: t.x, y: t.y, z: t.z, nx: t.nx, ny: t.ny, nz: t.nz, id: t.id };
    });
  }

  async click(button = 'left', holdMs = CLICK_HOLD_MS) {
    await this.page.mouse.down({ button });
    await this.wait(holdMs);
    await this.page.mouse.up({ button });
    await this.wait(FRAME_MS);
  }

  // Holds a mouse button until `name` fires once more (or times out); true if it fired.
  async holdUntil(button, name, timeout = EVENT_TIMEOUT_MS) {
    const before = await this.count(name);
    await this.page.mouse.down({ button });
    const ok = await this.nextEvent(name, before, timeout);
    await this.page.mouse.up({ button });
    await this.wait(FRAME_MS);
    return ok;
  }

  // Right-clicks a face; the block:placed event ({x, y, z, id}) or null.
  async placeOn(x, y, z, nx, ny, nz) {
    await this.aimFace(x, y, z, nx, ny, nz);
    const before = await this.count('block:placed');
    await this.click('right');
    if (!(await this.nextEvent('block:placed', before, 1500))) return null;
    return (await this.events('block:placed')).at(-1);
  }

  async key(code) {
    await this.page.keyboard.press(code);
    await this.wait(FRAME_MS * 2);
  }

  // Selects the belt slot holding `item` with its number key, first swapping it from the pack onto the
  // last belt slot if needed; false when the player has none.
  async hold(item) {
    const slot = await this.run((it) => {
      const inv = game.inventory;
      const at = inv.slots.findIndex((s) => s?.item === it);
      if (at < 9) return at;
      inv.swap(at, 8);
      return 8;
    }, item);
    if (slot < 0) return false;
    await this.key(`Digit${slot + 1}`);
    return this.run((it) => game.inventory.held()?.item === it, item);
  }

  // Height of the highest solid block at or below `fromY` in column (x, z).
  ground(x, z, fromY) {
    return this.run(([a, c, y]) => {
      while (y > 0 && !game.world.isSolid(a, y, c)) y--;
      return y;
    }, [x, z, Math.floor(fromY)]);
  }

  // The nearest len x depth patch of bare level ground: {x0, z0, ground[len], top}, or null.
  flatGround(len, depth) {
    return this.run(findSite, [len, depth, [BLOCK.GRASS, BLOCK.DIRT, BLOCK.SAND, BLOCK.STONE]]);
  }

  give(item, count) {
    return this.run(([it, n]) => game.inventory.add(it, n), [item, count]);
  }

  have(item) {
    return this.run((it) => game.inventory.count(it), item);
  }

  check(ok, label, detail = '') {
    this.results.push({ step: this.step, ok: !!ok, label, detail });
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
    return !!ok;
  }

  async shot(name) {
    const path = resolve(this.outDir, `${name}.png`);
    await this.page.screenshot({ path });
    this.shots.push(path);
    return path;
  }

  // Mean luminance 0..255 of the centre third of the screen.
  async brightness() {
    const png = (await this.page.screenshot()).toString('base64');
    return this.run(async (b64) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const w = Math.floor(bitmap.width / 3);
      const h = Math.floor(bitmap.height / 3);
      const ctx = new OffscreenCanvas(w, h).getContext('2d');
      ctx.drawImage(bitmap, w, h, w, h, 0, 0, w, h);
      const px = ctx.getImageData(0, 0, w, h).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      return sum / (w * h);
    }, png);
  }

  // Console errors and warnings since the step began.
  newErrors(since) {
    return this.browser.errors.slice(since);
  }

  get errorCount() {
    return this.browser.errors.length;
  }
}
