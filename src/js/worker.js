// Heavy processing, kept off the page so playback and editing stay smooth.

import { cleanup, separate } from './dsp/spectral.js';
import { trackPitch, segmentNotes, renderNotes, renderHarmony } from './dsp/pitch.js';
import { transcribeMelody, transcribeChords, transcribeDrums } from './dsp/transcribe.js';
import { measure, integratedLoudness } from './dsp/loudness.js';

const mono = ch => ch.length === 1 ? ch[0] : ch[0].map((v, i) => (v + ch[1][i]) / 2);

const JOBS = {
  cleanup: ({ channels, sr, amounts }, progress) => cleanup(channels, sr, amounts, progress),
  pitch({ channels, sr }, progress) {
    const curve = trackPitch(mono(channels), sr, progress);
    return { curve, notes: segmentNotes(curve) };
  },
  retune: ({ channels, sr, curve, notes, flatten }, progress) => [renderNotes(mono(channels), sr, curve, notes, { flatten }, progress)],
  harmony({ channels, sr, parts, allowed }, progress) {
    const data = mono(channels), curve = trackPitch(data, sr, p => progress(p * .5)), notes = segmentNotes(curve);
    if (!notes.length) return [];
    return parts.map((part, i) => renderHarmony(data, sr, curve, notes, part, allowed, p => progress(.5 + (i + p) / parts.length / 2)));
  },
  notes({ channels, sr, mode, sensitivity }, progress) {
    return { melody: transcribeMelody, chords: transcribeChords, drums: transcribeDrums }[mode](channels, sr, { sensitivity }, progress);
  },
  separate: ({ channels, sr }, progress) => separate(channels, sr, progress),
  measure: ({ channels, sr }) => measure(channels, sr),
  loudness: ({ channels, sr }) => integratedLoudness(channels, sr),
};

self.onmessage = ({ data: { type, payload } }) => {
  let last = 0;
  const progress = p => {
    const now = performance.now();
    if (now - last < 100) return;
    last = now;
    self.postMessage({ progress: Math.max(0, Math.min(1, p)) });
  };
  try { self.postMessage({ result: JOBS[type](payload, progress) }); }
  catch (err) { self.postMessage({ error: err.message }); }
};
