const STORAGE_KEY = 'deepvale.settings';

// Sound is off until the player turns it on (house rule: demos start muted).
const DEFAULTS = {
  sound: false,
  volume: 0.7,
  sensitivity: 1,
  fov: 75,
  viewDistance: 12,
  shadows: true,
  quality: 'high',
};

function readStored() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

export class Settings {
  constructor(events) {
    this.events = events;
    this.values = { ...DEFAULTS, ...readStored() };
  }

  get(key) {
    return this.values[key];
  }

  set(key, value) {
    this.values[key] = value;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch {
      // Storage blocked: the setting still applies for this session.
    }
    this.events.emit('settings:changed', { key, value });
  }
}
