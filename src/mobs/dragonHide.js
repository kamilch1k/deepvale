// Procedural dragon hide and wing membrane textures (pure: RGBA byte arrays, tileable).
// Hide: u runs once around the body (belly at u = 0.5), v along it. Keeled, overlapping back and flank
// scales; a warmer band of wide belly plates. A photo-scanned leather (CC0) adds real micro grain.
// Membrane: u across a wing panel, v from the root to the trailing edge; branching veins, mottling and
// a ragged trailing edge in alpha.
import { hashInt } from '../core/rng.js';

const U32 = 4294967296;
const SEED = 0x5ca1e;

const SCALE_COLUMNS = 30;
const SCALE_ROWS = 30;
const SCALE_JITTER = 0.3;
const GROOVE = 0.16;
const KEEL_WIDTH = 0.09;
const KEEL_HEIGHT = 0.28;
const IMBRICATION = 0.35;
const BELLY_HALF = 0.15;
const BELLY_EDGE = 0.04;
const BELLY_ROWS = 22;
const BELLY_BOW = 0.5;
const PLATE_LIP = 0.07;
const PLATE_SLOPE = 0.55;
const LEATHER_REPEAT = 4;
const LEATHER_ALBEDO = 0.35;
const LEATHER_HEIGHT = 0.12;
const HIDE_NORMAL_STRENGTH = 5;

// sRGB 0..1 colours.
const BACK_DARK = [0.10, 0.085, 0.08];
const BACK_LIGHT = [0.19, 0.15, 0.13];
const ASH = [0.42, 0.40, 0.38];
const FLANK_WARM = [0.24, 0.16, 0.11];
const BELLY_A = [0.52, 0.37, 0.22];
const BELLY_B = [0.40, 0.27, 0.16];

const VEINS = 5;
const VEIN_ROOT_WIDTH = 0.022;
const VEIN_TIP_WIDTH = 0.006;
const VEIN_STEPS = 24;
const VEIN_WIGGLE = 0.025;
const BRANCH_EVERY = 0.11;
const BRANCH_LENGTH = [0.08, 0.18];
const EDGE_DEPTH = 0.06;
const MEMBRANE_NORMAL_STRENGTH = 3;
const MEMBRANE_DARK = [0.17, 0.065, 0.045];
const MEMBRANE_LIGHT = [0.30, 0.12, 0.07];
const VEIN_COLOR = [0.11, 0.04, 0.05];

const rand = (...k) => hashInt(SEED, ...k) / U32;
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mod = (a, n) => ((a % n) + n) % n;
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Tileable value noise with integer period.
function valueNoise(x, y, period, salt) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const h = (i, j) => rand(salt, mod(xi + i, period), mod(yi + j, period));
  const a = h(0, 0) + (h(1, 0) - h(0, 0)) * sx;
  const b = h(0, 1) + (h(1, 1) - h(0, 1)) * sx;
  return a + (b - a) * sy;
}

function fbm(u, v, period, salt) {
  let sum = 0;
  let amp = 0.5;
  for (let o = 0; o < 4; o++) {
    const p = period << o;
    sum += valueNoise(u * p, v * p, p, salt + o) * amp;
    amp *= 0.5;
  }
  return sum / 0.9375;
}

// Nearest and second-nearest staggered scale centres around (gu, gv) in cell units.
function scaleCell(gu, gv) {
  const row = Math.floor(gv);
  let f1 = Infinity;
  let f2 = Infinity;
  let best = null;
  for (let r = row - 1; r <= row + 1; r++) {
    const offset = mod(r, 2) * 0.5;
    const col = Math.floor(gu - offset);
    for (let c = col - 1; c <= col + 1; c++) {
      const wc = mod(c, SCALE_COLUMNS);
      const wr = mod(r, SCALE_ROWS);
      const cx = c + 0.5 + offset + (rand(1, wc, wr) - 0.5) * SCALE_JITTER;
      const cy = r + 0.5 + (rand(2, wc, wr) - 0.5) * SCALE_JITTER;
      const dx = gu - cx;
      const dy = (gv - cy) * 1.15;
      const d = Math.hypot(dx, dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        best = { dx, dy, tint: rand(3, wc, wr) };
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return { ...best, f1, edge: f2 - f1 };
}

function leatherSampler(leather) {
  if (!leather) return null;
  const { data, width, height } = leather;
  let mean = 0;
  for (let i = 0; i < data.length; i += 4) mean += data[i] + data[i + 1] + data[i + 2];
  mean /= (data.length / 4) * 3;
  return (u, v) => {
    const x = Math.floor(mod(u * LEATHER_REPEAT, 1) * width);
    const y = Math.floor(mod(v * LEATHER_REPEAT, 1) * height);
    const i = (y * width + x) * 4;
    return (data[i] + data[i + 1] + data[i + 2]) / 3 / mean;
  };
}

function hidePixel(u, v, leather) {
  const belly = 1 - smoothstep(BELLY_HALF - BELLY_EDGE, BELLY_HALF, Math.abs(u - 0.5));
  const toBelly = 1 - Math.min(1, Math.abs(u - 0.5) / 0.5);

  const s = scaleCell(u * SCALE_COLUMNS, v * SCALE_ROWS);
  const groove = smoothstep(0, GROOVE, s.edge);
  const keelness = 1 - toBelly * 0.7;
  const keel = Math.exp(-((s.dx / KEEL_WIDTH) ** 2)) * keelness * Math.max(0, 1 - s.f1 * 1.6);
  const scaleH = groove * ((1 - s.f1 * s.f1 * 0.8) * (1 - IMBRICATION * s.dy) + keel * KEEL_HEIGHT);
  let color = mix3(BACK_DARK, BACK_LIGHT, s.tint);
  color = mix3(color, FLANK_WARM, smoothstep(0.45, 0.85, toBelly) * 0.6);
  color = mix3(color, ASH, keel * 0.5);
  color = color.map((c) => c * (0.45 + 0.55 * groove));

  const pv = (v + BELLY_BOW * (u - 0.5) ** 2) * BELLY_ROWS;
  const plate = Math.floor(pv);
  const f = pv - plate;
  const lip = smoothstep(0, PLATE_LIP, f);
  const across = 1 - ((u - 0.5) / BELLY_HALF) ** 4 * 0.3;
  const plateH = lip * (1 - PLATE_SLOPE * f) * across;
  const plateTint = rand(4, mod(plate, BELLY_ROWS));
  const bellyColor = mix3(BELLY_B, BELLY_A, plateTint * 0.6 + f * 0.4).map((c) => c * (0.5 + 0.5 * lip));

  let height = scaleH + (plateH - scaleH) * belly;
  color = mix3(color, bellyColor, belly);
  let rough = (0.5 + (1 - groove) * 0.25 - keel * 0.15) * (1 - belly) + (0.62 - lip * 0.1) * belly;
  const grain = leather ? leather(u, v) : 0.75 + fbm(u * 8, v * 8, 16, 9) * 0.5;
  color = color.map((c) => c * (1 + (grain - 1) * LEATHER_ALBEDO));
  height += (grain - 1) * LEATHER_HEIGHT;
  rough += (grain - 1) * 0.1;
  return { color, height, rough, ao: 0.55 + 0.45 * (groove * (1 - belly) + lip * belly) };
}

// Yields once per row so a bake can be spread over frames.
function* heightToNormal(heights, size, strength, out) {
  const h = (i, j) => heights[mod(j, size) * size + mod(i, size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (h(x - 1, y) - h(x + 1, y)) * strength;
      const ny = (h(x, y - 1) - h(x, y + 1)) * strength;
      const inv = 1 / Math.hypot(nx, ny, 1);
      out.set([(nx * inv * 0.5 + 0.5) * 255, (ny * inv * 0.5 + 0.5) * 255, (inv * 0.5 + 0.5) * 255, 255], (y * size + x) * 4);
    }
    yield;
  }
}

const byte = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));

// Generator: fills out = { albedo, normal, orm } (RGBA bytes, size x size; orm R ao, G roughness),
// yielding once per row. leather: { data, width, height } RGBA scan pixels, or null for procedural grain.
export function* bakeHide(size, leather, out) {
  const sample = leatherSampler(leather);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = hidePixel((x + 0.5) / size, (y + 0.5) / size, sample);
      const i = y * size + x;
      heights[i] = p.height;
      out.albedo.set([byte(p.color[0]), byte(p.color[1]), byte(p.color[2]), 255], i * 4);
      out.orm.set([byte(p.ao), byte(p.rough), 0, 255], i * 4);
    }
    yield;
  }
  yield* heightToNormal(heights, size, HIDE_NORMAL_STRENGTH * (size / 512), out.normal);
}

// Thick-to-thin line into a max buffer, wrapping in u.
function drawVein(buffer, size, ax, ay, bx, by, wa, wb) {
  const pad = Math.max(wa, wb);
  const x0 = Math.floor((Math.min(ax, bx) - pad) * size);
  const x1 = Math.ceil((Math.max(ax, bx) + pad) * size);
  const y0 = Math.max(0, Math.floor((Math.min(ay, by) - pad) * size));
  const y1 = Math.min(size - 1, Math.ceil((Math.max(ay, by) + pad) * size));
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-9;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = (x + 0.5) / size;
      const py = (y + 0.5) / size;
      const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
      const d = Math.hypot(px - ax - dx * t, py - ay - dy * t);
      const w = wa + (wb - wa) * t;
      const value = 1 - smoothstep(w * 0.35, w, d);
      const i = y * size + mod(x, size);
      if (value > buffer[i]) buffer[i] = value;
    }
  }
}

function drawVeins(buffer, size) {
  for (let k = 0; k < VEINS; k++) {
    const base = (k + 0.5) / VEINS + (rand(10, k) - 0.5) * 0.08;
    const along = (v) => base + Math.sin(v * 9 + k * 2.3) * VEIN_WIGGLE;
    const width = (v) => VEIN_ROOT_WIDTH + (VEIN_TIP_WIDTH - VEIN_ROOT_WIDTH) * v;
    for (let s = 0; s < VEIN_STEPS; s++) {
      const va = s / VEIN_STEPS;
      const vb = (s + 1) / VEIN_STEPS;
      drawVein(buffer, size, along(va), va, along(vb), vb, width(va), width(vb));
    }
    for (let v = BRANCH_EVERY * (0.5 + rand(11, k)); v < 0.9; v += BRANCH_EVERY * (0.7 + rand(12, k, Math.floor(v * 100)))) {
      const dir = rand(13, k, Math.floor(v * 100)) < 0.5 ? -1 : 1;
      const len = BRANCH_LENGTH[0] + (BRANCH_LENGTH[1] - BRANCH_LENGTH[0]) * rand(14, k, Math.floor(v * 100));
      const ex = along(v) + dir * len * 0.6;
      const ey = Math.min(1, v + len);
      drawVein(buffer, size, along(v), v, ex, ey, width(v) * 0.55, VEIN_TIP_WIDTH * 0.5);
      const mx = (along(v) + ex) / 2;
      const my = (v + ey) / 2;
      drawVein(buffer, size, mx, my, mx - dir * len * 0.25, Math.min(1, my + len * 0.4), width(v) * 0.3, VEIN_TIP_WIDTH * 0.4);
    }
  }
}

// Generator: fills out = { albedo (alpha = ragged trailing edge), normal }, yielding once per row.
export function* bakeMembrane(size, out) {
  const veins = new Float32Array(size * size);
  drawVeins(veins, size);
  const heights = new Float32Array(size * size);
  const cut = Float32Array.from({ length: size }, (_, x) => 1 - EDGE_DEPTH * (0.25 + 0.75 * fbm((x + 0.5) / size * 6, 0.5, 6, 40)));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const i = y * size + x;
      const mottle = fbm(u * 3, v * 3, 3, 20);
      const wrinkle = valueNoise(u * 64, v * 6, 64, 30);
      const vein = veins[i];
      // Thinner (lighter) toward the trailing edge, where it lets more sun through.
      let color = mix3(MEMBRANE_DARK, MEMBRANE_LIGHT, mottle * 0.7 + v * 0.3);
      color = mix3(color, VEIN_COLOR, vein * 0.8);
      heights[i] = vein * 0.6 + wrinkle * 0.15;
      out.albedo.set([byte(color[0]), byte(color[1]), byte(color[2]), v < cut[x] ? 255 : 0], i * 4);
    }
    yield;
  }
  yield* heightToNormal(heights, size, MEMBRANE_NORMAL_STRENGTH * (size / 512), out.normal);
}
