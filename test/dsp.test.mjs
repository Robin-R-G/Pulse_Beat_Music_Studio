import test from 'node:test';
import assert from 'node:assert/strict';
import { runStft } from '../src/js/dsp/fft.js';
import { trackPitch, segmentNotes, renderNotes, renderHarmony, Psola, midi, hz } from '../src/js/dsp/pitch.js';
import { integratedLoudness, truePeak, tonalBalance, matchReference, measure, BANDS } from '../src/js/dsp/loudness.js';
import { cleanup, separate } from '../src/js/dsp/spectral.js';
import { transcribeMelody, transcribeChords, transcribeDrums } from '../src/js/dsp/transcribe.js';

const SR = 44100;
const make = (secs, fn) => Float32Array.from({ length: Math.round(secs * SR) }, (_, i) => fn(i / SR, i));
const rms = (d, a = 0, b = d.length) => { let s = 0; for (let i = a; i < b; i++) s += d[i] ** 2; return Math.sqrt(s / (b - a)); };
let seed = 1;
const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
/** A voice-like tone: pulses through two vowel resonances, with optional vibrato. */
function voice(secs, pitchAt, sr = SR) {
  let ph = 0;
  const out = new Float32Array(Math.round(secs * sr)), z = [0, 0, 0, 0];
  const res = [[700, 90, 0], [1200, 110, 2]].map(([f, bw, i]) => { const r = Math.exp(-Math.PI * bw / sr); return [2 * r * Math.cos(2 * Math.PI * f / sr), -r * r, i]; });
  for (let i = 0; i < out.length; i++) {
    const f = pitchAt(i / sr);
    let x = 0;
    if (f) { ph += f / sr; if (ph >= 1) { ph -= 1; x = 1; } }
    let y = 0;
    for (const [a, b, k] of res) { const v = x + a * z[k] + b * z[k + 1]; z[k + 1] = z[k]; z[k] = v; y += v; }
    out[i] = y * .08;
  }
  return out;
}
const medianPitch = (d, a, b) => { const c = trackPitch(d, SR), v = [...c.f0].filter((f, i) => f && i * c.hop / SR > a && i * c.hop / SR < b).sort((x, y) => x - y); return midi(v[v.length >> 1]); };

test('STFT passes audio through unchanged', () => {
  const x = make(1, t => Math.sin(2 * Math.PI * 440 * t) * .5 + noise() * .1);
  const [y] = runStft([x], 2048, () => {});
  let err = 0;
  for (let i = 0; i < x.length; i++) err = Math.max(err, Math.abs(x[i] - y[i]));
  assert.ok(err < 1e-5, `error ${err}`);
});

test('pitch tracker is accurate within 5 cents from 80 to 800 Hz', () => {
  for (const f of [80, 110, 220, 330, 523, 800]) {
    const got = medianPitch(voice(.6, () => f), .1, .5);
    assert.ok(Math.abs(got - midi(f)) < .05, `${f} Hz read as ${hz(got)}`);
  }
});

test('segmentation finds the sung notes', () => {
  const seq = [57, 60, 64, 62], d = voice(2, t => hz(seq[Math.min(3, Math.floor(t / .5))]));
  const notes = segmentNotes(trackPitch(d, SR));
  assert.deepEqual(notes.map(n => Math.round(n.p)), seq);
});

test('PSOLA is transparent when nothing is shifted', () => {
  const d = voice(1, t => 180 + 10 * Math.sin(t * 30)), c = trackPitch(d, SR);
  const y = renderNotes(d, SR, c, []);
  const diff = d.map((v, i) => v - y[i]);
  assert.ok(rms(diff, 4000, 40000) / rms(d, 4000, 40000) < .08, `residual ${rms(diff, 4000, 40000) / rms(d, 4000, 40000)}`);
});

test('note edits land on the requested pitch, and leave other notes alone', () => {
  const d = voice(1.5, t => t < .75 ? hz(57.4) : hz(62)), c = trackPitch(d, SR), notes = segmentNotes(c);
  assert.equal(notes.length, 2);
  const y = renderNotes(d, SR, c, [{ ...notes[0], shift: 59 - notes[0].p }, { ...notes[1], shift: 0 }]);
  assert.ok(Math.abs(medianPitch(y, .15, .65) - 59) < .08, `${medianPitch(y, .15, .65)}`);
  assert.ok(Math.abs(medianPitch(y, .9, 1.4) - 62) < .08);
  assert.equal(y.length, d.length);
});

test('harmony follows the scale', () => {
  const major = [1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1].map(Boolean); // C major
  const d = voice(1.5, t => hz(t < .75 ? 60 : 62)), c = trackPitch(d, SR), notes = segmentNotes(c);
  const y = renderHarmony(d, SR, c, notes, { steps: 2 }, major);
  assert.ok(Math.abs(medianPitch(y, .15, .65) - 64) < .1, 'C gets E');   // major third
  assert.ok(Math.abs(medianPitch(y, .9, 1.4) - 65) < .1, 'D gets F');    // minor third
});

test('live pitch detection drives the shifter', () => {
  const d = voice(1, () => hz(57.35)), p = new Psola(SR, { control: f => ({ ratio: f ? hz(57) / f : 1, formant: 1 }) });
  const y = new Float32Array(d.length);
  for (let i = 0; i + 128 <= d.length; i += 128) p.process(d.subarray(i, i + 128), y.subarray(i, i + 128), 128);
  assert.ok(Math.abs(medianPitch(y, .2, .9) - 57) < .06, `${medianPitch(y, .2, .9)}`);
});

test('loudness matches the BS.1770 reference tone', () => {
  const tone = make(5, t => Math.sin(2 * Math.PI * 997 * t));
  assert.ok(Math.abs(integratedLoudness([tone, new Float32Array(tone.length)], SR) + 3.01) < .05);
  const quiet = tone.map(v => v * 10 ** (-20 / 20));
  assert.ok(Math.abs(integratedLoudness([quiet, quiet], SR) + 20) < .05);
  const gated = new Float32Array(SR * 15); gated.set(quiet); // silence must not lower the result
  assert.ok(Math.abs(integratedLoudness([gated, gated], SR) + 20) < .3);
});

test('true peak sees between the samples', () => {
  const d = make(.2, (t, i) => Math.sin(2 * Math.PI * SR / 4 * t + Math.PI / 4)); // samples only reach 0.707
  assert.ok(Math.abs(truePeak([d])) < .3, `${truePeak([d])}`);
});

test('reference matching asks for what is missing', () => {
  const base = make(6, () => noise() * .1), dark = new Float32Array(base.length);
  let z = 0;
  base.forEach((v, i) => { z += (v - z) * .25; dark[i] = z; });
  const tips = matchReference(measure([dark], SR), measure([base], SR));
  assert.ok(tips.high > 2 && tips.low < 1 && tips.gain > 0, JSON.stringify(tips));
  const band = tonalBalance([make(2, t => Math.sin(2 * Math.PI * 1000 * t) * .5)], SR);
  assert.equal(BANDS[band.indexOf(Math.max(...band))], 1008);
});

test('cleanup lowers noise and keeps the voice', () => {
  const on = t => (t % 1) > .35, clean = voice(6, t => on(t) ? 180 + 5 * Math.sin(t * 30) : 0), hiss = clean.map(() => noise() * .01);
  const mix = clean.map((v, i) => v + hiss[i]);
  const [y] = cleanup([mix], SR, { noise: .7 });
  const pause = d => rms(d, Math.round(2.1 * SR), Math.round(2.3 * SR)), sung = d => rms(d, Math.round(2.5 * SR), Math.round(2.9 * SR));
  const noiseDrop = 20 * Math.log10(pause(mix) / pause(y)), voiceDrop = 20 * Math.log10(sung(mix) / sung(y));
  console.log(`  noise -${noiseDrop.toFixed(1)} dB, voice ${(-voiceDrop).toFixed(2)} dB`);
  assert.ok(noiseDrop > 12 && Math.abs(voiceDrop) < 1);
});

test('cleanup lowers room echo', () => {
  const dry = voice(4, t => (t % 1) < .35 ? 170 : 0), wet = dry.slice(), ir = make(.8, t => t < .03 ? 0 : noise() * .05 * Math.exp(-t * 7.6));
  for (let i = 0; i < dry.length; i++) if (Math.abs(dry[i]) > 1e-5) for (let k = 0; k < ir.length; k += 3) wet[i + k] += dry[i] * ir[k] * 1.7;
  const [y] = cleanup([wet], SR, { echo: .8 });
  const tail = d => rms(d, Math.round(1.5 * SR), Math.round(1.9 * SR)), sung = d => rms(d, Math.round(1.05 * SR), Math.round(1.3 * SR));
  const tailDrop = 20 * Math.log10(tail(wet) / tail(y)), voiceDrop = 20 * Math.log10(sung(wet) / sung(y));
  console.log(`  tail -${tailDrop.toFixed(1)} dB, voice -${voiceDrop.toFixed(1)} dB`);
  assert.ok(tailDrop > 6 && voiceDrop < 3);
});

test('stems add up to the original and land mostly in the right place', () => {
  const n = 5;
  const vox = voice(n, t => hz(64 + (t % 2 > 1 ? 3 : 0) + .6 * Math.sin(t * 36))).map(v => v * .45);
  const bass = make(n, t => .25 * Math.sin(2 * Math.PI * 55 * t));
  const keys = make(n, t => [261.6, 329.6, 392].reduce((s, f) => s + .05 * Math.sin(2 * Math.PI * f * t) + .02 * Math.sin(4 * Math.PI * f * t), 0));
  const hits = make(n, t => noise() * .5 * Math.exp(-(t % .5) / .02));
  const L = vox.map((v, i) => v + bass[i] + keys[i] * 1.5 + hits[i]), R = vox.map((v, i) => v + bass[i] + keys[i] * .5 + hits[i]);
  const s = separate([L, R], SR);
  let err = 0;
  for (let i = 0; i < L.length; i++) err = Math.max(err, Math.abs(s.vocals[0][i] + s.drums[0][i] + s.bass[0][i] + s.other[0][i] - L[i]));
  assert.ok(err < 1e-4, `sum error ${err}`);
  const truth = { vocals: vox, drums: hits, bass, other: keys.map(v => v * 1.5) };
  const corr = (a, b) => { let x = 0, y = 0, z = 0; for (let i = SR; i < SR * 4; i++) { x += a[i] * b[i]; y += a[i] ** 2; z += b[i] ** 2; } return x / Math.sqrt(y * z); };
  for (const k in truth) {
    const before = corr(L, truth[k]), after = corr(s[k][0], truth[k]);
    console.log(`  ${k}: similarity ${before.toFixed(2)} -> ${after.toFixed(2)}`);
    assert.ok(after > before + .1 || after > .9, k);
  }
});

test('melody, chords and drums become notes', () => {
  const seq = [60, 62, 64, 64, 67], mel = voice(2.5, t => (t % .5) < .42 ? hz(seq[Math.floor(t / .5)]) : 0);
  assert.deepEqual(transcribeMelody([mel], SR).map(n => n.p), seq);

  const chords = [[60, 64, 67], [57, 60, 64], [53, 57, 60]];
  const ch = make(3, t => { const u = t % 1; return u > .9 ? 0 : chords[Math.floor(t)].reduce((s, p) => s + [1, .5, .25, .12].reduce((a, g, h) => a + g * Math.sin(2 * Math.PI * hz(p) * (h + 1) * t), 0), 0) * .08 * Math.exp(-u * 1.5) * Math.min(1, u * 200); });
  const got = transcribeChords([ch], SR);
  const inBar = b => [...new Set(got.filter(n => n.s + .1 >= b && n.s < b + .5).map(n => n.p))].sort((a, b) => a - b);
  console.log('  chords', JSON.stringify([0, 1, 2].map(inBar)));
  chords.forEach((c, i) => assert.deepEqual(inBar(i), c));

  const dr = make(2, t => {
    const u = t % .5, beat = Math.floor(t / .5);
    return beat % 2 ? (noise() * .5 * Math.exp(-u / .06) + .3 * Math.sin(2 * Math.PI * 200 * t) * Math.exp(-u / .05)) : .8 * Math.sin(2 * Math.PI * 55 * u) * Math.exp(-u / .12);
  });
  const hits = transcribeDrums([dr], SR);
  assert.deepEqual(hits.filter(n => n.p === 0).map(n => Math.round(n.s * 2)), [0, 2]);
  assert.deepEqual(hits.filter(n => n.p === 1).map(n => Math.round(n.s * 2)), [1, 3]);
});
