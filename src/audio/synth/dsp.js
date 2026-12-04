// Offline DSP for pre-rendering procedural sounds into mono Float32Arrays. Pure (no Web Audio), so every
// recipe also renders in node for tests. Frequencies, Qs and pitches may be numbers or functions of time (s).

export const TAU = Math.PI * 2;
// Swept filters recompute their coefficients this often (samples).
const SWEEP_BLOCK = 32;
const NYQUIST_MARGIN = 0.45;
const NORMAL_PEAK = 0.9;
const EDGE_FADE_S = 0.004;

const at = (v, t) => (typeof v === 'function' ? v(t) : v);

export const bell = (x) => (x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x));
export const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.min(1, Math.max(0, x));

export function samples(sr, seconds) {
  return new Float32Array(Math.max(1, Math.round(sr * seconds)));
}

export function noise(sr, seconds, rng) {
  const out = samples(sr, seconds);
  for (let i = 0; i < out.length; i++) out[i] = rng.next() * 2 - 1;
  return out;
}

// Leaky-integrated white noise (-6 dB/oct): the body of wind, fire and rumble.
export function brown(sr, seconds, rng) {
  const out = noise(sr, seconds, rng);
  let last = 0;
  for (let i = 0; i < out.length; i++) {
    last = (last + 0.02 * out[i]) * 0.998;
    out[i] = last * 4;
  }
  return out;
}

function coefficients(c, type, freq, q, sr) {
  const w0 = (TAU * Math.min(freq, sr * NYQUIST_MARGIN)) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  if (type === 'lowpass') {
    c.b0 = (1 - cos) / 2 / a0;
    c.b1 = (1 - cos) / a0;
    c.b2 = c.b0;
  } else if (type === 'highpass') {
    c.b0 = (1 + cos) / 2 / a0;
    c.b1 = -(1 + cos) / a0;
    c.b2 = c.b0;
  } else {
    c.b0 = alpha / a0;
    c.b1 = 0;
    c.b2 = -alpha / a0;
  }
  c.a1 = (-2 * cos) / a0;
  c.a2 = (1 - alpha) / a0;
}

// RBJ biquad in place: 'lowpass' | 'highpass' | 'bandpass' (0 dB peak).
export function biquad(data, sr, type, freq, q = Math.SQRT1_2) {
  const c = {};
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < data.length; i++) {
    if (i % SWEEP_BLOCK === 0) coefficients(c, type, at(freq, i / sr), at(q, i / sr), sr);
    const x = data[i];
    const y = c.b0 * x + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    data[i] = y;
  }
  return data;
}

// Parallel band-passes summed: vocal tract formants. Each band is {f, q, g}.
export function formants(src, sr, bands) {
  const out = new Float32Array(src.length);
  for (const band of bands) mixInto(out, biquad(src.slice(), sr, 'bandpass', band.f, band.q), band.g);
  return out;
}

// Piecewise-linear gain over time: points [[seconds, gain], ...].
export function shape(data, sr, points) {
  let k = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / sr;
    while (k < points.length - 2 && t > points[k + 1][0]) k++;
    const [t0, g0] = points[k];
    const [t1, g1] = points[k + 1];
    data[i] *= t >= t1 ? g1 : lerp(g0, g1, clamp01((t - t0) / (t1 - t0)));
  }
  return data;
}

// Linear attack then exponential decay with time constant tau.
export function decay(data, sr, attack, tau) {
  for (let i = 0; i < data.length; i++) {
    const t = i / sr;
    data[i] *= t < attack ? t / attack : Math.exp(-(t - attack) / tau);
  }
  return data;
}

const WAVES = {
  sine: (p) => Math.sin(TAU * p),
  saw: (p) => 2 * p - 1,
  triangle: (p) => 1 - 4 * Math.abs(p - 0.5),
};

// Phase-continuous oscillator; freq is a number or (t, i) => Hz.
export function osc(sr, seconds, freq, wave = 'sine') {
  const out = samples(sr, seconds);
  const fn = WAVES[wave];
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] = fn(phase);
    phase += at(freq, i / sr) / sr;
    phase -= Math.floor(phase);
  }
  return out;
}

// Smooth random factor around 1 (rate Hz, +-depth): pitch jitter and vibrato that never repeats.
export function wobble(sr, seconds, rng, rate, depth) {
  const out = samples(sr, seconds);
  const step = Math.max(1, Math.round(sr / rate));
  let from = rng.next() * 2 - 1;
  let to = rng.next() * 2 - 1;
  for (let i = 0; i < out.length; i++) {
    const k = i % step;
    if (k === 0 && i > 0) {
      from = to;
      to = rng.next() * 2 - 1;
    }
    const x = k / step;
    out[i] = 1 + depth * lerp(from, to, x * x * (3 - 2 * x));
  }
  return out;
}

export function mixInto(dst, src, gain = 1, offset = 0) {
  const start = Math.max(0, Math.round(offset));
  const end = Math.min(dst.length, start + src.length);
  for (let i = start; i < end; i++) dst[i] += src[i - start] * gain;
  return dst;
}

export function saturate(data, drive) {
  const norm = 1 / Math.tanh(drive);
  for (let i = 0; i < data.length; i++) data[i] = Math.tanh(data[i] * drive) * norm;
  return data;
}

// Scales to a fixed peak and fades the ends so no buffer starts or stops with a click.
export function finish(data, sr, peak = NORMAL_PEAK) {
  let max = 1e-9;
  for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]));
  const g = peak / max;
  const fade = Math.min(Math.round(sr * EDGE_FADE_S), data.length >> 1);
  for (let i = 0; i < data.length; i++) {
    const edge = Math.min(i, data.length - 1 - i);
    data[i] *= g * (edge < fade ? edge / fade : 1);
  }
  return data;
}

// Short decaying noise bursts scattered over `seconds`, thinning out with time constant `spread`:
// rustle, debris and crunch textures.
export function grains(sr, seconds, rng, { count, length: [minLen, maxLen], spread }) {
  const out = samples(sr, seconds);
  for (let g = 0; g < count; g++) {
    const start = Math.min(seconds * 0.95, -Math.log(1 - rng.next() * 0.999) * spread);
    const len = Math.round(sr * lerp(minLen, maxLen, rng.next()));
    const amp = lerp(0.3, 1, rng.next());
    const s0 = Math.round(start * sr);
    for (let i = 0; i < len && s0 + i < out.length; i++) {
      out[s0 + i] += (rng.next() * 2 - 1) * amp * Math.exp((-4 * i) / len);
    }
  }
  return out;
}

// Adds a sine note with a bell envelope (birdsong, crickets, owls, bubbles); freq may be (t) => Hz,
// t local to the note.
export function tone(out, sr, start, seconds, freq, amp = 1, harmonic = 0) {
  const s0 = Math.round(start * sr);
  const n = Math.round(seconds * sr);
  let phase = 0;
  for (let i = 0; i < n && s0 + i < out.length; i++) {
    const t = i / sr;
    const env = bell(i / n) * amp;
    out[s0 + i] += env * (Math.sin(TAU * phase) + harmonic * Math.sin(2 * TAU * phase));
    phase += at(freq, t) / sr;
    phase -= Math.floor(phase);
  }
  return out;
}

// Karplus-Strong plucked string.
export function pluck(sr, seconds, rng, freq, damping) {
  const out = samples(sr, seconds);
  const period = Math.max(2, Math.round(sr / freq));
  const line = new Float32Array(period);
  for (let i = 0; i < period; i++) line[i] = rng.next() * 2 - 1;
  for (let i = 0; i < out.length; i++) {
    const k = i % period;
    const next = line[(k + 1) % period];
    out[i] = line[k];
    line[k] = damping * 0.5 * (line[k] + next);
  }
  return out;
}

// Sum of decaying sine partials: struck metal and glass.
export function partials(sr, seconds, base, list) {
  const out = samples(sr, seconds);
  for (const { ratio, gain, tau } of list) {
    const w = (TAU * base * ratio) / sr;
    for (let i = 0; i < out.length; i++) out[i] += Math.sin(w * i) * gain * Math.exp(-i / sr / tau);
  }
  return out;
}

// Stereo impulse response: decaying noise that darkens as it decays, like stone surfaces absorbing highs.
export function reverbImpulse(sr, seconds, rng, tau) {
  return [0, 1].map(() => {
    const out = noise(sr, seconds, rng);
    let low = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      const smooth = Math.min(0.95, 0.15 + t / seconds);
      low += (out[i] - low) * (1 - smooth);
      out[i] = low * Math.exp(-t / tau);
    }
    return out;
  });
}
