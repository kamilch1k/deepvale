// Procedural foley recipes: (sr, rng) -> mono Float32Array, peak-normalised (the catalog sets loudness).
import {
  TAU, bell, lerp, samples, noise, biquad, formants, shape, decay, osc, mixInto, finish, grains, tone, pluck, partials,
} from './dsp.js';

// Debris after a block breaks, and leaf rustle: grain count, grain lengths (s), how fast they thin out (s),
// and the band they ring in. Glass adds high struck partials.
const DEBRIS = {
  stone: { seconds: 0.55, count: 46, length: [0.003, 0.012], spread: 0.12, band: 2400, q: 0.8 },
  dirt: { seconds: 0.45, count: 34, length: [0.008, 0.03], spread: 0.1, band: 650, q: 0.7 },
  wood: { seconds: 0.4, count: 16, length: [0.004, 0.02], spread: 0.08, band: 1100, q: 1.6 },
  leaves: { seconds: 0.5, count: 70, length: [0.004, 0.02], spread: 0.14, band: 4200, q: 0.6 },
  rustle: { seconds: 0.28, count: 28, length: [0.004, 0.018], spread: 0.07, band: 4600, q: 0.6 },
  glass: { seconds: 0.7, count: 22, length: [0.002, 0.007], spread: 0.15, band: 5200, q: 2.5 },
};
const GLASS_SHARDS = 9;

export function debris(sr, rng, kind) {
  const p = DEBRIS[kind];
  const out = biquad(grains(sr, p.seconds, rng, p), sr, 'bandpass', p.band, p.q);
  if (kind === 'glass') {
    for (let i = 0; i < GLASS_SHARDS; i++) {
      const ring = partials(sr, 0.12, lerp(2800, 6200, rng.next()), [
        { ratio: 1, gain: 1, tau: 0.03 },
        { ratio: 2.32, gain: 0.5, tau: 0.02 },
      ]);
      mixInto(out, ring, lerp(0.1, 0.4, rng.next()), rng.next() * p.seconds * 0.6 * sr);
    }
  }
  return finish(out, sr);
}

// Low body thud with a pitch drop and a dull click on top: placing, arrows landing, bodies falling.
export function thump(sr, rng, freq = 110, seconds = 0.2) {
  const body = decay(osc(sr, seconds, (t) => freq * (1 + 0.7 * Math.exp(-t * 45))), sr, 0.002, seconds * 0.22);
  const click = decay(biquad(noise(sr, seconds, rng), sr, 'lowpass', 1800), sr, 0.001, 0.008);
  return finish(mixInto(body, click, 0.6), sr);
}

export function bodyFall(sr, rng) {
  const out = thump(sr, rng, 70, 0.45);
  const scuff = grains(sr, 0.45, rng, { count: 20, length: [0.01, 0.03], spread: 0.08 });
  return finish(mixInto(out, biquad(scuff, sr, 'lowpass', 900), 0.5), sr);
}

export function swing(sr, rng) {
  const seconds = lerp(0.24, 0.32, rng.next());
  const out = biquad(noise(sr, seconds, rng), sr, 'bandpass', (t) => 300 + 1600 * bell(t / seconds), 1.3);
  return finish(shape(out, sr, [[0, 0], [seconds * 0.45, 1], [seconds, 0]]), sr);
}

// Bow string creaking under draw: a stick-slip pulse train speeding up through two wood resonances.
export function bowDraw(sr, rng) {
  const seconds = 0.65;
  const pulses = samples(sr, seconds);
  let phase = 0;
  for (let i = 0; i < pulses.length; i++) {
    phase += (30 + 70 * (i / pulses.length)) / sr;
    if (phase >= 1) {
      phase -= 1 + rng.next() * 0.4;
      pulses[i] = lerp(0.4, 1, rng.next());
    }
  }
  const out = formants(pulses, sr, [
    { f: 820, q: 14, g: 1 },
    { f: 2100, q: 10, g: 0.5 },
  ]);
  return finish(shape(out, sr, [[0, 0.2], [seconds * 0.8, 1], [seconds, 0]]), sr);
}

export function bowRelease(sr, rng) {
  const seconds = 0.5;
  const string = pluck(sr, seconds, rng, lerp(95, 115, rng.next()), 0.995);
  const whoosh = biquad(noise(sr, 0.18, rng), sr, 'bandpass', (t) => 2200 - 7000 * t, 1);
  mixInto(string, shape(whoosh, sr, [[0, 0], [0.03, 1], [0.18, 0]]), 0.5);
  return finish(mixInto(string, thump(sr, rng, 140, 0.12), 0.5), sr);
}

// Arrowhead biting into a block, then the shaft quivering.
export function arrowHit(sr, rng) {
  const seconds = 0.35;
  const out = samples(sr, seconds);
  mixInto(out, thump(sr, rng, 170, 0.15));
  const crack = decay(biquad(noise(sr, 0.04, rng), sr, 'bandpass', 2600, 1.5), sr, 0.0005, 0.006);
  mixInto(out, crack, 0.7);
  const quiver = biquad(noise(sr, seconds, rng), sr, 'bandpass', 520, 4);
  for (let i = 0; i < quiver.length; i++) {
    const t = i / sr;
    quiver[i] *= (0.5 + 0.5 * Math.sin(TAU * 38 * t)) * Math.exp(-t / 0.1);
  }
  return finish(mixInto(out, quiver, 1.4), sr);
}

const BITES = 3;
const BITE_GAP = 0.19;

export function eat(sr, rng) {
  const out = samples(sr, BITES * BITE_GAP + 0.15);
  for (let b = 0; b < BITES; b++) {
    const crunch = grains(sr, 0.14, rng, { count: 22, length: [0.003, 0.015], spread: 0.04 });
    biquad(crunch, sr, 'lowpass', lerp(2400, 3400, rng.next()));
    mixInto(out, crunch, 1, (b * BITE_GAP + rng.next() * 0.03) * sr);
    mixInto(out, thump(sr, rng, 90, 0.08), 0.25, b * BITE_GAP * sr);
  }
  return finish(out, sr);
}

// A soft rising bubble pop.
export function pickup(sr, rng) {
  const seconds = 0.12;
  const base = lerp(480, 560, rng.next());
  const out = decay(osc(sr, seconds, (t) => base + 700 * Math.min(1, t / 0.04)), sr, 0.003, 0.035);
  return finish(out, sr);
}

// Hammering wood joints together, then a metal fitting ringing out.
export function craft(sr, rng) {
  const seconds = 0.8;
  const out = samples(sr, seconds);
  const knocks = [0, 0.11, 0.25];
  for (const at of knocks) {
    mixInto(out, thump(sr, rng, lerp(200, 260, rng.next()), 0.1), 0.8, at * sr);
    const tap = decay(biquad(noise(sr, 0.05, rng), sr, 'bandpass', 1500, 2), sr, 0.0005, 0.01);
    mixInto(out, tap, 0.6, at * sr);
  }
  const ring = partials(sr, 0.5, lerp(820, 980, rng.next()), [
    { ratio: 1, gain: 1, tau: 0.18 },
    { ratio: 2.76, gain: 0.5, tau: 0.1 },
    { ratio: 5.4, gain: 0.25, tau: 0.05 },
  ]);
  return finish(mixInto(out, ring, 0.35, 0.25 * sr), sr);
}

export function click(sr, rng) {
  const out = decay(biquad(noise(sr, 0.03, rng), sr, 'bandpass', 2400, 2), sr, 0.0005, 0.004);
  return finish(mixInto(out, decay(osc(sr, 0.03, 1700), sr, 0.0005, 0.006), 0.3), sr);
}

const SPLASH_BUBBLES = 16;

export function splash(sr, rng) {
  const seconds = 0.9;
  const out = biquad(noise(sr, seconds, rng), sr, 'lowpass', (t) => 600 + 3600 * Math.exp(-t * 6));
  decay(out, sr, 0.008, 0.22);
  for (let i = 0; i < SPLASH_BUBBLES; i++) {
    const f0 = lerp(350, 1100, rng.next());
    const len = lerp(0.02, 0.05, rng.next());
    tone(out, sr, lerp(0.05, 0.7, rng.next()), len, (t) => f0 * (1 + 8 * t), lerp(0.1, 0.35, rng.next()));
  }
  return finish(out, sr);
}

// Cave water drop: a plop whose pitch rises fast as the bubble closes.
export function drip(sr, rng) {
  const out = samples(sr, 0.3);
  const f0 = lerp(700, 1100, rng.next());
  tone(out, sr, 0, 0.06, (t) => f0 * (1 + 40 * t), 1);
  decay(out, sr, 0.001, 0.05);
  return finish(out, sr);
}
