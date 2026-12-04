// Seeded randomness. Everything in world generation goes through these so a seed rebuilds the same world.

const U32 = 4294967296;

// Integer hash of up to four 32-bit ints (a murmur3-style finaliser), returns an unsigned 32-bit int.
export function hashInt(a, b = 0, c = 0, d = 0) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ b, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16) ^ c, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15) ^ d, 0x165667b1);
  h ^= h >>> 16;
  return h >>> 0;
}

// Deterministic 0..1 value for a 2D / 3D integer position under a seed.
export const hash2 = (seed, x, z) => hashInt(seed, x, z) / U32;
export const hash3 = (seed, x, y, z) => hashInt(seed, x, y, z) / U32;

// Fast seeded PRNG (mulberry32) for sequences, such as building one structure or one ore vein.
export class Rng {
  constructor(seed) {
    this.state = seed >>> 0;
  }

  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / U32;
  }

  range(min, max) {
    return min + (max - min) * this.next();
  }

  int(min, maxInclusive) {
    return min + Math.floor(this.next() * (maxInclusive - min + 1));
  }

  chance(p) {
    return this.next() < p;
  }

  pick(list) {
    return list[Math.floor(this.next() * list.length)];
  }
}

// Turns any seed (number, digits or other text) into a 32-bit int.
export function seedFrom(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value | 0;
  const text = String(value).trim();
  if (/^-?\d+$/.test(text)) return Number(text) | 0;
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h | 0;
}
