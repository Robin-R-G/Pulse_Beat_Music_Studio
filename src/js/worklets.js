// AudioWorklet processors: limiter/width, microphone capture, and the effects that need
// sample-level control. Everything else in the effects library uses the browser's own nodes.

import { Stft } from './dsp/fft.js';
import { Psola, toScale, midi } from './dsp/pitch.js';
import { EchoReducer } from './dsp/spectral.js';
import { KFilter, lufs } from './dsp/loudness.js';

/** True when a block holds nothing anyone could hear (below -120 dB). */
const silent = x => { for (let i = 0; i < x.length; i++) if (x[i] > 1e-6 || x[i] < -1e-6) return false; return true; };

/**
 * Base for effect processors. Settings arrive as a plain object: the first set through
 * processorOptions, so offline renders start correctly, later ones through the port.
 */
class Effect extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.p = { ...options.processorOptions.p };
    this.alive = true;
    this.zero = new Float32Array(128);
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') this.alive = false;
      else { Object.assign(this.p, data); this.changed?.(); }
    };
    this.setup?.();
    this.changed?.();
  }
  process(inputs, outputs) {
    const [l = this.zero, r = l] = inputs[0], [yl, yr] = outputs[0];
    // After a second in which nothing went in and nothing came out, there is nothing to work on.
    const quiet = silent(l) && (r === l || silent(r));
    if (quiet && this.still > sampleRate / 128) return this.alive;
    this.run(l, r, yl, yr, inputs);
    this.still = quiet && silent(yl) && silent(yr) ? (this.still ?? 0) + 1 : 0;
    return this.alive;
  }
  /** Sends a reading for on-screen meters about 25 times a second. */
  report(value) {
    if (++this.ticks < 15 && this.ticks) return;
    this.ticks = 0;
    this.port.postMessage(value);
  }
}

const dB = v => 10 ** (v / 20);
const coef = ms => 1 - Math.exp(-1 / (sampleRate * Math.max(.05, ms) / 1000));
/** Gain change in dB of a soft-knee compressor for a level `over` dB above threshold. */
const squeeze = (over, ratio, knee) => {
  const s = 1 / ratio - 1;
  if (over <= -knee / 2) return 0;
  return over >= knee / 2 ? s * over : s * (over + knee / 2) ** 2 / (2 * knee);
};

/** Compressor, or noise gate with mode 'gate'. A second input, when connected, drives the detector. */
class Dynamics extends Effect {
  setup() { this.env = 0; this.g = 0; this.wait = 0; this.low = 0; }
  changed() {
    const { p } = this;
    this.at = coef(p.attack); this.re = coef(p.release);
  }
  run(l, r, yl, yr, inputs) {
    const { p } = this, gate = p.mode === 'gate', makeup = dB(p.makeup ?? 0), mix = p.mix ?? 1;
    const key = inputs.length > 1 ? inputs[1][0] ?? this.zero : l, key2 = inputs.length > 1 ? inputs[1][1] ?? key : r;
    const fall = coef(gate ? 12 : 25);
    this.low = 0;
    for (let i = 0; i < l.length; i++) {
      const x = Math.max(Math.abs(key[i]), Math.abs(key2[i]));
      this.env = x > this.env ? x : this.env + (x - this.env) * fall;
      const level = 20 * Math.log10(this.env + 1e-7);
      let want;
      if (gate) {
        if (level > p.threshold) this.wait = p.hold * sampleRate / 1000;
        else if (this.wait > 0) this.wait--;
        want = this.wait > 0 ? 0 : -p.range;
        this.g += (want - this.g) * (want > this.g ? this.at : this.re);
      } else {
        want = squeeze(level - p.threshold, p.ratio, p.knee ?? 6);
        this.g += (want - this.g) * (want < this.g ? this.at : this.re);
      }
      if (this.g < this.low) this.low = this.g;
      const g = dB(this.g) * makeup * mix + 1 - mix;
      yl[i] = l[i] * g; yr[i] = r[i] * g;
    }
    this.report({ gr: this.low });
  }
}

class Biquad {
  constructor() { this.z = new Float64Array(4); this.c = [1, 0, 0, 0, 0]; }
  set(type, f, q = Math.SQRT1_2) {
    const w = 2 * Math.PI * Math.min(f, sampleRate * .45) / sampleRate, c = Math.cos(w), a = Math.sin(w) / (2 * q), n = 1 + a;
    const b = { low: [(1 - c) / 2, 1 - c, (1 - c) / 2], high: [(1 + c) / 2, -1 - c, (1 + c) / 2], all: [1 - a, -2 * c, 1 + a] }[type];
    this.c = [b[0] / n, b[1] / n, b[2] / n, -2 * c / n, (1 - a) / n];
    return this;
  }
  step(x, o) {
    const { z, c } = this, y = c[0] * x + z[o];
    z[o] = c[1] * x - c[3] * y + z[o + 1];
    z[o + 1] = c[2] * x - c[4] * y;
    return y;
  }
}

/** Three-band compressor. The crossovers add back up to a flat response. */
class Multiband extends Effect {
  setup() {
    const two = () => [new Biquad(), new Biquad()];
    this.lo = two(); this.rest = two(); this.mid = two(); this.hi = two(); this.ap = new Biquad();
    this.env = [0, 0, 0]; this.g = [0, 0, 0];
  }
  changed() {
    const { p } = this;
    for (const b of this.lo) b.set('low', p.xlow);
    for (const b of this.rest) b.set('high', p.xlow);
    for (const b of this.mid) b.set('low', p.xhigh);
    for (const b of this.hi) b.set('high', p.xhigh);
    this.ap.set('all', p.xhigh);
    this.at = coef(p.attack); this.re = coef(p.release);
    this.fall = [coef(40), coef(20), coef(10)];
  }
  run(l, r, yl, yr) {
    const { p } = this;
    if (p.off) { yl.set(l); yr.set(r); return; }
    const pass = (pair, x, o) => pair[1].step(pair[0].step(x, o), o);
    const T = [p.tlow, p.tmid, p.thigh], M = [dB(p.glow), dB(p.gmid), dB(p.ghigh)], B = [[0, 0], [0, 0], [0, 0]];
    let low = 0;
    for (let i = 0; i < l.length; i++) {
      for (let o = 0; o < 2; o++) {
        const x = o ? r[i] : l[i], z = o * 2, up = pass(this.rest, x, z);
        B[0][o] = this.ap.step(pass(this.lo, x, z), z);
        B[1][o] = pass(this.mid, up, z);
        B[2][o] = pass(this.hi, up, z);
      }
      let a = 0, b = 0;
      for (let k = 0; k < 3; k++) {
        const x = Math.max(Math.abs(B[k][0]), Math.abs(B[k][1]));
        this.env[k] = x > this.env[k] ? x : this.env[k] + (x - this.env[k]) * this.fall[k];
        const want = squeeze(20 * Math.log10(this.env[k] + 1e-7) - T[k], p.ratio, 8);
        this.g[k] += (want - this.g[k]) * (want < this.g[k] ? this.at : this.re);
        if (this.g[k] < low) low = this.g[k];
        const g = dB(this.g[k]) * M[k];
        a += B[k][0] * g; b += B[k][1] * g;
      }
      yl[i] = a; yr[i] = b;
    }
    this.report({ gr: low });
  }
}

// Integral of tanh. Differencing it gives the average of tanh between two samples, which avoids
// most of the harsh aliasing of plain waveshaping without the delay of oversampling.
const lnCosh = x => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };

/** Saturation, tape, distortion and bitcrushing. */
class Colour extends Effect {
  setup() { this.s = [0, 1].map(() => ({ x: 0, f: 0, lp: 0, dc: 0, dx: 0, hold: 0, n: 0 })); this.t = 0; this.ring = [new Float32Array(1024), new Float32Array(1024)]; this.w = 0; }
  _shape(v, s) {
    const d = v - s.x, f = lnCosh(v);
    const y = Math.abs(d) > 1e-4 ? (f - s.f) / d : Math.tanh((v + s.x) / 2);
    s.x = v; s.f = f;
    return y;
  }
  run(l, r, yl, yr) {
    const { p } = this, { mode, drive = 0, mix = 1 } = p;
    const k = mode === 'tape' ? 1 + drive * 3 : mode === 'dist' ? 2 + drive * drive * 60 : 1 + drive * 15;
    const ref = p.ref ?? .4;
    const level = mode === 'tape' ? ref / Math.tanh(ref * k) : mode === 'dist' ? .42 / Math.tanh(.3 * k) : .45 / Math.tanh(.5 * k);
    const bias = mode === 'dist' ? .25 : mode === 'tape' ? .06 : 0;
    const tone = 1 - Math.exp(-2 * Math.PI * (p.tone ?? 20000) / sampleRate);
    const steps = 2 ** ((p.bits ?? 16) - 1), every = p.down ?? 1, flutter = mode === 'tape' ? (p.wow ?? 0) : 0;
    const centre = mode === 'tape' ? Math.round(sampleRate * .002) : 0;
    const offset = Math.tanh(bias);
    // Sound that has been the same on both sides for a second needs to be worked out only once.
    let same = true;
    if (l !== r) for (let i = 0; i < l.length && same; i++) same = l[i] === r[i];
    this.mono = same ? (this.mono ?? 0) + 1 : 0;
    const sides = this.mono > sampleRate / 128 ? 1 : 2;
    if (!mix) { // switched off: only the matching delay remains
      for (let i = 0; i < l.length; i++, this.w++) {
        for (let c = 0; c < 2; c++) {
          this.ring[c][this.w & 1023] = c ? r[i] : l[i];
          (c ? yr : yl)[i] = this.ring[c][this.w - centre & 1023];
        }
      }
      return;
    }
    for (let i = 0; i < l.length; i++) {
      const sway = !flutter ? centre : centre + flutter * centre * .8 * (.75 * Math.sin(this.t * 4.1) + .25 * Math.sin(this.t * 41));
      this.t += 1 / sampleRate;
      for (let c = 0; c < sides; c++) {
        const s = this.s[c];
        let x = c ? r[i] : l[i];
        if (centre) {
          const ring = this.ring[c], at = this.w - sway, j = Math.floor(at), f = at - j;
          ring[this.w & 1023] = x;
          x = ring[j & 1023] * (1 - f) + ring[j + 1 & 1023] * f;
        }
        let y;
        if (mode === 'crush') {
          if ((s.n += 1) >= every) { s.n -= every; s.hold = Math.round(x * steps) / steps; }
          y = s.hold;
        } else {
          y = this._shape(k * x + bias, s) - offset;
          // Uneven shaping leaves a constant offset; a very low high-pass removes it.
          const hp = y - s.dx + .9995 * s.dc;
          s.dx = y; s.dc = hp;
          y = hp * level;
          s.lp += (y - s.lp) * tone;
          y = p.tone < 19000 ? s.lp : y;
        }
        (c ? yr : yl)[i] = x * (1 - mix) + y * mix;
      }
      this.w++;
    }
    if (sides === 1) { yr.set(yl); Object.assign(this.s[1], this.s[0]); if (centre) this.ring[1].set(this.ring[0]); }
  }
}

/** Pitch correction, and the voice changer. Works on the mono sum, like any single voice. */
class Voice extends Effect {
  setup() {
    this.shift = 0; this.last = 0; this.ph = 0; this.ring = new Float32Array(8192); this.w = 0;
    this.out = { ratio: 1, formant: 1 };
    this.ps = new Psola(sampleRate, { control: (f, t) => this._control(f, t) });
    this.m = new Float32Array(128); this.y = new Float32Array(128);
  }
  _control(f, t) {
    const { p, out } = this, dt = (t - this.last) / sampleRate;
    this.last = t;
    out.formant = 2 ** ((p.formant ?? 0) / 12);
    if (!f) { out.ratio = 1; return out; }
    const note = midi(f);
    if (p.mode === 'tune') {
      const target = toScale(note, p.notes) * p.strength;
      this.shift += (target - this.shift) * (p.speed <= 1 ? 1 : 1 - Math.exp(-dt * 1000 / p.speed));
      out.ratio = 2 ** (this.shift / 12);
      this.heard = { note, to: note + this.shift };
    } else out.ratio = p.mono ? 440 * 2 ** ((p.monoNote - 69) / 12) / f : 2 ** ((p.pitch ?? 0) / 12);
    return out;
  }
  run(l, r, yl, yr) {
    const { p, m, y, ring } = this, wave = p.ring ?? 0, dbl = p.double ?? 0;
    for (let i = 0; i < l.length; i++) m[i] = (l[i] + r[i]) / 2;
    this.ps.process(m, y, l.length);
    for (let i = 0; i < l.length; i++) {
      let v = y[i];
      if (wave) { this.ph += 2 * Math.PI * (p.ringHz ?? 70) / sampleRate; v *= 1 - wave + wave * Math.sin(this.ph) * 1.4; }
      ring[this.w & 8191] = v;
      const back = (ms, hz, o) => ring[this.w - Math.round((ms + Math.sin(this.w * hz / sampleRate + o)) * sampleRate / 1000) & 8191];
      yl[i] = v + (dbl ? dbl * back(17, 5, 0) : 0);
      yr[i] = v + (dbl ? dbl * back(26, 4, 2) : 0);
      this.w++;
    }
    if (p.mode === 'tune') { this.report(this.heard ?? { note: 0 }); this.heard = null; }
  }
}

// Delay lengths in milliseconds. None share a common factor, so echoes do not pile up into a ringing tone.
const SPACES = {
  room: { lines: [11.3, 13.7, 17.1, 19.9, 23.3, 26.9, 29.5, 33.1], blur: [3.1, 4.7, 1.9, 1.3], soft: .55, damp: .42, sway: .12, level: .245 },
  hall: { lines: [41.3, 47.9, 53.7, 61.1, 67.3, 73.9, 83.3, 89.7], blur: [13.1, 9.7, 5.9, 3.7], soft: .65, damp: .5, sway: .5, level: .447 },
  plate: { lines: [17.3, 21.1, 26.3, 31.7, 37.9, 43.1, 47.7, 53.9], blur: [7.1, 5.3, 2.9, 1.7], soft: .72, damp: .14, sway: .3, level: .24 },
};

/** Artificial room: smeared input feeding eight delay lines that feed each other. */
class Room extends Effect {
  setup() {
    this.size = 2 ** Math.ceil(Math.log2(sampleRate * .1));
    this.mask = this.size - 1;
    this.lines = Array.from({ length: 8 }, () => new Float32Array(this.size));
    this.blur = Array.from({ length: 8 }, () => new Float32Array(this.size));
    this.lp = new Float64Array(8); this.out = new Float64Array(8);
    this.w = 0; this.quiet = 1e9;
  }
  changed() {
    const { p } = this, r = SPACES[p.type], k = sampleRate / 1000;
    this.len = r.lines.map(ms => Math.round(ms * k));
    this.blurLen = r.blur.map(ms => Math.round(ms * k));
    this.gain = this.len.map(n => 10 ** (-3 * n / sampleRate / p.decay));
    this.r = r;
    this.level = r.level;
    this.tail = (p.decay * 1.2 + .3) * sampleRate;
  }
  run(l, r, yl, yr) {
    const { lines, blur, lp, out, len, blurLen, gain, mask, level } = this, { soft, damp, sway } = this.r;
    // Rooms with nothing left to play cost nothing.
    if (l === this.zero) { if ((this.quiet += 128) > this.tail) return; } else this.quiet = 0;
    const move = sway * sampleRate / 1000, phase = this.w / sampleRate * 2 * Math.PI;
    const m0 = move * (1 + Math.sin(phase * .61)), m1 = move * (1 + Math.sin(phase * .83 + 2));
    const i0 = Math.floor(m0), i1 = Math.floor(m1), f0 = m0 - i0, f1 = m1 - i1;
    for (let i = 0; i < l.length; i++) {
      const w = this.w;
      let a = l[i], b = r[i];
      for (let k = 0; k < 4; k++) {
        const A = blur[k], B = blur[k + 4], n = blurLen[k];
        const pa = A[w - n & mask], pb = B[w - n - 37 & mask];
        const ia = a + pa * soft, ib = b + pb * soft;
        A[w & mask] = ia; B[w & mask] = ib;
        a = pa - ia * soft; b = pb - ib * soft;
      }
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const line = lines[k], at = w - len[k];
        let v;
        if (k === 2) v = line[at + i0 & mask] * (1 - f0) + line[at + i0 + 1 & mask] * f0;
        else if (k === 5) v = line[at + i1 & mask] * (1 - f1) + line[at + i1 + 1 & mask] * f1;
        else v = line[at & mask];
        lp[k] += (v - lp[k]) * (1 - damp);
        out[k] = lp[k] * gain[k];
        sum += out[k];
      }
      sum *= .25;
      for (let k = 0; k < 8; k++) lines[k][w & mask] = out[k] - sum + (k & 1 ? b : a) * .5;
      yl[i] = (out[0] + out[2] - out[4] - out[6]) * level;
      yr[i] = (out[1] + out[3] - out[5] - out[7]) * level;
      this.w++;
    }
  }
}

class DeReverb extends Effect {
  setup() {
    this.r = new EchoReducer(2048, sampleRate);
    this.st = new Stft(2048, 2, c => this.r.frame(c, this.p.amount));
  }
  run(l, r, yl, yr) { this.st.process([l, r], [yl, yr], l.length); }
}

/** Pitch shifter made of two crossfading delay taps. Used for shimmer, where smearing is welcome. */
class Octave extends Effect {
  setup() { this.ring = [0, 1].map(() => new Float32Array(16384)); this.w = 0; this.len = Math.round(sampleRate * .09); this.at = 0; }
  run(l, r, yl, yr) {
    const { ring, len } = this, rate = this.p.ratio - 1;
    for (let i = 0; i < l.length; i++) {
      ring[0][this.w & 16383] = l[i]; ring[1][this.w & 16383] = r[i];
      this.at = (this.at + rate) % len;
      for (let c = 0; c < 2; c++) {
        let y = 0;
        for (const o of [0, len / 2]) {
          const back = len - (this.at + o) % len, p = this.w - back, j = Math.floor(p), f = p - j;
          y += (ring[c][j & 16383] * (1 - f) + ring[c][j + 1 & 16383] * f) * Math.sin(Math.PI * back / len) ** 2;
        }
        (c ? yr : yl)[i] = y;
      }
      this.w++;
    }
  }
}

/** Loudness and peak readings of the finished signal. Passes nothing on. */
class Meter extends AudioWorkletProcessor {
  constructor() {
    super();
    this.k = [new KFilter(sampleRate), new KFilter(sampleRate)];
    this.parts = []; this.sum = 0; this.n = 0; this.peak = 0; this.clips = 0;
    this.port.onmessage = () => { this.clips = 0; };
  }
  process(inputs) {
    const [l, r = l] = inputs[0];
    for (let i = 0; i < 128; i++) {
      const a = l ? l[i] : 0, b = r ? r[i] : 0, x = this.k[0].step(a), y = this.k[1].step(b), m = Math.max(Math.abs(a), Math.abs(b));
      this.sum += x * x + y * y;
      if (m > this.peak) this.peak = m;
      if (m > 1) this.clips++;
    }
    this.n += 128;
    if (this.n >= sampleRate / 10) {
      this.parts.push(this.sum / this.n);
      if (this.parts.length > 30) this.parts.shift();
      const avg = n => { const v = this.parts.slice(-n); return lufs(v.reduce((s, q) => s + q, 0) / v.length); };
      this.port.postMessage({ momentary: avg(4), short: avg(30), peak: this.peak, clips: this.clips });
      this.sum = this.n = this.peak = 0;
    }
    return true;
  }
}

class MasterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'width', defaultValue: 1, minValue: 0, maxValue: 2, automationRate: 'k-rate' },
      { name: 'ceiling', defaultValue: 0.89, minValue: 0.1, maxValue: 1, automationRate: 'k-rate' },
      { name: 'limit', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.n = Math.max(16, Math.round(sampleRate * 0.004));
    this.l = new Float32Array(this.n);
    this.r = new Float32Array(this.n);
    this.need = new Float32Array(this.n).fill(1);
    this.box = new Float32Array(this.n).fill(1);
    this.boxSum = this.n;
    this.i = 0;
    this.hold = 1;
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.12));
    this.minGain = 1;
    this.blocks = 0;
  }

  process(inputs, outputs, params) {
    const out = outputs[0];
    const inp = inputs[0];
    const inL = inp[0], inR = inp[1] || inp[0];
    const width = params.width[0], ceil = params.ceiling[0], on = params.limit[0] >= 0.5;
    const n = this.n;

    for (let s = 0; s < out[0].length; s++) {
      const a = inL ? inL[s] : 0, b = inR ? inR[s] : 0;
      const mid = (a + b) * 0.5, side = (a - b) * 0.5 * width;
      const L = mid + side, R = mid - side;
      const peak = Math.max(Math.abs(L), Math.abs(R));
      const i = this.i;

      const dl = this.l[i], dr = this.r[i];
      this.l[i] = L; this.r[i] = R;
      this.need[i] = on && peak > ceil ? ceil / peak : 1;

      // The gain is the moving average of a windowed minimum, so it has always
      // fully reached the required reduction when the delayed peak is output.
      let min = 1;
      if (this.need[i] < this.hold) min = this.need[i];
      else if (this.hold < 1) for (let k = 0; k < n; k++) if (this.need[k] < min) min = this.need[k];
      this.hold = min < this.hold ? min : this.hold + (min - this.hold) * this.release;
      if (this.hold > 0.99999) this.hold = 1;

      this.boxSum += this.hold - this.box[i];
      this.box[i] = this.hold;
      const g = Math.min(1, this.boxSum / n);
      if (g < this.minGain) this.minGain = g;

      let yl = dl * g, yr = dr * g;
      if (on) {
        yl = Math.max(-ceil, Math.min(ceil, yl));
        yr = Math.max(-ceil, Math.min(ceil, yr));
      }
      out[0][s] = yl;
      if (out[1]) out[1][s] = yr;
      this.i = i + 1 === n ? 0 : i + 1;
    }

    if (++this.blocks >= 16) {
      this.port.postMessage(this.minGain);
      this.minGain = 1;
      this.blocks = 0;
    }
    return true;
  }
}

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.alive = true;
    this.port.onmessage = () => {
      this.alive = false;
      this.port.postMessage({ done: true });
    };
  }

  process(inputs) {
    if (!this.alive) return false;
    const ch = inputs[0][0];
    // Silent blocks are kept so that the take never loses time.
    this.port.postMessage({ frame: currentFrame, data: ch ? ch.slice() : new Float32Array(128) });
    return true;
  }
}

registerProcessor('pulsar-master', MasterProcessor);
registerProcessor('pulsar-capture', CaptureProcessor);
registerProcessor('pulsar-dynamics', Dynamics);
registerProcessor('pulsar-multiband', Multiband);
registerProcessor('pulsar-colour', Colour);
registerProcessor('pulsar-voice', Voice);
registerProcessor('pulsar-dereverb', DeReverb);
registerProcessor('pulsar-room', Room);
registerProcessor('pulsar-octave', Octave);
registerProcessor('pulsar-meter', Meter);
