// Playing voices with a hard cap. Positional voices run through a pooled chain (air-absorption low-pass ->
// HRTF panner), reused across plays; when the cap is reached the lowest-priority, oldest voice is cut.
const PANNING = 'HRTF';
const DISTANCE_MODEL = 'inverse';
const ROLLOFF = 1;
// Air absorbs highs over distance: the low-pass falls from open to its floor along this length (m).
const AIR_OPEN_HZ = 20000;
const AIR_FLOOR_HZ = 1400;
const AIR_LENGTH = 90;
const STEAL_FADE_S = 0.015;
const STOP_FADE_S = 0.08;

function setPosition(node, x, y, z) {
  if (node.positionX) {
    node.positionX.value = x;
    node.positionY.value = y;
    node.positionZ.value = z;
  } else {
    node.setPosition(x, y, z);
  }
}

// Firefox's AudioListener has no AudioParams for position and orientation, only the old setters.
export function moveListener(listener, p, forward, up) {
  setPosition(listener, p.x, p.y, p.z);
  if (listener.forwardX) {
    listener.forwardX.value = forward.x;
    listener.forwardY.value = forward.y;
    listener.forwardZ.value = forward.z;
    listener.upX.value = up.x;
    listener.upY.value = up.y;
    listener.upZ.value = up.z;
  } else {
    listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
  }
}

class Voice {
  constructor(pool, source, amp, chain, priority) {
    this.pool = pool;
    this.source = source;
    this.amp = amp;
    this.chain = chain;
    this.priority = priority;
    this.started = pool.ctx.currentTime;
    this.stopping = false;
    this.done = false;
  }

  // Moves a positional voice (a dragon breathing fire as it flies); harmless on a finished voice.
  setPosition(p) {
    if (!this.done && this.chain) this.pool.place(this.chain, p);
  }

  // Fades out; the voice frees its slot at once and its chain when the source has really ended.
  stop(fade = STOP_FADE_S) {
    if (this.stopping || this.done) return;
    this.stopping = true;
    const now = this.pool.ctx.currentTime;
    this.amp.gain.setTargetAtTime(0, now, fade / 3);
    this.source.stop(now + fade);
    this.pool.retire(this);
  }
}

export class Voices {
  constructor(ctx, max, listenerPos) {
    this.ctx = ctx;
    this.max = max;
    this.listenerPos = listenerPos;
    this.active = [];
    this.freeChains = [];
  }

  // o: {buffer, rate, gain, pos?, ref, priority, bus, loop}
  start(o) {
    if (this.active.length >= this.max && !this.steal(o.priority)) return null;
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = o.buffer;
    source.playbackRate.value = o.rate;
    source.loop = !!o.loop;
    const amp = ctx.createGain();
    amp.gain.value = o.gain;
    source.connect(amp);
    let chain = null;
    if (o.pos) {
      chain = this.freeChains.pop() ?? this.createChain();
      chain.panner.refDistance = o.ref;
      chain.panner.connect(o.bus);
      this.place(chain, o.pos);
      amp.connect(chain.air);
    } else {
      amp.connect(o.bus);
    }
    const voice = new Voice(this, source, amp, chain, o.priority);
    source.onended = () => this.finish(voice);
    source.start();
    this.active.push(voice);
    return voice;
  }

  createChain() {
    const air = this.ctx.createBiquadFilter();
    air.type = 'lowpass';
    const panner = this.ctx.createPanner();
    panner.panningModel = PANNING;
    panner.distanceModel = DISTANCE_MODEL;
    panner.rolloffFactor = ROLLOFF;
    air.connect(panner);
    return { air, panner };
  }

  place(chain, p) {
    setPosition(chain.panner, p.x, p.y, p.z);
    const l = this.listenerPos;
    const dist = Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z);
    const hz = AIR_FLOOR_HZ + (AIR_OPEN_HZ - AIR_FLOOR_HZ) * Math.exp(-dist / AIR_LENGTH);
    chain.air.frequency.value = hz;
  }

  steal(priority) {
    let victim = null;
    for (const v of this.active) {
      if (!victim || v.priority < victim.priority || (v.priority === victim.priority && v.started < victim.started)) victim = v;
    }
    if (!victim || victim.priority > priority) return false;
    victim.stop(STEAL_FADE_S);
    return true;
  }

  retire(voice) {
    const i = this.active.indexOf(voice);
    if (i >= 0) this.active.splice(i, 1);
  }

  finish(voice) {
    voice.done = true;
    this.retire(voice);
    voice.amp.disconnect();
    if (voice.chain) {
      voice.chain.panner.disconnect();
      this.freeChains.push(voice.chain);
    }
  }

  stopAll() {
    for (const v of [...this.active]) v.stop(STEAL_FADE_S);
  }
}
