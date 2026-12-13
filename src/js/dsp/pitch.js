// Pitch tracking (YIN) and pitch-synchronous overlap-add shifting that keeps vowels natural.

export const midi = f => 69 + 12 * Math.log2(f / 440);
export const hz = m => 440 * 2 ** ((m - 69) / 12);

export class Yin {
  constructor(sr, { min = 65, max = 1000, window = 512 } = {}) {
    this.dec = Math.max(1, Math.round(sr / 22050));
    this.rate = sr / this.dec;
    this.lo = Math.max(2, Math.floor(this.rate / max));
    this.hi = Math.ceil(this.rate / min);
    this.w = window;
    this.size = (window + this.hi + 1) * this.dec; // input samples per estimate
    this.x = new Float32Array(window + this.hi + 1);
    this.d = new Float32Array(this.hi + 1);
  }

  /** Estimates pitch from `size` samples read through `at(i)`. Returns 0 for unvoiced sound. */
  detect(at) {
    const { x, d, w, hi, lo, dec } = this;
    let energy = 0;
    for (let i = 0; i < x.length; i++) {
      let s = 0;
      for (let k = 0; k < dec; k++) s += at(i * dec + k);
      x[i] = s / dec;
      energy += x[i] * x[i];
    }
    this.rms = Math.sqrt(energy / x.length);
    this.clarity = 0;
    if (this.rms < .0015) return 0;
    let sum = 0, best = 0, bestV = Infinity, found = 0;
    d[0] = 1;
    // Stops as soon as the answer is certain, which for a clear voice is after a third of the range.
    for (let tau = 1, end = hi; tau <= end; tau++) {
      let acc = 0;
      for (let i = 0; i < w; i += 4) {
        const a = x[i] - x[i + tau], b = x[i + 1] - x[i + tau + 1], c = x[i + 2] - x[i + tau + 2], e = x[i + 3] - x[i + tau + 3];
        acc += a * a + b * b + c * c + e * e;
      }
      sum += acc;
      d[tau] = sum ? acc * tau / sum : 1;
      const t = tau - 1;
      if (found || t < lo) continue;
      if (d[t] < bestV) { bestV = d[t]; best = t; }
      if (d[t] < .15 && d[tau] >= d[t]) {
        found = t;
        // The check for a doubled period below only needs more when the match is not near perfect.
        if (d[t] < .025) break;
        end = Math.min(hi, 4 * t + 10);
      }
    }
    let t = found || best;
    // A strong overtone can look like the pitch. If doubling the period fits far better, it was.
    for (let pass = 0; pass < 2 && 2 * t < hi - 2; pass++) {
      let dbl = 2 * t;
      for (let k = 2 * t - 2; k <= 2 * t + 2; k++) if (d[k] < d[dbl]) dbl = k;
      if (d[t] < .025 || d[dbl] > d[t] * .45) break;
      t = dbl;
    }
    this.clarity = 1 - d[t];
    if (d[t] > .3 || t <= lo || t >= hi) return 0;
    const a = d[t - 1], b = d[t], c = d[t + 1], den = a - 2 * b + c;
    return this.rate / (t + (den ? .5 * (a - c) / den : 0));
  }
}

/** Pitch curve of a recording: one value (Hz, 0 = unvoiced) per hop. */
export function trackPitch(data, sr, progress) {
  const hop = Math.round(sr * .006), yin = new Yin(sr), n = Math.ceil(data.length / hop);
  const f0 = new Float32Array(n), rms = new Float32Array(n), half = yin.size >> 1;
  for (let i = 0; i < n; i++) {
    const from = i * hop - half;
    f0[i] = yin.detect(k => data[from + k] ?? 0);
    rms[i] = yin.rms;
    if (progress && i % 400 === 0) progress(i / n);
  }
  // Remove single-frame jumps and voiced specks too short to be notes.
  const raw = f0.slice();
  for (let i = 2; i < n - 2; i++) {
    const near = [raw[i - 2], raw[i - 1], raw[i], raw[i + 1], raw[i + 2]].filter(Boolean).sort((a, b) => a - b);
    f0[i] = near.length < 3 ? 0 : raw[i] ? near[near.length >> 1] : 0;
  }
  return { hop, sr, f0, rms };
}

/** Splits a pitch curve into notes: { s, e } in seconds, `p` the centre pitch (fractional MIDI), `v` loudness. */
export function segmentNotes({ hop, sr, f0, rms }, { minLen = .07, splitAttacks = false } = {}) {
  const notes = [], dt = hop / sr, n = f0.length;
  const m = Float32Array.from(f0, f => f ? midi(f) : 0);
  const med = (a, b) => { const v = [...m.subarray(a, b)].filter(Boolean).sort((x, y) => x - y); return v[v.length >> 1]; };
  const push = (a, b) => {
    if ((b - a) * dt < minLen) return;
    let loud = 0;
    for (let i = a; i < b; i++) loud = Math.max(loud, rms[i]);
    notes.push({ s: a * dt, e: b * dt, p: med(a, b), v: loud });
  };
  let start = -1, away = 0;
  const hold = Math.max(4, Math.round(.04 / dt)), settle = Math.round(.03 / dt);
  for (let i = 0; i <= n; i++) {
    const on = i < n && m[i] > 0;
    if (!on) { if (start >= 0) push(start, i); start = -1; away = 0; continue; }
    if (start < 0) { start = i; away = 0; continue; }
    if (splitAttacks && i - start > hold && rms[i] > 1.7 * rms[Math.max(start, i - settle)] && rms[i] > .01) {
      let dip = i;
      for (let k = i; k > i - settle; k--) if (rms[k] < rms[dip]) dip = k;
      push(start, dip); start = dip; away = 0; continue;
    }
    const centre = med(Math.max(start, i - hold * 5), i);
    if (i - start > 2 && Math.abs(m[i] - centre) > .7) {
      if (++away >= hold) { const cut = i - away + 1; push(start, cut); start = cut; away = 0; }
    } else away = 0;
  }
  return notes;
}

const UNVOICED = .005;

/**
 * Streaming pitch shifter. Short grains, one pitch period apart, are copied out closer together
 * or further apart. The grains themselves are not stretched unless `formant` asks for it.
 *   control(f0, time) -> { ratio, formant }   time in samples since the start
 *   pitchAt(time)     -> Hz                    optional ready-made pitch curve
 */
export class Psola {
  constructor(sr, { control, pitchAt }) {
    const scale = Math.ceil(sr / 48000);
    this.latency = 2048 * scale;
    this.hop = 256 * scale;
    this.maxHalf = 900 * scale;
    this.N = 16384 * 2 ** Math.ceil(Math.log2(scale)); // a power of two, for fast wrapping
    this.mask = this.N - 1;
    this.sr = sr;
    this.control = control;
    this.pitchAt = pitchAt;
    this.yin = pitchAt ? null : new Yin(sr);
    this.margin = Math.max((this.yin ?? new Yin(sr)).size >> 1, Math.ceil(sr / 65)) + 4;
    this.x = new Float32Array(this.N);
    this.acc = new Float32Array(this.N);
    this.nrm = new Float32Array(this.N);
    this.w = 0;
    this.since = 0;
    this.ta = this.ts = 0;
    this.voiced = false;
    this.hist = []; // [centre time, Hz]
  }

  _pitch(t) {
    if (this.pitchAt) return this.pitchAt(t);
    let best = 0, dist = Infinity;
    for (const [c, f] of this.hist) { const d = Math.abs(c - t); if (d < dist) { dist = d; best = f; } }
    return best;
  }

  _align(from, P) {
    // Finds the next pitch mark by matching the waveform around the previous one.
    const { x, mask } = this, r = Math.ceil(P * .1), half = P * .5, step = Math.max(2, Math.round(P / 60));
    let best = 0, bestV = -Infinity;
    for (let d = -r; d <= r; d++) {
      let v = 0;
      for (let j = -half; j < half; j += step) v += x[from + Math.round(j) & mask] * x[from + Math.round(P + j) + d & mask];
      if (v > bestV) { bestV = v; best = d; }
    }
    return from + Math.round(P) + best;
  }

  _grain(ta, ts, half, rate) {
    const { x, acc, nrm, mask } = this;
    for (let n = Math.ceil(ts - half); n <= ts + half; n++) {
      if (n < 0) continue;
      const u = n - ts, win = .5 + .5 * Math.cos(Math.PI * u / half), p = ta + u * rate, i = Math.floor(p), f = p - i;
      const a = x[i - 1 & mask], b = x[i & mask], c = x[i + 1 & mask], d = x[i + 2 & mask];
      const y = f ? b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a))) : b;
      acc[n & mask] += y * win;
      nrm[n & mask] += win;
    }
  }

  _synth() {
    const limit = this.w - this.margin;
    while (this.ts < limit) {
      const f = this._pitch(this.ts), { ratio, formant } = this.control(f, this.ts);
      if (!f) {
        this.voiced = false;
        this.ta = Math.round(this.ts);
        this.ts = this.ta;
        const P = this.sr * UNVOICED;
        this._grain(this.ta, this.ts, P, 1);
        this.ts += P;
        continue;
      }
      const P = this.sr / f;
      if (!this.voiced) { this.ta = Math.round(this.ts); this.voiced = true; }
      while (this.ta + P * .5 < this.ts) this.ta = this._align(this.ta, P);
      // Unshifted passages settle back onto the original timing, so they pass through untouched.
      if (Math.abs(ratio - 1) < 5e-4) this.ts += Math.abs(this.ta - this.ts) < P * .15 ? this.ta - this.ts : (this.ta - this.ts) * .3;
      this._grain(this.ta, this.ts, Math.min(this.maxHalf, P / formant), formant);
      this.ts += P / ratio;
    }
  }

  process(input, output, length) {
    const { N, x, acc, nrm } = this;
    for (let i = 0; i < length; i++) {
      x[this.w % N] = input[i];
      this.w++;
      if (++this.since === this.hop) {
        this.since = 0;
        if (this.yin) {
          const from = this.w - this.yin.size;
          this.hist.push([this.w - (this.yin.size >> 1), from < 0 ? 0 : this.yin.detect(k => x[(from + k) % N])]);
          if (this.hist.length > 16) this.hist.shift();
        }
        this._synth();
      }
      const t = this.w - 1 - this.latency;
      if (t < 0) { output[i] = 0; continue; }
      const k = t % N;
      output[i] = acc[k] / Math.max(.5, nrm[k]);
      acc[k] = nrm[k] = 0;
    }
  }
}

function runPsola(data, sr, curve, control, progress) {
  const { hop, f0 } = curve;
  const p = new Psola(sr, { control, pitchAt: t => f0[Math.min(f0.length - 1, Math.round(t / hop))] ?? 0 });
  const total = data.length + p.latency, out = new Float32Array(data.length), a = new Float32Array(4096), b = new Float32Array(4096);
  for (let at = 0; at < total; at += 4096) {
    a.fill(0);
    if (at < data.length) a.set(data.subarray(at, at + 4096));
    p.process(a, b, 4096);
    for (let i = 0; i < 4096; i++) { const t = at + i - p.latency; if (t >= 0 && t < out.length) out[t] = b[i]; }
    if (progress && at % (4096 * 16) === 0) progress(Math.min(1, at / total));
  }
  return out;
}

/** Semitone distance from `p` to the closest pitch whose class is allowed (12 booleans). */
export function toScale(p, allowed) {
  let best = 0, dist = Infinity;
  for (let k = Math.floor(p) - 6; k <= p + 7; k++) {
    if (!allowed[(k % 12 + 12) % 12]) continue;
    if (Math.abs(k - p) < dist) { dist = Math.abs(k - p); best = k - p; }
  }
  return dist === Infinity ? 0 : best;
}

/** Renders edited notes. Each note has `shift` (semitones); `flatten` (0..1) removes drift and vibrato. */
export function renderNotes(data, sr, curve, notes, { flatten = 0 } = {}, progress) {
  const { hop, f0 } = curve, n = f0.length, want = new Float32Array(n);
  for (const k of notes) {
    for (let i = Math.max(0, Math.round(k.s * sr / hop)); i < Math.min(n, k.e * sr / hop); i++) {
      if (f0[i]) want[i] = k.shift - (midi(f0[i]) - k.p) * flatten;
    }
  }
  // Short glide between neighbouring notes, so edits do not click.
  const r = Math.max(1, Math.round(.012 * sr / hop)), smooth = want.map((_, i) => {
    let s = 0, c = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) if (f0[j]) { s += want[j]; c++; }
    return c ? s / c : 0;
  });
  const ctl = { ratio: 1, formant: 1 };
  return runPsola(data, sr, curve, (f, t) => { ctl.ratio = 2 ** (smooth[Math.min(n - 1, Math.round(t / hop))] / 12); return ctl; }, progress);
}

/** One harmony part. `steps` moves along the scale; `semis` is a fixed distance. */
export function renderHarmony(data, sr, curve, notes, { steps = 0, semis = 0, detune = 0, formant = 1 }, allowed, progress) {
  const scale = allowed.flatMap((on, i) => on ? [i] : []);
  const moved = notes.map(k => {
    if (!steps || !scale.length) return { ...k, shift: semis + detune };
    const near = Math.round(k.p + toScale(k.p, allowed)), pc = (near % 12 + 12) % 12;
    const idx = scale.indexOf(pc) + steps, oct = Math.floor(idx / scale.length);
    const target = near - pc + scale[((idx % scale.length) + scale.length) % scale.length] + 12 * oct;
    return { ...k, shift: target - near + detune };
  });
  const { hop, f0 } = curve, n = f0.length, want = new Float32Array(n);
  for (const k of moved) for (let i = Math.round(k.s * sr / hop); i < Math.min(n, k.e * sr / hop); i++) want[i] = k.shift;
  let last = moved[0]?.shift ?? 0;
  for (let i = 0; i < n; i++) if (want[i]) last = want[i]; else want[i] = last;
  const ctl = { ratio: 1, formant };
  return runPsola(data, sr, curve, (f, t) => { ctl.ratio = 2 ** (want[Math.min(n - 1, Math.round(t / hop))] / 12); return ctl; }, progress);
}
