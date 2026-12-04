// Boot, the shared game context and the main loop. The systems themselves are listed in systems.js:
// boot creates them in list order, the loop updates them in PHASE order.
import { Events } from './core/events.js';
import { Settings } from './core/settings.js';
import { Input } from './core/input.js';
import { waitFor } from './core/wait.js';
import { runShot, faceOpenView } from './core/shots.js';
import { Save } from './save/save.js';
import { SYSTEMS } from './systems.js';

const MAX_FRAME_DT = 0.1;
const STATS_INTERVAL = 1;

function readParams() {
  const q = new URLSearchParams(location.search);
  const time = q.get('time');
  return {
    seed: q.get('seed'),
    time: time !== null && time !== '' && Number.isFinite(Number(time)) ? Number(time) : null,
    creative: q.get('creative') === '1',
    shot: q.get('shot'),
  };
}

function element(tag, className, parent, text) {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  parent.appendChild(el);
  return el;
}

function createLoadingScreen(root) {
  const screen = element('div', 'loading', root);
  const card = element('div', 'loading-card', screen);
  element('h1', 'title', card, 'Deepvale');
  element('p', 'tagline', card, 'Dig deep. Build high. Hold the night.');
  const bar = element('div', 'progress', card);
  const fill = element('div', 'progress-fill', bar);
  const step = element('div', 'loading-step', card);
  return {
    set(label, fraction) {
      step.textContent = label;
      fill.style.width = `${Math.round(fraction * 100)}%`;
    },
    fail(error) {
      screen.classList.add('failed');
      step.textContent = `Could not start: ${error.message}`;
    },
    done() {
      screen.classList.add('hidden');
      screen.addEventListener('transitionend', () => screen.remove(), { once: true });
    },
  };
}

function controlsHint(creative) {
  const lines = ['WASD move', 'Space jump / swim', 'Shift or double-tap W sprint', 'Ctrl or C crouch', 'Esc release mouse'];
  if (creative) lines.splice(4, 0, 'F fly');
  return lines;
}

// The Click to play overlay shows while the mouse is free and no panel is open.
const overlayUp = (game) => !game.input.locked && !game.ui?.isOpen();

function createHud(game, root) {
  const overlay = element('div', 'play-overlay hidden', root);
  const card = element('div', 'play-card', overlay);
  element('h1', 'title', card, 'Deepvale');
  element('div', 'play-cta', card, 'Click to play');
  const list = element('ul', 'controls', card);
  for (const line of controlsHint(game.creative)) element('li', '', list, line);
  overlay.addEventListener('click', () => game.input.lock());
  let shown = false;
  return {
    update() {
      const show = overlayUp(game);
      if (show === shown) return;
      shown = show;
      overlay.classList.toggle('hidden', !show);
    },
  };
}

function createStats(game) {
  const stats = { fps: 0, drawCalls: 0, triangles: 0, chunks: 0 };
  window.__STATS__ = stats;
  const info = game.render.renderer.info;
  info.autoReset = false;
  let frames = 0;
  let elapsed = 0;
  return {
    beginFrame: () => info.reset(),
    endFrame(dt) {
      frames++;
      elapsed += dt;
      if (elapsed < STATS_INTERVAL) return;
      stats.fps = Math.round(frames / elapsed);
      stats.drawCalls = info.render.calls;
      stats.triangles = info.render.triangles;
      stats.chunks = game.world.chunks?.size ?? 0;
      frames = 0;
      elapsed = 0;
    },
  };
}

function startLoop(game, systems, stats, hud) {
  const loop = systems.filter((s) => s.phase !== undefined).sort((a, b) => a.phase - b.phase);
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min((now - last) / 1000, MAX_FRAME_DT);
    last = now;
    stats.beginFrame();
    // Once play has begun, the Click to play overlay holds the world still like the pause menu.
    const paused = game.ui?.panel === 'pause' || (hud && !game.player.frozen && overlayUp(game));
    for (const system of loop) {
      if (!(paused && system.pausable)) system.update(game, dt);
    }
    game.input.endFrame();
    hud?.update();
    stats.endFrame(dt);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

async function boot() {
  const root = document.getElementById('ui');
  const params = readParams();
  const events = new Events();
  const game = {
    params,
    creative: params.creative,
    pinnedTime: params.time,
    canvas: document.getElementById('game'),
    events,
    settings: new Settings(events),
  };
  game.input = new Input(game);
  game.save = new Save(game);
  window.game = game;

  const loading = createLoadingScreen(root);
  try {
    game.savedState = await game.save.load();
    const steps = SYSTEMS.length + 1;
    for (const [i, system] of SYSTEMS.entries()) {
      loading.set(system.label, i / steps);
      game[system.name] = await system.create(game);
    }
    game.player.frozen = true;
    const restored = game.save.start(game.savedState);
    const stats = createStats(game);
    const hud = params.shot ? null : createHud(game, root);
    startLoop(game, SYSTEMS, stats, hud);

    const worldWait = () => waitFor(() => game.world.ready(), () => {
      loading.set(`Shaping the valley (${game.world.chunks?.size ?? 0} chunks)`, (steps - 1) / steps);
    });
    await worldWait();
    if (!restored) game.player.placeAtSpawn();
    await worldWait();
    if (!restored) faceOpenView(game);

    if (params.shot) {
      await runShot(game, params.shot);
      await worldWait();
    } else {
      game.player.frozen = false;
    }
    loading.done();
    window.__READY__ = true;
  } catch (error) {
    console.error(error);
    loading.fail(error);
  }
}

boot();
