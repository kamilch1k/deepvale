// Small debug readout toggled with F3: position, facing, fps, chunks, draw calls, time of day.
import { el, setText } from './dom.js';

const REFRESH_S = 0.25;
const QUARTER_TURN = Math.PI / 2;
// Yaw 0 looks down -z; turning left increases yaw.
const FACING = ['N', 'W', 'S', 'E'];

function clock(timeOfDay) {
  const minutes = Math.floor(timeOfDay * 24 * 60) % (24 * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
  const mm = String(minutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export class DebugLine {
  constructor(game, parent) {
    this.game = game;
    this.root = el('div', 'debug num hidden', parent);
    this.shown = false;
    this.frames = 0;
    this.elapsed = 0;
  }

  toggle() {
    this.shown = !this.shown;
    this.root.classList.toggle('hidden', !this.shown);
    this.frames = 0;
    this.elapsed = 0;
  }

  update(dt) {
    if (!this.shown) return;
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < REFRESH_S) return;
    const { player, render, world } = this.game;
    const p = player.position;
    const turns = Math.round(player.yaw / QUARTER_TURN);
    const facing = FACING[((turns % 4) + 4) % 4];
    const fps = Math.round(this.frames / this.elapsed);
    const calls = render.renderer.info.render.calls;
    setText(this.root, `${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}  ${facing}   ${fps} fps   `
      + `${world.chunks.size} chunks   ${calls} calls   ${clock(render.timeOfDay)}`);
    this.frames = 0;
    this.elapsed = 0;
  }
}
