// Ambient wildlife calls: (sr, rng) -> mono Float32Array, peak-normalised. Each render picks its own
// variation so the pre-rendered variants sound like different animals.
import { TAU, lerp, samples, noise, biquad, decay, mixInto, finish, tone } from './dsp.js';

// Three song shapes: a falling trill, slurred whistles, and quick rising chirps.
const SONGS = [trill, whistle, chirps];

export function birdSong(sr, rng) {
  return finish(SONGS[Math.floor(rng.next() * SONGS.length)](sr, rng), sr);
}

function trill(sr, rng) {
  const notes = 6 + Math.floor(rng.next() * 6);
  const len = lerp(0.04, 0.06, rng.next());
  const gap = lerp(0.015, 0.03, rng.next());
  const top = lerp(3200, 4600, rng.next());
  const drop = lerp(500, 1000, rng.next());
  const out = samples(sr, notes * (len + gap) + 0.05);
  for (let n = 0; n < notes; n++) {
    const f0 = top * (1 - 0.03 * n);
    tone(out, sr, n * (len + gap), len, (t) => f0 - (drop * t) / len, lerp(0.6, 1, rng.next()), 0.15);
  }
  return out;
}

function whistle(sr, rng) {
  const notes = 2 + Math.floor(rng.next() * 2);
  const len = lerp(0.14, 0.22, rng.next());
  const out = samples(sr, notes * (len + 0.06) + 0.05);
  for (let n = 0; n < notes; n++) {
    const from = lerp(2000, 3200, rng.next());
    const to = lerp(2000, 3200, rng.next());
    const vibrato = lerp(20, 35, rng.next());
    const freq = (t) => lerp(from, to, t / len) * (1 + 0.02 * Math.sin(TAU * vibrato * t));
    tone(out, sr, n * (len + 0.06), len, freq, 1, 0.08);
  }
  return out;
}

function chirps(sr, rng) {
  const count = 2 + Math.floor(rng.next() * 3);
  const len = 0.035;
  const out = samples(sr, count * 0.11 + 0.05);
  for (let n = 0; n < count; n++) {
    const from = lerp(2300, 2800, rng.next());
    tone(out, sr, n * lerp(0.08, 0.12, rng.next()), len, (t) => from + (2500 * t) / len, 1, 0.2);
  }
  return out;
}

// Two chirps of a field cricket: bursts of 3-5 wing pulses on one carrier pitch.
export function cricket(sr, rng) {
  const out = samples(sr, 1);
  const carrier = lerp(4000, 5000, rng.next());
  const pulses = 3 + Math.floor(rng.next() * 3);
  for (const start of [0, lerp(0.45, 0.6, rng.next())]) {
    for (let p = 0; p < pulses; p++) tone(out, sr, start + p * 0.034, 0.02, carrier, 1);
  }
  return finish(out, sr);
}

// A tawny-style "hoo ... hoo-hoo" with a soft breathy edge.
export function owl(sr, rng) {
  const out = samples(sr, 1.7);
  const pitch = lerp(340, 400, rng.next());
  const notes = [[0, 0.38], [0.6, 0.16], [0.82, 0.42]];
  for (const [start, len] of notes) {
    tone(out, sr, start, len, (t) => pitch * (1 - (0.08 * t) / len), 1, 0.2);
  }
  const breath = biquad(noise(sr, 1.7, rng), sr, 'bandpass', pitch * 2, 2);
  for (let i = 0; i < breath.length; i++) breath[i] *= Math.abs(out[i]);
  return finish(mixInto(out, breath, 0.6), sr);
}

// Distant wood creak for forest ambience on gusts: a slow stick-slip through a trunk resonance.
export function treeCreak(sr, rng) {
  const seconds = lerp(0.8, 1.3, rng.next());
  const out = samples(sr, seconds);
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    phase += lerp(18, 45, Math.sin((Math.PI * i) / out.length)) / sr;
    if (phase >= 1) {
      phase -= 1 + rng.next() * 0.3;
      out[i] = lerp(0.5, 1, rng.next());
    }
  }
  const body = biquad(out, sr, 'bandpass', lerp(380, 520, rng.next()), 16);
  return finish(decay(body, sr, seconds * 0.4, seconds * 0.3), sr);
}
