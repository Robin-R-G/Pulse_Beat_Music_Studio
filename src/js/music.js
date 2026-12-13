// Keys, scales and the built-in loop library. Loops are note patterns written in scale
// degrees, so they always land in the project's key and stay editable.

import { BEATS, KITS, DRUM_LANES, beatNotes } from './instruments.js';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALES = {
  major: ['Major', [0, 2, 4, 5, 7, 9, 11]],
  minor: ['Minor', [0, 2, 3, 5, 7, 8, 10]],
  harmonic: ['Harmonic minor', [0, 2, 3, 5, 7, 8, 11]],
  dorian: ['Dorian', [0, 2, 3, 5, 7, 9, 10]],
  mixolydian: ['Mixolydian', [0, 2, 4, 5, 7, 9, 10]],
};

export const noteName = p => NOTE_NAMES[p % 12] + (Math.floor(p / 12) - 1);
export const isBlack = p => [1, 3, 6, 8, 10].includes(p % 12);
export const inKey = (p, key) => SCALES[key.scale][1].includes((p - key.root + 120) % 12);

/** Scale degree (0 = root, may be negative) to MIDI pitch. */
function degree(d, octave, key) {
  const steps = SCALES[key.scale][1];
  return 12 * (octave + 1 + Math.floor(d / 7)) + key.root + steps[((d % 7) + 7) % 7];
}

const beat = (id, kit, pack) => ({ id: `beat-${id}-${kit}`, kind: 'Beats', pack, name: BEATS[id].name, type: 'drums', instrument: kit, bars: 2, notes: () => beatNotes(id, 2) });

/** events: [beat, degree, length, velocity] */
const line = (kind, pack, name, instrument, octave, bars, events) => ({
  id: `${kind}-${name}`, kind, pack, name, type: 'synth', instrument, bars,
  notes: key => events.map(([t, d, len, v = .8]) => ({ p: degree(d, octave, key), t, d: len, v })),
});

const chords = (pack, name, instrument, octave, roots, rhythm, size = 3) => ({
  id: `Chords-${name}`, kind: 'Chords', pack, name, type: 'synth', instrument, bars: roots.length,
  notes: key => roots.flatMap((r, bar) => rhythm.flatMap(([t, len, v = .7]) =>
    Array.from({ length: size }, (_, i) => ({ p: degree(r + i * 2, octave, key), t: bar * 4 + t, d: len, v })))),
});

const bassline = (pack, name, instrument, octave, roots, rhythm) =>
  line('Bass', pack, name, instrument, octave, roots.length,
    roots.flatMap((r, bar) => rhythm.map(([t, d, len, v]) => [bar * 4 + t, r + d, len, v])));

export const LOOPS = [
  beat('boombap', 'dusty', 'Dusty Tape'), beat('lofi', 'dusty', 'Dusty Tape'),
  beat('trap', 'deep', 'Night Drive'), beat('house', 'studio', 'Club Heat'),
  beat('rock', 'studio', 'Garage Room'), beat('dembow', 'deep', 'Sun Coast'), beat('afro', 'studio', 'Sun Coast'),

  bassline('Night Drive', 'Sliding Sub', 'sub', 1, [0, 0, 5, 4], [[0, 0, 1.4, .95], [1.5, 0, .9, .8], [2.75, 0, .7, .85]]),
  bassline('Club Heat', 'Offbeat Pump', 'bass', 2, [0, 5, 2, 6], [0, 1, 2, 3].map(b => [b + .5, 0, .4, .85])),
  bassline('Dusty Tape', 'Lazy Walk', 'bass', 2, [0, 3, 4, 0], [[0, 0, .9, .85], [1.5, 0, .4, .65], [2, 2, .9, .8], [3, 4, .9, .75]]),
  bassline('Garage Room', 'Driving Eighths', 'bass', 2, [0, 5, 3, 4], Array.from({ length: 8 }, (_, i) => [i / 2, 0, .42, i % 2 ? .65 : .85])),

  chords('Dusty Tape', 'Late Night Keys', 'epiano', 4, [0, 5, 3, 4], [[0, 1.9, .7], [2.5, 1.2, .55]], 4),
  chords('Night Drive', 'Slow Clouds', 'pad', 4, [0, 5, 2, 6], [[0, 4, .75]], 4),
  chords('Club Heat', 'Organ Stabs', 'organ', 4, [0, 5, 2, 6], [[.5, .3], [1.5, .3], [2.25, .3], [3.5, .3]]),
  chords('Sun Coast', 'Skank Chop', 'square', 4, [0, 3, 4, 0], [[.5, .2], [1.5, .2], [2.5, .2], [3.5, .2]]),
  chords('Garage Room', 'Wide Strings', 'strings', 3, [0, 5, 3, 4], [[0, 4, .7]], 4),

  line('Melody', 'Night Drive', 'Bell Phrase', 'bell', 5, 4, [[0, 4, 1], [1.5, 2, .5], [2, 3, 1], [3.5, 2, .5], [4, 0, 2], [8, 4, 1], [9.5, 5, .5], [10, 4, 1], [11, 2, 1], [12, 1, 2.5]]),
  line('Melody', 'Club Heat', 'Pluck Arp', 'pluck', 4, 2, [0, 2, 4, 7, 4, 2, 4, 7, 0, 2, 4, 7, 9, 7, 4, 2].map((d, i) => [i / 2, d, .4, i % 4 ? .65 : .85])),
  line('Melody', 'Dusty Tape', 'Soft Piano Hook', 'piano', 5, 4, [[.5, 2, .5], [1, 4, 1], [2.5, 3, .5], [3, 2, 1], [4.5, 0, 1.5], [8.5, 2, .5], [9, 4, 1], [10.5, 6, .5], [11, 4, 1], [12.5, 3, 2]]),
  line('Melody', 'Sun Coast', 'Lead Call', 'lead', 4, 2, [[0, 0, .5], [.5, 2, .5], [1, 4, .75], [2.5, 4, .5], [3, 3, 1], [4, 2, .75], [5, 1, .5], [5.5, 2, .5], [6, 0, 1.5]]),
];

export const ONE_SHOTS = Object.entries(KITS).flatMap(([kit, { name }]) =>
  DRUM_LANES.map((lane, i) => ({ id: `${kit}-${i}`, name: lane, pack: name, drum: [kit, i] })));
