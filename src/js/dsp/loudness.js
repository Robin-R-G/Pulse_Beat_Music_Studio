// Loudness (ITU-R BS.1770 gated LUFS), true peak, stereo width and tonal balance.

import { FFT, hann } from './fft.js';

/** K-weighting filter coefficients for any sample rate: [b0, b1, b2, a1, a2] twice. */
export function kWeighting(sr) {
  const shelf = (() => {
    const K = Math.tan(Math.PI * 1681.974450955533 / sr), Q = .7071752369554196;
    const Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** .4996667741545416, a0 = 1 + K / Q + K * K;
    return [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
  })();
  const K = Math.tan(Math.PI * 38.13547087602444 / sr), Q = .5003270373238773, a0 = 1 + K / Q + K * K;
  return [shelf, [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]];
}

/** Stateful K-weighting for one channel. */
export class KFilter {
  constructor(sr) { this.c = kWeighting(sr); this.z = [0, 0, 0, 0]; }
  step(x) {
    const { c: [a, b], z } = this;
    const y = a[0] * x + z[0];
    z[0] = a[1] * x - a[3] * y + z[1];
    z[1] = a[2] * x - a[4] * y;
    const w = b[0] * y + z[2];
    z[2] = b[1] * y - b[3] * w + z[3];
    z[3] = b[2] * y - b[4] * w;
    return w;
  }
}

export const lufs = power => power > 0 ? -.691 + 10 * Math.log10(power) : -Infinity;

/** K-weighted power for every tenth of a second. A mono recording counts as playing from both speakers, as it does in the app. */
function tenths(channels, sr) {
  const step = Math.round(sr * .1), n = Math.floor(channels[0].length / step), part = new Float64Array(n);
  for (const d of channels) {
    const k = new KFilter(sr);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = i * step; j < (i + 1) * step; j++) { const y = k.step(d[j]); s += y * y; }
      part[i] += s / step * (channels.length === 1 ? 2 : 1);
    }
  }
  return part;
}

const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
/** Average power over a sliding window of `size` tenths. */
const windows = (part, size) => {
  if (!part.length) return [];
  if (part.length < size) return [mean([...part])];
  return Array.from({ length: part.length - size + 1 }, (_, i) => { let s = 0; for (let k = 0; k < size; k++) s += part[i + k]; return s / size; });
};

/** Integrated loudness in LUFS. */
export const integratedLoudness = (channels, sr) => integrated(tenths(channels, sr));

function integrated(part) {
  const blocks = windows(part, 4);
  const loud = blocks.filter(p => lufs(p) > -70);
  if (!loud.length) return -Infinity;
  const gate = lufs(mean(loud)) - 10;
  return lufs(mean(loud.filter(p => lufs(p) > gate)));
}

/** How far quiet and loud passages are apart, in LU (EBU Tech 3342). Needs at least 10 seconds to mean anything. */
function loudnessRange(part) {
  if (part.length < 100) return null;
  const all = windows(part, 30).filter(p => lufs(p) > -70);
  if (!all.length) return null;
  const gate = lufs(mean(all)) - 20, v = all.map(lufs).filter(x => x > gate).sort((a, b) => a - b), at = q => v[Math.round((v.length - 1) * q)];
  return at(.95) - at(.1);
}

/** Peak between samples, estimated with 4x windowed-sinc interpolation around loud samples. */
export function truePeak(channels) {
  let peak = 0;
  for (const d of channels) for (const v of d) { const a = Math.abs(v); if (a > peak) peak = a; }
  const near = peak * .7, taps = 12;
  const phases = [.25, .5, .75].map(f => Float64Array.from({ length: taps * 2 }, (_, i) => {
    const x = i - taps + 1 - f;
    return Math.sin(Math.PI * x) / (Math.PI * x) * (.5 + .5 * Math.cos(Math.PI * x / taps));
  }));
  for (const d of channels) {
    for (let i = taps; i < d.length - taps; i++) {
      if (Math.abs(d[i]) < near) continue;
      for (const c of phases) {
        let s = 0;
        for (let k = 0; k < c.length; k++) s += c[k] * d[i + k - taps + 1];
        if (Math.abs(s) > peak) peak = Math.abs(s);
      }
    }
  }
  return 20 * Math.log10(peak + 1e-9);
}

export const BANDS = Array.from({ length: 28 }, (_, i) => 31.5 * 2 ** (i / 3)); // third octaves, 31 Hz to 16 kHz

/** Average level in dB per third-octave band, ignoring near-silent moments. */
export function tonalBalance(channels, sr) {
  const size = 8192, fft = new FFT(size), win = hann(size), half = size / 2;
  const n = channels[0].length, hop = Math.max(size / 2, Math.floor(n / 1500));
  const power = new Float64Array(half + 1), re = new Float64Array(size), im = new Float64Array(size);
  let used = 0;
  for (let at = 0; at === 0 || at + size <= n; at += hop) {
    let e = 0;
    for (let i = 0; i < size; i++) {
      const a = channels[0][at + i] ?? 0, b = (channels[1] ?? channels[0])[at + i] ?? 0;
      re[i] = a * win[i]; im[i] = b * win[i];
      e += a * a + b * b;
    }
    if (e / size < 1e-7) continue;
    fft.forward(re, im); // two real channels at once; |X|² of both adds up over mirrored bins
    for (let k = 1; k < half; k++) power[k] += re[k] ** 2 + im[k] ** 2 + re[size - k] ** 2 + im[size - k] ** 2;
    used++;
  }
  return BANDS.map(f => {
    const a = Math.max(1, Math.floor(f * 2 ** (-1 / 6) * size / sr)), b = Math.min(half - 1, Math.max(a, Math.ceil(f * 2 ** (1 / 6) * size / sr) - 1));
    let s = 0;
    for (let k = a; k <= b; k++) s += power[k];
    return used ? 10 * Math.log10(s / used / size + 1e-12) : -120;
  });
}

/** Side level relative to mid: 0 = mono, about 1 = very wide. */
export function stereoWidth(channels) {
  if (channels.length < 2) return 0;
  let m = 0, s = 0;
  const [l, r] = channels;
  for (let i = 0; i < l.length; i++) { m += (l[i] + r[i]) ** 2; s += (l[i] - r[i]) ** 2; }
  return m ? Math.sqrt(s / m) : 0;
}

export function measure(channels, sr) {
  const part = tenths(channels, sr), short = windows(part, 30).map(lufs), every = Math.max(1, Math.ceil(short.length / 300));
  return {
    lufs: integrated(part), peak: truePeak(channels), width: stereoWidth(channels), bands: tonalBalance(channels, sr),
    max: short.reduce((a, b) => Math.max(a, b), -Infinity), range: loudnessRange(part),
    /** Loudness over the song: the average of three seconds, up to 300 points. */
    curve: short.filter((_, i) => i % every === 0).map(v => Math.max(-70, v)), seconds: channels[0].length / sr,
  };
}

/**
 * The numbers in plain words: [title, value, meaning]. Describes only what was measured. It does not
 * judge quality or promise anything about streaming services.
 */
export function explain(m) {
  const f = v => v.toFixed(1);
  if (!Number.isFinite(m.lufs)) return [['Loudness', 'Silent', 'There is no sound to measure.']];
  const L = m.lufs, crest = m.peak - L;
  return [
    ['Loudness', `${f(L)} LUFS`, L > -9 ? 'Very loud from start to end, with little room left for louder moments.' : L > -13 ? 'Loud.' : L > -18 ? 'Medium level, with room to spare.' : 'Quiet. You can raise it a lot before it gets dense.'],
    ['Loudest 3 seconds', `${f(m.max)} LUFS`, m.max - L < 2 ? 'Close to the average: the level stays even.' : 'Clearly above the average: some parts stand out.'],
    ['True peak', `${f(m.peak)} dB`, m.peak > 0 ? 'Over the maximum of 0 dB. It can distort on playback or when saved.' : m.peak > -1 ? 'Just under the maximum. Compressed files can push it slightly over.' : 'Below the maximum, with a safety margin.'],
    ['Peak above average', `${f(crest)} dB`, crest < 9 ? 'Dense: hits barely rise above the rest.' : crest < 15 ? 'Hits stand out and the body stays full.' : 'Very open: strong hits over a quieter body.'],
    ...(m.range == null ? [] : [['Quiet to loud', `${f(m.range)} LU`, m.range < 4 ? 'Little change between sections.' : m.range < 10 ? 'Noticeable change between sections.' : 'Big contrast between quiet and loud sections.']]),
    ['Stereo width', `${Math.round(m.width * 100)}%`, m.width < .05 ? 'Practically mono.' : m.width < .5 ? 'Focused in the middle, with some width.' : m.width < 1 ? 'Wide.' : 'Extremely wide. Check it on a phone speaker, where the sides can vanish.'],
  ];
}

export const bandLevel = (bands, lo, hi) => {
  const v = bands.filter((_, i) => BANDS[i] >= lo && BANDS[i] <= hi);
  return v.reduce((a, b) => a + b, 0) / v.length;
};

/** Mastering settings that move `mix` towards `reference`. Both come from measure(). */
export function matchReference(mix, reference) {
  const d = (lo, hi) => bandLevel(reference.bands, lo, hi) - bandLevel(mix.bands, lo, hi);
  const all = d(40, 14000), clamp = (v, m) => Math.round(Math.max(-m, Math.min(m, v)) * 4) / 4;
  return {
    low: clamp((d(40, 130) - all) * .8, 6), mid: clamp((d(400, 2500) - all) * .8, 4), high: clamp((d(6000, 14000) - all) * .8, 6),
    width: mix.width > .02 && reference.width > .02 ? Math.round(Math.max(.7, Math.min(1.5, (reference.width / mix.width) ** .5)) * 20) / 20 : 1,
    gain: clamp(reference.lufs - mix.lufs, 12),
  };
}
