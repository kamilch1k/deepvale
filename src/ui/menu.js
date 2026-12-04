// Pause menu (Esc): Resume, Settings, New world with a seed field, and the controls card.
// One panel whose body swaps between views; Esc inside a sub-view goes back to the main view.
import { el, button, setText } from './dom.js';
import { SettingsPanel } from './settingsPanel.js';

const CONTROL_ROWS = [
  ['W A S D', 'Move'],
  ['Space', 'Jump, swim up'],
  ['Shift', 'Sprint (or double-tap W)'],
  ['Ctrl / C', 'Crouch, hold the edge'],
  ['Left mouse', 'Mine, attack'],
  ['Right mouse', 'Place, use, eat, draw the bow'],
  ['1 – 9 / wheel', 'Choose belt slot'],
  ['Q / Ctrl+Q', 'Throw one / the stack'],
  ['E', 'Pack and crafting'],
  ['F3', 'Position and frame rate'],
  ['Esc', 'Pause'],
];
const CREATIVE_ROWS = [['F', 'Fly (creative)']];
const SEED_MAX_LENGTH = 32;
// URL parameters that belong to a test run, not to the new world.
const RUN_ONLY_PARAMS = ['shot', 'time'];

function newWorldUrl(seed) {
  const q = new URLSearchParams(location.search);
  for (const key of RUN_ONLY_PARAMS) q.delete(key);
  q.set('seed', seed);
  return `${location.pathname}?${q}`;
}

export class PauseMenu {
  constructor(game, parent, onResume) {
    this.game = game;
    this.root = el('div', 'screen menu-screen hidden', parent);
    const panel = el('div', 'panel menu-panel', this.root);
    el('h1', 'title menu-title', panel, 'Deepvale');
    this.heading = el('div', 'menu-heading', panel);
    this.views = {
      main: this.mainView(panel, onResume),
      settings: this.settingsView(panel),
      newWorld: this.newWorldView(panel),
      controls: this.controlsView(panel),
    };
    this.view = null;
  }

  mainView(panel, onResume) {
    const view = el('div', 'menu-view menu-buttons', panel);
    view.dataset.heading = 'Paused';
    button('Resume', view, onResume, 'btn btn-wide btn-primary');
    button('Settings', view, () => this.show('settings'), 'btn btn-wide');
    button('New world', view, () => this.show('newWorld'), 'btn btn-wide');
    button('Controls', view, () => this.show('controls'), 'btn btn-wide');
    return view;
  }

  settingsView(panel) {
    const view = el('div', 'menu-view', panel);
    view.dataset.heading = 'Settings';
    new SettingsPanel(this.game, view);
    this.backButton(view);
    return view;
  }

  newWorldView(panel) {
    const view = el('div', 'menu-view', panel);
    view.dataset.heading = 'New world';
    el('p', 'menu-note', view, 'Leave the seed empty for a random world. The same seed always raises the same land.');
    this.seedInput = el('input', 'seed-input', view);
    Object.assign(this.seedInput, { type: 'text', placeholder: 'Seed (word or number)', maxLength: SEED_MAX_LENGTH, spellcheck: false });
    this.currentSeed = el('div', 'menu-note num', view);
    const row = el('div', 'menu-row', view);
    button('Back', row, () => this.show('main'), 'btn');
    button('Create world', row, () => this.createWorld(), 'btn btn-primary');
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.createWorld();
    });
    return view;
  }

  controlsView(panel) {
    const view = el('div', 'menu-view', panel);
    view.dataset.heading = 'Controls';
    const list = el('dl', 'keys', view);
    const rows = this.game.creative ? [...CONTROL_ROWS, ...CREATIVE_ROWS] : CONTROL_ROWS;
    for (const [keys, action] of rows) {
      el('dt', 'key', list, keys);
      el('dd', 'key-action', list, action);
    }
    this.backButton(view);
    return view;
  }

  backButton(view) {
    button('Back', el('div', 'menu-row', view), () => this.show('main'), 'btn');
  }

  async createWorld() {
    const typed = this.seedInput.value.trim();
    const seed = typed || String(Math.floor(Math.random() * 2 ** 31));
    this.game.events.emit('world:new', { seed });
    // Forget the old world first, or the pagehide save during the reload writes it back.
    await this.game.save?.wipe();
    location.assign(newWorldUrl(seed));
  }

  show(name = 'main') {
    this.view = name;
    for (const [key, view] of Object.entries(this.views)) view.classList.toggle('off', key !== name);
    setText(this.heading, this.views[name].dataset.heading);
    if (name === 'newWorld') {
      setText(this.currentSeed, `Current seed: ${this.game.world.seed}`);
      this.seedInput.value = '';
      this.seedInput.focus();
    }
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
    this.view = null;
  }

  // Esc in a sub-view returns to the main view; returns false when already there.
  back() {
    if (this.view === 'main') return false;
    this.show('main');
    return true;
  }
}
