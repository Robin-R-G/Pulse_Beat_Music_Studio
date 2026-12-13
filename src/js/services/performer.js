// Melody performance behind one interface, so a trained model can be plugged in later.
//
// A provider is { id, name, about, live, modes, run(job, { signal }) } where job is
// { source, mode, controls, variation, seed, instrument, song: { bpm, key, beatsPerBar } }.
// run() resolves to notes as described in perform.js.
//
//   builtIn    rules, works here. Fast enough to follow the sliders (live).
//   service    an optional server the user runs. See docs/performance-service.md.

import { perform } from '../perform.js';
import { Cancelled } from '../jobs.js';

export const builtIn = {
  id: 'built-in', name: 'Built-in rules (no setup)', live: true, modes: ['faithful', 'variation'],
  about: 'Shapes your melody with musical rules, not a trained model. It is a starting point to edit, not a finished performance.',
  run: async job => perform(job.source, job, job.song),
};

const num = (v, a, b) => typeof v === 'number' && Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : null;

/** Reads notes from outside. Throws when they are unusable, or when they break the chosen mode's promise. */
export function checkNotes(list, { source, mode }) {
  if (!Array.isArray(list) || !list.length) throw new Error('The service sent back no notes.');
  if (list.length > 20000) throw new Error('The service sent back too many notes.');
  const notes = list.map(n => {
    const p = num(n?.p, 0, 127), t = num(n?.t, 0, 1e5), d = num(n?.d, .02, 1e4), v = num(n?.v, .05, 1);
    if ([p, t, d, v].includes(null)) throw new Error('The service sent back notes this studio cannot read.');
    const x = {};
    for (const [k, a, b] of [['vib', 0, 100], ['delay', 0, 3], ['rate', 2, 9], ['from', -12, 12], ['glide', .01, 1], ['soft', 0, 1], ['swell', -1, 1]]) {
      const q = num(n.x?.[k], a, b);
      if (q !== null) x[k] = q;
    }
    return { p: Math.round(p), t, d, v, ...(Object.keys(x).length && { x }) };
  }).sort((a, b) => a.t - b.t || a.p - b.p);
  // Every source note must still be there, close to where it was.
  const left = [...notes], kept = source.every(s => {
    const i = left.findIndex(n => n.p === s.p && Math.abs(n.t - s.t) <= .25);
    return i >= 0 && left.splice(i, 1);
  });
  if (!kept) throw new Error('The service changed or dropped notes of your melody, so its result was not used.');
  if (mode === 'faithful' && left.length) throw new Error('The service added notes although the melody should stay as it is, so its result was not used.');
  for (const n of left) n.added = true;
  return notes;
}

export async function connectPerformer(address) {
  let url;
  try { url = new URL(address); } catch { throw new Error('That is not a full address. Example: http://localhost:8001'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The address must start with http:// or https://');
  const base = url.href.replace(/\/+$/, '');
  const call = async (path, options) => {
    let res;
    try { res = await fetch(base + path, options); } catch (err) {
      if (err.name === 'AbortError') throw new Cancelled('Cancelled');
      throw new Error(`No answer from ${url.host}. Check that the service is running and allows requests from this page.`);
    }
    if (!res.ok) throw new Error(`The performance service answered with an error (${res.status}).`);
    try { return await res.json(); } catch { throw new Error('That address answered, but not as a performance service.'); }
  };
  const info = await call('/capabilities', { signal: AbortSignal.timeout(6000) });
  const modes = Array.isArray(info?.perform) ? ['faithful', 'variation'].filter(m => info.perform.includes(m)) : [];
  if (!modes.length) throw new Error('That service does not offer melody performance.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return {
    id: 'service', name: String(info.name ?? url.host).slice(0, 60), live: false, modes,
    about: local ? 'Processed by the service on this computer.' : `Your notes are sent to ${url.host} for processing.`,
    run: async (job, { signal } = {}) => checkNotes((await call('/perform', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(job), signal }))?.notes, job),
  };
}
