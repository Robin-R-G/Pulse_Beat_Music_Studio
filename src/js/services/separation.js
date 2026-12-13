// Stem separation behind one interface, so better processing can be plugged in later.
//
// A provider is { id, name, about, stems, run({ channels, sr, stems }, { progress, signal }) }.
// run() resolves to { stemName: { channels: [Float32Array, ...], sampleRate } }.
//
//   builtIn    works here, without a model. Rough, and limited to four stems.
//   service    an optional separation server the user runs. See docs/separation-service.md.

import { startJob, Cancelled } from '../jobs.js';

export const STEM_NAMES = {
  vocals: 'Vocals', drums: 'Drums', bass: 'Bass', other: 'Other instruments',
  guitar: 'Guitar', piano: 'Piano', strings: 'Strings', backing_vocals: 'Backing vocals',
};

export const builtIn = {
  id: 'built-in', name: 'Built-in (no setup)', stems: ['vocals', 'drums', 'bass', 'other'],
  about: 'Splits by how sounds behave, not with a trained model. Expect some bleed between stems: good for practice, ideas and remix sketches.',
  async run({ channels, sr, stems }, { progress, signal }) {
    const job = startJob('separate', { channels, sr }, progress);
    signal?.addEventListener('abort', job.cancel);
    const all = await job.promise;
    return Object.fromEntries(stems.map(s => [s, { channels: all[s], sampleRate: sr }]));
  },
};

const localHosts = ['localhost', '127.0.0.1', '[::1]'];

/** Checks a separation server and returns a provider for it. Throws with a readable reason. */
export async function connectService(address) {
  let url;
  try { url = new URL(address); } catch { throw new Error('That is not a full address. Example: http://localhost:8000'); }
  if (!/^https?:$/.test(url.protocol)) throw new Error('The address must start with http:// or https://');
  const base = url.href.replace(/\/+$/, '');
  const call = async (path, options) => {
    let res;
    try { res = await fetch(base + path, options); }
    catch (err) {
      if (err.name === 'AbortError') throw new Cancelled('Cancelled');
      throw new Error(`No answer from ${url.host}. Check that the service is running and allows requests from this page.`);
    }
    if (!res.ok) throw new Error(`The separation service answered with an error (${res.status}).`);
    return res;
  };
  let info;
  try { info = await (await call('/capabilities', { signal: AbortSignal.timeout(6000) })).json(); }
  catch (err) { throw err instanceof SyntaxError ? new Error('That address answered, but not as a separation service.') : err; }
  // Only stems the service says it can make are ever offered.
  const stems = Array.isArray(info?.stems) ? info.stems.filter(s => s in STEM_NAMES) : [];
  if (!stems.length) throw new Error('That service does not report any stems this studio knows.');
  const remote = !localHosts.includes(url.hostname);
  return {
    id: 'service', name: String(info.name ?? url.host).slice(0, 60), stems, address: base, remote,
    about: remote ? `Audio is sent to ${url.host} for processing.` : 'Processed by the service on this computer.',
    async run({ wav, stems: wanted }, { signal, decode }) {
      const res = await call(`/separate?stems=${encodeURIComponent(wanted.join(','))}`, { method: 'POST', body: wav, headers: { 'Content-Type': 'audio/wav' }, signal });
      let parts;
      try { parts = await res.formData(); } catch { throw new Error('The service sent back an answer this studio cannot read.'); }
      const out = {};
      for (const s of wanted) {
        const file = parts.get(s);
        if (!(file instanceof Blob)) throw new Error(`The service did not return ${STEM_NAMES[s]}.`);
        const buf = await decode(await file.arrayBuffer());
        out[s] = { channels: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c).slice()), sampleRate: buf.sampleRate };
      }
      return out;
    },
  };
}
