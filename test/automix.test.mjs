import test from 'node:test';
import assert from 'node:assert/strict';
import { guessRole, parseInstruction, propose } from '../src/js/automix.js';
import { midiFile } from '../src/js/midi.js';

const tracks = [
  { id: 'v', name: 'Vocals', type: 'audio', role: 'vocal', lufs: -24, volume: .8, pan: 0 },
  { id: 'd', name: 'Beat', type: 'drums', role: 'drums', lufs: -14, volume: .8, pan: 0 },
  { id: 'b', name: 'Low', type: 'synth', instrument: 'subbass', role: 'bass', lufs: -18, volume: .8, pan: 0 },
  { id: 'k', name: 'Keys', type: 'synth', instrument: 'epiano', role: 'chords', lufs: -20, volume: .8, pan: 0 },
  { id: 'g', name: 'Strat', type: 'audio', role: 'guitar', lufs: -22, volume: .8, pan: 0 },
];
const by = (list, id) => list.find(x => x.id === id);
const level = (o, t) => 20 * Math.log10(o.volume) + t.lufs;

test('roles come from names and track types', () => assert.deepEqual(tracks.map(guessRole), tracks.map(t => t.role)));

test('a balanced pop mix puts the vocal on top and keeps the middle clear', () => {
  const mix = propose(tracks, 'pop'), loud = tracks.map(t => level(by(mix, t.id), t));
  assert.ok(loud[0] > loud[1] && loud[1] > loud[3]);
  assert.ok(Math.abs(loud[0] - loud[1] - 1) < .2, 'drums sit 1 dB below the vocal');
  assert.equal(by(mix, 'v').pan, 0); assert.equal(by(mix, 'b').pan, 0);
  assert.ok(by(mix, 'k').pan * by(mix, 'g').pan < 0, 'keys and guitar go to opposite sides');
  assert.ok(mix.every(o => o.volume <= 1.25));
});

test('instructions move the right tracks', () => {
  const rel = text => {
    const ins = parseInstruction(text, tracks), a = propose(tracks, 'pop'), b = propose(tracks, 'pop', ins);
    const diff = Object.fromEntries(tracks.map(t => [t.id, level(by(b, t.id), t) - level(by(a, t.id), t)]));
    return { ins, diff, b };
  };
  const fwd = rel('bring the vocals forward');
  assert.ok(Math.abs(fwd.diff.v - fwd.diff.d - 3) < .3); assert.deepEqual(fwd.ins.missed, []);
  const space = rel('give the drums more space');
  assert.ok(space.diff.d - space.diff.k > 1 && Math.abs(space.diff.b - space.diff.k) < .2);
  const two = rel('make the bass a little louder and the guitar quieter');
  assert.ok(Math.abs(two.diff.b - two.diff.v - 1.5) < .3 && two.diff.g - two.diff.v < -2.5);
  const carry = rel('turn down the keys and guitar');
  assert.ok(carry.diff.k < -2 && carry.diff.g < -2);
  assert.equal(by(rel('make the vocals brighter').b, 'v').effect[0], 'presence');
  assert.ok(by(rel('pan the guitar left').b, 'g').pan < -.3);
});

test('words it does not know are reported, not guessed', () => {
  const r = parseInstruction('make it taste like purple, vocals up', tracks);
  assert.equal(r.missed.length, 1); assert.equal(r.steps.length, 1);
});

test('silent tracks are left alone', () => {
  const mix = propose([...tracks, { id: 's', name: 'Empty', role: 'other', lufs: -Infinity, volume: .5, pan: .2 }], 'rock');
  assert.equal(by(mix, 's').volume, .5); assert.equal(by(mix, 's').pan, .2);
});

test('MIDI file is well formed', () => {
  const f = midiFile({ offset: 0, len: 4, notes: [{ p: 60, t: 0, d: 1, v: .8 }, { p: 64, t: 1, d: 1, v: 1 }] }, 120);
  assert.equal(String.fromCharCode(...f.slice(0, 4)), 'MThd');
  assert.equal((f[18] << 24 | f[19] << 16 | f[20] << 8 | f[21]) + 22, f.length);
  assert.deepEqual([...f.slice(22, 29)], [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20]);
  assert.ok([...f].some((b, i) => b === 0x90 && f[i + 1] === 60 && f[i + 2] === 102));
});

test('making space moves centred tracks to both sides, not to one', () => {
  const parts = [['a', 'drums'], ['b', 'chords'], ['c', 'melody']].map(([id, role]) => ({ id, name: role, role, lufs: -18, volume: .8, pan: 0 }));
  const out = propose(parts, 'pop', { steps: [{ action: 'space', targets: { roles: ['drums'] }, amount: 1, text: '' }], missed: [] }, { balance: false });
  assert.equal(out[0].pan, 0);
  assert.ok(out[1].pan < 0 && out[2].pan > 0);
});
