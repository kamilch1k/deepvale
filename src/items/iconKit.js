// Painting helpers for item icons: palettes, shaded fills, material surfaces (grain, speckle, brushing,
// facets) and the final drop shadow. Painters draw in a 64-unit square; the work canvas is supersampled.
import { Rng } from '../core/rng.js';

export const ICON_SIZE = 64;
const SUPERSAMPLE = 2;
const OUTLINE = 'rgba(18, 12, 8, 0.75)';
const OUTLINE_WIDTH = 0.9;
const SHADOW = { color: 'rgba(0, 0, 0, 0.45)', blur: 2.5, x: 1, y: 1.5 };

export const PALETTES = {
  wood: { hi: '#caa067', base: '#8e6238', lo: '#4c3018' },
  haft: { hi: '#b47e4c', base: '#7b5231', lo: '#3c2613' },
  stone: { hi: '#c3c1ba', base: '#8b8985', lo: '#474643' },
  iron: { hi: '#f3f6f8', base: '#a3abb4', lo: '#47505a' },
  gem: { hi: '#dcfcff', base: '#3db4d6', lo: '#0b4a66' },
  gold: { hi: '#fff3b0', base: '#d8a420', lo: '#744a06' },
  leather: { hi: '#86603f', base: '#4d3221', lo: '#21140b' },
  dragon: { hi: '#ff8040', base: '#5c1610', lo: '#150404' },
  bone: { hi: '#fbf5e4', base: '#ddd0ae', lo: '#8f8062' },
};

// How each material's surface is finished by `surface()`.
const FINISH = {
  wood: 'grain', haft: 'grain', stone: 'speckle', iron: 'brushed', gold: 'brushed', gem: 'facets',
  leather: 'speckle', dragon: 'speckle', bone: 'speckle',
};

export function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

// A supersampled work canvas whose context draws in 64 units.
export function workCanvas() {
  const c = makeCanvas(ICON_SIZE * SUPERSAMPLE);
  const ctx = c.getContext('2d');
  ctx.scale(SUPERSAMPLE, SUPERSAMPLE);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  return { canvas: c, ctx };
}

// Downsamples a work canvas into the final icon with one soft shadow under the whole silhouette.
export function finish(work) {
  const out = makeCanvas(ICON_SIZE);
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.shadowColor = SHADOW.color;
  ctx.shadowBlur = SHADOW.blur;
  ctx.shadowOffsetX = SHADOW.x;
  ctx.shadowOffsetY = SHADOW.y;
  ctx.drawImage(work, 0, 0, ICON_SIZE, ICON_SIZE);
  return out;
}

export function linear(ctx, x0, y0, x1, y1, stops) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [t, color] of stops) g.addColorStop(t, color);
  return g;
}

export function radial(ctx, x, y, r, stops) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const [t, color] of stops) g.addColorStop(t, color);
  return g;
}

// Light from the top left: a gradient across a part from (x0,y0) to (x1,y1).
export function shade(ctx, pal, x0, y0, x1, y1) {
  return linear(ctx, x0, y0, x1, y1, [[0, pal.hi], [0.45, pal.base], [1, pal.lo]]);
}

export function poly(points) {
  const p = new Path2D();
  points.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
}

export function outline(ctx, path, width = OUTLINE_WIDTH) {
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = width;
  ctx.stroke(path);
}

// Runs `fn` with drawing clipped to `path`.
export function within(ctx, path, fn) {
  ctx.save();
  ctx.clip(path);
  fn();
  ctx.restore();
}

function dots(ctx, rng, box, count, color, size) {
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const s = size * (0.5 + rng.next());
    ctx.fillRect(box[0] + rng.next() * (box[2] - box[0]), box[1] + rng.next() * (box[3] - box[1]), s, s);
  }
}

// Long wavy lines along `angle`, for wood grain and brushed metal.
function lines(ctx, rng, box, count, color, width, angle, wave) {
  const cx = (box[0] + box[2]) / 2;
  const cy = (box[1] + box[3]) / 2;
  const span = Math.hypot(box[2] - box[0], box[3] - box[1]);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  for (let i = 0; i < count; i++) {
    const off = (rng.next() - 0.5) * span;
    const phase = rng.next() * Math.PI * 2;
    ctx.beginPath();
    for (let t = -span / 2; t <= span / 2; t += 2) {
      const y = off + Math.sin(t * 0.25 + phase) * wave;
      if (t === -span / 2) ctx.moveTo(t, y);
      else ctx.lineTo(t, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

const FACET_COUNT = 7;

function facets(ctx, rng, box) {
  const cx = box[0] + (box[2] - box[0]) * (0.3 + rng.next() * 0.4);
  const cy = box[1] + (box[3] - box[1]) * (0.3 + rng.next() * 0.4);
  const span = Math.hypot(box[2] - box[0], box[3] - box[1]);
  for (let i = 0; i < FACET_COUNT; i++) {
    const a0 = (i / FACET_COUNT) * Math.PI * 2 + rng.next() * 0.4;
    const a1 = a0 + (Math.PI * 2) / FACET_COUNT;
    ctx.fillStyle = rng.next() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(0,30,60,0.22)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a0) * span, cy + Math.sin(a0) * span);
    ctx.lineTo(cx + Math.cos(a1) * span, cy + Math.sin(a1) * span);
    ctx.fill();
  }
}

// Material surface detail inside `path`; `box` is [x0, y0, x1, y1] around it, `angle` the part's long axis.
export function surface(ctx, path, material, box, seed, angle = 0) {
  const rng = new Rng(seed);
  within(ctx, path, () => {
    const kind = FINISH[material];
    if (kind === 'grain') {
      lines(ctx, rng, box, 9, 'rgba(40, 22, 8, 0.35)', 0.5, angle, 0.6);
      lines(ctx, rng, box, 4, 'rgba(255, 225, 180, 0.18)', 0.4, angle, 0.5);
    } else if (kind === 'speckle') {
      dots(ctx, rng, box, 60, 'rgba(0, 0, 0, 0.22)', 0.7);
      dots(ctx, rng, box, 40, 'rgba(255, 255, 255, 0.16)', 0.6);
    } else if (kind === 'brushed') {
      lines(ctx, rng, box, 14, 'rgba(255, 255, 255, 0.14)', 0.35, angle, 0.05);
      lines(ctx, rng, box, 8, 'rgba(0, 0, 0, 0.12)', 0.35, angle, 0.05);
    } else if (kind === 'facets') {
      facets(ctx, rng, box);
    }
  });
}

// A thin bright highlight along a polyline, for honed edges and specular ridges.
export function glint(ctx, points, width = 0.8, alpha = 0.75) {
  ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

// Shading runs across a long part's short axis (a rounded shaft), corner to corner on squat parts.
const ELONGATED = 1.5;

// Fills a part with a lit gradient, its material surface and an outline; `box` is [x0, y0, x1, y1].
export function part(ctx, path, material, box, seed, angle = 0) {
  const pal = PALETTES[material];
  const [x0, y0, x1, y1] = box;
  const w = x1 - x0;
  const h = y1 - y0;
  if (h > w * ELONGATED) ctx.fillStyle = shade(ctx, pal, x0, (y0 + y1) / 2, x1, (y0 + y1) / 2);
  else if (w > h * ELONGATED) ctx.fillStyle = shade(ctx, pal, (x0 + x1) / 2, y0, (x0 + x1) / 2, y1);
  else ctx.fillStyle = shade(ctx, pal, x0, y0, x1, y1);
  ctx.fill(path);
  surface(ctx, path, material, box, seed, angle);
  outline(ctx, path);
}

// Draws `fn` in a frame turned 45 degrees about the centre, so a part drawn upright lies on the diagonal
// (bottom left to top right), the usual pose for tools and weapons.
export function diagonal(ctx, fn) {
  ctx.save();
  ctx.translate(ICON_SIZE / 2, ICON_SIZE / 2);
  ctx.rotate(Math.PI / 4);
  fn();
  ctx.restore();
}

// A small four-pointed sparkle.
export function sparkle(ctx, x, y, r) {
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}
