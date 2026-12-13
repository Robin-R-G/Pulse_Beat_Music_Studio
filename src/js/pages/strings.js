// The sound of the harp on the landing page. Every string is worked out once, before anybody plays,
// so a pluck only has to start a recording. It does not need the demo song's engine and effects.

import { playSynth } from '../instruments.js';

const RATE = 44100, HOLD = 1.6, SLOT = 2.2; // seconds a string rings, and seconds kept for each

/** Records the studio's Soft Piano once for each pitch. */
async function record(pitches) {
  const ctx = new OfflineAudioContext(1, Math.ceil(pitches.length * SLOT * RATE), RATE);
  pitches.forEach((p, i) => playSynth(ctx, ctx.destination, 'piano', p, .75, i * SLOT + .002, HOLD));
  const all = (await ctx.startRendering()).getChannelData(0), n = Math.floor(SLOT * RATE);
  return new Map(pitches.map((p, i) => {
    const b = new AudioBuffer({ length: n, sampleRate: RATE, numberOfChannels: 1 }), from = Math.round(i * SLOT * RATE);
    b.copyToChannel(all.subarray(from, from + n), 0);
    return [p, b];
  }));
}

/** The room around the harp: two seconds of noise that dies away and gets darker. */
function roomSound(ctx) {
  const n = Math.round(ctx.sampleRate * 2), b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0, y = 0; i < n; i++) { const t = i / n; y += (Math.random() * 2 - 1 - y) * (.5 - .42 * t); d[i] = y * Math.exp(-5.5 * t) * Math.min(1, i / 400); }
  }
  return b;
}

export class Strings {
  constructor(pitches) { this.pitches = pitches; this.ringing = new Map(); this.waiting = []; }

  /** Makes the recordings. Needs no permission to play sound, so it can be done early. */
  prepare() {
    this.recording ??= record(this.pitches).then(s => { this.sounds = s; }).catch(err => { this.recording = null; throw err; });
    return this.recording;
  }

  _open() {
    // Without this, an iPhone with its silent switch on plays nothing.
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* not every browser lets a page choose */ }
    const ctx = this.ctx = new AudioContext({ latencyHint: 'balanced' });
    this.out = ctx.createGain();
    const room = ctx.createConvolver(), wet = ctx.createGain(), safe = ctx.createDynamicsCompressor(), trim = ctx.createGain(), edge = ctx.createWaveShaper();
    room.buffer = roomSound(ctx);
    wet.gain.value = .35;
    // Keeps one string clear and a whole sweep from distorting. The last step rounds off what is still too loud.
    safe.threshold.value = -20; safe.ratio.value = 8; safe.attack.value = .002; safe.release.value = .15;
    trim.gain.value = .45;
    edge.curve = Float32Array.from({ length: 2049 }, (_, i) => { const x = i / 1024 - 1, a = Math.abs(x); return Math.sign(x) * (a < .6 ? a : .6 + .3 * Math.tanh((a - .6) / .3)); });
    this.out.connect(safe);
    this.out.connect(room).connect(wet).connect(safe);
    safe.connect(trim).connect(edge).connect(ctx.destination);
    this.asked = this.seen = null;
  }

  /** Gets everything ready when the pointer comes near, so that the first pluck is heard at once. */
  near() { if (!this.ctx && !this.closed) this._open(); this.prepare().catch(() => {}); }

  /** True when the sound card went away (headphones unplugged, computer asleep) and the sound is stuck. */
  get stuck() {
    const { ctx } = this, now = performance.now();
    if (ctx.state === 'closed') return true;
    if (ctx.state !== 'running') return this.asked != null && now - this.asked > 1500;
    const was = this.seen;
    if (was && now - was.at < 400) return false;
    this.seen = { at: now, time: ctx.currentTime };
    return !!was && was.time === ctx.currentTime;
  }

  /** Plucks a string now, or `wait` seconds from now. */
  pluck(pitch, vel, wait = 0) {
    if (this.closed) return;
    if (this.ctx && this.stuck) { this.ctx.close().catch(() => {}); this.ctx = null; this.ringing.clear(); }
    if (!this.ctx) this._open();
    if (this.ctx.state === 'running' && this.sounds) { this._ring(pitch, vel, wait); return; }
    this.waiting.push({ pitch, vel, wait, at: performance.now() });
    this.wake();
  }

  /** Asks the browser to let the sound start. On phones it says yes only when a finger is lifted. */
  wake() {
    const { ctx } = this;
    if (!ctx || this.closed || ctx.state === 'closed') return;
    if (ctx.state !== 'running') this.asked ??= performance.now();
    Promise.all([ctx.state === 'running' ? null : ctx.resume(), this.prepare()]).then(() => {
      if (this.ctx !== ctx || this.closed) return;
      this.asked = null;
      // Strings plucked long before the sound could start would all ring at once, so only the newest are kept.
      const now = performance.now(), all = this.waiting.splice(0), fresh = all.filter(n => now - n.at < 350);
      for (const n of fresh.length ? fresh : all.slice(-1)) this._ring(n.pitch, n.vel, n.wait);
    }).catch(() => {});
  }

  _ring(pitch, vel, wait) {
    const { ctx } = this, t = ctx.currentTime + .004 + wait, src = ctx.createBufferSource(), g = ctx.createGain();
    // A string that is plucked again stops what it was playing.
    const old = this.ringing.get(pitch);
    if (old) { old.g.gain.setTargetAtTime(0, t, .008); old.src.stop(t + .06); }
    src.buffer = this.sounds.get(pitch);
    g.gain.value = vel * 1.5;
    src.connect(g).connect(this.out);
    src.start(t);
    const voice = { src, g };
    this.ringing.set(pitch, voice);
    src.onended = () => { g.disconnect(); if (this.ringing.get(pitch) === voice) this.ringing.delete(pitch); };
  }

  /** Nothing is worked out while the harp is out of sight. */
  rest(on) {
    if (!this.ctx || this.closed || this.ctx.state === 'closed') return;
    if (on) { clearTimeout(this.timer); this.timer = setTimeout(() => { if (this.ctx?.state === 'running') this.ctx.suspend(); }, 3000); }
    else { clearTimeout(this.timer); if (this.ctx.state !== 'running') this.wake(); }
  }

  close() { this.closed = true; clearTimeout(this.timer); if (this.ctx && this.ctx.state !== 'closed') this.ctx.close().catch(() => {}); }
}
