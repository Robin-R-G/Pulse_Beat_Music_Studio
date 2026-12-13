// The effects library. Each entry describes its controls as data, so the effects panel, presets,
// saving, playback and export all work from this one list.
//
//   params   name -> { label, min, max, step, def, fmt } or { label, options, def }
//   build    (ctx, p, env) -> { input, output, set(p, env), nodes, stop }
//   latency  (p, sampleRate) -> samples of delay, which the engine compensates on other tracks
//   tail     seconds the effect keeps sounding after its input ends
//   env      { bpm, key } of the song

import { SCALES, NOTE_NAMES } from './music.js';
import { fmtPct, fmtDb } from './ui.js';

const db = v => 10 ** (v / 20);
const hz = v => v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
const ms = v => `${Math.round(v)} ms`, sec = v => `${v.toFixed(1)} s`, ratio = v => `${v.toFixed(1)}:1`;
const semis = v => `${v > 0 ? '+' : ''}${v} st`;
const num = (label, min, max, step, def, fmt = String) => ({ label, min, max, step, def, fmt });
const pct = (label, def, max = 1) => num(label, 0, max, .01, def, fmtPct);
const pick = (label, options, def) => ({ label, options, def });

/** Short-hands for building nodes in one context. Remembers them so they can be disconnected. */
function bench(ctx) {
  const nodes = [], sources = [], add = n => { nodes.push(n); return n; };
  const now = ctx instanceof OfflineAudioContext, last = new Map();
  return {
    nodes,
    /** Moves a control to a new value without a click. */
    to: (param, v) => {
      // A moving control costs far more than a still one, so controls only move when they have to.
      if ((last.get(param) ?? param.value) === v || Math.fround(v) === param.value && !last.has(param)) return;
      last.set(param, v);
      if (now) param.value = v; else param.setTargetAtTime(v, ctx.currentTime, .015);
    },
    gain: (v = 1) => { const g = add(ctx.createGain()); g.gain.value = v; return g; },
    filter: (type, f, gain = 0, q = .7) => {
      const b = add(ctx.createBiquadFilter());
      b.type = type; b.frequency.value = Math.min(f, ctx.sampleRate * .45); b.gain.value = gain; b.Q.value = q;
      // Worked out once per block instead of for every sample: much cheaper, and just as smooth here.
      for (const k of [b.frequency, b.gain, b.Q, b.detune]) k.automationRate = 'k-rate';
      return b;
    },
    delay: (t, max = 1) => { const d = add(ctx.createDelay(max)); d.delayTime.value = t; return d; },
    lfo: f => { const o = add(ctx.createOscillator()); o.frequency.value = f; o.start(); sources.push(o); return o; },
    worklet: (name, p, inputs = 1) => add(new AudioWorkletNode(ctx, `pulsar-${name}`, {
      numberOfInputs: inputs, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { p },
    })),
    stereo: n => { n.channelCount = 2; n.channelCountMode = 'explicit'; return n; },
    split: () => add(ctx.createChannelSplitter(2)),
    merge: () => add(ctx.createChannelMerger(2)),
    stop() {
      for (const s of sources) s.stop();
      for (const n of nodes) { n.port?.postMessage('stop'); n.disconnect(); }
    },
  };
}

const chain = (...nodes) => nodes.reduce((a, b) => { a.connect(b); return b; });
/** Dry stays at full level up to 50% mix, so adding an effect does not thin out the sound. */
const blend = mix => [Math.min(1, 2 * (1 - mix)), Math.min(1, 2 * mix)];

const beatTimes = [['.25', '1/16'], ['0.3333', '1/8 triplet'], ['.5', '1/8'], ['.75', '1/8 dotted'], ['1', '1/4'], ['1.5', '1/4 dotted'], ['2', '1/2'], ['free', 'Free (ms)']];
const delayTime = (p, env) => Math.min(4, p.time === 'free' ? p.ms / 1000 : +p.time * 60 / env.bpm);

/** Effects that are one browser worklet with no extra wiring. */
const simple = (worklet, extra = p => p, latency) => ({
  latency,
  build(ctx, p, env) {
    const b = bench(ctx), n = b.worklet(worklet, extra(p, env));
    return { input: n, output: n, reader: n, set: (q, e) => n.port.postMessage(extra(q, e)), ...b };
  },
});

const colour = (mode, p) => ({ mode, ...p });
const tuneNotes = (p, env) => {
  if (p.scale === 'all') return Array(12).fill(true);
  const song = p.key === 'song', root = song ? env.key.root : +p.key, scale = song || p.scale === 'song' ? env.key.scale : p.scale;
  return Array.from({ length: 12 }, (_, i) => SCALES[scale][1].includes((i - root + 12) % 12));
};
const psolaLatency = (p, sr) => 2048 * Math.ceil(sr / 48000);

// ── One-control tone effects ─────────────────────────────────────────

const oneKnob = (name, about, label, setup) => ({
  name, about, group: 'One-knob tone',
  params: { amount: pct(label, .5) },
  build(ctx, p) {
    const b = bench(ctx), input = b.gain(), { out, set } = setup(b, input, p.amount);
    set(p.amount);
    return { input, output: out, set: q => set(q.amount), ...b };
  },
});

export const EFFECTS = {
  eq: {
    name: 'Parametric EQ', about: 'Shape the tone on a curve', group: 'Tone', wide: true, curve: true,
    params: {
      hp: num('Low cut', 20, 1000, 1, 20, v => v <= 20 ? 'Off' : hz(v)),
      lowF: num('Low freq', 40, 500, 1, 150, hz), lowG: num('Low', -18, 18, .5, 0, fmtDb),
      aF: num('Mid 1 freq', 80, 4000, 1, 500, hz), aG: num('Mid 1', -18, 18, .5, 0, fmtDb), aQ: num('Mid 1 width', .3, 8, .1, 1, v => `Q ${v.toFixed(1)}`),
      bF: num('Mid 2 freq', 300, 12000, 1, 2800, hz), bG: num('Mid 2', -18, 18, .5, 0, fmtDb), bQ: num('Mid 2 width', .3, 8, .1, 1, v => `Q ${v.toFixed(1)}`),
      highF: num('High freq', 1500, 16000, 1, 8000, hz), highG: num('High', -18, 18, .5, 0, fmtDb),
      lp: num('High cut', 1000, 20000, 1, 20000, v => v >= 20000 ? 'Off' : hz(v)),
      out: num('Output', -18, 18, .5, 0, fmtDb),
    },
    /** Filter settings in order: [type, frequency, gain, Q]. Shared with the on-screen curve. */
    bands: p => [
      p.hp > 20 ? ['highpass', p.hp, 0, 0] : ['peaking', 20, 0, 1], ['lowshelf', p.lowF, p.lowG, 1], ['peaking', p.aF, p.aG, p.aQ],
      ['peaking', p.bF, p.bG, p.bQ], ['highshelf', p.highF, p.highG, 1], p.lp < 20000 ? ['lowpass', p.lp, 0, 0] : ['peaking', 20, 0, 1],
    ],
    build(ctx, p) {
      const b = bench(ctx), input = b.gain(), output = b.gain(db(p.out));
      const filters = EFFECTS.eq.bands(p).map(([t, f, g, q]) => b.filter(t, f, g, q));
      // Bands that change nothing are left out of the path, which saves their work.
      let wired;
      const wire = bands => {
        const on = bands.map(([t, , g]) => t === 'highpass' || t === 'lowpass' || g !== 0), key = on.join();
        if (key === wired) return;
        wired = key;
        for (const n of [input, ...filters]) n.disconnect();
        chain(input, ...filters.filter((_, i) => on[i]), output);
      };
      wire(EFFECTS.eq.bands(p));
      return {
        input, output, ...b,
        set(q) {
          wire(EFFECTS.eq.bands(q));
          EFFECTS.eq.bands(q).forEach(([t, f, g, w], i) => {
            const n = filters[i];
            if (n.type !== t) n.type = t;
            b.to(n.frequency, Math.min(f, ctx.sampleRate * .45)); b.to(n.gain, g); b.to(n.Q, w);
          });
          b.to(output.gain, db(q.out));
        },
      };
    },
  },

  comp: {
    name: 'Compressor', about: 'Evens out loud and quiet moments', group: 'Dynamics', reads: 'gr',
    params: {
      threshold: num('Threshold', -60, 0, 1, -22, fmtDb), ratio: num('Ratio', 1, 20, .5, 4, ratio), attack: num('Attack', .1, 100, .1, 8, v => `${v.toFixed(1)} ms`),
      release: num('Release', 20, 1000, 5, 160, ms), makeup: num('Makeup', -12, 24, .5, 4, fmtDb), mix: pct('Mix', 1),
    },
    ...simple('dynamics'),
  },
  multi: {
    name: 'Multiband Compressor', about: 'Controls lows, mids and highs separately', group: 'Dynamics', reads: 'gr', wide: true,
    params: {
      xlow: num('Low/mid split', 60, 500, 5, 180, hz), xhigh: num('Mid/high split', 1000, 10000, 50, 3500, hz), ratio: num('Ratio', 1, 10, .1, 2.5, ratio),
      tlow: num('Low threshold', -50, 0, 1, -24, fmtDb), tmid: num('Mid threshold', -50, 0, 1, -26, fmtDb), thigh: num('High threshold', -50, 0, 1, -30, fmtDb),
      glow: num('Low level', -12, 12, .5, 1, fmtDb), gmid: num('Mid level', -12, 12, .5, 1, fmtDb), ghigh: num('High level', -12, 12, .5, 1, fmtDb),
      attack: num('Attack', .5, 80, .5, 12, ms), release: num('Release', 30, 800, 5, 160, ms),
    },
    ...simple('multiband'),
  },
  limiter: {
    name: 'Limiter', about: 'Stops peaks at a fixed ceiling', group: 'Dynamics', reads: 'gr',
    params: { gain: num('Input', 0, 24, .5, 3, fmtDb), ceiling: num('Ceiling', -18, 0, .1, -1, fmtDb) },
    latency: (p, sr) => Math.max(16, Math.round(sr * .004)),
    build(ctx, p) {
      const b = bench(ctx), input = b.gain(db(p.gain)), lim = b.worklet('master', {});
      input.connect(lim);
      lim.parameters.get('ceiling').value = db(p.ceiling);
      return { input, output: lim, reader: lim, set: q => { b.to(input.gain, db(q.gain)); lim.parameters.get('ceiling').value = db(q.ceiling); }, ...b };
    },
  },
  gate: {
    name: 'Noise Gate', about: 'Silences gaps between phrases', group: 'Dynamics', reads: 'gr',
    params: {
      threshold: num('Threshold', -80, 0, 1, -45, fmtDb), range: num('Reduction', 3, 80, 1, 30, v => `-${v} dB`),
      attack: num('Attack', .1, 50, .1, 2, v => `${v.toFixed(1)} ms`), hold: num('Hold', 0, 500, 5, 80, ms), release: num('Release', 10, 1000, 5, 150, ms),
    },
    ...simple('dynamics', p => ({ mode: 'gate', ...p })),
  },

  reverb: {
    name: 'Reverb', about: 'Room, hall or plate', group: 'Space', tail: p => p.decay,
    params: {
      type: pick('Space', [['room', 'Room'], ['hall', 'Hall'], ['plate', 'Plate']], 'hall'), mix: pct('Mix', .2), decay: num('Decay', .2, 8, .1, 2, sec),
      pre: num('Pre-delay', 0, 150, 1, 12, ms), low: num('Low cut', 20, 800, 5, 160, hz), high: num('High cut', 1500, 18000, 100, 11000, hz),
    },
    build(ctx, p) {
      const b = bench(ctx), [d, w] = blend(p.mix), input = b.stereo(b.gain()), output = b.gain(), dry = b.gain(d), wet = b.gain(w);
      const pre = b.delay(p.pre / 1000, .2), room = b.worklet('room', { type: p.type, decay: p.decay }), lo = b.filter('highpass', p.low), hi = b.filter('lowpass', p.high);
      chain(input, dry, output);
      chain(input, pre, room, lo, hi, wet, output);
      return {
        input, output, ...b,
        set(q) {
          const [a, c] = blend(q.mix);
          b.to(dry.gain, a); b.to(wet.gain, c); b.to(pre.delayTime, q.pre / 1000); b.to(lo.frequency, q.low); b.to(hi.frequency, q.high);
          room.port.postMessage({ type: q.type, decay: q.decay });
        },
      };
    },
  },
  vocalverb: {
    name: 'Vocal Reverb', about: 'Plate that steps back while you sing', group: 'Space', tail: p => p.decay,
    params: {
      mix: pct('Mix', .25), decay: num('Decay', .4, 5, .1, 1.8, sec), pre: num('Pre-delay', 0, 150, 1, 45, ms),
      duck: pct('Step back', .5), bright: pct('Brightness', .5),
    },
    build(ctx, p) {
      const b = bench(ctx), [d, w] = blend(p.mix), input = b.stereo(b.gain()), output = b.gain(), dry = b.gain(d), wet = b.gain(w);
      const pre = b.delay(p.pre / 1000, .2), room = b.worklet('room', { type: 'plate', decay: p.decay });
      const lo = b.filter('highpass', 220), ess = b.filter('highshelf', 6000, -12 + p.bright * 14);
      const duckTo = q => ({ threshold: -38, ratio: 1 + q.duck * 5, attack: 8, release: 260, makeup: 0 });
      const duck = b.worklet('dynamics', duckTo(p), 2);
      chain(input, dry, output);
      chain(input, pre, lo, ess, room, duck, wet, output);
      input.connect(duck, 0, 1);
      return {
        input, output, ...b,
        set(q) {
          const [a, c] = blend(q.mix);
          b.to(dry.gain, a); b.to(wet.gain, c); b.to(pre.delayTime, q.pre / 1000); b.to(ess.gain, -12 + q.bright * 14);
          duck.port.postMessage(duckTo(q)); room.port.postMessage({ decay: q.decay });
        },
      };
    },
  },
  shimmer: {
    name: 'Shimmer', about: 'Reverb that climbs an octave', group: 'Space', tail: p => p.decay * 2,
    params: { mix: pct('Mix', .3), amount: pct('Shimmer', .5, .9), decay: num('Decay', 1, 8, .1, 4, sec), high: num('High cut', 1500, 16000, 100, 8000, hz) },
    build(ctx, p) {
      const b = bench(ctx), [d, w] = blend(p.mix), input = b.stereo(b.gain()), output = b.gain(), dry = b.gain(d), wet = b.gain(w);
      const room = b.worklet('room', { type: 'hall', decay: p.decay }), up = b.worklet('octave', { ratio: 2 }), loop = b.gain(p.amount * .8), back = b.delay(.03), hi = b.filter('lowpass', p.high), lo = b.filter('highpass', 250);
      chain(input, dry, output);
      chain(input, room, hi, lo, wet, output);
      chain(lo, up, loop, back, room);
      return {
        input, output, ...b,
        set(q) { const [a, c] = blend(q.mix); b.to(dry.gain, a); b.to(wet.gain, c); b.to(loop.gain, q.amount * .8); b.to(hi.frequency, q.high); room.port.postMessage({ decay: q.decay }); },
      };
    },
  },
  dereverb: {
    name: 'De-Reverb', about: 'Turns down room echo in a recording', group: 'Space',
    params: { amount: pct('Amount', .5) },
    ...simple('dereverb', p => p, () => 2048),
  },
  delay: {
    name: 'Echo & Delay', about: 'In time with the song, or free', group: 'Space', tail: p => 1 + 6 * p.feedback,
    params: {
      mode: pick('Style', [['stereo', 'Straight'], ['pingpong', 'Ping-pong']], 'stereo'), time: pick('Time', beatTimes, '.5'), ms: num('Free time', 20, 2000, 5, 350, ms),
      feedback: pct('Repeats', .35, .9), mix: pct('Mix', .25), low: num('Low cut', 20, 1000, 5, 150, hz), high: num('High cut', 800, 16000, 100, 7000, hz),
    },
    build(ctx, p, env) {
      const b = bench(ctx), [d, w] = blend(p.mix), input = b.stereo(b.gain()), output = b.gain(), dry = b.gain(d), wet = b.gain(w);
      const L = b.delay(0, 4.1), R = b.delay(0, 4.1), fbL = b.gain(), fbR = b.gain(), crossL = b.gain(), crossR = b.gain(), split = b.split(), merge = b.merge();
      const monoIn = b.gain(.5), inL = b.gain(), inR = b.gain(), lo = b.filter('highpass', p.low), hi = b.filter('lowpass', p.high);
      chain(input, dry, output);
      chain(input, lo, hi, split);
      // Straight keeps left and right apart. Ping-pong feeds both into the left tap, which answers on the right.
      split.connect(inL, 0).connect(L); split.connect(inR, 1).connect(R);
      split.connect(monoIn, 0); split.connect(monoIn, 1);
      monoIn.connect(L);
      chain(L, fbL, L); chain(R, fbR, R);
      chain(L, crossL, R); chain(R, crossR, L);
      L.connect(merge, 0, 0); R.connect(merge, 0, 1);
      chain(merge, wet, output);
      const set = (q, e) => {
        const [a, c] = blend(q.mix), pp = q.mode === 'pingpong' ? 1 : 0, t = delayTime(q, e);
        b.to(dry.gain, a); b.to(wet.gain, c); b.to(lo.frequency, q.low); b.to(hi.frequency, q.high);
        b.to(L.delayTime, t); b.to(R.delayTime, t);
        b.to(inL.gain, 1 - pp); b.to(inR.gain, 1 - pp); b.to(monoIn.gain, pp * .7);
        b.to(fbL.gain, pp ? 0 : q.feedback); b.to(fbR.gain, pp ? 0 : q.feedback);
        b.to(crossL.gain, pp ? Math.max(.5, q.feedback) : 0); b.to(crossR.gain, pp ? q.feedback : 0);
      };
      for (const n of [L, R]) n.delayTime.value = delayTime(p, env);
      set(p, env);
      return { input, output, set, ...b };
    },
  },

  tune: {
    name: 'Pitch Correction', about: 'Pulls a single voice onto the notes of a key', group: 'Voice', reads: 'note',
    params: {
      key: pick('Key', [['song', 'Song key'], ...NOTE_NAMES.map((n, i) => [String(i), n])], 'song'),
      scale: pick('Scale', [['song', 'Song scale'], ['all', 'All notes'], ...Object.entries(SCALES).map(([id, [n]]) => [id, n])], 'song'),
      strength: pct('Strength', .85), speed: num('Glide', 0, 250, 1, 35, v => v < 2 ? 'Instant' : `${v} ms`),
    },
    ...simple('voice', (p, env) => ({ mode: 'tune', strength: p.strength, speed: p.speed, notes: tuneNotes(p, env) }), psolaLatency),
  },
  voice: {
    name: 'Voice Changer', about: 'Deeper, smaller, robotic or doubled', group: 'Voice',
    params: {
      pitch: num('Pitch', -12, 12, 1, 0, semis), formant: num('Voice size', -8, 8, .5, 0, v => v === 0 ? 'Natural' : v < 0 ? `${-v} larger` : `${v} smaller`),
      mono: pick('Robot', [['off', 'Off'], ['on', 'Hold one note']], 'off'), note: num('Robot note', 36, 72, 1, 48, v => NOTE_NAMES[v % 12] + (Math.floor(v / 12) - 1)),
      ring: pct('Metallic', 0), ringHz: num('Metallic tone', 20, 400, 5, 70, hz), double: pct('Doubling', 0),
    },
    ...simple('voice', p => ({ pitch: p.pitch, formant: p.formant, mono: p.mono === 'on', monoNote: p.note, ring: p.ring, ringHz: p.ringHz, double: p.double }), psolaLatency),
  },

  saturation: {
    name: 'Saturation', about: 'Gentle warmth to heavy fuzz', group: 'Colour',
    params: { drive: pct('Drive', .2), tone: num('Tone', 1000, 20000, 100, 20000, hz), mix: pct('Mix', 1) },
    ...simple('colour', p => colour('sat', p)),
  },
  tape: {
    name: 'Tape Warmth', about: 'Soft peaks, round highs, slight sway', group: 'Colour',
    params: { drive: pct('Warmth', .35), tone: num('High loss', 3000, 20000, 100, 13000, hz), wow: pct('Sway', .15), mix: pct('Mix', 1) },
    ...simple('colour', p => colour('tape', p), (p, sr) => Math.round(sr * .002)),
  },
  distortion: {
    name: 'Distortion', about: 'Hard, uneven clipping', group: 'Colour',
    params: { drive: pct('Drive', .4), tone: num('Tone', 800, 16000, 100, 5500, hz), mix: pct('Mix', 1) },
    ...simple('colour', p => colour('dist', p)),
  },
  crush: {
    name: 'Bitcrusher', about: 'Old sampler grit', group: 'Colour',
    params: { bits: num('Bits', 2, 16, 1, 8, v => `${v} bit`), down: num('Sample hold', 1, 40, 1, 6, v => `${v}x`), mix: pct('Mix', 1) },
    ...simple('colour', p => colour('crush', p)),
  },
  amp: {
    name: 'Guitar Amp & Cabinet', about: 'Three amp voicings into a speaker', group: 'Colour', wide: true,
    params: {
      model: pick('Amp', [['clean', 'Glass (clean)'], ['crunch', 'Ember (crunch)'], ['lead', 'Furnace (lead)']], 'crunch'),
      cab: pick('Cabinet', [['small', 'Small open back'], ['twin', 'Wide pair'], ['stack', 'Tall stack'], ['none', 'No cabinet']], 'twin'),
      gain: pct('Gain', .5), bass: num('Bass', -12, 12, .5, 0, fmtDb), mid: num('Middle', -12, 12, .5, 0, fmtDb), treble: num('Treble', -12, 12, .5, 0, fmtDb), level: num('Level', -18, 12, .5, 0, fmtDb),
    },
    build(ctx, p) {
      const AMP = { clean: ['sat', .02, .25, 90, 1], crunch: ['dist', .12, .55, 130, .8], lead: ['dist', .35, 1, 180, .62] };
      const CAB = { small: [110, 450, 3, 2600, 5, 5200], twin: [80, 400, -2, 3000, 4, 5800], stack: [65, 120, 4, 2400, 4, 4600], none: [20, 400, 0, 2600, 0, 20000] };
      const push = q => { const [mode, from, to] = AMP[q.model]; return { mode, drive: from + (to - from) * q.gain }; };
      const b = bench(ctx), input = b.gain(), tight = b.filter('highpass', 90), drive = b.worklet('colour', push(p)), power = b.worklet('colour', { mode: 'sat', drive: .06 });
      const bass = b.filter('lowshelf', 180), mid = b.filter('peaking', 650, 0, .7), treble = b.filter('highshelf', 2600);
      const cLow = b.filter('highpass', 80), cBody = b.filter('peaking', 400, 0, 1.2), cBite = b.filter('peaking', 2800, 0, 1.1), cHigh = b.filter('lowpass', 5000, 0, 1), cHigh2 = b.filter('lowpass', 5500, 0, 0), output = b.gain();
      chain(input, tight, drive, bass, mid, treble, power, cLow, cBody, cBite, cHigh, cHigh2, output);
      const set = q => {
        const [, , , cut, level] = AMP[q.model], [lo, bf, bg, pf, pg, hi] = CAB[q.cab], top = Math.min(hi, ctx.sampleRate * .45);
        drive.port.postMessage(push(q));
        b.to(tight.frequency, cut); b.to(bass.gain, q.bass); b.to(mid.gain, q.mid); b.to(treble.gain, q.treble);
        b.to(cLow.frequency, lo); b.to(cBody.frequency, bf); b.to(cBody.gain, bg); b.to(cBite.frequency, pf); b.to(cBite.gain, pg);
        b.to(cHigh.frequency, top); b.to(cHigh2.frequency, Math.min(top * 1.15, ctx.sampleRate * .45)); b.to(output.gain, db(q.level) * level);
      };
      set(p);
      return { input, output, set, ...b };
    },
  },

  chorus: {
    name: 'Chorus', about: 'Wider, gently moving copies', group: 'Movement',
    params: { mix: pct('Mix', .35), rate: num('Speed', .05, 5, .05, .8, v => `${v.toFixed(2)} Hz`), depth: pct('Depth', .5), width: pct('Width', 1) },
    build(ctx, p) {
      const b = bench(ctx), [d, w] = blend(p.mix), input = b.stereo(b.gain()), output = b.gain(), dry = b.gain(d), wet = b.gain(w), lfo = b.lfo(p.rate), merge = b.merge();
      const sides = [1, -1].map((sign, i) => {
        const line = b.delay(.014 + i * .005, .06), depth = b.gain(0), send = b.gain(), pan = b.gain(1), other = b.gain(0);
        chain(input, send, line); chain(lfo, depth).connect(line.delayTime);
        line.connect(pan).connect(merge, 0, i); line.connect(other).connect(merge, 0, 1 - i);
        send.channelCount = 1; send.channelCountMode = 'explicit';
        return { sign, depth, pan, other };
      });
      chain(input, dry, output); chain(merge, wet, output);
      const set = q => {
        const [a, c] = blend(q.mix);
        b.to(dry.gain, a); b.to(wet.gain, c); b.to(lfo.frequency, q.rate);
        for (const s of sides) { b.to(s.depth.gain, s.sign * q.depth * .006); b.to(s.pan.gain, .5 + q.width * .5); b.to(s.other.gain, .5 - q.width * .5); }
      };
      set(p);
      return { input, output, set, ...b };
    },
  },
  vibrato: {
    name: 'Vibrato', about: 'Wavers the pitch', group: 'Movement',
    params: { rate: num('Speed', .5, 12, .1, 5, v => `${v.toFixed(1)} Hz`), depth: pct('Depth', .35) },
    latency: (p, sr) => Math.round(sr * .006),
    build(ctx, p) {
      const b = bench(ctx), line = b.stereo(b.delay(.006, .03)), lfo = b.lfo(p.rate), depth = b.gain(0);
      chain(lfo, depth).connect(line.delayTime);
      // The pitch swing is depth times speed, so depth is divided by speed to keep it even.
      const set = q => { b.to(lfo.frequency, q.rate); b.to(depth.gain, Math.min(.005, q.depth * .06 / (2 * Math.PI * q.rate))); };
      set(p);
      return { input: line, output: line, set, ...b };
    },
  },
  widener: {
    name: 'Stereo Widener', about: 'Spreads a sound; collapses cleanly to mono', group: 'Movement',
    params: { width: num('Width', 0, 2, .01, 1.4, fmtPct), spread: pct('Spread mono', .3) },
    build(ctx, p) {
      const b = bench(ctx), input = b.stereo(b.gain()), split = b.split(), merge = b.merge(), output = b.gain(), inv = b.gain(-1);
      const mid = b.gain(.5), side = b.gain(.5), width = b.gain(p.width), line = b.delay(.011), cut = b.filter('highpass', 250), spread = b.gain(0);
      input.connect(split);
      split.connect(mid, 0); split.connect(mid, 1); split.connect(side, 0); split.connect(inv, 1).connect(side);
      chain(side, width); chain(mid, line, cut, spread, width);
      // Whatever is added to the left is taken from the right, so the mono sum stays the same.
      const flip = b.gain(-1);
      mid.connect(merge, 0, 0); mid.connect(merge, 0, 1);
      width.connect(merge, 0, 0); chain(width, flip).connect(merge, 0, 1);
      merge.connect(output);
      const set = q => { b.to(width.gain, q.width); b.to(spread.gain, q.spread * .8); };
      set(p);
      return { input, output, set, ...b };
    },
  },

  air: oneKnob('Air', 'Opens up the very top', 'Air', (b, i) => { const f = b.filter('highshelf', 10000); i.connect(f); return { out: f, set: a => b.to(f.gain, a * 10) }; }),
  warmth: oneKnob('Warmth', 'Fuller lows, softer edge', 'Warmth', (b, i, first) => {
    const lo = b.filter('lowshelf', 220), hi = b.filter('highshelf', 5500), sat = b.worklet('colour', { mode: 'sat', drive: first * .14 });
    chain(i, sat, lo, hi);
    return { out: hi, set: a => { b.to(lo.gain, a * 5); b.to(hi.gain, a * -4); sat.port.postMessage({ drive: a * .14 }); } };
  }),
  presence: oneKnob('Presence', 'Brings words and picks forward', 'Presence', (b, i) => {
    const cut = b.filter('peaking', 350, 0, .9), up = b.filter('peaking', 3400, 0, .8);
    chain(i, cut, up);
    return { out: up, set: a => { b.to(cut.gain, a * -3); b.to(up.gain, a * 7); } };
  }),
  body: oneKnob('Body', 'Adds weight to thin sounds', 'Body', (b, i) => { const f = b.filter('peaking', 180, 0, .7), g = b.filter('highpass', 40); chain(i, g, f); return { out: f, set: a => b.to(f.gain, a * 9) }; }),
  soften: oneKnob('Soften', 'Tames harsh highs', 'Soften', (b, i) => {
    const a1 = b.filter('peaking', 3800, 0, .9), hi = b.filter('lowpass', 20000, 0, 0);
    chain(i, a1, hi);
    return { out: hi, set: a => { b.to(a1.gain, a * -7); b.to(hi.frequency, 20000 * .22 ** a); } };
  }),
  telephone: oneKnob('Telephone', 'Small-speaker sound', 'Amount', (b, i) => {
    const lo = b.filter('highpass', 20, 0, 0), hi = b.filter('lowpass', 20000, 0, 0), mid = b.filter('peaking', 1500, 0, .8);
    chain(i, lo, hi, mid);
    return { out: mid, set: a => { b.to(lo.frequency, 20 * 25 ** a); b.to(hi.frequency, 20000 * .14 ** a); b.to(mid.gain, a * 8); } };
  }),
};

export const GROUPS = ['Tone', 'One-knob tone', 'Dynamics', 'Space', 'Voice', 'Colour', 'Movement'];

export const defaults = type => Object.fromEntries(Object.entries(EFFECTS[type].params).map(([k, d]) => [k, d.def]));

/** A new effect for a track. Unknown settings are ignored, and missing ones filled in. */
export function makeEffect(type, p = {}, on = true) {
  const known = defaults(type);
  for (const k in known) if (k in p) known[k] = p[k];
  return { id: crypto.randomUUID(), type, on, p: known };
}

const live = track => track.fx.chain.filter(f => f.on && EFFECTS[f.type]);
export const chainLatency = (track, sr) => live(track).reduce((n, f) => n + (EFFECTS[f.type].latency?.(f.p, sr) ?? 0), 0);
export const chainTail = track => live(track).reduce((n, f) => n + (EFFECTS[f.type].tail?.(f.p) ?? .05), 0);

/** Level in dB of the EQ curve at each frequency. */
let curveCtx;
export function eqCurve(p, freqs) {
  curveCtx ??= new OfflineAudioContext(1, 1, 48000);
  const sum = new Float32Array(freqs.length).fill(p.out), mag = new Float32Array(freqs.length), phase = new Float32Array(freqs.length);
  for (const [type, f, g, q] of EFFECTS.eq.bands(p)) {
    const b = new BiquadFilterNode(curveCtx, { type, frequency: f, gain: g, Q: q });
    b.getFrequencyResponse(freqs, mag, phase);
    for (let i = 0; i < sum.length; i++) sum[i] += 20 * Math.log10(mag[i] + 1e-6);
  }
  return sum;
}
