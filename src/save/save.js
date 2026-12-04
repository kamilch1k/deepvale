// Saving and loading the world: the seed, block edits, the player, the inventory, the time of day and
// dragon roost respawn timers, in IndexedDB. Autosaves every 30 s and when the page is hidden or closed.
// Screenshot runs (?shot=) neither load nor save, so they always see the fresh seeded world.
import { SaveStore } from './store.js';
import { capture, apply } from './snapshot.js';

const AUTOSAVE_MS = 30000;

export class Save {
  constructor(game) {
    this.game = game;
    this.store = new SaveStore();
    this.enabled = !game.params.shot;
    this.armed = false;
    this.pending = null;
    if (!this.enabled) return;
    addEventListener('pagehide', () => this.save());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.save();
    });
    setInterval(() => this.save(), AUTOSAVE_MS);
  }

  // The saved state, or null. Call before the world is created: main takes the seed from it.
  async load() {
    return this.enabled ? this.store.read() : null;
  }

  // Call once every system exists and before the first world.update: restores edits (so streamed chunks
  // replay them), the player, inventory, time and dragons, then arms saving. True when a save was restored;
  // a save of another seed is ignored and will be overwritten by this world.
  start(state) {
    const restored = this.enabled && apply(this.game, state);
    this.armed = this.enabled;
    return restored;
  }

  async save() {
    if (!this.armed || this.pending || !this.game.world.ready()) return false;
    this.pending = this.store.write(capture(this.game));
    try {
      return await this.pending;
    } finally {
      this.pending = null;
    }
  }

  // New world: forget the save and stop saving this one (the caller reloads with a new seed).
  async wipe() {
    this.armed = false;
    await this.pending;
    return this.store.clear();
  }
}
