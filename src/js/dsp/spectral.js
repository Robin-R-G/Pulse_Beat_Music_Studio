// Noise and echo reduction, tonal balancing, and a basic four-way stem splitter.

import { FFT, hann, runStft } from './fft.js';

const SIZE = 2048;

const mean = chans => chans.length === 1 ? chans[0] : chans[0].map((v, i) => (v + chans[1][i]) / 2);

/** Power spectra of `data`: frames * (size / 2 + 1) values. */
function spectrogram(data, size, hop, magnitude = false) {
  const fft = new FFT(size), win = hann(size), bins = size / 2 + 1;
  // Frames line up with the ones runStft() produces: frame i ends at sample (i + 1) * hop.
  const frames = Math.ceil((data.length + size) / hop), out = new Float32Array(frames * bins);
  const re = new Float64Array(size), im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    const at = (f + 1) * hop - size;
    for (let i = 0; i < size; i++) { re[i] = (data[at + i] ?? 0) * win[i]; im[i] = 0; }
    fft.forward(re, im);
    for (let k = 0; k < bins; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      out[f * bins + k] = magnitude ? Math.sqrt(p) : p;
    }
  }
  return { data: out, frames, bins };
}

/** Average noise power per bin, learned from the quietest moments of the recording. */
export function estimateNoise(data) {
  const { data: p, frames, bins } = spectrogram(data, SIZE, Math.max(SIZE / 4, Math.ceil(data.length / 2500)));
  const energy = [];
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let k = 2; k < bins; k++) e += p[f * bins + k];
    if (e > 1e-9) energy.push([e, f]);
  }
  energy.sort((a, b) => a[0] - b[0]);
  const noise = new Float32Array(bins);
  // The first few frames only partly overlap the recording, so they read too quiet.
  const usable = energy.slice(Math.min(6, energy.length >> 2)), quiet = usable.slice(0, Math.max(1, Math.ceil(usable.length * .1)));
  for (const [, f] of quiet) for (let k = 0; k < bins; k++) noise[k] += p[f * bins + k] / quiet.length;
  // A steady tone with no pauses must not be mistaken for noise: cap by a low percentile.
  const col = new Float32Array(usable.length);
  for (let k = 0; k < bins; k++) {
    usable.forEach(([, f], i) => { col[i] = p[f * bins + k]; });
    col.sort();
    noise[k] = Math.min(noise[k], col[Math.floor(col.length * .25)] * 6);
  }
  const floorDb = usable.length ? 10 * Math.log10(quiet.reduce((s, [e]) => s + e, 0) / quiet.length / (usable.reduce((s, [e]) => s + e, 0) / usable.length)) : 0;
  return { noise, floorDb };
}

/** Frame processor that removes steady noise. `amount` is 0..1. */
function noiseReducer(noise, amount) {
  const bins = noise.length, floor = 10 ** (-(4 + amount * 26) / 20), over = 1 + amount * 1.5;
  const prevG = new Float32Array(bins).fill(1), prevPost = new Float32Array(bins).fill(1);
  return (chans) => {
    for (let k = 0; k < bins; k++) {
      let p = 0;
      for (const c of chans) p += c.re[k] ** 2 + c.im[k] ** 2;
      // The analysis window of runStft is the square root of a Hann window, which passes 4/3 more noise power.
      const post = p / chans.length / (noise[k] * over * 4 / 3 + 1e-12);
      const prio = .96 * prevG[k] ** 2 * prevPost[k] + .04 * Math.max(0, post - 1);
      const g = Math.max(floor, prio / (1 + prio));
      prevG[k] = g; prevPost[k] = Math.min(post, 1e6);
      for (const c of chans) { c.re[k] *= g; c.im[k] *= g; }
    }
  };
}

/** Frame processor that turns down the decaying tail of room echo. Also used live, in the effects rack. */
export class EchoReducer {
  constructor(size, sr) {
    this.bins = size / 2 + 1;
    const hop = size / 4;
    this.lag = Math.max(1, Math.round(.05 * sr / hop));
    this.smooth = new Float32Array(this.bins);
    this.past = Array.from({ length: this.lag }, () => new Float32Array(this.bins));
    this.gain = new Float32Array(this.bins).fill(1);
    this.decay = 10 ** (-6 * (hop / sr) / .9); // assumes a tail of about 0.9 s
    this.lagDecay = this.decay ** this.lag;
    this.i = 0;
  }
  frame(chans, amount) {
    const { bins, smooth, gain, decay } = this, past = this.past[this.i];
    const floor = 1 - .92 * amount, strength = amount * .95;
    for (let k = 0; k < bins; k++) {
      let p = 0;
      for (const c of chans) p += c.re[k] ** 2 + c.im[k] ** 2;
      p /= chans.length;
      const late = past[k] * this.lagDecay;
      past[k] = smooth[k] = Math.max(p, smooth[k] * decay);
      const g = Math.max(floor, Math.sqrt(Math.max(0, 1 - strength * late / (p + 1e-12))));
      gain[k] += (g - gain[k]) * (g > gain[k] ? .8 : .45);
    }
    for (let k = 0; k < bins; k++) {
      const g = k && k < bins - 1 ? .25 * gain[k - 1] + .5 * gain[k] + .25 * gain[k + 1] : gain[k];
      for (const c of chans) { c.re[k] *= g; c.im[k] *= g; }
    }
    this.i = (this.i + 1) % this.lag;
  }
}

// A typical close-miked voice, in dB relative to its 500 Hz region.
const VOICE = [[60, -22], [120, -6], [250, 0], [500, 0], [1000, -5], [2000, -10], [4000, -14], [8000, -21], [14000, -30]];
const voiceAt = f => {
  if (f <= VOICE[0][0]) return VOICE[0][1];
  for (let i = 1; i < VOICE.length; i++) {
    const [f1, a] = VOICE[i - 1], [f2, b] = VOICE[i];
    if (f <= f2) return a + (b - a) * Math.log(f / f1) / Math.log(f2 / f1);
  }
  return VOICE[VOICE.length - 1][1];
};

/** Broad EQ curve (one gain per bin) that moves a voice towards an even tonal balance. */
export function toneCurve(data, sr, amount) {
  const { data: p, frames, bins } = spectrogram(data, SIZE, Math.max(SIZE / 4, Math.ceil(data.length / 1500)));
  const avg = new Float64Array(bins);
  for (let f = 0; f < frames; f++) for (let k = 0; k < bins; k++) avg[k] += p[f * bins + k];
  const centres = VOICE.map(([f]) => f).slice(1, -1), width = sr / SIZE;
  const diffs = centres.map(f => {
    let s = 0, n = 0;
    for (let k = Math.max(1, Math.round(f / 1.5 / width)); k <= Math.min(bins - 1, f * 1.5 / width); k++) { s += avg[k]; n++; }
    return voiceAt(f) - 10 * Math.log10(s / Math.max(1, n) + 1e-12);
  });
  const middle = [...diffs].sort((a, b) => a - b)[diffs.length >> 1];
  const gains = diffs.map(d => Math.max(-7, Math.min(7, (d - middle) * .7)) * amount);
  return Float32Array.from({ length: bins }, (_, k) => {
    const f = Math.max(1, k * width);
    if (f <= centres[0]) return 10 ** (gains[0] / 20);
    for (let i = 1; i < centres.length; i++) {
      if (f <= centres[i]) {
        const t = Math.log(f / centres[i - 1]) / Math.log(centres[i] / centres[i - 1]);
        return 10 ** ((gains[i - 1] + (gains[i] - gains[i - 1]) * t) / 20);
      }
    }
    return 10 ** (gains[gains.length - 1] / 20);
  });
}

/** Vocal cleanup. Each control is 0..1; 0 leaves that part untouched. */
export function cleanup(channels, sr, { noise = 0, echo = 0, tone = 0 }, progress) {
  const mono = mean(channels), steps = [];
  if (noise) steps.push(noiseReducer(estimateNoise(mono).noise, noise));
  if (echo) { const r = new EchoReducer(SIZE, sr); steps.push(c => r.frame(c, echo)); }
  if (tone) {
    const curve = toneCurve(mono, sr, tone);
    steps.push(chans => { for (const c of chans) for (let k = 0; k < curve.length; k++) { c.re[k] *= curve[k]; c.im[k] *= curve[k]; } });
  }
  if (!steps.length) return channels.map(c => c.slice());
  return runStft(channels, SIZE, c => { for (const s of steps) s(c); }, progress);
}

// ── Stem separation ──────────────────────────────────────────────────

/** Running median of `n` (odd) values along a strided line, edges repeated. */
function medianLine(src, at, stride, count, n, dst) {
  const half = n >> 1, sorted = new Float32Array(n);
  const get = i => src[at + stride * Math.max(0, Math.min(count - 1, i))];
  for (let i = 0; i < n; i++) sorted[i] = get(i - half);
  sorted.sort();
  dst[0] = sorted[half];
  for (let i = 1; i < count; i++) {
    const out = get(i - 1 - half), inn = get(i + half);
    if (out !== inn) {
      let j = 0;
      while (sorted[j] !== out) j++;
      if (inn > out) while (j < n - 1 && sorted[j + 1] < inn) { sorted[j] = sorted[j + 1]; j++; }
      else while (j > 0 && sorted[j - 1] > inn) { sorted[j] = sorted[j - 1]; j--; }
      sorted[j] = inn;
    }
    dst[i] = sorted[half];
  }
}

/** Extracts the part of the sound that stays steady in pitch (horizontal lines in the spectrogram). */
function steadyPart(channels, size, timeSpan, freqSpan, progress) {
  const { data: mag, frames, bins } = spectrogram(mean(channels), size, size / 4, true);
  const mask = new Float32Array(mag.length), line = new Float32Array(Math.max(frames, bins));
  for (let k = 0; k < bins; k++) {
    medianLine(mag, k, bins, frames, timeSpan, line);
    for (let f = 0; f < frames; f++) mask[f * bins + k] = line[f] * line[f];
  }
  progress(.4);
  for (let f = 0; f < frames; f++) {
    medianLine(mag, f * bins, 1, bins, freqSpan, line);
    for (let k = 0; k < bins; k++) { const h = mask[f * bins + k]; mask[f * bins + k] = h / (h + line[k] * line[k] + 1e-12); }
  }
  progress(.7);
  return runStft(channels, size, (chans, f) => {
    if (f >= frames) return;
    for (const c of chans) for (let k = 0; k < bins; k++) { const g = mask[f * bins + k]; c.re[k] *= g; c.im[k] *= g; }
  }, p => progress(.7 + p * .3));
}

const minus = (a, b) => a.map((c, i) => c.map((v, j) => v - b[i][j]));
const plus = (a, b) => a.map((c, i) => c.map((v, j) => v + b[i][j]));
const ramp = (f, lo, hi) => Math.max(0, Math.min(1, (f - lo) / (hi - lo)));

/**
 * Splits a mix without a trained model, using how sounds behave: drums are short, bass is low,
 * instruments hold steady pitches, and lead vocals glide and usually sit in the centre.
 * The four stems always add up to the original recording.
 */
export function separate(channels, sr, progress = () => {}) {
  const steady = steadyPart(channels, 8192, 11, 17, p => progress(p * .4));
  const rest = minus(channels, steady);
  const tonal = steadyPart(rest, 2048, 11, 17, p => progress(.4 + p * .35));
  const drums = minus(rest, tonal);

  const bin = sr / 4096;
  const lowOf = (src, from) => runStft(src, 4096, chans => {
    for (const c of chans) for (let k = 0; k <= 2048; k++) { const g = 1 - ramp(k * bin, 170, 260); c.re[k] *= g; c.im[k] *= g; }
  }, p => progress(from + p * .08));
  const lowA = lowOf(steady, .75), lowB = lowOf(tonal, .83);
  const bass = plus(lowA, lowB);
  let other = minus(steady, lowA), vocals = minus(tonal, lowB);

  if (channels.length === 2) {
    const centre = runStft(vocals, 4096, ([l, r]) => {
      for (let k = 0; k <= 2048; k++) {
        const s = Math.hypot(l.re[k] - r.re[k], l.im[k] - r.im[k]), m = Math.hypot(l.re[k] + r.re[k], l.im[k] + r.im[k]);
        const g = 1 - ramp(s / (m + 1e-9), .15, .6);
        l.re[k] *= g; l.im[k] *= g; r.re[k] *= g; r.im[k] *= g;
      }
    }, p => progress(.91 + p * .08));
    other = plus(other, minus(vocals, centre));
    vocals = centre;
  }
  progress(1);
  return { vocals, drums, bass, other };
}
