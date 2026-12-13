import test from 'node:test';
import assert from 'node:assert/strict';
import { perform, vary, phrases, summary, FEELS, PLAIN } from '../src/js/perform.js';
import { checkNotes } from '../src/js/services/performer.js';
import { midiFile, readMidi } from '../src/js/midi.js';
import { inKey } from '../src/js/music.js';
import { measure, explain } from '../src/js/dsp/loudness.js';
import { oggOpus, opusSamples } from '../src/js/encode.js';

const song = { bpm: 100, beatsPerBar: 4, key: { root: 0, scale: 'major' } };
const tune = [[60, 0, 1], [62, 1, .5], [64, 1.5, .5], [67, 2, 2], [65, 5, 1], [64, 6, 1], [60, 7, 1], [72, 8, .5], [67, 8.5, 1.5], [60, 12, 4]].map(([p, t, d]) => ({ p, t, d, v: .7 }));
const full = { phrasing: 1, dynamics: 1, timing: 1, articulation: 1, vibrato: 1, slides: 1 };

test('with every control at zero the melody is unchanged', () => {
  assert.deepEqual(perform(tune, { mode: 'faithful', controls: PLAIN }, song), tune);
});

test('faithful keeps every pitch in order, close to the beat', () => {
  for (const controls of [full, ...Object.values(FEELS).map(f => f[2])]) for (let seed = 1; seed < 30; seed++) {
    const out = perform(tune, { mode: 'faithful', controls, seed }, song);
    assert.deepEqual(out.map(n => n.p), tune.map(n => n.p));
    out.forEach((n, i) => {
      assert.ok(Math.abs(n.t - tune[i].t) * .6 <= .058, `shift ${n.t - tune[i].t}`);
      assert.ok(n.t >= 0 && n.d > 0 && n.v > 0 && n.v <= 1);
      if (i) assert.ok(n.t > out[i - 1].t);
    });
  }
});

test('each control does what it says', () => {
  const only = (k, v) => perform(tune, { mode: 'faithful', controls: { ...PLAIN, [k]: v }, seed: 3 }, song), spread = l => Math.max(...l.map(n => n.v)) - Math.min(...l.map(n => n.v));
  assert.ok(spread(only('dynamics', 1)) > .2);
  assert.ok(only('articulation', -1).every((n, i) => n.d < tune[i].d * .5));
  assert.ok(only('articulation', 1)[0].d > 1);
  const vib = only('vibrato', 1);
  assert.ok(vib[3].x.vib > 20 && !vib[1].x?.vib, 'only held notes vibrate');
  const slides = only('slides', 1).filter(n => n.x?.from);
  assert.ok(slides.length >= 3);
  only('slides', 1).forEach((n, i) => { if (n.x?.from && tune[i - 1]?.t + tune[i - 1]?.d === tune[i].t) assert.equal(n.x.from, Math.max(-5, Math.min(5, tune[i - 1].p - n.p)), 'slides in from the note before'); });
  assert.ok(only('timing', 1).some((n, i) => n.t !== tune[i].t));
});

test('phrases break at rests', () => assert.equal(phrases(tune).length, 3));

test('variation keeps the original notes, adds notes in key, and repeats for the same take', () => {
  let added = 0;
  for (let seed = 1; seed < 40; seed++) {
    const out = vary(tune, .8, { key: song.key, seed });
    for (const n of tune) assert.ok(out.some(o => !o.added && o.p === n.p && o.t === n.t), 'original note kept');
    for (const n of out.filter(o => o.added)) { added++; assert.ok(inKey(n.p, song.key)); assert.ok(n.d > 0 && n.t >= 0); }
    for (const a of out) assert.ok(a.t + a.d <= 16.01);
    assert.deepEqual(out, vary(tune, .8, { key: song.key, seed }));
  }
  assert.ok(added > 60);
  assert.deepEqual(vary(tune, 0, { key: song.key, seed: 1 }), tune);
  const job = { mode: 'variation', controls: PLAIN, variation: .8 };
  assert.notDeepEqual(perform(tune, { ...job, seed: 1 }, song), perform(tune, { ...job, seed: 2 }, song));
  assert.ok(summary(perform(tune, { ...job, seed: 1 }, song)).added > 0);
});

test('chords keep all their notes', () => {
  const chord = [60, 64, 67].flatMap(p => [0, 2].map(t => ({ p, t, d: 2, v: .7 })));
  assert.equal(perform(chord, { mode: 'variation', controls: full, variation: 1 }, song).length, 6);
});

test('answers from a service are checked', () => {
  const job = { source: tune, mode: 'faithful' };
  assert.equal(checkNotes(tune, job).length, tune.length);
  assert.throws(() => checkNotes(tune.slice(1), job), /dropped/);
  assert.throws(() => checkNotes([...tune, { p: 61, t: 3, d: 1, v: .5 }], job), /added/);
  assert.equal(checkNotes([...tune, { p: 61, t: 3, d: 1, v: .5 }], { ...job, mode: 'variation' }).filter(n => n.added).length, 1);
  assert.throws(() => checkNotes([{ p: 'x' }], job), /cannot read/);
});

test('MIDI files survive writing and reading, with bends only when needed', () => {
  const out = perform(tune, { mode: 'faithful', controls: full, seed: 2 }, song);
  for (const notes of [tune, out]) {
    const bytes = midiFile({ notes, offset: 0, len: 16 }, 100), { bpm, parts } = readMidi(bytes);
    assert.equal(bpm, 100);
    assert.equal(parts.length, 1);
    assert.deepEqual(parts[0].notes.map(n => n.p), notes.map(n => n.p));
    parts[0].notes.forEach((n, i) => assert.ok(Math.abs(n.t - notes[i].t) < .003 && Math.abs(n.v - notes[i].v) < .02));
    assert.equal(bytes.some((b, i) => b === 0xb0 && bytes[i + 1] === 101), notes === out);
  }
  assert.throws(() => readMidi(new Uint8Array(40)), /not a MIDI file/);
});

test('loudness words match the numbers', () => {
  const sr = 48000, tone = g => Float32Array.from({ length: sr * 12 }, (_, i) => g * Math.sin(2 * Math.PI * 997 * i / sr) * (i < sr * 6 ? 1 : .25)), m = measure([tone(.5), tone(.5)], sr);
  assert.ok(Math.abs(m.max - -6) < .2, `max ${m.max}`); // a stereo tone at -6 dBFS is -6 LUFS
  assert.ok(Math.abs(m.range - 12) < 1, `range ${m.range}`);
  assert.equal(explain(m)[0][1], `${m.lufs.toFixed(1)} LUFS`);
  assert.match(explain({ ...m, peak: .4 }).find(r => r[0] === 'True peak')[2], /distort/);
  assert.equal(explain(measure([new Float32Array(sr)], sr))[0][1], 'Silent');
});

test('Opus packets are laid out in valid Ogg pages', () => {
  const packets = Array.from({ length: 120 }, (_, i) => Uint8Array.from({ length: 400 + i }, (_, k) => k ? 7 : 0xfc)); // 20 ms stereo
  assert.equal(opusSamples(packets[0]), 960);
  const pages = oggOpus(packets, null, 100000), v = p => new DataView(p.buffer);
  assert.ok(pages.every(p => String.fromCharCode(...p.subarray(0, 4)) === 'OggS' && p[26] <= 255));
  assert.equal(Number(v(pages.at(-1)).getBigUint64(6, true)), 100000 + 312);
  assert.equal(pages.at(-1)[5], 4);
});
