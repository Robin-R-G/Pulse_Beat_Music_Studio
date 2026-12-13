// File formats for export. Compressed formats use the encoder built into the browser (WebCodecs), so
// which ones are offered depends on the browser. MP3 is not among them.

import { encodeWav } from './engine.js';

const RATE = 48000; // Opus always runs at 48 kHz, and AAC supports it

const CODECS = {
  opus: { name: 'Opus', ext: 'opus', mime: 'audio/ogg; codecs=opus', config: { codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: 192000 } },
  aac: { name: 'AAC', ext: 'aac', mime: 'audio/aac', config: { codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate: 192000, aac: { format: 'adts' } } },
};

export const WAV_FORMATS = {
  wav16: { name: 'WAV', bits: 16, label: 'WAV, 16-bit (standard)' }, wav24: { name: 'WAV', bits: 24, label: 'WAV, 24-bit (studio)' }, wav32: { name: 'WAV', bits: 32, label: 'WAV, 32-bit float (for further mixing)' },
};

/** The compressed formats this browser can really write: [id, label]. */
export async function compressedFormats() {
  if (!('AudioEncoder' in window)) return [];
  const ok = await Promise.all(Object.entries(CODECS).map(async ([id, c]) => {
    try { return (await AudioEncoder.isConfigSupported(c.config)).supported && [id, `${c.name}, ${c.config.bitrate / 1000} kbps (small file)`]; } catch { return false; }
  }));
  return ok.filter(Boolean);
}

export const formatRate = (format, rate) => CODECS[format] ? RATE : rate;

/** Encodes a stereo buffer. Resolves to { blob, ext }. */
export async function encodeAs(format, buffer, scale, { signal, progress } = {}) {
  if (WAV_FORMATS[format]) return { blob: encodeWav(buffer, WAV_FORMATS[format].bits, scale), ext: 'wav' };
  const codec = CODECS[format];
  if (buffer.sampleRate !== RATE) throw new Error('compressed files need a 48 kHz render');
  const packets = [];
  let head = null, failed = null;
  const enc = new AudioEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      packets.push(data);
      if (meta?.decoderConfig?.description) { const d = meta.decoderConfig.description; head ??= new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0)); }
    },
    error(err) { failed = err; },
  });
  try {
    enc.configure(codec.config);
    const ch = [0, 1].map(c => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)));
    // A little silence at the end pushes the last real sound out of the encoder.
    const total = buffer.length + 4800, step = RATE / 2;
    for (let at = 0; at < total; at += step) {
      if (signal?.aborted) return null;
      if (failed) throw failed;
      const n = Math.min(step, total - at), data = new Float32Array(n * 2);
      ch.forEach((d, c) => { const part = d.subarray(at, at + n); for (let i = 0; i < part.length; i++) data[c * n + i] = Math.max(-1, Math.min(1, part[i] * scale)); });
      const audio = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(at / RATE * 1e6), data });
      enc.encode(audio);
      audio.close();
      progress?.(at / total);
      while (enc.encodeQueueSize > 8 && !failed) await new Promise(res => setTimeout(res, 4));
    }
    await enc.flush();
    if (failed) throw failed;
  } catch (err) { throw new Error(`this browser could not write ${codec.name} (${err.message})`); } finally { if (enc.state !== 'closed') enc.close(); }
  if (!packets.length) throw new Error(`this browser could not write ${codec.name}`);
  return { blob: new Blob(format === 'opus' ? oggOpus(packets, head, buffer.length) : packets, { type: codec.mime }), ext: codec.ext };
}

// ── Ogg container for Opus (RFC 3533 and 7845) ───────────────────────

const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? r << 1 ^ 0x04c11db7 : r << 1; return r >>> 0; });

function page(packets, { granule, seq, flags }) {
  const lace = packets.flatMap(p => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]), size = packets.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(27 + lace.length + size), v = new DataView(out.buffer);
  out.set([79, 103, 103, 83, 0, flags]); // "OggS"
  v.setBigUint64(6, BigInt(granule), true);
  v.setUint32(14, 0x50554c53, true); v.setUint32(18, seq, true);
  out[26] = lace.length;
  out.set(lace, 27);
  let o = 27 + lace.length;
  for (const p of packets) { out.set(p, o); o += p.length; }
  let crc = 0;
  for (const b of out) crc = (crc << 8 ^ CRC[crc >>> 24 ^ b]) >>> 0;
  v.setUint32(22, crc, true);
  return out;
}

/** Samples in one Opus packet at 48 kHz, read from its first byte. */
export function opusSamples(p) {
  const c = p[0] >> 3, size = c < 12 ? [480, 960, 1920, 2880][c & 3] : c < 16 ? [480, 960][c & 1] : [120, 240, 480, 960][c & 3];
  return size * ([1, 2, 2][p[0] & 3] ?? (p[1] & 63));
}

export function oggOpus(packets, head, length) {
  if (!head) { head = new Uint8Array(19); head.set([...'OpusHead'].map(c => c.charCodeAt(0))); head.set([1, 2, 0x38, 1, 0x80, 0xbb], 8); }
  const skip = head[10] | head[11] << 8, vendor = [...'Pulse Beat Music Studio'].map(c => c.charCodeAt(0));
  const tags = Uint8Array.from([...[...'OpusTags'].map(c => c.charCodeAt(0)), vendor.length, 0, 0, 0, ...vendor, 0, 0, 0, 0]);
  const pages = [page([head], { granule: 0, seq: 0, flags: 2 }), page([tags], { granule: 0, seq: 1, flags: 0 })], end = length + skip;
  let at = 0, batch = [], laces = 0;
  for (const [i, p] of packets.entries()) {
    batch.push(p);
    laces += Math.floor(p.length / 255) + 1;
    at += opusSamples(p);
    const last = at >= end || i === packets.length - 1, next = packets[i + 1];
    if (!last && batch.length < 50 && laces + Math.floor(next.length / 255) + 1 <= 255) continue;
    pages.push(page(batch, { granule: last ? Math.min(at, end) : at, seq: pages.length, flags: last ? 4 : 0 }));
    batch = []; laces = 0;
    if (last) break;
  }
  return pages;
}

/** What is really in an exported file, read back from its own bytes: [format, rate, depth or bitrate]. */
export async function describeFile(blob, seconds) {
  const b = new DataView(await blob.slice(0, 64).arrayBuffer()), tag = String.fromCharCode(...[0, 1, 2, 3].map(i => b.getUint8(i)));
  if (tag === 'RIFF') return { format: 'WAV', rate: b.getUint32(24, true), depth: `${b.getUint16(34, true)}-bit${b.getUint16(20, true) === 3 ? ' float' : ''}` };
  const depth = `about ${Math.round(blob.size * 8 / seconds / 1000)} kbps`;
  if (tag === 'OggS') return { format: 'Opus', rate: RATE, depth };
  if (b.getUint8(0) === 0xff && (b.getUint8(1) & 0xf0) === 0xf0) return { format: 'AAC', rate: [96000, 88200, 64000, 48000, 44100, 32000][b.getUint8(2) >> 2 & 15], depth };
  return { format: 'Unknown', rate: 0, depth };
}
