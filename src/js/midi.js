// Writes a note clip as a standard MIDI file, for use in other music software.

const TPQ = 480;
// General MIDI drum notes for this studio's drum lanes, in DRUM_LANES order.
const GM_DRUMS = [36, 38, 39, 42, 46, 45, 50, 37, 70, 49];

const varLen = n => { const out = [n & 127]; while ((n >>= 7)) out.unshift(n & 127 | 128); return out; };
const be = (n, bytes) => Array.from({ length: bytes }, (_, i) => n >>> 8 * (bytes - 1 - i) & 255);

export function midiFile(clip, bpm, drums = false) {
  const events = [], ch = drums ? 9 : 0;
  for (const n of clip.notes) {
    const t = n.t - clip.offset;
    if (t < -1e-6 || t >= clip.len) continue;
    const p = drums ? GM_DRUMS[n.p] ?? 37 : n.p, on = Math.max(0, Math.round(t * TPQ)), off = Math.max(on + 1, Math.round((t + Math.min(n.d, clip.len - t)) * TPQ));
    events.push([on, 1, [0x90 | ch, p, Math.max(1, Math.round(n.v * 127))]], [off, 0, [0x80 | ch, p, 0]]);
  }
  if (!drums && clip.notes.some(n => n.x?.vib || n.x?.from)) events.push(...bends(clip, bpm, ch));
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const body = [0, 0xff, 0x51, 3, ...be(Math.round(60e6 / bpm), 3)];
  let last = 0;
  for (const [t, , bytes] of events) { body.push(...varLen(t - last), ...bytes); last = t; }
  body.push(0, 0xff, 0x2f, 0);
  const text = s => [...s].map(c => c.charCodeAt(0));
  return new Uint8Array([...text('MThd'), ...be(6, 4), ...be(0, 2), ...be(1, 2), ...be(TPQ, 2), ...text('MTrk'), ...be(body.length, 4), ...body]);
}

const RANGE = 12; // semitones that a full pitch bend covers

/** Slides and vibrato as pitch bend. A MIDI channel has only one bend, so overlapping notes share it. */
function bends(clip, bpm, ch) {
  const out = [], spb = 60 / bpm, notes = clip.notes.filter(n => n.t >= clip.offset - 1e-6 && n.t < clip.offset + clip.len).sort((a, b) => a.t - b.t);
  const put = (tick, semis) => { const v = Math.max(0, Math.min(16383, Math.round(8192 + semis / RANGE * 8192))); out.push([tick, .5, [0xe0 | ch, v & 127, v >> 7]]); };
  for (const [cc, v] of [[101, 0], [100, 0], [6, RANGE], [38, 0]]) out.push([0, -1, [0xb0 | ch, cc, v]]);
  notes.forEach((n, i) => {
    const { vib = 0, from = 0, glide = .08, delay = .2, rate = 5.3 } = n.x ?? {}, start = n.t - clip.offset, end = Math.min(n.d, (notes[i + 1]?.t ?? Infinity) - n.t, clip.len - start);
    if (!vib && !from) { put(Math.round(start * TPQ), 0); return; }
    for (let b = 0; b < end; b += 1 / 32) {
      const s = b * spb, slide = s < glide ? from * (1 - s / glide) : 0, depth = vib / 100 * Math.max(0, Math.min(1, (s - delay) / .3));
      put(Math.round((start + b) * TPQ), slide + depth * Math.sin(2 * Math.PI * rate * s));
      if (!vib && s >= glide) break;
    }
  });
  return out;
}

/** Reads a standard MIDI file: { bpm, parts: [{ name, drums, notes }] }, times in beats. */
export function readMidi(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = o => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (bytes.length < 22 || tag(0) !== 'MThd') throw new Error('This is not a MIDI file.');
  const division = v.getInt16(12);
  if (division <= 0) throw new Error('This MIDI file uses video time codes, which are not supported.');
  let at = 8 + v.getUint32(4), bpm = null;
  const parts = new Map();
  for (let track = 0; at + 8 <= bytes.length; track++) {
    const size = v.getUint32(at + 4), end = Math.min(bytes.length, at + 8 + size);
    if (tag(at) !== 'MTrk') { at = end; continue; }
    let o = at + 8, time = 0, status = 0, name = '';
    const open = new Map(), variable = () => { let n = 0, b; do { b = bytes[o++]; n = n << 7 | b & 127; } while (b & 128 && o < end); return n; };
    const close = (ch, p) => { const n = open.get(ch * 128 + p); if (n) { n.d = Math.max(.02, time / division - n.t); open.delete(ch * 128 + p); } };
    while (o < end) {
      time += variable();
      if (bytes[o] & 128) status = bytes[o++];
      if (status === 0xff) {
        const type = bytes[o++], n = variable();
        if (type === 0x51 && bpm === null) bpm = Math.round(60e6 / (bytes[o] << 16 | bytes[o + 1] << 8 | bytes[o + 2]));
        if (type === 3) name = new TextDecoder().decode(bytes.subarray(o, o + n));
        o += n;
      } else if (status === 0xf0 || status === 0xf7) o += variable();
      else {
        const kind = status >> 4, ch = status & 15, a = bytes[o++], b = kind === 12 || kind === 13 ? 0 : bytes[o++];
        if (kind !== 8 && kind !== 9) continue;
        close(ch, a);
        if (kind === 9 && b > 0) {
          const id = track * 16 + ch, n = { p: a, t: time / division, d: .25, v: Math.round(b / 127 * 100) / 100 };
          if (!parts.has(id)) parts.set(id, { name: name.slice(0, 30), drums: ch === 9, notes: [] });
          parts.get(id).notes.push(n);
          open.set(ch * 128 + a, n);
        }
      }
    }
    at = end;
  }
  const list = [...parts.values()];
  if (!list.length) throw new Error('This MIDI file has no notes in it.');
  return { bpm: bpm ?? 120, parts: list };
}

/** General MIDI drum note to this studio's nearest drum lane. */
export const drumLane = p => {
  const i = GM_DRUMS.indexOf(p);
  return i >= 0 ? i : { 35: 0, 40: 1, 44: 3, 41: 5, 43: 5, 47: 5, 48: 6, 57: 9, 51: 3, 53: 3, 59: 3, 52: 9, 55: 9, 69: 8, 82: 8 }[p] ?? 7;
};
