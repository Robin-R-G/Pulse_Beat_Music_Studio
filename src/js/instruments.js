// Built-in synthesised instruments and drum kits. No samples, no downloads.

export const SYNTHS = {
  epiano: { name: 'Electric Piano', gain: .34, fm: { ratio: 1, index: 1.6, decay: .5 }, oscs: [['sine', 0, 1], ['sine', 12, .18]], amp: [.003, 1.6, .12, .25] },
  piano: { name: 'Soft Piano', gain: .34, oscs: [['triangle', 0, 1], ['sine', 12, .35], ['sine', 19, .1]], filter: [700, 4200, .35, .5], amp: [.002, 1.1, .08, .2] },
  organ: { name: 'Organ', gain: .2, oscs: [['sine', 0, 1], ['sine', 12, .6], ['sine', 19, .35], ['sine', 24, .25]], amp: [.008, .1, .95, .06] },
  bass: { name: 'Synth Bass', gain: .4, oscs: [['sawtooth', 0, .7], ['square', -12, .4]], filter: [180, 1600, .18, 4], amp: [.004, .35, .6, .08] },
  sub: { name: '808 Sub', gain: .62, oscs: [['sine', 0, 1]], drop: .05, amp: [.002, 1.8, .25, .25] },
  lead: { name: 'Saw Lead', gain: .2, oscs: [['sawtooth', 0, 1, -8], ['sawtooth', 0, 1, 8]], filter: [1400, 3500, .3, 2], vibrato: 5, amp: [.01, .3, .75, .15] },
  square: { name: 'Retro Square', gain: .16, oscs: [['square', 0, 1]], filter: [3800, 0, .1, .5], amp: [.003, .15, .7, .05] },
  pluck: { name: 'Pluck', gain: .36, oscs: [['sawtooth', 0, .8, -5], ['triangle', 0, .8, 5]], filter: [350, 4500, .12, 3], amp: [.002, .28, .0, .18] },
  bell: { name: 'Bell', gain: .26, fm: { ratio: 3.5, index: 2.4, decay: .9 }, oscs: [['sine', 0, 1]], amp: [.002, 1.8, .0, .8] },
  pad: { name: 'Warm Pad', gain: .15, oscs: [['sawtooth', 0, 1, -11], ['sawtooth', 0, 1, 9], ['triangle', -12, .7]], filter: [900, 700, 1.2, .6], amp: [.45, .8, .85, .9] },
  strings: { name: 'Strings', gain: .15, oscs: [['sawtooth', 0, 1, -13], ['sawtooth', 0, 1, 12], ['sawtooth', 12, .3, 4]], filter: [2300, 500, .6, .4], vibrato: 4, amp: [.16, .5, .85, .35] },
};

const freq = p => 440 * 2 ** ((p - 69) / 12);

/** Instruments that are struck or plucked: real ones cannot vibrate or slide, so Perform starts without both. */
export const STRUCK = ['epiano', 'piano', 'organ', 'bell', 'pluck'];

/**
 * Starts a voice. Pass `dur` (seconds) for sequenced notes, or call `release()` for live ones.
 * `x` is optional expression, as described in perform.js.
 */
export function playSynth(ctx, dest, id, pitch, vel, t, dur, x) {
  const s = SYNTHS[id] ?? SYNTHS.epiano;
  const [, d, sus, r] = s.amp, a = s.amp[0] + (x?.soft ?? 0) * .09;
  const f = freq(pitch);
  const peak = s.gain * vel;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(peak, t + a);
  env.gain.setTargetAtTime(peak * sus, t + a, d / 3);
  const rel = ctx.createGain();
  env.connect(rel).connect(dest);
  if (x?.swell && dur > .2) {
    const k = .45 * Math.abs(x.swell);
    rel.gain.setValueAtTime(x.swell > 0 ? 1 - k : 1, t);
    rel.gain.linearRampToValueAtTime(x.swell > 0 ? 1 : 1 - k, t + dur);
  }
  let wobble;

  let into = env;
  if (s.filter) {
    const [base, amount, decay, q] = s.filter;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = q;
    // Slow sweeps sound the same when worked out 375 times a second, at a fifth less effort.
    if (decay >= .5) lp.frequency.automationRate = lp.Q.automationRate = 'k-rate';
    const track = Math.sqrt(f / 261.6);
    const top = ctx.sampleRate * .45;
    lp.frequency.setValueAtTime(Math.min(top, (base + amount * vel) * track), t);
    lp.frequency.setTargetAtTime(Math.min(top, base * track), t, decay);
    lp.connect(env);
    into = lp;
  }

  const oscs = [];
  const start = o => { o.start(t); oscs.push(o); };
  if (x?.vib && dur > .2) {
    const v = ctx.createOscillator();
    wobble = ctx.createGain();
    v.frequency.value = x.rate ?? 5.3;
    wobble.gain.setValueAtTime(0, t);
    wobble.gain.setValueAtTime(0, t + Math.min(dur * .5, x.delay ?? .2));
    wobble.gain.linearRampToValueAtTime(x.vib, t + Math.min(dur, (x.delay ?? .2) + .3));
    v.connect(wobble);
    start(v);
  }
  // Slides and vibrato move every oscillator of the voice together, so the tone stays the same.
  const bend = (o, detune) => {
    if (x?.from) {
      o.detune.setValueAtTime(detune + x.from * 100, t);
      o.detune.linearRampToValueAtTime(detune, t + (x.glide ?? .08));
    } else o.detune.value = detune;
    wobble?.connect(o.detune);
  };
  for (const [type, semis, level, detune = 0] of s.oscs) {
    const o = ctx.createOscillator();
    const of = freq(pitch + semis);
    o.type = type;
    bend(o, detune);
    if (s.drop) {
      o.frequency.setValueAtTime(of * 2.5, t);
      o.frequency.exponentialRampToValueAtTime(of, t + s.drop);
    } else o.frequency.value = of;
    if (s.fm) {
      const m = ctx.createOscillator(), mg = ctx.createGain();
      m.frequency.value = of * s.fm.ratio;
      bend(m, 0);
      mg.gain.setValueAtTime(of * s.fm.index * vel, t);
      mg.gain.setTargetAtTime(of * s.fm.index * .12, t, s.fm.decay);
      m.connect(mg).connect(o.frequency);
      start(m);
    }
    if (s.vibrato) {
      const v = ctx.createOscillator(), vg = ctx.createGain();
      v.frequency.value = 5.2;
      vg.gain.setValueAtTime(0, t);
      vg.gain.linearRampToValueAtTime(s.vibrato, t + .6);
      v.connect(vg).connect(o.detune);
      start(v);
    }
    const g = ctx.createGain();
    g.gain.value = level;
    o.connect(g).connect(into);
    start(o);
  }

  oscs[oscs.length - 1].onended = () => { rel.disconnect(); voice.ended = true; voice.onended?.(); };
  const voice = {
    release(at) {
      rel.gain.setTargetAtTime(0, at, r / 4);
      for (const o of oscs) o.stop(at + r * 1.8 + .02);
    },
    kill(at) {
      rel.gain.cancelScheduledValues(at);
      rel.gain.setTargetAtTime(0, at, .008);
      for (const o of oscs) o.stop(at + .05);
    },
  };
  if (dur != null) voice.release(t + dur);
  return voice;
}

// ── Drums ────────────────────────────────────────────────────────────

export const DRUM_LANES = ['Kick', 'Snare', 'Clap', 'Closed Hat', 'Open Hat', 'Low Tom', 'High Tom', 'Rim', 'Shaker', 'Crash'];

export const KITS = {
  studio: { name: 'Studio Kit', kick: [150, 52, .045, .22, .5], snare: [190, .12, .17, .75], hat: [7000, .035, .26], tom: [95, 150], drive: 1.3, crush: 0 },
  deep: { name: 'Deep 808 Kit', kick: [170, 43, .06, .75, .25], snare: [175, .09, .13, .85], hat: [8500, .025, .32], tom: [75, 120], drive: 1.6, crush: 0 },
  dusty: { name: 'Dusty Lo-Fi Kit', kick: [120, 58, .035, .16, .35], snare: [210, .09, .12, .65], hat: [5000, .028, .18], tom: [100, 160], drive: 2.6, crush: 40 },
};

const SR = 44100;
const kitCache = new Map();

function noise(seed) {
  let x = seed;
  return () => {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    return (x >>> 0) / 2147483648 - 1;
  };
}

function highpass(fc) {
  const k = Math.exp(-2 * Math.PI * fc / SR);
  let px = 0, py = 0;
  return x => { py = k * (py + x - px); px = x; return py; };
}

function make(len, fn) {
  const out = new Float32Array(Math.floor(len * SR));
  for (let i = 0; i < out.length; i++) out[i] = fn(i / SR);
  return out;
}

function sweep(from, to, tc) {
  let ph = 0;
  return t => { ph += 2 * Math.PI * (to + (from - to) * Math.exp(-t / tc)) / SR; return Math.sin(ph); };
}

function finish(data, kit, level) {
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    let v = Math.tanh(data[i] * kit.drive);
    if (kit.crush) v = Math.round(v * kit.crush) / kit.crush;
    data[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  const fade = Math.floor(SR * .01);
  for (let i = 0; i < data.length; i++) {
    data[i] *= level / peak * Math.min(1, (data.length - i) / fade);
  }
  const buf = new AudioBuffer({ length: data.length, sampleRate: SR, numberOfChannels: 1 });
  buf.copyToChannel(data, 0);
  return buf;
}

function buildKit(kit) {
  const [k0, k1, ktc, kd, click] = kit.kick;
  const [sf, st, sn, smix] = kit.snare;
  const [hf, hc, ho] = kit.hat;
  const hit = (seed, fc, len, env) => {
    const n = noise(seed), h1 = highpass(fc), h2 = highpass(fc);
    return make(len, t => h2(h1(n())) * env(t));
  };
  const metal = (fc, len, tc, seed) => {
    const n = noise(seed), h1 = highpass(fc), h2 = highpass(fc);
    const fs = [2.0, 3.01, 4.16, 5.43, 6.79, 8.21].map(m => m * 430);
    return make(len, t => {
      let m = 0;
      for (const f of fs) m += Math.sin(2 * Math.PI * f * t) > 0 ? .16 : -.16;
      return h2(h1(m + n() * .7)) * Math.exp(-t / tc);
    });
  };
  const tom = f => {
    const s = sweep(f * 1.7, f, .05), n = noise(77);
    return make(.5, t => s(t) * Math.exp(-t / .14) + n() * .06 * Math.exp(-t / .02));
  };

  const ks = sweep(k0 * 2, k1, ktc), kn = noise(11);
  const kick = make(Math.min(1.6, kd * 4), t => ks(t) * Math.exp(-t / kd) + kn() * click * Math.exp(-t / .003));
  const s1 = sweep(sf * 1.6, sf, .02), sN = noise(23), sH = highpass(1100);
  const snare = make(.45, t => s1(t) * .8 * Math.exp(-t / st) + sH(sN()) * smix * Math.exp(-t / sn));
  const clap = hit(37, 900, .4, t => {
    const burst = t < .03 ? Math.exp(-(t % .01) / .004) : 0;
    return burst + (t >= .03 ? Math.exp(-(t - .03) / .07) : 0);
  });
  const rim = make(.1, t => (Math.sin(2 * Math.PI * 1750 * t) + .6 * Math.sin(2 * Math.PI * 2630 * t)) * Math.exp(-t / .011));
  const shaker = hit(53, 5200, .16, t => Math.min(1, t / .02) * Math.exp(-t / .04));

  return [
    finish(kick, kit, .95), finish(snare, kit, .75), finish(clap, kit, .62),
    finish(metal(hf, .18, hc, 41), kit, .34), finish(metal(hf, .9, ho, 43), kit, .34),
    finish(tom(kit.tom[0]), kit, .75), finish(tom(kit.tom[1]), kit, .7),
    finish(rim, kit, .5), finish(shaker, kit, .32),
    finish(metal(3500, 2.2, .6, 47), kit, .42),
  ];
}

export function drumBuffer(kitId, lane) {
  const id = KITS[kitId] ? kitId : 'studio';
  if (!kitCache.has(id)) kitCache.set(id, buildKit(KITS[id]));
  return kitCache.get(id)[lane] ?? kitCache.get(id)[0];
}

export const playDrum = (ctx, dest, kitId, lane, vel, t) => playBuffer(ctx, dest, drumBuffer(kitId, lane), vel, t);

/** A pad holds either an imported sample ({ audioId }) or a built-in hit ({ drum: [kit, lane] }). */
export const padBuffer = (buffers, pad) => pad?.drum ? drumBuffer(...pad.drum) : buffers.get(pad?.audioId);

export function playPad(ctx, dest, buffers, pad, vel, t) {
  const buf = pad && padBuffer(buffers, pad);
  if (!buf) return { ended: true, release() {}, kill() {} };
  return playBuffer(ctx, dest, buf, vel * 10 ** (pad.gain / 20), t, 2 ** (pad.tune / 12));
}

function playBuffer(ctx, dest, buffer, vel, t, rate = 1) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  g.gain.value = vel;
  src.connect(g).connect(dest);
  src.start(t);
  const voice = {
    release() {},
    kill(at) {
      g.gain.setTargetAtTime(0, at, .005);
      src.stop(at + .03);
    },
  };
  src.onended = () => { g.disconnect(); voice.ended = true; voice.onended?.(); };
  return voice;
}

// One bar of 16 steps per lane. x = hit, o = soft hit.
export const BEATS = {
  boombap: { name: 'Boom Bap', bpm: 90, rows: { 0: 'x......x..x.....', 1: '....x.......x..o', 3: 'x.x.x.x.x.x.x.x.', 4: '..............x.' } },
  trap: { name: 'Trap', bpm: 140, rows: { 0: 'x.....x...x.....', 2: '........x.......', 3: 'x.x.x.xxx.x.xoxo', 4: '......x.........' } },
  house: { name: 'House', bpm: 124, rows: { 0: 'x...x...x...x...', 2: '....x.......x...', 3: 'o.o.o.o.o.o.o.o.', 4: '..x...x...x...x.' } },
  rock: { name: 'Rock', bpm: 116, rows: { 0: 'x.......x.x.....', 1: '....x.......x...', 3: 'x.x.x.x.x.x.x.x.' } },
  dembow: { name: 'Dembow', bpm: 95, rows: { 0: 'x...x...x...x...', 1: '...x..x....x..x.', 3: 'x.x.x.x.x.x.x.x.' } },
  afro: { name: 'Afro Groove', bpm: 104, rows: { 0: 'x.......x.......', 7: '...x..x....x.x..', 8: 'xoxoxoxoxoxoxoxo', 1: '............x...', 5: '......x.......x.' } },
  lofi: { name: 'Lo-Fi Chill', bpm: 78, rows: { 0: 'x.....ox..x.....', 1: '....x.......x...', 3: 'x.o.x.o.x.o.x.oo', 7: '.......o.......o' } },
};

export function beatNotes(id, bars) {
  const notes = [];
  for (let b = 0; b < bars; b++) {
    for (const [lane, row] of Object.entries(BEATS[id].rows)) {
      [...row].forEach((c, i) => {
        if (c !== '.') notes.push({ p: Number(lane), t: b * 4 + i / 4, d: .25, v: c === 'x' ? .9 : .5 });
      });
    }
  }
  return notes;
}
