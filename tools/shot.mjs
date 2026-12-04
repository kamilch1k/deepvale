// Screenshot harness: boots vite if needed, opens the game in GPU Chrome, waits for window.__READY__,
// optionally runs --eval JS in the page, waits --wait ms, captures, and prints console errors.
// node tools/shot.mjs --url "/?seed=7&time=0.42" --out shots/x.png [--w 1600 --h 900 --wait 3000 --eval "..."]
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { openGame, parseArgs, root } from './browser.mjs';

const args = parseArgs();
const out = resolve(root, args.out ?? 'shots/shot.png');
const game = await openGame({ width: Number(args.w ?? 1600), height: Number(args.h ?? 900) });
const { page, errors } = game;

try {
  await game.goto(args.url ?? '/');
  if (args.eval) await page.evaluate(args.eval);
  await page.waitForTimeout(Number(args.wait ?? 2500));
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
} catch (e) {
  console.log(`FAILED: ${e.message}`);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out }).catch(() => {});
} finally {
  const stats = await page.evaluate(() => window.__STATS__ ?? null).catch(() => null);
  if (stats) console.log('stats', JSON.stringify(stats));
  console.log(errors.length ? errors.join('\n') : 'no console errors');
  await game.close();
}
