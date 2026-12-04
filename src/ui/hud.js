// game.ui: the HUD (reticle, belt, vitals, boss bar, notices, debug line) and the full-screen panels
// (pack + crafting, pause menu, death screen). A panel releases the pointer lock; closing re-locks it.
// The DOM is touched only when a shown value changes, so an idle HUD costs no frame time.
import { el } from './dom.js';
import { Reticle } from './reticle.js';
import { Vitals } from './vitals.js';
import { Hotbar } from './hotbar.js';
import { BossBar, Notices } from './notices.js';
import { DebugLine } from './debugLine.js';
import { DeathScreen } from './deathScreen.js';
import { InventoryScreen } from './inventoryUI.js';
import { PauseMenu } from './menu.js';

// Chrome can deliver the Esc that ended pointer lock just after the pause menu opened; ignore it.
const ESC_GUARD_MS = 250;

export class Hud {
  constructor(game) {
    this.game = game;
    const host = document.getElementById('ui');
    this.root = el('div', 'hud', host);
    // Scenic ?shot= captures show the world alone.
    this.root.hidden = Boolean(game.params.shot);
    this.reticle = new Reticle(game, this.root);
    this.boss = new BossBar(this.root);
    this.notices = new Notices(game, this.root);
    this.debug = new DebugLine(game, this.root);
    const bottom = el('div', 'hud-bottom', this.root);
    this.vitals = new Vitals(game, bottom);
    this.hotbar = new Hotbar(game, bottom);

    this.inventory = new InventoryScreen(game, host);
    this.menu = new PauseMenu(game, host, () => this.close());
    this.death = new DeathScreen(game, host, () => this.respawn());
    this.panel = null;
    this.openedAt = 0;

    addEventListener('keydown', (e) => this.onKey(e));
    document.addEventListener('pointerlockchange', () => this.onLockChange());
    game.events.on('player:died', () => this.open('death'));
  }

  isOpen() {
    return this.panel !== null;
  }

  // Panels: 'inventory', 'crafting' ({station}), 'pause', 'death'.
  open(panel, opts = {}) {
    if (this.panel) this.screenFor(this.panel).hide();
    this.panel = panel;
    this.openedAt = performance.now();
    const screen = this.screenFor(panel);
    if (screen === this.inventory) this.inventory.show(opts.station ?? null);
    else screen.show();
    this.root.classList.add('behind-panel');
    if (document.pointerLockElement) document.exitPointerLock();
    this.game.events.emit('ui:open', { panel });
  }

  close() {
    if (!this.panel) return;
    this.screenFor(this.panel).hide();
    this.panel = null;
    this.root.classList.remove('behind-panel');
    this.game.events.emit('ui:close');
    this.game.input.lock();
  }

  toast(text) {
    this.notices.toast(text);
  }

  bossBar(name, frac) {
    this.boss.set(name, frac);
  }

  update(dt) {
    this.reticle.update();
    this.vitals.update();
    this.hotbar.update();
    this.debug.update(dt);
  }

  screenFor(panel) {
    if (panel === 'pause') return this.menu;
    if (panel === 'death') return this.death;
    return this.inventory;
  }

  canPause() {
    const p = this.game.player;
    return !p.frozen && !p.dead;
  }

  respawn() {
    this.game.player.respawn();
    this.close();
  }

  onKey(e) {
    if (e.repeat) return;
    if (e.code === 'Escape') {
      this.onEscape();
      return;
    }
    // Letters typed into the seed field are text, not shortcuts.
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === 'F3') {
      e.preventDefault();
      this.debug.toggle();
    } else if (e.code === 'KeyE') {
      this.toggleInventory();
    }
  }

  toggleInventory() {
    if (this.panel === 'inventory' || this.panel === 'crafting') this.close();
    else if (!this.panel && this.canPause()) this.open('inventory', { station: this.game.crafting.stationNear() });
  }

  onEscape() {
    if (performance.now() - this.openedAt < ESC_GUARD_MS) return;
    if (!this.panel) {
      if (this.canPause()) this.open('pause');
    } else if (this.panel === 'pause') {
      if (!this.menu.back()) this.close();
    } else if (this.panel !== 'death') {
      this.close();
    }
  }

  // Losing the lock without a panel means the player pressed Esc (or the window lost it): pause.
  onLockChange() {
    if (!document.pointerLockElement && !this.panel && this.canPause()) this.open('pause');
  }
}
