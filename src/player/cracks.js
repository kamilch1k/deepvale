// Crack overlay textures: one fracture network grown from a few impact points, drawn in 8 stages
// (each stage shows the segments that have grown by then). Hairline fissures in a soft shadow band with a
// pale chipped lip.
import * as THREE from 'three';
import { Rng } from '../core/rng.js';

export const CRACK_STAGES = 8;
// The network is grown in 128-unit space and drawn at RESOLUTION px, so hairline ends stay crisp.
const SIZE = 128;
const RESOLUTION = 256;
const SEED = 0x5c4ac;
const ROOTS = 3;
const ROOT_SPREAD = 0.14;
const STEP = 4.5;
const MAX_STEPS = 22;
// Stone splits in nearly straight runs broken by sharp kinks, not in wandering curves.
const TURN = 0.35;
const KINK_CHANCE = 0.2;
const KINK = 1.1;
const BRANCH_CHANCE = 0.16;
const BRANCH_ANGLE = 0.9;
const WIDTH_START = 1.5;
const WIDTH_DECAY = 0.94;
const MIN_WIDTH = 0.3;
// Each fissure, drawn as three layers: a soft shadow band, a pale chipped lip below-right, then the dark
// gap. A layer is stroked opaque and laid down at its alpha, so overlapping joints don't bead.
const LAYERS = [
  { color: '#14100c', alpha: 0.22, offset: 0, widen: 3.2 },
  { color: '#fff5e6', alpha: 0.18, offset: 0.6, widen: 1 },
  { color: '#0a0806', alpha: 0.9, offset: 0, widen: 1 },
];
// Segments {x0, y0, x1, y1, width, grow} where grow 0..1 is when the segment appears.
function growNetwork() {
  const rng = new Rng(SEED);
  const rand = () => rng.next();
  const segments = [];
  const walk = (x, y, angle, width, born, depth) => {
    for (let i = 0; i < MAX_STEPS; i++) {
      angle += (rand() - 0.5) * TURN + (rand() < KINK_CHANCE ? (rand() - 0.5) * KINK : 0);
      const nx = x + Math.cos(angle) * STEP;
      const ny = y + Math.sin(angle) * STEP;
      const grow = Math.min(1, born + (i + 1) / MAX_STEPS * (1 - born));
      segments.push({ x0: x, y0: y, x1: nx, y1: ny, width, grow });
      x = nx;
      y = ny;
      width = Math.max(MIN_WIDTH, width * WIDTH_DECAY);
      if (x < 0 || y < 0 || x > SIZE || y > SIZE) return;
      if (depth < 2 && rand() < BRANCH_CHANCE) {
        walk(x, y, angle + (rand() < 0.5 ? -1 : 1) * BRANCH_ANGLE, width * 0.7, grow, depth + 1);
      }
    }
  };
  for (let r = 0; r < ROOTS; r++) {
    const cx = SIZE * (0.5 + (rand() - 0.5) * ROOT_SPREAD * 2);
    const cy = SIZE * (0.5 + (rand() - 0.5) * ROOT_SPREAD * 2);
    const born = r / ROOTS * 0.5;
    const arms = 3 + Math.floor(rand() * 2);
    for (let a = 0; a < arms; a++) {
      walk(cx, cy, (a / arms) * Math.PI * 2 + rand(), WIDTH_START, born, 0);
    }
  }
  return segments;
}

function canvas2d() {
  const canvas = document.createElement('canvas');
  canvas.width = RESOLUTION;
  canvas.height = RESOLUTION;
  return canvas.getContext('2d');
}

function drawStage(segments, limit) {
  const ctx = canvas2d();
  const layer = canvas2d();
  layer.scale(RESOLUTION / SIZE, RESOLUTION / SIZE);
  layer.lineCap = 'round';
  layer.lineJoin = 'round';
  for (const { color, alpha, offset, widen } of LAYERS) {
    layer.clearRect(0, 0, SIZE, SIZE);
    layer.strokeStyle = color;
    for (const s of segments) {
      if (s.grow > limit) continue;
      layer.lineWidth = s.width * widen;
      layer.beginPath();
      layer.moveTo(s.x0 + offset, s.y0 + offset);
      layer.lineTo(s.x1 + offset, s.y1 + offset);
      layer.stroke();
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(layer.canvas, 0, 0);
  }
  const tex = new THREE.CanvasTexture(ctx.canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createCrackTextures() {
  const segments = growNetwork();
  return Array.from({ length: CRACK_STAGES }, (_, i) => drawStage(segments, (i + 1) / CRACK_STAGES));
}
