// Turns recordings into notes. Melody mode follows one voice; chord mode looks for several at once.

import { FFT, hann } from './fft.js';
import { trackPitch, segmentNotes } from './pitch.js';

const toMono = ch => ch.length === 1 ? ch[0] : ch[0].map((v, i) => (v + ch[1][i]) / 2);
const velocity = (v, loud) => Math.round(Math.max(.25, Math.min(1, .95 + .5 * Math.log10((v + 1e-6) / (loud + 1e-6)))) * 100) / 100;

export function transcribeMelody(channels, sr, { sensitivity = .5 } = {}, progress) {
  const data = toMono(channels), curve = trackPitch(data, sr, progress);
  let loud = 0;
  for (const v of curve.rms) loud = Math.max(loud, v);
  const gate = loud * 10 ** (-(18 + sensitivity * 26) / 20);
  curve.f0 = curve.f0.map((f, i) => curve.rms[i] < gate ? 0 : f);
  return segmentNotes(curve, { splitAttacks: true, minLen: .09 - sensitivity * .05 })
    .map(n => ({ p: Math.round(n.p), s: n.s, e: n.e, v: velocity(n.v, loud) }));
}

export function transcribeChords(channels, sr, { sensitivity = .5 } = {}, progress) {
  const data = toMono(channels), size = sr > 60000 ? 16384 : 8192, hop = Math.round(sr * .02), fft = new FFT(size), win = hann(size);
  const LO = 33, HI = 96, span = HI - LO + 1, frames = Math.ceil(data.length / hop), active = new Float32Array(frames * span);
  const re = new Float64Array(size), im = new Float64Array(size), half = size / 2;
  const levels = new Float32Array(frames);
  let top = 0;
  for (let f = 0; f < frames; f++) {
    const at = f * hop - half;
    for (let i = 0; i < size; i++) { re[i] = (data[at + i] ?? 0) * win[i]; im[i] = 0; }
    fft.forward(re, im);
    const mag = re.subarray(0, half);
    for (let k = 0; k < half; k++) mag[k] = Math.hypot(re[k], im[k]);
    const peaks = [];
    for (let k = 3; k < Math.min(half - 1, 6000 * size / sr); k++) {
      if (mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const a = Math.log(mag[k - 1] + 1e-9), b = Math.log(mag[k] + 1e-9), c = Math.log(mag[k + 1] + 1e-9);
      peaks.push({ p: 69 + 12 * Math.log2((k + .5 * (a - c) / (a - 2 * b + c)) * sr / size / 440), a: mag[k] });
    }
    const max = peaks.reduce((m, q) => Math.max(m, q.a), 0);
    levels[f] = max;
    top = Math.max(top, max);
    const strong = peaks.filter(q => q.a > max * .02);
    const take = (pitch, h) => {
      const want = pitch + 12 * Math.log2(h);
      let best = null;
      for (const q of strong) if (Math.abs(q.p - want) < .45 && (!best || q.a > best.a)) best = q;
      return best;
    };
    for (let voice = 0, first = 0; voice < 6; voice++) {
      let bestP = 0, bestS = 0;
      for (let p = LO; p <= HI; p++) {
        const root = take(p, 1);
        if (!root || root.a < max * .05) continue;
        let s = root.a;
        for (let h = 2; h <= 6; h++) s += Math.min(root.a * 1.5, take(p, h)?.a ?? 0) * .7 ** (h - 1);
        if (s > bestS) { bestS = s; bestP = p; }
      }
      if (!bestP || bestS < first * (.34 - sensitivity * .22)) break;
      first ||= bestS;
      active[f * span + bestP - LO] = bestS;
      // Take this note's overtones out before looking for the next one.
      const root = take(bestP, 1).a;
      for (let h = 1; h <= 8; h++) { const q = take(bestP, h); if (q) q.a = h === 1 ? 0 : Math.max(0, q.a - root * .75 ** (h - 1)); }
    }
    if (progress && f % 100 === 0) progress(f / frames);
  }
  const gate = top * 10 ** (-(22 + sensitivity * 20) / 20), notes = [];
  for (let p = 0; p < span; p++) {
    let start = -1, gap = 0, peak = 0;
    for (let f = 0; f <= frames; f++) {
      const v = f < frames && levels[f] > gate ? active[f * span + p] : 0;
      if (v > 0) {
        if (start < 0) { start = f; peak = 0; }
        // A clear jump in level is the same note played again.
        else if (f - start > 5 && v > 1.8 * (active[(f - 3) * span + p] || v)) { notes.push({ p: p + LO, s: start * hop / sr, e: f * hop / sr, v: peak }); start = f; peak = 0; }
        peak = Math.max(peak, v);
        gap = 0;
      } else if (start >= 0 && (++gap > 3 || f === frames)) {
        const end = f - gap + 1;
        if ((end - start) * hop / sr > .1) notes.push({ p: p + LO, s: start * hop / sr, e: end * hop / sr, v: peak });
        start = -1; gap = 0;
      }
    }
  }
  const loud = notes.reduce((m, n) => Math.max(m, n.v), 0);
  return notes.map(n => ({ ...n, v: velocity(n.v, loud) })).sort((a, b) => a.s - b.s || a.p - b.p);
}

/** Finds hits and sorts them into kick (0), snare (1) and closed hat (3) lanes. */
export function transcribeDrums(channels, sr, { sensitivity = .5 } = {}, progress) {
  const data = toMono(channels), size = 1024, hop = 256, fft = new FFT(size), win = hann(size), half = size / 2;
  const frames = Math.ceil(data.length / hop), bin = sr / size;
  const ranges = [[30, 130], [180, 2200], [6000, 15000], [2200, 6000]].map(([a, b]) => [Math.max(1, Math.round(a / bin)), Math.min(half - 1, Math.round(b / bin))]);
  const env = ranges.map(() => new Float32Array(frames)), re = new Float64Array(size), im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < size; i++) { re[i] = (data[f * hop - half + i] ?? 0) * win[i]; im[i] = 0; }
    fft.forward(re, im);
    ranges.forEach(([a, b], r) => { let s = 0; for (let k = a; k <= b; k++) s += re[k] ** 2 + im[k] ** 2; env[r][f] = Math.sqrt(s); });
    if (progress && f % 1000 === 0) progress(f / frames);
  }
  const back = Math.round(.02 * sr / hop), gap = Math.round(.07 * sr / hop), notes = [];
  const loud = env.map(e => e.reduce((m, v) => Math.max(m, v), 0)), need = .34 - sensitivity * .24;
  const flux = env.map(e => e.map((v, f) => Math.max(0, v - (e[f - back] ?? 0))));
  // A snare keeps rattling 40 ms after it lands. The click of a kick does not.
  const late = Math.round(.04 * sr / hop), boom = Math.round(.1 * sr / hop);
  const rattles = f => env[3][Math.min(frames - 1, f + late)] >= env[1][f] * .12;
  const clicks = []; // kicks found by their click
  const add = (lane, top, level) => notes.push({ p: lane, s: Math.max(0, (top - back * .6) * hop / sr), e: 0, v: level });
  for (const [r, lane] of [[1, 1], [0, 0], [2, 3]]) {
    for (let f = 0, last = -gap; f < frames; f++) {
      if (flux[r][f] < loud[r] * need || f - last < gap) continue;
      let top = f;
      for (let k = f; k < Math.min(frames, f + back * 2); k++) if (flux[r][k] > flux[r][top]) top = k;
      last = top;
      const at = k => Math.max(...flux[k].subarray(Math.max(0, top - 3), top + 4));
      if (r === 1) {
        if (at(1) < at(0) * .35) continue;
        // A click without rattle and with low end behind it is a kick. This also times long kicks
        // correctly, whose low end builds up late or hides under the tail of the one before.
        const low = env[0].subarray(top, top + boom).reduce((m, v) => Math.max(m, v), 0);
        if (!rattles(top) && low > loud[0] * .4) { clicks.push(top); add(0, top, velocity(low, loud[0])); continue; }
      }
      if (r === 0 && (at(0) < at(1) * .25 || clicks.some(c => top >= c - back && top < c + boom * 2))) continue;
      // Hits too weak next to a snare are the snare's own highs.
      if (r === 2 && rattles(top) && at(1) > at(2) * 2.5 && at(1) > loud[1] * .4) continue;
      add(lane, top, velocity(env[r][top], loud[r]));
    }
  }
  return notes.sort((a, b) => a.s - b.s);
}
