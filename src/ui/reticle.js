// Centre reticle: a fine cross with a dark halo and the mining progress ring around it.
import { el, svg } from './dom.js';

const RING_RADIUS = 15;
const RING_SIZE = 40;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
// Progress is redrawn only when it moves by at least this much.
const RING_STEP = 0.01;

export class Reticle {
  constructor(game, parent) {
    this.game = game;
    this.root = el('div', 'reticle', parent);
    el('div', 'reticle-cross', this.root);
    const ring = svg('svg', { class: 'reticle-ring', viewBox: `0 0 ${RING_SIZE} ${RING_SIZE}` }, this.root);
    const c = RING_SIZE / 2;
    svg('circle', { class: 'ring-track', cx: c, cy: c, r: RING_RADIUS }, ring);
    this.arc = svg('circle', {
      class: 'ring-arc',
      cx: c,
      cy: c,
      r: RING_RADIUS,
      'stroke-dasharray': CIRCUMFERENCE,
      'stroke-dashoffset': CIRCUMFERENCE,
    }, ring);
    this.progress = 0;
  }

  update() {
    const p = this.game.interact?.breakProgress ?? 0;
    if (Math.abs(p - this.progress) < RING_STEP && (p > 0) === (this.progress > 0)) return;
    this.progress = p;
    this.root.classList.toggle('mining', p > 0);
    this.arc.setAttribute('stroke-dashoffset', CIRCUMFERENCE * (1 - Math.min(1, p)));
  }
}
