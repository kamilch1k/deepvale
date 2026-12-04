// Painted icons for materials and food, in icon space (0..64, y down, light from the top left).
import { Rng } from '../core/rng.js';
import { PALETTES, part, poly, outline, glint, linear, radial, within, sparkle, surface, diagonal } from './iconKit.js';

// An irregular lump: `count` points around (cx, cy) at radius r, jittered.
function lumpPoints(rng, cx, cy, r, count, jitter) {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2 + (rng.next() - 0.5) * 0.4;
    const d = r * (1 - jitter + rng.next() * jitter * 2);
    return [cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.82];
  });
}

// Flat-shaded facets fanned from an off-centre point, each lit by which way it faces.
function facetted(ctx, points, apex, dark, light) {
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const nx = (a[0] + b[0]) / 2 - apex[0];
    const ny = (a[1] + b[1]) / 2 - apex[1];
    const lit = Math.max(0, (-nx - ny) / Math.hypot(nx, ny) * 0.5 + 0.5);
    ctx.fillStyle = mix(dark, light, lit);
    ctx.fill(poly([apex, a, b]));
  }
}

function mix(a, b, t) {
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;
}

function coal(ctx, seed) {
  const rng = new Rng(seed);
  const pts = lumpPoints(rng, 32, 34, 21, 11, 0.22);
  facetted(ctx, pts, [27, 29], [22, 22, 26], [118, 120, 132]);
  const body = poly(pts);
  surface(ctx, body, 'stone', [10, 14, 54, 54], seed);
  outline(ctx, body);
  for (let i = 0; i < 4; i++) sparkle(ctx, 20 + rng.next() * 24, 22 + rng.next() * 20, 1.2 + rng.next());
}

function flint(ctx, seed) {
  const rng = new Rng(seed);
  const pts = lumpPoints(rng, 32, 33, 20, 9, 0.28);
  const body = poly(pts);
  facetted(ctx, pts, [36, 30], [42, 36, 32], [128, 118, 106]);
  within(ctx, body, () => {
    // Conchoidal ripples from knapping, and a patch of chalky cortex.
    ctx.strokeStyle = 'rgba(255, 245, 230, 0.18)';
    ctx.lineWidth = 0.7;
    for (let r = 4; r < 26; r += 3.5) {
      ctx.beginPath();
      ctx.arc(40, 26, r, Math.PI * 0.55, Math.PI * 1.15);
      ctx.stroke();
    }
    ctx.fillStyle = radial(ctx, 18, 44, 12, [[0, 'rgba(214, 204, 182, 0.95)'], [1, 'rgba(214, 204, 182, 0)']]);
    ctx.fillRect(0, 0, 64, 64);
  });
  outline(ctx, body);
}

// A cast bar lying on its base: top, front and end faces.
function ingot(ctx, material, seed) {
  const pal = PALETTES[material];
  const top = poly([[15, 36], [43, 36], [53, 24], [25, 24]]);
  const front = poly([[8, 48], [47, 48], [43, 36], [15, 36]]);
  const end = poly([[47, 48], [43, 36], [53, 24], [58, 35]]);
  ctx.fillStyle = linear(ctx, 20, 24, 45, 36, [[0, pal.hi], [1, pal.base]]);
  ctx.fill(top);
  ctx.fillStyle = linear(ctx, 0, 36, 0, 48, [[0, pal.base], [1, pal.lo]]);
  ctx.fill(front);
  ctx.fillStyle = pal.lo;
  ctx.fill(end);
  for (const face of [top, front, end]) surface(ctx, face, material, [8, 24, 58, 48], seed);
  glint(ctx, [[16.5, 35.5], [42, 35.5], [51.5, 24.8]], 0.7, 0.8);
  glint(ctx, [[27, 28], [45, 28]], 1.4, 0.25);
  for (const face of [top, front, end]) outline(ctx, face);
}

function gem(ctx) {
  const pal = PALETTES.gem;
  const girdle = [[10, 26], [21, 15], [43, 15], [54, 26]];
  const tip = [32, 56];
  const outlinePath = poly([...girdle, tip]);
  ctx.fillStyle = linear(ctx, 10, 15, 54, 56, [[0, pal.hi], [0.5, pal.base], [1, pal.lo]]);
  ctx.fill(outlinePath);
  const crown = [[10, 26], [21, 15], [27, 26], [32, 15], [37, 26], [43, 15], [54, 26]];
  const shades = ['rgba(255,255,255,0.35)', 'rgba(255,255,255,0.15)', 'rgba(0,40,70,0.15)', 'rgba(255,255,255,0.1)',
    'rgba(0,40,70,0.3)', 'rgba(0,40,70,0.4)'];
  for (let i = 0; i < crown.length - 1; i++) {
    ctx.fillStyle = shades[i];
    ctx.fill(poly([crown[i], crown[i + 1], tip]));
  }
  ctx.fillStyle = 'rgba(230, 255, 255, 0.35)';
  ctx.fill(poly([[21, 15], [43, 15], [37, 26], [27, 26]]));
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(10, 26);
  ctx.lineTo(54, 26);
  for (const p of crown) {
    ctx.moveTo(p[0], p[1]);
    ctx.lineTo(tip[0], tip[1]);
  }
  ctx.stroke();
  outline(ctx, outlinePath);
  sparkle(ctx, 22, 20, 4);
  sparkle(ctx, 40, 36, 2);
}

function bone(ctx, seed) {
  diagonal(ctx, () => {
    const shape = new Path2D();
    shape.roundRect(-3, -19, 6, 38, 2);
    for (const [x, y] of [[-3.5, -21], [3.5, -21], [-3.5, 21], [3.5, 21]]) {
      shape.moveTo(x + 5, y);
      shape.arc(x, y, 5, 0, Math.PI * 2);
    }
    part(ctx, shape, 'bone', [-8, -26, 8, 26], seed, Math.PI / 2);
    glint(ctx, [[-1.5, -16], [-1.5, 16]], 0.8, 0.5);
  });
}

function sinew(ctx, seed) {
  const rng = new Rng(seed);
  const strand = new Path2D();
  strand.moveTo(12, 50);
  strand.bezierCurveTo(4, 30, 30, 34, 32, 22);
  strand.bezierCurveTo(34, 10, 52, 12, 54, 16);
  ctx.strokeStyle = 'rgba(30, 14, 8, 0.8)';
  ctx.lineWidth = 6.2;
  ctx.stroke(strand);
  ctx.strokeStyle = '#d8c29c';
  ctx.lineWidth = 4.8;
  ctx.stroke(strand);
  // Fibres twisted along the strand.
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate((rng.next() - 0.5) * 2, (rng.next() - 0.5) * 2);
    ctx.setLineDash([3, 1.2 + rng.next()]);
    ctx.strokeStyle = i < 2 ? 'rgba(255, 248, 230, 0.7)' : 'rgba(120, 90, 50, 0.55)';
    ctx.lineWidth = 0.7;
    ctx.stroke(strand);
    ctx.restore();
  }
}

function dragonScale(ctx, seed) {
  const shape = new Path2D();
  shape.moveTo(32, 6);
  shape.quadraticCurveTo(56, 16, 51, 38);
  shape.quadraticCurveTo(45, 54, 32, 59);
  shape.quadraticCurveTo(19, 54, 13, 38);
  shape.quadraticCurveTo(8, 16, 32, 6);
  shape.closePath();
  ctx.fillStyle = radial(ctx, 26, 24, 38, [[0, '#a3261c'], [0.55, PALETTES.dragon.base], [1, PALETTES.dragon.lo]]);
  ctx.fill(shape);
  within(ctx, shape, () => {
    // Growth ridges echo the outline; a keel runs down the middle.
    ctx.lineWidth = 0.8;
    for (let k = 0.85; k > 0.2; k -= 0.16) {
      ctx.save();
      ctx.translate(32, 59);
      ctx.scale(k, k);
      ctx.translate(-32, -59);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.stroke(shape);
      ctx.restore();
    }
    ctx.strokeStyle = linear(ctx, 32, 8, 32, 58, [[0, 'rgba(255, 150, 90, 0.7)'], [1, 'rgba(255, 90, 40, 0.1)']]);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(32, 9);
    ctx.lineTo(32, 56);
    ctx.stroke();
    ctx.strokeStyle = linear(ctx, 10, 10, 54, 58, [[0, 'rgba(120, 220, 210, 0.5)'], [0.5, 'rgba(160, 90, 220, 0.35)'],
      [1, 'rgba(255, 120, 60, 0.2)']]);
    ctx.lineWidth = 2.4;
    ctx.stroke(shape);
  });
  surface(ctx, shape, 'dragon', [10, 6, 54, 59], seed);
  outline(ctx, shape);
  glint(ctx, [[18, 22], [24, 13], [31, 9]], 0.9, 0.55);
}

function leaf(ctx, x, y, angle, length) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const blade = new Path2D();
  blade.moveTo(0, 0);
  blade.quadraticCurveTo(length * 0.5, -length * 0.4, length, 0);
  blade.quadraticCurveTo(length * 0.5, length * 0.4, 0, 0);
  ctx.fillStyle = linear(ctx, 0, -length * 0.3, 0, length * 0.3, [[0, '#7fae45'], [1, '#2f5a1c']]);
  ctx.fill(blade);
  ctx.strokeStyle = 'rgba(220, 255, 180, 0.4)';
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.moveTo(1, 0);
  ctx.lineTo(length - 1, 0);
  ctx.stroke();
  outline(ctx, blade, 0.6);
  ctx.restore();
}

function apple(ctx) {
  const body = new Path2D();
  body.moveTo(32, 21);
  body.bezierCurveTo(42, 14, 56, 20, 53, 38);
  body.bezierCurveTo(51, 52, 40, 58, 32, 54);
  body.bezierCurveTo(24, 58, 13, 52, 11, 38);
  body.bezierCurveTo(8, 20, 22, 14, 32, 21);
  body.closePath();
  ctx.fillStyle = radial(ctx, 24, 30, 30, [[0, '#e8513a'], [0.5, '#b3221a'], [1, '#5c0c08']]);
  ctx.fill(body);
  within(ctx, body, () => {
    ctx.fillStyle = radial(ctx, 46, 46, 14, [[0, 'rgba(214, 190, 60, 0.55)'], [1, 'rgba(214, 190, 60, 0)']]);
    ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = 'rgba(255, 210, 120, 0.12)';
    ctx.lineWidth = 0.6;
    for (let x = 14; x < 52; x += 3) {
      ctx.beginPath();
      ctx.moveTo(x, 22);
      ctx.quadraticCurveTo(32, 38, x, 56);
      ctx.stroke();
    }
  });
  outline(ctx, body);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.beginPath();
  ctx.ellipse(21, 31, 3, 5.5, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#4a2e14';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(32, 22);
  ctx.quadraticCurveTo(31, 14, 35, 9);
  ctx.stroke();
  leaf(ctx, 34, 14, -0.5, 14);
}

// A leg joint: a meaty lobe with a bone end sticking out at the bottom left.
function haunch(ctx, seed, cooked) {
  diagonal(ctx, () => {
    const knob = new Path2D();
    knob.roundRect(-2.5, 8, 5, 18, 2);
    knob.moveTo(1, 27);
    knob.arc(-3, 27, 4, 0, Math.PI * 2);
    knob.moveTo(7, 27);
    knob.arc(3, 27, 4, 0, Math.PI * 2);
    part(ctx, knob, 'bone', [-7, 8, 7, 31], seed, Math.PI / 2);
    const meat = new Path2D();
    meat.ellipse(0, -8, 14, 20, 0, 0, Math.PI * 2);
    const colors = cooked ? ['#c07a3c', '#7a3a14', '#2e1206'] : ['#e7867a', '#b23c36', '#5a1514'];
    ctx.fillStyle = radial(ctx, -5, -16, 26, [[0, colors[0]], [0.55, colors[1]], [1, colors[2]]]);
    ctx.fill(meat);
    within(ctx, meat, () => {
      const rng = new Rng(seed);
      ctx.lineWidth = cooked ? 1.4 : 0.8;
      ctx.strokeStyle = cooked ? 'rgba(30, 10, 2, 0.55)' : 'rgba(255, 236, 220, 0.55)';
      for (let i = 0; i < 5; i++) {
        const y = -24 + i * 7 + rng.next() * 2;
        ctx.beginPath();
        ctx.moveTo(-14, y + (cooked ? 4 : 0));
        if (cooked) ctx.lineTo(14, y - 4);
        else ctx.bezierCurveTo(-6, y - 3, 4, y + 4, 14, y - 1);
        ctx.stroke();
      }
    });
    outline(ctx, meat);
    ctx.fillStyle = `rgba(255, 255, 255, ${cooked ? 0.45 : 0.35})`;
    ctx.beginPath();
    ctx.ellipse(-6, -18, 2.4, 6, 0.3, 0, Math.PI * 2);
    ctx.fill();
  });
}

function berries(ctx, seed) {
  const rng = new Rng(seed);
  leaf(ctx, 30, 20, -2.3, 16);
  leaf(ctx, 32, 20, -0.6, 15);
  const spots = [[24, 30, 7], [38, 30, 7], [31, 40, 7.5], [20, 43, 6.5], [43, 43, 6.5], [31, 52, 6]];
  for (const [x, y, r] of spots) {
    const berry = new Path2D();
    berry.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = radial(ctx, x - r * 0.35, y - r * 0.35, r * 1.4, [[0, '#9c2a52'], [0.5, '#561032'], [1, '#1e0412']]);
    ctx.fill(berry);
    outline(ctx, berry, 0.7);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.beginPath();
    ctx.arc(x - r * 0.35, y - r * 0.4, r * 0.22 + rng.next() * 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(200, 160, 190, 0.18)';
    ctx.fill(berry);
  }
}

function straw(ctx, seed) {
  const rng = new Rng(seed);
  diagonal(ctx, () => {
    for (let i = 0; i < 16; i++) {
      const spread = (i / 15 - 0.5) * 9;
      ctx.strokeStyle = i % 3 === 0 ? '#e9cf7a' : i % 3 === 1 ? '#c9a24a' : '#9c7a30';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(spread * 1.6 + rng.next(), -29);
      ctx.quadraticCurveTo(spread * 0.4, 0, spread * 1.4 + rng.next(), 29);
      ctx.stroke();
    }
    const band = new Path2D();
    band.roundRect(-6.5, -2.5, 13, 5, 1.5);
    part(ctx, band, 'leather', [-6.5, -2.5, 6.5, 2.5], seed);
  });
}

const GOODS = {
  coal,
  flint,
  iron_ingot: (ctx, seed) => ingot(ctx, 'iron', seed),
  gold_ingot: (ctx, seed) => ingot(ctx, 'gold', seed),
  gem,
  bone,
  sinew,
  dragon_scale: dragonScale,
  straw,
  apple,
  berries,
  raw_haunch: (ctx, seed) => haunch(ctx, seed, false),
  cooked_haunch: (ctx, seed) => haunch(ctx, seed, true),
};

// Paints the material or food `id`; returns false when `id` is not one.
export function paintGood(ctx, id, seed) {
  const painter = GOODS[id];
  if (!painter) return false;
  painter(ctx, seed);
  return true;
}
