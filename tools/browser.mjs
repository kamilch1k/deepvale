// Shared by the browser tools (shot.mjs, playtest.mjs): argument parsing, starting vite when it is not
// already up, and GPU Chrome with a page that collects console errors and warnings.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import net from 'node:net';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const CHROME_ARGS = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=user-gesture-required'];
export const PORT = 5173;
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const READY_TIMEOUT_MS = 120000;
const SERVER_POLL_MS = 250;
const SERVER_POLLS = 120;

export const root = resolve(import.meta.dirname, '..');

// --key value pairs; a flag with no value is true.
export function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else args[key] = argv[++i];
  }
  return args;
}

const portOpen = () =>
  new Promise((res) => {
    const s = net.connect({ port: PORT, host: '127.0.0.1' }, () => {
      s.destroy();
      res(true);
    });
    s.on('error', () => res(false));
  });

// Starts vite unless something already serves the port; returns the child to kill, or null.
async function ensureServer() {
  if (await portOpen()) return null;
  const vite = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js')], {
    cwd: root,
    stdio: 'ignore',
    env: { ...process.env, NO_HMR: '1' },
  });
  for (let i = 0; i < SERVER_POLLS; i++) {
    await new Promise((r) => setTimeout(r, SERVER_POLL_MS));
    if (await portOpen()) return vite;
  }
  vite.kill();
  throw new Error('vite did not start');
}

/**
 * Vite + GPU Chrome + one page. `errors` collects console errors, warnings and page errors.
 * `fresh()` swaps in a new browser context (empty IndexedDB and localStorage) and page.
 */
export async function openGame({ width = 1600, height = 900 } = {}) {
  const server = await ensureServer();
  const browser = await chromium.launch({ executablePath: CHROME, args: CHROME_ARGS });
  const errors = [];
  const game = {
    page: null,
    context: null,
    errors,
    async fresh() {
      await game.context?.close();
      game.context = await browser.newContext({ viewport: { width, height } });
      const page = await game.context.newPage();
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`);
      });
      page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
      game.page = page;
      return page;
    },
    async goto(url) {
      await game.page.goto(`${BASE_URL}${url}`);
      await game.page.waitForFunction(() => window.__READY__ === true, null, { timeout: READY_TIMEOUT_MS });
    },
    async close() {
      await browser.close();
      server?.kill();
    },
  };
  await game.fresh();
  return game;
}
