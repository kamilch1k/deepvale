// Painted icons for tools and weapons. Each is drawn upright in a frame centred on the icon
// (y from -32 top to +32 bottom) and laid on the diagonal by `diagonal()`.
import { PALETTES, part, poly, outline, glint, linear, diagonal, sparkle, within, surface } from './iconKit.js';

// Head material per tool tier key; dragonbane has its own painter.
const HEAD = { wood: 'wood', stone: 'stone', iron: 'iron', gem: 'gem' };
// Sword hilt fittings per tier.
const GUARD = { wood: 'wood', stone: 'haft', iron: 'iron', gem: 'gold' };

function roundRect(x, y, w, h, r) {
  const p = new Path2D();
  p.roundRect(x, y, w, h, r);
  return p;
}

// A wooden haft from y0 down to y1, with a leather wrap near the bottom.
function haft(ctx, y0, y1, width, seed, wrap = true) {
  const path = roundRect(-width / 2, y0, width, y1 - y0, width / 2);
  part(ctx, path, 'haft', [-width / 2, y0, width / 2, y1], seed, Math.PI / 2);
  if (wrap) leatherWrap(ctx, y1 - 11, y1 - 2, width + 0.6, seed + 1);
}

function leatherWrap(ctx, y0, y1, width, seed) {
  const path = roundRect(-width / 2, y0, width, y1 - y0, 1);
  part(ctx, path, 'leather', [-width / 2, y0, width / 2, y1], seed);
  within(ctx, path, () => {
    ctx.strokeStyle = 'rgba(10, 5, 2, 0.6)';
    ctx.lineWidth = 0.6;
    for (let y = y0 - width; y < y1 + width; y += 2.2) {
      ctx.beginPath();
      ctx.moveTo(-width / 2, y);
      ctx.lineTo(width / 2, y + width * 0.6);
      ctx.stroke();
    }
  });
}

function pick(ctx, mat, seed) {
  haft(ctx, -24, 28, 4.6, seed);
  const head = new Path2D();
  head.moveTo(-25, -10);
  head.quadraticCurveTo(-12, -30, 0, -29);
  head.quadraticCurveTo(12, -30, 25, -10);
  head.quadraticCurveTo(12, -21, 0, -21);
  head.quadraticCurveTo(-12, -21, -25, -10);
  head.closePath();
  part(ctx, head, mat, [-25, -30, 25, -10], seed + 2);
  glint(ctx, [[-20, -15], [-10, -25], [0, -27.5], [10, -25], [20, -15]], 0.7, 0.55);
  part(ctx, roundRect(-3.6, -26, 7.2, 8, 1.2), mat, [-4, -26, 4, -18], seed + 3);
}

function axe(ctx, mat, seed) {
  haft(ctx, -28, 28, 4.6, seed);
  const blade = new Path2D();
  blade.moveTo(-2, -25);
  blade.bezierCurveTo(-8, -26, -14, -30, -21, -30);
  blade.quadraticCurveTo(-27, -19, -21, -6);
  blade.bezierCurveTo(-15, -9, -8, -13, -2, -14);
  blade.closePath();
  part(ctx, blade, mat, [-22, -30, -2, -10], seed + 2);
  glint(ctx, [[-21.5, -28], [-25, -19], [-21.5, -8]], 1.1, 0.8);
  part(ctx, roundRect(-3, -27, 9, 13, 1.5), mat, [-3, -27, 6, -14], seed + 3);
}

function shovel(ctx, mat, seed) {
  haft(ctx, -8, 24, 4.2, seed, false);
  part(ctx, roundRect(-7, 23, 14, 4, 2), 'haft', [-7, 23, 7, 27], seed + 4);
  const blade = new Path2D();
  blade.moveTo(-8.5, -7);
  blade.lineTo(-8.5, -20);
  blade.quadraticCurveTo(-8, -28, 0, -31);
  blade.quadraticCurveTo(8, -28, 8.5, -20);
  blade.lineTo(8.5, -7);
  blade.quadraticCurveTo(0, -4, -8.5, -7);
  blade.closePath();
  part(ctx, blade, mat, [-9, -31, 9, -6], seed + 2);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.moveTo(0, -27);
  ctx.lineTo(0, -8);
  ctx.stroke();
  glint(ctx, [[-0.9, -27], [-0.9, -9]], 0.6, 0.5);
  part(ctx, roundRect(-2.6, -9, 5.2, 7, 1), mat, [-3, -9, 3, -2], seed + 3);
}

// Blade halves in two tones read as a bevelled edge.
function blade(ctx, mat, seed, top, base, width) {
  const pal = PALETTES[mat];
  const tip = top + width * 2.6;
  const left = poly([[-width, base], [-width, tip], [0, top], [0, base]]);
  const right = poly([[0, base], [0, top], [width, tip], [width, base]]);
  ctx.fillStyle = linear(ctx, -width, 0, 0, 0, [[0, pal.base], [1, pal.hi]]);
  ctx.fill(left);
  ctx.fillStyle = linear(ctx, 0, 0, width, 0, [[0, pal.base], [1, pal.lo]]);
  ctx.fill(right);
  const whole = poly([[-width, base], [-width, tip], [0, top], [width, tip], [width, base]]);
  surface(ctx, whole, mat, [-width, top, width, base], seed, Math.PI / 2);
  outline(ctx, whole);
  glint(ctx, [[-width + 0.6, base - 2], [-width + 0.6, tip], [0, top + 1]], 0.6, 0.7);
  return whole;
}

function hilt(ctx, guardMat, seed, guardY, guardHalf) {
  part(ctx, roundRect(-guardHalf, guardY, guardHalf * 2, 3.6, 1.6), guardMat, [-guardHalf, guardY, guardHalf, guardY + 4], seed);
  leatherWrap(ctx, guardY + 3.4, guardY + 15, 3.8, seed + 1);
  const pommel = new Path2D();
  pommel.arc(0, guardY + 17.5, 3.2, 0, Math.PI * 2);
  part(ctx, pommel, guardMat, [-3, guardY + 14, 3, guardY + 21], seed + 2);
}

function sword(ctx, tier, seed) {
  blade(ctx, HEAD[tier], seed, -31, 7, 3.6);
  hilt(ctx, GUARD[tier], seed + 5, 6, 10);
  if (tier === 'gem') sparkle(ctx, -1.5, -18, 3.5);
}

function dragonbane(ctx, seed) {
  const edge = blade(ctx, 'dragon', seed, -32, 6, 4.4);
  ctx.save();
  ctx.shadowColor = 'rgba(255, 110, 30, 0.9)';
  ctx.shadowBlur = 3;
  ctx.strokeStyle = 'rgba(255, 140, 50, 0.85)';
  ctx.lineWidth = 0.7;
  ctx.stroke(edge);
  ctx.restore();
  // Wing-shaped quillons.
  const guard = new Path2D();
  guard.moveTo(0, 5);
  guard.quadraticCurveTo(-10, 4, -14, -2);
  guard.quadraticCurveTo(-10, 8, -2, 10);
  guard.lineTo(2, 10);
  guard.quadraticCurveTo(10, 8, 14, -2);
  guard.quadraticCurveTo(10, 4, 0, 5);
  guard.closePath();
  part(ctx, guard, 'gold', [-14, -2, 14, 10], seed + 3);
  leatherWrap(ctx, 9.5, 21, 3.8, seed + 4);
  const pommel = new Path2D();
  pommel.arc(0, 23.5, 3.4, 0, Math.PI * 2);
  part(ctx, pommel, 'gold', [-3, 20, 3, 27], seed + 5);
  const jewel = new Path2D();
  jewel.arc(0, 23.5, 1.7, 0, Math.PI * 2);
  ctx.fillStyle = '#e0301c';
  ctx.fill(jewel);
  sparkle(ctx, -0.6, 22.8, 1.4);
}

function bow(ctx, seed) {
  const limb = new Path2D();
  limb.moveTo(4, -29);
  limb.bezierCurveTo(-10, -22, -12, -8, -8, 0);
  limb.bezierCurveTo(-12, 8, -10, 22, 4, 29);
  ctx.strokeStyle = 'rgba(18, 12, 8, 0.8)';
  ctx.lineWidth = 5;
  ctx.stroke(limb);
  ctx.strokeStyle = linear(ctx, -12, 0, 4, 0, [[0, PALETTES.wood.hi], [1, PALETTES.wood.lo]]);
  ctx.lineWidth = 3.4;
  ctx.stroke(limb);
  glint(ctx, [[2, -28], [-8, -20], [-10.5, -8]], 0.5, 0.4);
  ctx.strokeStyle = 'rgba(235, 228, 210, 0.95)';
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  ctx.moveTo(4, -29);
  ctx.lineTo(4, 29);
  ctx.stroke();
  ctx.save();
  ctx.translate(-9, 0);
  leatherWrap(ctx, -5, 5, 4.6, seed);
  ctx.restore();
}

function arrow(ctx, seed) {
  haft(ctx, -21, 25, 2.2, seed, false);
  const head = poly([[0, -31], [4.2, -20], [0, -22], [-4.2, -20]]);
  part(ctx, head, 'stone', [-4, -31, 4, -20], seed + 1);
  glint(ctx, [[-3.4, -20.5], [0, -30]], 0.5, 0.6);
  for (const side of [-1, 1]) {
    const vane = poly([[side * 0.8, 14], [side * 5.5, 20], [side * 5.5, 28], [side * 0.8, 24]]);
    ctx.fillStyle = linear(ctx, 0, 14, 0, 28, [[0, '#e9e2d2'], [1, '#8f7a5e']]);
    ctx.fill(vane);
    within(ctx, vane, () => {
      ctx.strokeStyle = 'rgba(60, 40, 20, 0.35)';
      ctx.lineWidth = 0.4;
      for (let y = 14; y < 30; y += 1.4) {
        ctx.beginPath();
        ctx.moveTo(side * 0.8, y);
        ctx.lineTo(side * 6, y + 3);
        ctx.stroke();
      }
    });
    outline(ctx, vane, 0.6);
  }
}

function stick(ctx, seed) {
  const twig = new Path2D();
  twig.moveTo(0.5, 28);
  twig.quadraticCurveTo(2, 2, -0.5, -28);
  twig.moveTo(1, -4);
  twig.quadraticCurveTo(4, -8, 7, -13);
  ctx.strokeStyle = 'rgba(18, 12, 8, 0.8)';
  ctx.lineWidth = 4.6;
  ctx.stroke(twig);
  ctx.strokeStyle = linear(ctx, -2, 0, 3, 0, [[0, PALETTES.haft.hi], [1, PALETTES.haft.lo]]);
  ctx.lineWidth = 3;
  ctx.stroke(twig);
  ctx.strokeStyle = 'rgba(40, 22, 8, 0.5)';
  ctx.lineWidth = 0.4;
  for (let y = -24; y < 26; y += 5 + (seed % 3)) {
    ctx.beginPath();
    ctx.moveTo(-0.8, y);
    ctx.lineTo(0.6, y + 2.5);
    ctx.stroke();
  }
}

const TOOL_PAINTERS = { pick, axe, shovel };

// Paints the tool or weapon `id` (e.g. 'iron_pick', 'bow'); returns false when `id` is not one.
export function paintTool(ctx, id, seed) {
  const [tier, kind] = id.split('_');
  let painter = null;
  if (id === 'dragonbane') painter = () => dragonbane(ctx, seed);
  else if (id === 'bow') painter = () => bow(ctx, seed);
  else if (id === 'arrow') painter = () => arrow(ctx, seed);
  else if (id === 'stick') painter = () => stick(ctx, seed);
  else if (kind === 'sword' && HEAD[tier]) painter = () => sword(ctx, tier, seed);
  else if (TOOL_PAINTERS[kind] && HEAD[tier]) painter = () => TOOL_PAINTERS[kind](ctx, HEAD[tier], seed);
  if (!painter) return false;
  diagonal(ctx, painter);
  return true;
}
