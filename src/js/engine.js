// Audio engine. Playback and export share buildGraph() and the schedule*() functions,
// so an exported file is the same signal path the user hears.

import { playSynth, playDrum, playPad } from './instruments.js';
import { EFFECTS, chainLatency, chainTail } from './effects.js';

const WORKLETS = new URL('./worklets.js', import.meta.url);
const LOOKAHEAD = .25;
const MAX_ALIGN = .6;
const monoSound = { channelCount: 2, channelCountMode: 'explicit' };
// The browser's audio nodes fade in over their first milliseconds. Offline renders start
// with this much silence, which is cut off again, so the first beat keeps its attack.
const PREROLL = .5;
const db = v => 10 ** (v / 20);

function setParam(ctx, param, value, now) {
  if (now) param.value = value;
  else param.setTargetAtTime(value, ctx.currentTime, .015);
}

// ── Delay compensation ───────────────────────────────────────────────
// Some effects need to look ahead. Every track is delayed to match the slowest one, and
// recording, the metronome and exports take the total into account.

const masterSamples = sr => Math.max(16, Math.round(sr * .004)) + Math.round(sr * .002);
const trackSamples = (p, sr) => Math.min(Math.floor(sr * MAX_ALIGN), Math.max(0, ...p.tracks.map(t => chainLatency(t, sr))));
/** Seconds between a sound entering a track and leaving the master. */
export const pathLatency = (p, sr) => (trackSamples(p, sr) + masterSamples(sr)) / sr;

// ── Signal graph ─────────────────────────────────────────────────────

/** Node helpers bound to one context. */
const kit = ctx => ({
  gain(v) { const g = ctx.createGain(); g.gain.value = v; return g; },
  filter(type, f, q) {
    const b = ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f;
    if (q) b.Q.value = q;
    return b;
  },
});

/** One mixer channel: input, the track's effect chain, delay compensation, then fader and pan. */
function buildStrip(ctx, bus, live) {
  const { gain } = kit(ctx);
  const s = {
    input: gain(1), duck: gain(1), align: ctx.createDelay(MAX_ALIGN + .1), fader: gain(.8), pan: ctx.createStereoPanner(), gate: gain(1),
    effects: new Map(), wiring: null, readings: new Map(), peak: 0,
  };
  s.input.connect(s.duck);
  s.duck.connect(s.align).connect(s.fader).connect(s.pan).connect(s.gate).connect(bus);

  const drop = e => { e.input.disconnect(); e.output.disconnect(); e.stop(); };

  /** Connects the effects that are switched on, in order. Existing ones keep running, so echoes carry on. */
  const rewire = (chain, env) => {
    s.input.disconnect();
    for (const e of s.effects.values()) e.output.disconnect();
    const keep = new Set(chain.map(f => f.id));
    for (const [id, e] of s.effects) if (!keep.has(id)) { drop(e); s.effects.delete(id); s.readings.delete(id); }
    let from = s.input;
    for (const f of chain) {
      let e = s.effects.get(f.id);
      if (!e) {
        e = EFFECTS[f.type].build(ctx, f.p, env);
        if (e.reader) e.reader.port.onmessage = ({ data }) => s.readings.set(f.id, data);
        s.effects.set(f.id, e);
      }
      from.connect(e.input);
      // An effect whose input and output are one node was just disconnected; that is fine, it is rewired here.
      from = e.output;
    }
    from.connect(s.duck);
  };

  s.setChain = (fx, env, now) => {
    const chain = fx.chain.filter(f => f.on && EFFECTS[f.type]), wiring = chain.map(f => f.id).join();
    if (wiring !== s.wiring) {
      const first = s.wiring === null;
      s.wiring = wiring;
      if (now || first || !live) rewire(chain, env);
      else {
        // A very short dip hides the click of changing cables while sound is running.
        s.next = [chain, env];
        s.duck.gain.setTargetAtTime(0, ctx.currentTime, .004);
        clearTimeout(s.timer);
        s.timer = setTimeout(() => { rewire(...s.next); s.duck.gain.setTargetAtTime(1, ctx.currentTime, .006); }, 25);
        return;
      }
    } else if (s.next) s.next = [chain, env];
    if (live) for (const f of chain) s.effects.get(f.id)?.set(f.p, env);
  };
  s.remove = () => {
    clearTimeout(s.timer);
    s.input.disconnect();
    for (const e of s.effects.values()) drop(e);
    s.gate.disconnect();
  };
  if (live) {
    s.meter = ctx.createAnalyser();
    s.meter.fftSize = 1024;
    s.gate.connect(s.meter);
  }
  return s;
}

function applyStrip(ctx, s, track, project, slowest, solo, now) {
  const set = (p, v) => setParam(ctx, p, v, now);
  s.setChain(track.fx, { bpm: project.bpm, key: project.key }, now);
  const wait = Math.max(0, slowest - chainLatency(track, ctx.sampleRate)) / ctx.sampleRate;
  if (s.wait !== wait) s.align.delayTime.value = s.wait = wait;
  set(s.fader.gain, track.volume);
  set(s.pan.pan, track.pan);
  set(s.gate.gain, track.muted || (solo && !track.soloed) ? 0 : 1);
}

const bandSettings = (m, on) => ({
  off: !on || m.ratio <= 1.001, xlow: 160, xhigh: 4000, ratio: m.ratio, tlow: m.tlow, tmid: m.tmid, thigh: m.thigh,
  glow: 0, gmid: 0, ghigh: 0, attack: m.attack, release: m.release,
});
const tapeSettings = (m, on) => ({ mode: 'tape', drive: m.tape * .5, ref: .8, tone: 20000 - m.tape * 6000, mix: on && m.tape > 0 ? 1 : 0 });

export async function buildGraph(ctx, project, { bypassMaster = false } = {}) {
  await ctx.audioWorklet.addModule(WORKLETS);
  const live = !(ctx instanceof OfflineAudioContext), { gain, filter } = kit(ctx);
  const bus = gain(1);
  Object.assign(bus, monoSound);
  const node = (name, p) => new AudioWorkletNode(ctx, name, { ...monoSound, outputChannelCount: [2], processorOptions: { p } });
  const m = {
    inGain: gain(1), low: filter('lowshelf', 120), mid: filter('peaking', 900, .6), high: filter('highshelf', 7000),
    bands: node('pulsar-multiband', bandSettings(project.master, !bypassMaster)), tape: node('pulsar-colour', tapeSettings(project.master, !bypassMaster)),
    vol: gain(1), limiter: node('pulsar-master', {}), trim: gain(1),
  };
  bus.connect(m.inGain).connect(m.low).connect(m.mid).connect(m.high).connect(m.bands).connect(m.tape).connect(m.vol).connect(m.limiter).connect(m.trim).connect(ctx.destination);
  // The metronome skips the mixer, so it needs the mixer's delay added.
  const clicks = ctx.createDelay(1);
  clicks.connect(ctx.destination);
  if (live) {
    m.split = ctx.createChannelSplitter(2);
    m.meterL = ctx.createAnalyser();
    m.meterR = ctx.createAnalyser();
    m.meterL.fftSize = m.meterR.fftSize = 1024;
    m.limiter.connect(m.split);
    m.split.connect(m.meterL, 0);
    m.split.connect(m.meterR, 1);
    m.loud = new AudioWorkletNode(ctx, 'pulsar-meter', { ...monoSound, numberOfOutputs: 0 });
    m.limiter.connect(m.loud);
  }

  const strips = new Map();
  const graph = {
    strips, master: m, bus, clicks, reduction: 1, bypass: bypassMaster, loudness: null, latency: 0,
    /** Output trims in dB that let mastered and original sound be compared at the same loudness. Never used in exports. */
    match: { original: 0, master: 0 },
    strip: id => strips.get(id),
    apply(p, now = false) {
      for (const [id, s] of strips) {
        if (p.tracks.some(t => t.id === id)) continue;
        s.remove();
        strips.delete(id);
      }
      const slowest = trackSamples(p, ctx.sampleRate), solo = p.tracks.some(t => t.soloed);
      const late = pathLatency(p, ctx.sampleRate);
      if (late !== graph.latency) { graph.latency = late; clicks.delayTime.value = late; }
      for (const t of p.tracks) {
        const fresh = !strips.has(t.id);
        if (fresh) strips.set(t.id, buildStrip(ctx, bus, live));
        applyStrip(ctx, strips.get(t.id), t, p, slowest, solo, now || fresh);
      }
      const ms = p.master, set = (prm, v) => setParam(ctx, prm, v, now);
      const on = !graph.bypass;
      set(m.inGain.gain, on ? db(ms.inGain) : 1);
      set(m.low.gain, on ? ms.low : 0);
      set(m.mid.gain, on ? ms.mid : 0);
      set(m.high.gain, on ? ms.high : 0);
      if (live) {
        m.bands.port.postMessage(bandSettings(ms, on));
        m.tape.port.postMessage(tapeSettings(ms, on));
      }
      set(m.vol.gain, ms.volume * db(on ? ms.gain : 0));
      set(m.trim.gain, live ? db(on ? graph.match.master : graph.match.original) : 1);
      const lp = m.limiter.parameters;
      lp.get('width').value = on ? ms.width : 1;
      lp.get('ceiling').value = db(ms.ceiling);
      lp.get('limit').value = on && ms.limiter ? 1 : 0;
    },
  };
  m.limiter.port.onmessage = e => { graph.reduction = e.data; };
  if (live) {
    m.loud.port.onmessage = e => { graph.loudness = e.data; graph.peakHold = Math.max(e.data.peak, graph.peakHold ?? 0); };
    graph.resetPeaks = () => {
      graph.peakHold = 0;
      m.loud.port.postMessage('reset');
      for (const s of strips.values()) s.peak = 0;
    };
  }
  graph.apply(project, true);
  return graph;
}

// ── Scheduling ───────────────────────────────────────────────────────

export const clipBeats = (c, bpm) => c.type === 'audio' ? c.dur * bpm / 60 : c.len;
export const projectEnd = p => Math.max(0, ...p.tracks.flatMap(t => t.clips.map(c => c.start + clipBeats(c, p.bpm))));

/** A pass maps a stretch of timeline (in beats) onto context time. Looping is a chain of passes. */
function scheduleAudio(ctx, graph, project, buffers, pass, voices) {
  const spb = 60 / project.bpm;
  for (const track of project.tracks) {
    for (const c of track.clips) {
      const buf = c.type === 'audio' && buffers.get(c.audioId);
      if (!buf) continue;
      const clipStart = (c.start - pass.beat) * spb;
      const from = Math.max(0, -clipStart);
      const to = Math.min(c.dur, (pass.end - c.start) * spb);
      if (to - from < .001) continue;

      const at = t => pass.time + clipStart + t;
      const level = db(c.gain ?? 0);
      const fi = Math.min(c.fadeIn, c.dur), fo = Math.min(c.fadeOut, c.dur - fi);
      const env = t => level * Math.min(1, fi ? t / fi : 1, fo ? Math.max(0, c.dur - t) / fo : 1);
      const g = ctx.createGain();
      g.gain.setValueAtTime(env(from), at(from));
      for (const t of [fi, c.dur - fo, c.dur]) {
        if (t > from && t <= to) g.gain.linearRampToValueAtTime(env(t), at(t));
        else if (t > to) { g.gain.linearRampToValueAtTime(env(to), at(to)); break; }
      }

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(g).connect(graph.strip(track.id).input);
      // Whole-sample positions make the two halves of a split clip join seamlessly.
      const snap = (v, rate) => Math.round(v * rate) / rate;
      const begin = snap(at(from), ctx.sampleRate);
      src.start(begin, snap(c.offset + from, buf.sampleRate), Math.max(0, snap(at(to), ctx.sampleRate) - begin));
      const voice = {
        kill(t) {
          g.gain.cancelScheduledValues(t);
          g.gain.setTargetAtTime(0, t, .006);
          src.stop(t + .04);
        },
      };
      src.onended = () => { g.disconnect(); voices.delete(voice); };
      voices.add(voice);
    }
  }
}

export function playNote(ctx, dest, buffers, track, pitch, vel, t, dur, x) {
  if (track.type === 'drums') return playDrum(ctx, dest, track.instrument, pitch, vel, t);
  if (track.type === 'sampler') return playPad(ctx, dest, buffers, track.pads[pitch], vel, t);
  return playSynth(ctx, dest, track.instrument, pitch, vel, t, dur, x);
}

function scheduleNotes(ctx, graph, project, buffers, pass, from, to, voices) {
  const spb = 60 / project.bpm;
  for (const track of project.tracks) {
    if (track.muted) continue; // costs nothing; after unmuting, the next notes are heard
    for (const c of track.clips) {
      if (c.type !== 'notes' || c.start >= to || c.start + c.len <= from) continue;
      for (const n of c.notes) {
        const rel = n.t - c.offset;
        const b = c.start + rel;
        if (rel < -1e-6 || rel >= c.len - 1e-6 || b < from - 1e-6 || b >= to - 1e-6) continue;
        const dur = Math.min(n.d, c.len - rel, pass.end - b) * spb;
        const voice = playNote(ctx, graph.strip(track.id).input, buffers, track, n.p, n.v, pass.time + Math.max(0, b - pass.beat) * spb, dur, n.x);
        voice.onended = () => voices.delete(voice);
        voices.add(voice);
      }
    }
  }
}

function click(ctx, out, t, accent) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = accent ? 1760 : 1180;
  g.gain.setValueAtTime(accent ? .4 : .25, t);
  g.gain.exponentialRampToValueAtTime(.001, t + .05);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + .06);
  return { kill: at => o.stop(at) };
}

// ── Transport ────────────────────────────────────────────────────────

export class Engine {
  /** `latency`: 'interactive' reacts fastest, for playing and recording. 'balanced' and 'playback' survive a busy computer better. */
  constructor({ latency = 'interactive' } = {}) {
    this.ctx = new AudioContext({ latencyHint: latency });
    this.buffers = new Map();
    this.voices = new Set();
    this.clicks = [];
    this.passes = [];
    this.playing = false;
    this.beat = 0;
    this.metronome = false;
    this.onEnd = null;
    // Page timers are throttled in background tabs; a worker's are not.
    const url = URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 40)'], { type: 'text/javascript' }));
    this.timer = new Worker(url);
    URL.revokeObjectURL(url);
    this.timer.onmessage = () => this._tick();
  }

  async init(project) {
    this.project = project;
    this.graph = await buildGraph(this.ctx, project);
  }

  /** Tries out other mixer or mastering settings by ear, without touching the project. `master` or `tracks` set to null goes back. */
  trial(changes) {
    this.trying = { ...this.trying, ...changes };
    this.applyMix();
  }
  _heard() {
    const t = this.trying, p = this.project;
    if (!t) return p;
    return { ...p, master: t.master ?? p.master, tracks: t.tracks ? p.tracks.map(x => ({ ...x, ...t.tracks[x.id] })) : p.tracks };
  }

  setProject(project, { restart = true } = {}) {
    this.project = project;
    this.applyMix();
    if (restart && this.playing) this._restart();
  }

  applyMix() { this.graph.apply(this._heard()); }

  get outputLatency() { return this.ctx.outputLatency || this.ctx.baseLatency || 0; }

  get countingIn() { return this.playing && this.recording && this.ctx.currentTime < this.passes[0].time; }

  position(time = this.ctx.currentTime) {
    if (!this.playing) return this.beat;
    let p = this.passes[0];
    for (const q of this.passes) if (q.time <= time) p = q;
    return Math.max(p.beat, p.beat + (time - p.time) * this.project.bpm / 60);
  }

  async play({ countIn = 0, record = false } = {}) {
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.stopCompare?.();
    this.recording = record;
    const spb = 60 / this.project.bpm;
    const now = this.ctx.currentTime + .06;
    this.playing = true;
    const end = projectEnd(this.project);
    this.stopAt = !record && end > this.beat + .01 ? end : Infinity;
    for (let i = 0; i < countIn; i++) this.clicks.push(click(this.ctx, this.graph.clicks, now + i * spb, i % this.project.beatsPerBar === 0));
    this._begin(now + countIn * spb);
  }

  _begin(time) {
    const { loop } = this.project;
    const looped = loop.on && !this.recording && this.beat < loop.end - 1e-6;
    const pass = { time, beat: this.beat, end: looped ? loop.end : Infinity, upTo: this.beat };
    this.passes = [pass];
    scheduleAudio(this.ctx, this.graph, this.project, this.buffers, pass, this.voices);
    this._tick();
  }

  _restart() {
    this.beat = this.position();
    const pending = this.passes[0].time - this.ctx.currentTime;
    this._silence(pending > 0);
    const end = projectEnd(this.project);
    if (this.stopAt !== Infinity) this.stopAt = end > this.beat ? end : Infinity;
    this._begin(this.ctx.currentTime + Math.max(.02, pending));
  }

  _tick() {
    if (!this.playing) return;
    const { ctx, project } = this;
    const spb = 60 / project.bpm;
    const horizon = ctx.currentTime + LOOKAHEAD;
    for (;;) {
      const pass = this.passes[this.passes.length - 1];
      const to = Math.min(pass.end, pass.beat + (horizon - pass.time) / spb);
      if (to > pass.upTo) {
        scheduleNotes(ctx, this.graph, project, this.buffers, pass, pass.upTo, to, this.voices);
        if (this.metronome) {
          for (let b = Math.ceil(pass.upTo - 1e-6); b < to - 1e-6; b++) {
            this.clicks.push(click(ctx, this.graph.clicks, pass.time + (b - pass.beat) * spb, b % project.beatsPerBar === 0));
          }
        }
        pass.upTo = to;
      }
      if (to < pass.end) break;
      const { loop } = project;
      const next = { time: pass.time + (pass.end - pass.beat) * spb, beat: loop.start, end: loop.end, upTo: loop.start };
      this.passes.push(next);
      scheduleAudio(ctx, this.graph, project, this.buffers, next, this.voices);
    }
    while (this.passes.length > 1 && this.passes[1].time <= ctx.currentTime) this.passes.shift();
    this.clicks = this.clicks.slice(-32);
    const looping = this.passes[0].end !== Infinity;
    if (!looping && this.position() >= this.stopAt + .05) {
      this.stop(this.stopAt);
      this.onEnd?.();
    }
  }

  _silence(keepClicks = false) {
    const t = this.ctx.currentTime;
    for (const v of this.voices) v.kill(t);
    this.voices.clear();
    if (!keepClicks) {
      for (const c of this.clicks) c.kill(t);
      this.clicks = [];
    }
  }

  stop(beat = this.position()) {
    this._silence();
    this.playing = false;
    this.recording = false;
    this.beat = beat;
  }

  seek(beat) {
    const was = this.playing;
    if (was) { this._silence(); }
    this.beat = Math.max(0, beat);
    if (was) {
      const end = projectEnd(this.project);
      this.stopAt = end > this.beat ? end : Infinity;
      this._begin(this.ctx.currentTime + .03);
    }
  }

  /** Plays a live note through the track's own effects. Returns a voice to release. */
  noteOn(track, pitch, vel = .85) {
    if (this.ctx.state !== 'running') this.ctx.resume();
    return playNote(this.ctx, this.graph.strip(track.id).input, this.buffers, track, pitch, vel, this.ctx.currentTime + .005);
  }

  /** Auditions notes on a track that does not exist in the project. Returns a stop function. */
  async preview(sound, notes) {
    if (this.ctx.state !== 'running') await this.ctx.resume();
    const out = this.ctx.createGain();
    out.gain.value = .7;
    out.connect(this.graph.bus);
    const t = this.ctx.currentTime + .05, spb = 60 / this.project.bpm;
    const voices = notes.map(n => playNote(this.ctx, out, this.buffers, sound, n.p, n.v, t + n.t * spb, n.d * spb, n.x));
    return () => {
      for (const v of voices) if (!v.ended) v.kill(this.ctx.currentTime);
      setTimeout(() => out.disconnect(), 200);
    };
  }

  /**
   * Plays several versions of the same recording in sync, with one audible at a time.
   * Sounds go through the track's own effects, or straight to the output without one.
   */
  async compare(buffers, { trackId, pick = 0, from = 0, gains = [], onEnd } = {}) {
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (this.playing) this.stop();
    this.stopCompare?.();
    const { ctx } = this, start = ctx.currentTime + .05, out = this.graph.strip(trackId)?.input ?? this.graph.clicks;
    const lines = buffers.map((buffer, i) => {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buffer;
      const level = db(gains[i] ?? 0);
      g.gain.value = i === pick ? level : 0;
      src.connect(g).connect(out);
      src.start(start, from);
      return { src, g, level };
    });
    let over = false;
    const stop = this.stopCompare = () => {
      if (over) return;
      over = true;
      this.stopCompare = null;
      for (const { src, g } of lines) { g.gain.setTargetAtTime(0, ctx.currentTime, .008); src.stop(ctx.currentTime + .05); }
      setTimeout(() => lines.forEach(l => l.g.disconnect()), 200);
      onEnd?.();
    };
    lines[0].src.onended = stop;
    return {
      stop, pick: i => lines.forEach((l, k) => l.g.gain.setTargetAtTime(k === i ? l.level : 0, ctx.currentTime, .012)),
      get time() { return Math.max(0, ctx.currentTime - start) + from; },
    };
  }

  async decode(arrayBuffer) { return this.ctx.decodeAudioData(arrayBuffer); }

  destroy() {
    this.stopCompare?.();
    this.stop();
    this.timer.terminate();
    clearTimeout(this.sleep);
    this.ctx.close();
  }
}

/** Lets an engine sleep once its echoes have died away. Playing anything wakes it up again. */
export function restLater(engine, ms = 6000) {
  clearTimeout(engine.sleep);
  engine.sleep = setTimeout(() => { if (!engine.playing && engine.ctx.state === 'running') engine.ctx.suspend(); }, ms);
}

// ── Microphone ───────────────────────────────────────────────────────

export class MicRecorder {
  constructor(engine) { this.engine = engine; }

  async open({ deviceId, monitorInto, onChunk }) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot access a microphone.');
    const constraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
    if (deviceId) constraints.deviceId = { exact: deviceId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
    const { ctx } = this.engine;
    if (ctx.state !== 'running') await ctx.resume();
    this.chunks = [];
    this.peaks = [];
    this.source = ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(ctx, 'pulsar-capture', { channelCount: 1, channelCountMode: 'explicit' });
    this.node.port.onmessage = ({ data }) => {
      if (data.done) { this._done?.(); return; }
      if (!this.chunks.length) this.firstFrame = data.frame;
      this.chunks.push(data.data);
      onChunk?.(this);
      let p = 0;
      for (const v of data.data) p = Math.max(p, Math.abs(v));
      this.peaks.push(p);
    };
    this.source.connect(this.node).connect(ctx.destination);
    if (monitorInto) this.source.connect(monitorInto);
    this.inputLatency = this.stream.getAudioTracks()[0].getSettings().latency ?? .01;
  }

  /** Returns the take, plus `lead`: seconds of audio captured before the timeline started. */
  async finish(startTime, extraLatency) {
    const latency = this.delay(extraLatency);
    const { engine } = this;
    await Promise.race([
      new Promise(res => { this._done = res; this.node.port.postMessage('stop'); }),
      new Promise(res => setTimeout(res, 500)),
    ]);
    this.close();
    const sr = engine.ctx.sampleRate;
    const data = new Float32Array(this.chunks.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of this.chunks) { data.set(c, o); o += c.length; }
    return { data, sampleRate: sr, lead: startTime + latency - (this.firstFrame ?? 0) / sr };
  }

  /** Time between the timeline and the moment a matching sound reaches the recording. */
  delay(extra = 0) { return this.engine.outputLatency + this.engine.graph.latency + this.inputLatency + extra; }

  close() {
    this.source?.disconnect();
    this.node?.disconnect();
    this.stream?.getTracks().forEach(t => t.stop());
  }
}

/** Input monitoring: hears a microphone through a track without recording it. */
export async function openMonitor(engine, deviceId, into) {
  const constraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
  if (deviceId) constraints.deviceId = { exact: deviceId };
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot access a microphone.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
  if (engine.ctx.state !== 'running') await engine.ctx.resume();
  const source = engine.ctx.createMediaStreamSource(stream);
  source.connect(into);
  return { close() { source.disconnect(); stream.getTracks().forEach(t => t.stop()); } };
}

// ── Offline rendering ────────────────────────────────────────────────

async function render(project, buffers, seconds, sampleRate, { from = 0, ...options } = {}) {
  const ctx = new OfflineAudioContext(2, Math.ceil((seconds + PREROLL) * sampleRate), sampleRate);
  const graph = await buildGraph(ctx, project, options);
  const start = from * project.bpm / 60, pass = { time: PREROLL, beat: start, end: Infinity };
  const voices = new Set();
  scheduleAudio(ctx, graph, project, buffers, pass, voices);
  // Notes are created shortly before they sound. Creating a whole song of them up front
  // would make every block pay for every note.
  const step = 4, beats = secs => start + secs * project.bpm / 60;
  const notes = (from, to) => scheduleNotes(ctx, graph, project, buffers, pass, beats(from), beats(to), voices);
  if (ctx.suspend) {
    notes(0, step);
    for (let t = step; t < seconds; t += step) {
      ctx.suspend(t + PREROLL - .25).then(() => { notes(t, t + step); ctx.resume(); });
    }
  } else notes(0, Infinity);
  return ctx.startRendering();
}

/** Renders the song, or `seconds` of it starting at `from`, without playing it. */
export async function renderMix(project, buffers, { sampleRate = 44100, bypassMaster = false, from = 0, seconds } = {}) {
  const tail = Math.min(12, Math.max(0, ...project.tracks.filter(t => t.clips.length).map(chainTail)));
  const notes = project.tracks.some(t => t.clips.some(c => c.type === 'notes'));
  const length = seconds ?? projectEnd(project) * 60 / project.bpm - from + Math.max(tail, notes ? 1 : .05);
  if (!(length > 0)) throw new Error('there is nothing to render');
  const latency = pathLatency(project, sampleRate);
  const full = await render(project, buffers, length + latency, sampleRate, { bypassMaster, from });
  const skip = Math.round((latency + PREROLL) * sampleRate);
  const out = new AudioBuffer({ length: full.length - skip, sampleRate, numberOfChannels: 2 });
  for (let ch = 0; ch < 2; ch++) out.copyToChannel(full.getChannelData(ch).subarray(skip), ch);
  return out;
}

/** Highest sample in a buffer. */
export function bufferPeak(buffer) {
  let p = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) { const a = Math.abs(v); if (a > p) p = a; }
  return p;
}

/** 16 and 24 bit files cannot hold peaks above full scale. `scale` turns the sound down first; 32 bit is float. */
export function encodeWav(buffer, bits = 16, scale = 1) {
  const channels = [0, 1].map(c => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)));
  const bytes = bits / 8, size = buffer.length * 2 * bytes;
  const v = new DataView(new ArrayBuffer(44 + size));
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + size, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, bits === 32 ? 3 : 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, buffer.sampleRate, true); v.setUint32(28, buffer.sampleRate * 2 * bytes, true);
  v.setUint16(32, 2 * bytes, true); v.setUint16(34, bits, true);
  str(36, 'data'); v.setUint32(40, size, true);
  let o = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (const ch of channels) {
      const s = Math.max(-1, Math.min(1, ch[i] * scale));
      if (bits === 32) v.setFloat32(o, ch[i] * scale, true);
      else if (bits === 16) {
        const dither = (Math.random() - Math.random()) / 32768;
        v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round((s + dither) * 32767))), true);
      } else {
        const n = Math.round(s * 8388607);
        v.setUint8(o, n & 255); v.setUint8(o + 1, n >> 8 & 255); v.setUint8(o + 2, n >> 16 & 255);
      }
      o += bytes;
    }
  }
  return new Blob([v.buffer], { type: 'audio/wav' });
}
