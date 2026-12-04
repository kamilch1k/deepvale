// Settings controls, each bound to one game.settings key (settings.js persists them).
// Sound starts off; the switch and the volume slider are the only way to turn it on.
import { el, setText } from './dom.js';

const CONTROLS = [
  { key: 'sound', label: 'Sound', type: 'toggle' },
  { key: 'volume', label: 'Volume', type: 'range', min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%` },
  { key: 'sensitivity', label: 'Mouse sensitivity', type: 'range', min: 0.2, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
  { key: 'fov', label: 'Field of view', type: 'range', min: 55, max: 100, step: 1, format: (v) => `${v}°` },
  // Each step re-plans chunk streaming, so it applies when the slider is let go.
  { key: 'viewDistance', label: 'View distance', type: 'range', min: 6, max: 16, step: 1, onRelease: true, format: (v) => `${v} chunks` },
  { key: 'shadows', label: 'Shadows', type: 'toggle' },
  { key: 'quality', label: 'Quality', type: 'choice', options: [['high', 'High'], ['medium', 'Medium']] },
];

function toggleControl(settings, spec, field) {
  const sw = el('button', 'switch', field);
  sw.type = 'button';
  el('span', 'switch-knob', sw);
  const state = el('span', 'switch-state', field);
  sw.addEventListener('click', () => settings.set(spec.key, !settings.get(spec.key)));
  return () => {
    const on = settings.get(spec.key);
    sw.classList.toggle('on', on);
    sw.setAttribute('aria-pressed', String(on));
    setText(state, on ? 'On' : 'Off');
  };
}

function rangeControl(settings, spec, field) {
  const input = el('input', 'slider', field);
  Object.assign(input, { type: 'range', min: spec.min, max: spec.max, step: spec.step });
  const readout = el('span', 'slider-value num', field);
  const show = () => setText(readout, spec.format(Number(input.value)));
  input.addEventListener('input', () => {
    show();
    if (!spec.onRelease) settings.set(spec.key, Number(input.value));
  });
  if (spec.onRelease) input.addEventListener('change', () => settings.set(spec.key, Number(input.value)));
  return () => {
    input.value = settings.get(spec.key);
    show();
  };
}

function choiceControl(settings, spec, field) {
  const group = el('div', 'choice', field);
  const buttons = spec.options.map(([value, label]) => {
    const b = el('button', 'choice-opt', group, label);
    b.type = 'button';
    b.addEventListener('click', () => settings.set(spec.key, value));
    return [value, b];
  });
  return () => {
    for (const [value, b] of buttons) b.classList.toggle('on', settings.get(spec.key) === value);
  };
}

const BUILDERS = { toggle: toggleControl, range: rangeControl, choice: choiceControl };

export class SettingsPanel {
  constructor(game, parent) {
    this.root = el('div', 'settings-list', parent);
    this.syncers = new Map();
    for (const spec of CONTROLS) {
      const row = el('div', 'setting', this.root);
      el('label', 'setting-label', row, spec.label);
      const field = el('div', 'setting-field', row);
      this.syncers.set(spec.key, BUILDERS[spec.type](game.settings, spec, field));
    }
    for (const sync of this.syncers.values()) sync();
    game.events.on('settings:changed', ({ key }) => this.syncers.get(key)?.());
  }
}
