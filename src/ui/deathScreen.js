// The screen shown when the player dies: what killed them and a Respawn button.
import { el, button, setText } from './dom.js';

// The button wakes up after a moment so a click meant for a fight does not respawn at once.
const RESPAWN_READY_MS = 1200;

const CAUSES = {
  fall: 'You fell too far.',
  lava: 'The lava took you.',
  starvation: 'You starved.',
  undead: 'The risen dead dragged you down.',
  crawler: 'Something in the dark caught you.',
  dragon: 'The dragon’s fire found you.',
  fireball: 'The dragon’s fire found you.',
  arrow: 'An arrow found its mark.',
  wolf: 'The wolves ran you down.',
};
const DEFAULT_CAUSE = 'Your road ends here, for now.';

export class DeathScreen {
  constructor(game, parent, onRespawn) {
    this.game = game;
    this.root = el('div', 'screen death-screen hidden', parent);
    const card = el('div', 'death-card', this.root);
    el('h1', 'title death-title', card, 'You Have Fallen');
    this.cause = el('p', 'death-cause', card);
    this.respawn = button('Respawn', card, onRespawn, 'btn btn-wide');
    this.lastSource = null;
    this.readyTimer = 0;
    game.events.on('player:hurt', ({ source }) => {
      this.lastSource = typeof source === 'string' ? source : source?.kind ?? null;
    });
  }

  show() {
    setText(this.cause, CAUSES[this.lastSource] ?? DEFAULT_CAUSE);
    this.respawn.disabled = true;
    clearTimeout(this.readyTimer);
    this.readyTimer = setTimeout(() => {
      this.respawn.disabled = false;
    }, RESPAWN_READY_MS);
    this.root.classList.remove('hidden');
  }

  hide() {
    this.root.classList.add('hidden');
  }
}
